import type { Client } from "@libsql/client";
import { fireHook, pipeHook, hooks } from "./hooks.ts";
import { broadcastChange } from "./realtime.ts";
import { validId, validIdent, ensureUniqueIndexIn, dbUpsertIn, openTblIn, ensureTableIn, dbInsertIn, dbUpdateIn, dbUpdateByIdIn, ensureColsIn, dbDeleteIn, getAllRowsIn, clean, toFilterArgs, type FilterArgs, selectRowsIn, dbUpdateArgsIn, dbDeleteArgsIn, getUserFromRequestIn, ok, err, cors, db as defaultDb, vecSearch, makeRateLimiter, getTableColumnsIn, tableExistsIn } from "./db.ts";

const isPlainRow = (r: unknown): r is Record<string, any> => !!r && typeof r === "object" && !Array.isArray(r);
const invalidFilter = (e: unknown): Response => err(e instanceof Error ? e.message : "Invalid filter", 400);
const pageParam = (v: string | undefined, label: string): number | Response => {
  if (v === undefined) return -1;
  if (!/^-?\d+$/.test(v) || parseInt(v, 10) < 0) return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
};

export type BroadcastFn = (table: string, eventType: "INSERT" | "UPDATE" | "DELETE", newRow: any, oldRow: any) => void;

export const restRateLimiter = makeRateLimiter(60_000, 300);

