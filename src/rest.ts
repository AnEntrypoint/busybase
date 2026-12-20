import type { Client } from "@libsql/client";
import { fireHook, pipeHook, hooks, type HookContext } from "./hooks.ts";
import { broadcastChange } from "./realtime.ts";
import {
  validId, validIdent, ensureUniqueIndexIn, openTblIn, ensureTableIn, ensureColsIn, toFilterArgs, type FilterArgs,
  selectRowsIn, countRowsIn, insertRowsIn, updateRowsByIdIn, updateWhereIn, deleteWhereIn, getUserFromRequestIn,
  ok, err, cors, getDb, vecSearchIn, makeRateLimiter, getColumnsIn, tableExistsIn, sampleRow,
  parseOrder, orderSql, isUniqueViolation, type Columns, type Conflict,
} from "./db.ts";

const isPlainRow = (r: unknown): r is Record<string, any> => !!r && typeof r === "object" && !Array.isArray(r);
const invalidFilter = (e: unknown): Response => err(e instanceof Error ? e.message : "Invalid filter", 400);
const pageParam = (v: string | undefined, label: string): number | Response => {
  if (v === undefined) return -1;
  if (!/^\d+$/.test(v)) return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
};
const sameValue = (a: unknown, b: unknown): boolean =>
  a === b || (a !== null && b !== null && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

const DATA_HOOKS = ["canAccess", "beforeSelect", "afterSelect", "beforeInsert", "afterInsert", "beforeUpdate", "afterUpdate", "beforeDelete", "afterDelete"] as const;

export type BroadcastFn = (table: string, eventType: "INSERT" | "UPDATE" | "DELETE", newRow: any, oldRow: any) => void;

export const restRateLimiter = makeRateLimiter(60_000, 300);

export const DEFAULT_LIMIT = 1000;

interface Projection { alias: string; col: string; }
const parseSelect = (select: string | undefined): Projection[] | Response | null => {
  if (!select || select.trim() === "*") return null;
  const items = select.split(",").map(s => s.trim()).filter(Boolean);
  const out: Projection[] = [];
  const invalid: string[] = [];
  for (const item of items) {
    if (item === "*") return null;
    const [a, b] = item.includes(":") ? item.split(":", 2).map(s => s.trim()) : [item, item];
    if (!validIdent(a) || !validIdent(b)) invalid.push(item);
    else out.push({ alias: a, col: b });
  }
  if (invalid.length) return err(`Invalid column name in select: ${invalid.join(", ")}`);
  return out;
};

const project = (rows: any[], projection: Projection[] | null): any[] =>
  projection ? rows.map((r: any) => Object.fromEntries(projection.map(p => [p.alias, r[p.col] ?? null]))) : rows;

const fail = (e: unknown): Response => {
  if (isUniqueViolation(e)) return err("Duplicate key value violates unique constraint", 409);
  throw e;
};

export const handleRest = async (client: Client, table: string, req: Request, P: Record<string, string>, B: any, broadcast: BroadcastFn = broadcastChange, ip: string | null = "unknown"): Promise<Response> => {
  if (!validId(table)) return err("Invalid table name");

  const isMutating = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
  if (ip !== null && isMutating && restRateLimiter.limited(ip)) return err("Too many requests, please try again later", 429);

  const needsUser = DATA_HOOKS.some(h => typeof hooks[h] === "function");
  const user = needsUser ? await getUserFromRequestIn(client, req).catch(() => null) : null;
  const ctx: HookContext = { user, method: req.method, req };

  if (hooks.canAccess) {
    const denied = await fireHook("canAccess", { user, table, method: req.method, req });
    if (denied) return err(denied, 403);
  }

  const prefer = req.headers.get("Prefer") || "";
  const returnMinimal = prefer.includes("return=minimal");
  const writeProjection = req.method === "GET" ? null : parseSelect(P.select);
  if (writeProjection instanceof Response) return writeProjection;

  if (req.method === "GET") {
    const hooked = await pipeHook("beforeSelect", P, table, ctx);
    const params: Record<string, string> = isPlainRow(hooked) ? hooked : P;
    const cols = (await tableExistsIn(client, table)) ? await getColumnsIn(client, table) : null;
    let filter: FilterArgs;
    try { filter = toFilterArgs(params, cols ?? undefined); } catch (e) { return invalidFilter(e); }

    const projection = parseSelect(params.select);
    if (projection instanceof Response) return projection;

    let embedding: number[] | null = null;
    if (params.vec !== undefined) {
      let parsed: unknown;
      try { parsed = JSON.parse(params.vec); } catch { return err("Invalid vec: must be a JSON array of numbers"); }
      if (!Array.isArray(parsed) || !parsed.length || !parsed.every(n => typeof n === "number" && Number.isFinite(n))) return err("Invalid vec: must be a JSON array of numbers");
      embedding = parsed;
    }

    let order: string | undefined;
    if (params.order) {
      try {
        const terms = parseOrder(params.order, c => c === "_distance" ? !!embedding : !cols || cols.has(c));
        const withDistance: Columns = new Map(cols ?? []);
        withDistance.set("_distance", "REAL");
        order = orderSql(terms, withDistance);
      } catch (e) { return invalidFilter(e); }
    }

    const rawLimit = pageParam(params.limit, "limit");
    if (rawLimit instanceof Response) return rawLimit;
    const rawOffset = pageParam(params.offset, "offset");
    if (rawOffset instanceof Response) return rawOffset;

    let rows: any[] = [];
    let total: number | undefined;
    const wantCount = params.count === "exact" || params.count === "planned" || params.count === "estimated" || /count=(exact|planned|estimated)/.test(prefer);
    const offset = embedding ? 0 : Math.max(rawOffset, 0);
    if (cols && embedding) {
      rows = await vecSearchIn(client, table, filter.sql, filter.args, cols, embedding, rawLimit < 0 ? 10 : rawLimit, order);
      if (wantCount) total = rows.length;
    } else if (cols) {
      const limit = rawLimit < 0 ? DEFAULT_LIMIT : rawLimit;
      rows = await selectRowsIn(client, table, filter.sql, filter.args, cols, { orderSql: order, limit, offset });
      if (wantCount) total = await countRowsIn(client, table, filter.sql, filter.args);
    } else if (wantCount) total = 0;

    const piped = await pipeHook("afterSelect", rows, table, ctx);
    if (Array.isArray(piped)) rows = piped;

    if (projection) {
      const known = new Set<string>([...(cols?.keys() ?? []), ...(embedding ? ["_distance"] : []), ...rows.flatMap((r: any) => Object.keys(r))]);
      const unknown = cols || rows.length ? projection.filter(p => !known.has(p.col)).map(p => p.col) : [];
      if (unknown.length) return err(`Unknown column in select: ${unknown.join(", ")}`);
      rows = project(rows, projection);
    }

    const end = offset + rows.length - 1;
    const headers: Record<string, string> = {
      "Content-Range": `${rows.length ? `${offset}-${end}` : "*"}/${total ?? "*"}`,
    };
    if (total !== undefined) return Response.json({ data: rows, error: null, count: total }, { status: 200, headers: { ...cors, ...headers } });
    return ok(rows, 200, headers);
  }

  if (req.method === "POST") {
    let rows = Array.isArray(B) ? B : [B];
    if (!rows.length || !rows.every(isPlainRow)) return err("Empty body");
    if (rows.some(r => !Object.keys(r).length)) return err("Empty body");
    if (rows.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name");
    const preErr = await fireHook("beforeInsert", table, rows, ctx);
    if (preErr) return err(preErr, 400);
    const withIds = rows.map((r: any) => Object.assign({ id: null }, r, { id: r.id ?? crypto.randomUUID() }));
    rows = await pipeHook("afterInsert", withIds, table, ctx);
    if (!Array.isArray(rows) || !rows.length || !rows.every(isPlainRow)) return err("Invalid rows after afterInsert hook");
    if (rows.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name after afterInsert hook");

    const resolution = prefer.includes("resolution=ignore-duplicates") ? "ignore" as const
      : prefer.includes("resolution=merge-duplicates") ? "merge" as const : null;
    let onConflict = (P.on_conflict || "").split(",").map(s => s.trim()).filter(Boolean);
    if (resolution && !onConflict.length) onConflict = ["id"];
    if (onConflict.length) {
      const bad = onConflict.filter(c => !validIdent(c));
      if (bad.length) return err(`Invalid on_conflict column: ${bad.join(", ")}`);
      const missing = [...new Set(rows.flatMap(r => onConflict.filter(c => !(c in r))))];
      if (missing.length) return err(`on_conflict column missing from row: ${missing.join(", ")}`);
    }

    const cols = await ensureTableIn(client, table, sampleRow(rows));
    if (onConflict.length) await ensureUniqueIndexIn(client, table, onConflict);
    const conflict: Conflict | undefined = resolution && onConflict.length ? { cols: onConflict, resolution } : undefined;
    let inserted: any[];
    try { inserted = await insertRowsIn(client, table, rows, cols, conflict); } catch (e) { return fail(e); }
    for (const row of inserted) broadcast(table, "INSERT", row, null);
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    return ok(project(inserted, writeProjection), 201);
  }

  if (req.method === "PUT" || req.method === "PATCH") {
    let filter: FilterArgs;
    try { filter = toFilterArgs(P); } catch (e) { return invalidFilter(e); }
    if (!filter.sql) return err("No filter provided");
    if (!(await openTblIn(client, table))) return err("Table not found", 404);
    let cols = await getColumnsIn(client, table);
    try { filter = toFilterArgs(P, cols); } catch (e) { return invalidFilter(e); }
    if (Array.isArray(B) || !isPlainRow(B)) return err("Array body not supported for PUT/PATCH; update rows individually or by id");
    const data: Record<string, any> = B;
    if (Object.keys(data).some(k => !validId(k))) return err("Invalid column name");
    const unknownCols = Object.keys(data).filter(k => k !== "id" && !cols.has(k));
    if (unknownCols.length) return err(`Unknown column in update: ${unknownCols.join(", ")}`);
    const existing = await selectRowsIn(client, table, filter.sql, filter.args, cols);
    if (!existing.length) return returnMinimal ? new Response(null, { status: 204, headers: cors }) : ok([]);
    const preErr = await fireHook("beforeUpdate", table, existing, data, ctx);
    if (preErr) return err(preErr, 400);
    let updated = existing.map((r: any) => ({ ...r, ...data }));
    updated = await pipeHook("afterUpdate", updated, table, ctx);
    if (!Array.isArray(updated) || updated.length !== existing.length || !updated.every(isPlainRow)) return err("Invalid rows after afterUpdate hook");
    if (updated.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name after afterUpdate hook");
    const added = sampleRow(updated.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !cols.has(k)))));
    if (Object.keys(added).length) {
      await ensureColsIn(client, table, added);
      cols = await getColumnsIn(client, table);
    }
    let result: any[];
    try {
      if (existing.every((r: any) => r.id != null)) {
        const changes = updated.map((u, i) => ({
          id: existing[i].id,
          data: Object.fromEntries(Object.entries(u).filter(([k, v]) => k !== "id" && (k in data || !sameValue(v, existing[i][k])))),
        }));
        result = await updateRowsByIdIn(client, table, changes, cols);
      } else {
        result = await updateWhereIn(client, table, data, filter.sql, filter.args, cols);
      }
    } catch (e) { return fail(e); }
    const before = new Map(existing.map((r: any) => [JSON.stringify(r.id), r]));
    result.forEach((row, i) => broadcast(table, "UPDATE", row, before.get(JSON.stringify(row.id)) ?? existing[i] ?? null));
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    return ok(project(result, writeProjection));
  }

  if (req.method === "DELETE") {
    let filter: FilterArgs;
    try { filter = toFilterArgs(P); } catch (e) { return invalidFilter(e); }
    if (!filter.sql) return err("No filter provided");
    if (!(await openTblIn(client, table))) return err("Table not found", 404);
    const cols = await getColumnsIn(client, table);
    try { filter = toFilterArgs(P, cols); } catch (e) { return invalidFilter(e); }
    let ids: unknown[] | undefined;
    if (hooks.beforeDelete) {
      const toDelete = await selectRowsIn(client, table, filter.sql, filter.args, cols);
      const preErr = await fireHook("beforeDelete", table, toDelete, ctx);
      if (preErr) return err(preErr, 400);
      if (toDelete.every((r: any) => r.id != null)) ids = toDelete.map((r: any) => r.id);
    }
    const deleted = await deleteWhereIn(client, table, filter.sql, filter.args, cols, ids);
    await fireHook("afterDelete", table, deleted, ctx);
    for (const row of deleted) broadcast(table, "DELETE", null, row);
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    if (prefer.includes("return=representation")) return ok(project(deleted, writeProjection));
    return ok([]);
  }

  return err("Method not allowed", 405);
};

export const handleRestDefault = (table: string, req: Request, P: Record<string, string>, B: any, ip: string | null = "unknown") =>
  handleRest(getDb(), table, req, P, B, broadcastChange, ip);
