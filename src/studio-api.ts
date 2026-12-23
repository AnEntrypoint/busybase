import type { Client } from "@libsql/client";
import { cors, ok, err, validId, qid, tableExistsIn, tableNamesIn, getColumnsIn, countRowsIn, ensureTableIn, ensureColsIn, insertRowsIn, sampleRow, isUniqueViolation, clean } from "./db.ts";
import { emailError, passwordError } from "./auth.ts";
import { sampleTables } from "./sample-data.ts";
import { generateTypes } from "./typegen.ts";
import { runSql, backupResponse } from "./sql-console.ts";

export const COLUMN_TYPES = ["TEXT", "INTEGER", "REAL", "BOOLEAN", "JSON"] as const;
type ColumnType = typeof COLUMN_TYPES[number];

const SAMPLE: Record<ColumnType, unknown> = { TEXT: "", INTEGER: 0, REAL: 0.5, BOOLEAN: false, JSON: {} };

const columnType = (t: unknown): ColumnType | null => {
  const u = typeof t === "string" ? t.trim().toUpperCase() : "";
  return (COLUMN_TYPES as readonly string[]).includes(u) ? u as ColumnType : null;
};

const columnIndexesIn = async (client: Client, table: string): Promise<{ name: string; column: string; unique: boolean; size: number }[]> => {
  const r = await client.execute({
    sql: `SELECT il.name AS name, il."unique" AS uniq, ii.name AS col, (SELECT COUNT(*) FROM pragma_index_info(il.name)) AS size
          FROM pragma_index_list(?) il JOIN pragma_index_info(il.name) ii WHERE ii.seqno = 0 AND ii.name IS NOT NULL`,
    args: [table],
  });
  return r.rows.map((i: any) => ({ name: String(i.name), column: String(i.col), unique: !!Number(i.uniq), size: Number(i.size) }));
};

export const tableSchemaIn = async (client: Client, name: string) => {
  const [cols, count, indexes] = await Promise.all([getColumnsIn(client, name), countRowsIn(client, name, "", []), columnIndexesIn(client, name)]);
  const indexed = new Set(indexes.map(i => i.column));
  return { name, count, columns: [...cols].map(([column, type]) => ({ name: column, type: type || "TEXT", indexed: indexed.has(column) })) };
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

const freeName = async (client: Client, raw: unknown): Promise<string | Response> => {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!validId(name)) return err(`Invalid table name: ${name || "(empty)"}`, 400);
  const taken = (await tableNamesIn(client)).some(t => t.toLowerCase() === name.toLowerCase());
  return taken ? err(`Table ${name} already exists`, 409) : name;
};

const handleColumn = async (client: Client, req: Request, table: string, column: string, body: any): Promise<Response> => {
  if (!validId(table)) return err(`Invalid table name: ${table}`, 400);
  if (!(await tableExistsIn(client, table))) return err(`Table ${table} not found`, 404);
  const cols = await getColumnsIn(client, table);
  if (!cols.has(column)) return err(`Column ${column} not found in ${table}`, 404);
  const indexes = (await columnIndexesIn(client, table)).filter(i => i.column === column);
  if (req.method === "PATCH" && typeof body?.indexed === "boolean") {
    if (body.indexed && !indexes.length) await client.execute(`CREATE INDEX ${qid(`ix_${table}_${column}_${crypto.randomUUID().slice(0, 8)}`)} ON ${qid(table)} (${qid(column)})`);
    if (!body.indexed) {
      if (indexes.some(i => i.unique || i.size > 1)) return err(`${column} is part of a unique or multi-column index, which can only be removed with SQL`, 409);
      if (indexes.length) await client.batch(indexes.map(i => `DROP INDEX "${i.name.replace(/"/g, '""')}"`), "write");
    }
    return ok(await tableSchemaIn(client, table));
  }
  if (column === "id") return err("The id column cannot be renamed or deleted", 400);
  if (req.method === "PATCH") {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!validId(name)) return err(`Invalid column name: ${name || "(empty)"}`, 400);
    if ([...cols.keys()].some(c => c !== column && c.toLowerCase() === name.toLowerCase())) return err(`Column ${name} already exists`, 409);
    await client.execute(`ALTER TABLE ${qid(table)} RENAME COLUMN ${qid(column)} TO ${qid(name)}`);
    return ok(await tableSchemaIn(client, table));
  }
  if (req.method === "DELETE") {
    if (indexes.some(i => i.unique || i.size > 1)) return err(`${column} is part of a unique or multi-column index. Remove that index with SQL first.`, 409);
    await client.batch([...indexes.map(i => `DROP INDEX "${i.name.replace(/"/g, '""')}"`), `ALTER TABLE ${qid(table)} DROP COLUMN ${qid(column)}`], "write");
    return ok(await tableSchemaIn(client, table));
  }
  return err("Method not allowed", 405);
};