export const handleRest = async (client: Client, table: string, req: Request, P: Record<string, string>, B: any, broadcast: BroadcastFn = broadcastChange, ip: string | null = "unknown"): Promise<Response> => {
  if (!validId(table)) return err("Invalid table name");

  const isMutating = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
  if (ip !== null && isMutating && restRateLimiter.limited(ip)) return err("Too many requests, please try again later", 429);

  if (hooks.canAccess) {
    const reqUser = await getUserFromRequestIn(client, req).catch(() => null);
    const denied = await fireHook("canAccess", { user: reqUser, table, method: req.method });
    if (denied) return err(denied, 403);
  }

  const prefer = req.headers.get("Prefer") || "";
  const returnMinimal = prefer.includes("return=minimal");

  if (req.method === "GET") {
    const paramsHooked = await pipeHook("beforeSelect", P, table);
    const tableCols = (await tableExistsIn(client, table)) ? await getTableColumnsIn(client, table) : undefined;
    let filterArgs: FilterArgs;
    try { filterArgs = toFilterArgs(paramsHooked, tableCols); } catch (e) { return invalidFilter(e); }
    let rows = filterArgs.sql ? await selectRowsIn(client, table, filterArgs.sql, filterArgs.args) : await getAllRowsIn(client, table);
    rows = await pipeHook("afterSelect", rows, table);

    let isVecSearch = false;
    if (paramsHooked.vec) {
      let embedding: unknown;
      try { embedding = JSON.parse(paramsHooked.vec); } catch { return err("Invalid vec: must be a JSON array of numbers"); }
      if (!Array.isArray(embedding) || !embedding.every(n => typeof n === "number")) return err("Invalid vec: must be a JSON array of numbers");
      isVecSearch = true;
      const vecLimit = pageParam(paramsHooked.limit, "limit");
      if (vecLimit instanceof Response) return vecLimit;
      rows = await vecSearch(client, rows, embedding, vecLimit < 0 ? 10 : vecLimit);
    }

    const knownCols = rows.length ? new Set(rows.flatMap((r: any) => Object.keys(r))) : (tableCols ?? null);
    if (paramsHooked.select && paramsHooked.select !== "*") {
      const requested = paramsHooked.select.split(",");
      const invalidSyntax = requested.filter(c => !validId(c) && c !== "_distance");
      if (invalidSyntax.length) return err(`Invalid column name in select: ${invalidSyntax.join(", ")}`);
      const unknown = knownCols ? requested.filter(c => !knownCols!.has(c) && c !== "_distance") : [];
      if (unknown.length) return err(`Unknown column in select: ${unknown.join(", ")}`);
      rows = rows.map((r: any) => Object.fromEntries(requested.map(c => [c, r[c]])));
    }
    if (paramsHooked.order) {
      const keys = paramsHooked.order.split(",").map(k => k.trim()).filter(Boolean);
      const parsed: Array<[string, boolean]> = [];
      for (const k of keys) {
        const [col, dir] = k.split(".");
        if (!validId(col) && col !== "_distance") return err(`Invalid column name in order: ${col}`);
        if (knownCols && !knownCols.has(col) && col !== "_distance") return err(`Unknown column in order: ${col}`);
        parsed.push([col, dir !== "desc"]);
      }
      const cmp = (x: any, y: any): number => {
        if (x === y) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        const nx = Number(x), ny = Number(y);
        if (x !== "" && y !== "" && Number.isFinite(nx) && Number.isFinite(ny)) return nx - ny;
        return x > y ? 1 : x < y ? -1 : 0;
      };
      rows.sort((a: any, b: any) => {
        for (const [col, asc] of parsed) {
          const d = cmp(a[col], b[col]);
          if (d) return asc ? d : -d;
        }
        return 0;
      });
    }
    const rawLimit = pageParam(paramsHooked.limit, "limit");
    if (rawLimit instanceof Response) return rawLimit;
    const rawOffset = pageParam(paramsHooked.offset, "offset");
    if (rawOffset instanceof Response) return rawOffset;
    const limit = isVecSearch ? rows.length : rawLimit < 0 ? 1000 : rawLimit;
    const offset = isVecSearch ? 0 : rawOffset < 0 ? 0 : rawOffset;
    const page = rows.slice(offset, offset + limit);
    const rangeEnd = page.length ? offset + page.length - 1 : 0;
    const extra: Record<string, string> = {};
    if (paramsHooked.count === "exact" || prefer.includes("count=exact")) {
      extra["Content-Range"] = page.length ? `${offset}-${rangeEnd}/${rows.length}` : `*`;
      return Response.json({ data: page, error: null, count: rows.length }, { status: 200, headers: { ...cors, ...extra } });
    }
    extra["Content-Range"] = page.length ? `${offset}-${rangeEnd}/*` : `*`;
    return ok(page, 200, extra);
  }

  if (req.method === "POST") {
    let rows = Array.isArray(B) ? B : [B];
    if (!rows.length || !rows.every(isPlainRow)) return err("Empty body");
    if (rows.some(r => !Object.keys(r).length)) return err("Empty body");
    if (rows.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name");
    const preErr = await fireHook("beforeInsert", table, rows);
    if (preErr) return err(preErr, 400);
    rows = await pipeHook("afterInsert", rows.map((r: any) => ({ id: r.id ?? crypto.randomUUID(), ...r })), table);
    if (!Array.isArray(rows) || !rows.length || !rows.every(isPlainRow)) return err("Invalid rows after afterInsert hook");
    if (rows.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name after afterInsert hook");
    for (const row of rows) await ensureTableIn(client, table, row);
    const onConflict = (P.on_conflict || "").split(",").map(s => s.trim()).filter(Boolean);
    const resolution = prefer.includes("resolution=ignore-duplicates") ? "ignore" as const
      : prefer.includes("resolution=merge-duplicates") ? "merge" as const : null;
    if (onConflict.length) {
      const bad = onConflict.filter(c => !validIdent(c));
      if (bad.length) return err(`Invalid on_conflict column: ${bad.join(", ")}`);
      const missing = [...new Set(rows.flatMap(r => onConflict.filter(c => !(c in r))))];
      if (missing.length) return err(`on_conflict column missing from row: ${missing.join(", ")}`);
      await ensureUniqueIndexIn(client, table, onConflict);
    }
    const writeRow = async (row: any, exec?: Client) => resolution && onConflict.length
      ? dbUpsertIn(client, table, row, onConflict, resolution, exec)
      : dbInsertIn(client, table, row, exec);
    try {
      const tx: any = await (client as any).transaction("write").catch(() => null);
      if (tx) {
        try {
          for (const row of rows) await writeRow(row, tx);
          await tx.commit();
        } catch (e) {
          await tx.rollback().catch(() => {});
          throw e;
        }
      } else {
        for (const row of rows) await writeRow(row);
      }
    } catch (e) {
      if (/UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e))) return err("Duplicate key value violates unique constraint", 409);
      throw e;
    }
    for (const row of rows) broadcast(table, "INSERT", row, null);
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    return ok(rows, 201);
  }

  if (req.method === "PUT" || req.method === "PATCH") {
    let filterArgs: FilterArgs;
    try { filterArgs = toFilterArgs(P); } catch (e) { return invalidFilter(e); }
    if (!filterArgs.sql) return err("No filter provided");
    if (!(await openTblIn(client, table))) return err("Table not found", 404);
    const knownCols = await getTableColumnsIn(client, table);
    try { filterArgs = toFilterArgs(P, knownCols); } catch (e) { return invalidFilter(e); }
    if (Array.isArray(B) || !isPlainRow(B)) return err("Array body not supported for PUT/PATCH; update rows individually or by id");
    const data = B;
    if (Object.keys(data).some(k => !validId(k))) return err("Invalid column name");
    const unknownCols = Object.keys(data).filter(k => k !== "id" && !knownCols.has(k));
    if (unknownCols.length) return err(`Unknown column in update: ${unknownCols.join(", ")}`);
    let existing = await selectRowsIn(client, table, filterArgs.sql, filterArgs.args);
    if (!existing.length) return ok([]);
    const preErr = await fireHook("beforeUpdate", table, existing, data);
    if (preErr) return err(preErr, 400);
    let updated = existing.map((r: any) => ({ ...r, ...data }));
    updated = await pipeHook("afterUpdate", updated, table);
    if (!Array.isArray(updated) || updated.length !== existing.length || !updated.every(isPlainRow)) return err("Invalid rows after afterUpdate hook");
    if (updated.some(r => Object.keys(r).some(k => !validId(k)))) return err("Invalid column name after afterUpdate hook");
    for (const r of updated) await ensureColsIn(client, table, r);
    if (existing.every((r: any) => r.id != null)) {
      const tx: any = await (client as any).transaction("write").catch(() => null);
      try {
        for (let i = 0; i < updated.length; i++) await dbUpdateByIdIn(client, table, existing[i].id, updated[i], tx ?? client);
        if (tx) await tx.commit();
      } catch (e) {
        if (tx) await tx.rollback().catch(() => {});
        throw e;
      }
    } else {
      await dbUpdateArgsIn(client, table, data, filterArgs.sql, filterArgs.args);
    }
    for (let i = 0; i < updated.length; i++) broadcast(table, "UPDATE", updated[i], existing[i]);
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    return ok(updated);
  }

  if (req.method === "DELETE") {
    let filterArgs: FilterArgs;
    try { filterArgs = toFilterArgs(P); } catch (e) { return invalidFilter(e); }
    if (!filterArgs.sql) return err("No filter provided");
    if (!(await openTblIn(client, table))) return err("Table not found", 404);
    try { filterArgs = toFilterArgs(P, await getTableColumnsIn(client, table)); } catch (e) { return invalidFilter(e); }
    const toDelete = await selectRowsIn(client, table, filterArgs.sql, filterArgs.args);
    const preErr = await fireHook("beforeDelete", table, toDelete);
    if (preErr) return err(preErr, 400);
    await dbDeleteArgsIn(client, table, filterArgs.sql, filterArgs.args);
    await fireHook("afterDelete", table, toDelete);
    for (const row of toDelete) broadcast(table, "DELETE", null, row);
    if (returnMinimal) return new Response(null, { status: 204, headers: cors });
    if (prefer.includes("return=representation")) return ok(toDelete);
    return ok([]);
  }

  return err("Method not allowed", 405);
};

export const handleRestDefault = (table: string, req: Request, P: Record<string, string>, B: any, ip = "unknown") =>
  handleRest(defaultDb, table, req, P, B, broadcastChange, ip);
