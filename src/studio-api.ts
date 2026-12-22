import type { Client } from "@libsql/client";
import { cors, ok, err, validId, qid, tableExistsIn, tableNamesIn, getColumnsIn, countRowsIn, ensureTableIn, ensureColsIn } from "./db.ts";
import { generateTypes } from "./typegen.ts";
import { runSql, backupResponse } from "./sql-console.ts";

export const COLUMN_TYPES = ["TEXT", "INTEGER", "REAL", "BOOLEAN", "JSON"] as const;
type ColumnType = typeof COLUMN_TYPES[number];

const SAMPLE: Record<ColumnType, unknown> = { TEXT: "", INTEGER: 0, REAL: 0.5, BOOLEAN: false, JSON: {} };

const columnType = (t: unknown): ColumnType | null => {
  const u = typeof t === "string" ? t.trim().toUpperCase() : "";
  return (COLUMN_TYPES as readonly string[]).includes(u) ? u as ColumnType : null;
};

export const tableSchemaIn = async (client: Client, name: string) => {
  const [cols, count] = await Promise.all([getColumnsIn(client, name), countRowsIn(client, name, "", [])]);
  return { name, count, columns: [...cols].map(([column, type]) => ({ name: column, type: type || "TEXT" })) };
};

export const schemaIn = async (client: Client) => {
  const names = (await tableNamesIn(client)).filter(validId);
  return Promise.all(names.map(n => tableSchemaIn(client, n)));
};

const sampleFor = (columns: { name: string; type: ColumnType }[]) =>
  Object.fromEntries(columns.map(c => [c.name, SAMPLE[c.type]]));

const parseColumns = (raw: unknown): { name: string; type: ColumnType }[] | string => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return "columns must be an array";
  const out: { name: string; type: ColumnType }[] = [];
  for (const c of raw) {
    const name = typeof c?.name === "string" ? c.name.trim() : "";
    const type = columnType(c?.type ?? "TEXT");
    if (!validId(name)) return `Invalid column name: ${name || "(empty)"}`;
    if (!type) return `Invalid type for ${name}: use ${COLUMN_TYPES.join(", ")}`;
    if (out.some(o => o.name === name)) return `Duplicate column: ${name}`;
    out.push({ name, type });
  }
  return out;
};

export const handleStudioApi = async (client: Client, req: Request, pathname: string, body: any): Promise<Response | null> => {
  if (pathname === "/studio/api/schema" && req.method === "GET") return ok(await schemaIn(client));
  if (pathname === "/studio/api/types" && req.method === "GET")
    return new Response(generateTypes(await schemaIn(client)), { headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
  if (pathname === "/studio/api/backup" && req.method === "GET") return backupResponse(cors);
  if (pathname === "/studio/api/sql" && req.method === "POST") {
    if (typeof body?.sql !== "string") return err("sql must be a string", 400);
    const result = await runSql(body.sql, body.write === true);
    return typeof result === "string" ? err(result, 400) : ok(result);
  }

  if (pathname === "/studio/api/tables" && req.method === "POST") {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!validId(name)) return err(`Invalid table name: ${name || "(empty)"}`, 400);
    const columns = parseColumns(body?.columns);
    if (typeof columns === "string") return err(columns, 400);
    if (await tableExistsIn(client, name)) return err(`Table ${name} already exists`, 409);
    const withId = columns.some(c => c.name === "id") ? columns : [{ name: "id", type: "TEXT" as ColumnType }, ...columns];
    await ensureTableIn(client, name, sampleFor(withId));
    return ok(await tableSchemaIn(client, name), 201);
  }

  const table = pathname.match(/^\/studio\/api\/tables\/([^/]+)(\/columns)?$/);
  if (table) {
    const name = decodeURIComponent(table[1]);
    if (!validId(name)) return err(`Invalid table name: ${name}`, 400);
    if (!(await tableExistsIn(client, name))) return err(`Table ${name} not found`, 404);
    if (!table[2] && req.method === "GET") return ok(await tableSchemaIn(client, name));
    if (!table[2] && req.method === "DELETE") {
      await client.execute(`DROP TABLE ${qid(name)}`);
      return ok({ name });
    }
    if (table[2] && req.method === "POST") {
      const columns = parseColumns([body]);
      if (typeof columns === "string") return err(columns, 400);
      const existing = await getColumnsIn(client, name);
      if (existing.has(columns[0].name)) return err(`Column ${columns[0].name} already exists`, 409);
      await ensureColsIn(client, name, sampleFor(columns));
      return ok(await tableSchemaIn(client, name), 201);
    }
    return err("Method not allowed", 405);
  }

  const user = pathname.match(/^\/studio\/api\/users\/([^/]+)$/);
  if (user && req.method === "DELETE") {
    const id = decodeURIComponent(user[1]);
    const r = await client.execute({ sql: "DELETE FROM _users WHERE id = ?", args: [id] });
    if (!r.rowsAffected) return err("User not found", 404);
    await client.batch([
      { sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] },
      { sql: "DELETE FROM _reset_tokens WHERE uid = ?", args: [id] },
    ], "write").catch(() => {});
    return ok({ id });
  }

  return null;
};