const updateUser = async (client: Client, id: string, body: any): Promise<Response> => {
  const found = (await client.execute({ sql: "SELECT * FROM _users WHERE id = ?", args: [id] })).rows[0] as any;
  if (!found) return err("User not found", 404);
  const set: Record<string, string> = {};
  if (body?.email !== undefined) {
    const bad = emailError(body.email);
    if (bad) return err(bad, 400);
    if (!found.email && !body.password) return err("Give an anonymous user a password together with the email", 400);
    set.email = body.email.trim().toLowerCase();
  }
  if (body?.password !== undefined) {
    const bad = passwordError(body.password) ?? (!found.email && !set.email ? "An anonymous user has no email to sign in with" : null);
    if (bad) return err(bad, 400);
    set.pw = await Bun.password.hash(body.password);
  }
  if (body?.data !== undefined) {
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) return err("data must be an object", 400);
    set.meta = JSON.stringify(body.data);
  }
  if (body?.role !== undefined) {
    if (typeof body.role !== "string" || !/^[\w-]{1,64}$/.test(body.role)) return err("role must be 1 to 64 letters, digits, _ or -", 400);
    set.role = body.role;
  }
  if (!Object.keys(set).length) return err("Nothing to update: send email, password, data or role", 400);
  set.updated = new Date().toISOString();
  try {
    await client.batch([
      { sql: `UPDATE _users SET ${Object.keys(set).map(k => `${qid(k)} = ?`).join(", ")} WHERE id = ?`, args: [...Object.values(set), id] },
      ...(set.pw ? [{ sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] }, { sql: "DELETE FROM _reset_tokens WHERE uid = ?", args: [id] }] : []),
    ], "write");
  } catch (e) { if (isUniqueViolation(e)) return err("Email already in use", 409); throw e; }
  return ok(clean([{ ...found, ...set }])[0]);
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

  if (pathname === "/studio/api/sample" && req.method === "POST") {
    const samples = sampleTables();
    for (const t of samples) if (await tableExistsIn(client, t.name)) return err(`Table ${t.name} already exists, so the sample data was not added`, 409);
    for (const t of samples) {
      const cols = await ensureTableIn(client, t.name, sampleRow(t.rows));
      await insertRowsIn(client, t.name, t.rows, cols);
    }
    return ok({ tables: samples.map(t => ({ name: t.name, count: t.rows.length })) }, 201);
  }

  const column = pathname.match(/^\/studio\/api\/tables\/([^/]+)\/columns\/([^/]+)$/);
  if (column) return handleColumn(client, req, decodeURIComponent(column[1]), decodeURIComponent(column[2]), body);

  const copyOf = pathname.match(/^\/studio\/api\/tables\/([^/]+)\/(duplicate|truncate)$/);
  if (copyOf && req.method === "POST") {
    const name = decodeURIComponent(copyOf[1]);
    if (!validId(name)) return err(`Invalid table name: ${name}`, 400);
    if (!(await tableExistsIn(client, name))) return err(`Table ${name} not found`, 404);
    if (copyOf[2] === "truncate") {
      const r = await client.execute(`DELETE FROM ${qid(name)}`);
      return ok({ name, deleted: r.rowsAffected });
    }
    const target = await freeName(client, body?.name);
    if (target instanceof Response) return target;
    const cols = [...await getColumnsIn(client, name)];
    const list = cols.map(([c]) => qid(c)).join(", ");
    await client.batch([
      `CREATE TABLE ${qid(target)} (${cols.map(([c, type]) => `${qid(c)} ${type}`.trim()).join(", ")})`,
      ...(cols.some(([c]) => c === "id") ? [`CREATE UNIQUE INDEX ${qid(`uq_${target}_id`)} ON ${qid(target)} ("id")`] : []),
      ...(body?.rows === false ? [] : [`INSERT INTO ${qid(target)} (${list}) SELECT ${list} FROM ${qid(name)}`]),
    ], "write");
    return ok(await tableSchemaIn(client, target), 201);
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
    if (!table[2] && req.method === "PATCH") {
      const target = await freeName(client, body?.name);
      if (target instanceof Response) return target;
      const ownIndex = `uq_${name}_id`;
      const indexed = (await columnIndexesIn(client, name)).some(i => i.name === ownIndex);
      await client.batch([
        `ALTER TABLE ${qid(name)} RENAME TO ${qid(target)}`,
        ...(indexed ? [`DROP INDEX ${qid(ownIndex)}`, `CREATE UNIQUE INDEX ${qid(`uq_${target}_id`)} ON ${qid(target)} ("id")`] : []),
      ], "write");
      return ok(await tableSchemaIn(client, target));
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

  const signout = pathname.match(/^\/studio\/api\/users\/([^/]+)\/signout$/);
  if (signout && req.method === "POST") {
    const id = decodeURIComponent(signout[1]);
    const r = await client.execute({ sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] });
    return ok({ id, sessions: r.rowsAffected });
  }

  const user = pathname.match(/^\/studio\/api\/users\/([^/]+)$/);
  if (user && req.method === "PATCH") return updateUser(client, decodeURIComponent(user[1]), body);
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
