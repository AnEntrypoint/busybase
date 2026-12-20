import { createClient, type Client, type InStatement, type InValue, type ResultSet } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const DIR = process.env.BUSYBASE_DIR || "busybase_data";
export const CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";

export const cors: Record<string, string> = {
  "Access-Control-Allow-Origin": CORS_ORIGIN,
  "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer,Range,Range-Unit,X-Client-Info,Accept-Profile,Content-Profile",
  "Access-Control-Expose-Headers": "Content-Range,Content-Location,Preference-Applied",
  "Access-Control-Max-Age": "86400",
  ...(CORS_ORIGIN === "*" ? {} : { Vary: "Origin" }),
};

export const json = (data: any, status = 200, extra: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { ...cors, ...extra } });
export const ok = (data: any, status = 200, extra: Record<string, string> = {}) =>
  json({ data, error: null }, status, extra);
export const err = (msg: string, code = 400, hint = "") =>
  json({ data: null, error: { message: msg, hint, code } }, code);

const INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
export const validIdent = (s: string) => typeof s === "string" && IDENT.test(s);
export const validId = (s: string) => validIdent(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_");
export const assertIdent = (s: string, label: string): void => {
  if (!validIdent(s)) throw new TypeError(`Invalid ${label}: ${s}`);
};

export const qid = (s: string): string => `"${s}"`;

export const isUniqueViolation = (e: unknown): boolean =>
  /UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e));

export const openClient = (dir: string): Client => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
};

export const initAuthTablesFor = async (client: Client) => {
  await client.execute("PRAGMA journal_mode=WAL").catch(() => {});
  await client.execute("PRAGMA busy_timeout=5000").catch(() => {});
  await client.execute(`CREATE TABLE IF NOT EXISTS _users (
    id TEXT, email TEXT, pw TEXT, pubkey TEXT, role TEXT,
    meta TEXT, app_meta TEXT, created TEXT, updated TEXT, last_sign_in TEXT
  )`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _sessions (token TEXT, refresh TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _nonces (nonce TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _reset_tokens (token TEXT, uid TEXT, exp INTEGER)`);
  const indexes = [
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON _users(email) WHERE email <> '' AND email IS NOT NULL`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_users_pubkey ON _users(pubkey) WHERE pubkey <> '' AND pubkey IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS ix_users_id ON _users(id)`,
    `CREATE INDEX IF NOT EXISTS ix_sessions_token ON _sessions(token)`,
    `CREATE INDEX IF NOT EXISTS ix_sessions_refresh ON _sessions(refresh)`,
    `CREATE INDEX IF NOT EXISTS ix_sessions_uid ON _sessions(uid)`,
    `CREATE INDEX IF NOT EXISTS ix_sessions_exp ON _sessions(exp)`,
    `CREATE INDEX IF NOT EXISTS ix_nonces_nonce ON _nonces(nonce)`,
    `CREATE INDEX IF NOT EXISTS ix_reset_tokens_token ON _reset_tokens(token)`,
  ];
  for (const sql of indexes) await client.execute(sql).catch(() => {});
};

export type Columns = Map<string, string>;

export const tableExistsIn = async (client: Client, name: string): Promise<boolean> => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
};

export const openTblIn = async (client: Client, name: string): Promise<string | null> =>
  (await tableExistsIn(client, name)) ? name : null;

export const getColumnsIn = async (client: Client, name: string): Promise<Columns> => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info(${qid(name)})`);
  return new Map(info.rows.map((r: any) => [String(r.name), String(r.type ?? "").toUpperCase()]));
};

export const getTableColumnsIn = async (client: Client, name: string): Promise<Set<string>> =>
  new Set((await getColumnsIn(client, name)).keys());

export const inferColumnType = (v: unknown): string => {
  if (typeof v === "boolean") return "BOOLEAN";
  if (typeof v === "number") return Number.isInteger(v) ? "INTEGER" : "REAL";
  if (typeof v === "bigint") return "INTEGER";
  if (v !== null && typeof v === "object") return "JSON";
  return "TEXT";
};

type Affinity = "TEXT" | "NUMERIC" | "INTEGER" | "REAL" | "BLOB";
export const affinityOf = (decl: string): Affinity => {
  const d = decl.toUpperCase();
  if (d.includes("INT")) return "INTEGER";
  if (/CHAR|CLOB|TEXT/.test(d)) return "TEXT";
  if (d === "" || d.includes("BLOB")) return "BLOB";
  if (/REAL|FLOA|DOUB/.test(d)) return "REAL";
  return "NUMERIC";
};

export const isNumericColumn = (decl: string | undefined): boolean => {
  if (decl === undefined) return false;
  const a = affinityOf(decl);
  return decl !== "JSON" && (a === "INTEGER" || a === "REAL" || a === "NUMERIC");
};

export const encodeValue = (v: unknown, decl = "TEXT"): InValue => {
  if (v === undefined || v === null) return null;
  if (decl === "JSON") return JSON.stringify(v);
  if (decl === "BOOLEAN" && typeof v === "string") {
    const lower = v.toLowerCase();
    if (lower === "true") return 1;
    if (lower === "false") return 0;
  }
  if (typeof v === "object") return v instanceof Uint8Array || v instanceof ArrayBuffer ? (v as InValue) : JSON.stringify(v);
  if (affinityOf(decl) === "TEXT") return String(v);
  if (typeof v === "boolean") return v ? 1 : 0;
  return v as InValue;
};

export const decodeValue = (v: unknown, decl: string | undefined): unknown => {
  if (v === null || v === undefined) return null;
  if (decl === "BOOLEAN") {
    if (v === 1 || v === 1n || v === "1" || v === "true") return true;
    if (v === 0 || v === 0n || v === "0" || v === "false") return false;
    return v;
  }
  if (decl === "JSON" && typeof v === "string") {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
};

export const decodeRow = (row: Record<string, any>, cols: Columns): Record<string, any> => {
  const out: Record<string, any> = {};
  for (const k of Object.keys(row)) out[k] = decodeValue(row[k], cols.get(k));
  return out;
};

const decodeResult = (r: ResultSet, cols: Columns) => r.rows.map((row: any) => decodeRow(row, cols));

export const sampleRow = (rows: Record<string, any>[]): Record<string, any> => {
  const sample: Record<string, any> = {};
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (!(k in sample) || (sample[k] == null && v != null)) sample[k] = v;
    }
  }
  return sample;
};

export const mkTblIn = async (client: Client, name: string, row: Record<string, any>): Promise<string> => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row)) assertIdent(k, "column name");
  const cols = Object.keys(row).map(k => `${qid(k)} ${inferColumnType(row[k])}`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
};

export const ensureColsIn = async (client: Client, name: string, row: Record<string, any>): Promise<void> => {
  const existing = await getColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (existing.has(k)) continue;
    assertIdent(k, "column name");
    await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} ${inferColumnType(row[k])}`).catch(() => {});
  }
};

const tableLocksByClient = new WeakMap<Client, Map<string, Promise<any>>>();

export const ensureTableIn = async (client: Client, name: string, row: Record<string, any>): Promise<Columns> => {
  let locks = tableLocksByClient.get(client);
  if (!locks) { locks = new Map(); tableLocksByClient.set(client, locks); }
  const prior = locks.get(name) || Promise.resolve();
  const next = prior.then(async () => {
    if (!(await tableExistsIn(client, name))) await mkTblIn(client, name, row);
    else await ensureColsIn(client, name, row);
    const cols = await getColumnsIn(client, name);
    if (cols.has("id")) {
      await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(`uq_${name}_id`)} ON ${qid(name)} (${qid("id")})`).catch(() => {});
    }
    return cols;
  });
  locks.set(name, next.catch(() => {}));
  return next;
};

export const ensureUniqueIndexIn = async (client: Client, table: string, cols: string[]): Promise<void> => {
  assertIdent(table, "table name");
  for (const c of cols) assertIdent(c, "column name");
  const name = `uq_${table}_${cols.join("_")}`;
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(name)} ON ${qid(table)} (${cols.map(qid).join(", ")})`).catch(() => {});
};

const runAll = async (client: Client, stmts: InStatement[]): Promise<ResultSet[]> => {
  if (!stmts.length) return [];
  if (stmts.length === 1) return [await client.execute(stmts[0])];
  return client.batch(stmts, "write");
};

export interface Conflict { cols: string[]; resolution: "merge" | "ignore"; }

const insertStmt = (name: string, row: Record<string, any>, cols: Columns, conflict?: Conflict): InStatement => {
  const keys = Object.keys(row);
  for (const k of keys) assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const args = keys.map(k => encodeValue(row[k], cols.get(k)));
  let sql = `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph})`;
  if (conflict) {
    const sets = keys.filter(k => k !== "id" && !conflict.cols.includes(k)).map(k => `${qid(k)}=excluded.${qid(k)}`);
    const action = conflict.resolution === "ignore" || !sets.length ? "DO NOTHING" : `DO UPDATE SET ${sets.join(", ")}`;
    sql += ` ON CONFLICT (${conflict.cols.map(qid).join(", ")}) ${action}`;
  }
  return { sql: sql + " RETURNING *", args };
};

export const insertRowsIn = async (client: Client, name: string, rows: Record<string, any>[], cols: Columns, conflict?: Conflict): Promise<Record<string, any>[]> => {
  assertIdent(name, "table name");
  const results = await runAll(client, rows.map(row => insertStmt(name, row, cols, conflict)));
  return results.flatMap(r => decodeResult(r, cols));
};

export const dbInsertIn = async (client: Client, name: string, row: Record<string, any>): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys) assertIdent(k, "column name");
  await client.execute({
    sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    args: keys.map(k => encodeValue(row[k])),
  });
};

const setClause = (data: Record<string, any>, cols: Columns): { sql: string; args: InValue[] } | null => {
  const keys = Object.keys(data).filter(k => k !== "id");
  for (const k of keys) assertIdent(k, "column name");
  if (!keys.length) return null;
  return { sql: keys.map(k => `${qid(k)}=?`).join(", "), args: keys.map(k => encodeValue(data[k], cols.get(k))) };
};

export const dbUpdateByIdIn = async (client: Client, name: string, id: unknown, data: Record<string, any>): Promise<void> => {
  assertIdent(name, "table name");
  const set = setClause(data, new Map());
  if (!set) return;
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=?`, args: [...set.args, id as InValue] });
};

export const updateRowsByIdIn = async (client: Client, name: string, changes: Array<{ id: unknown; data: Record<string, any> }>, cols: Columns): Promise<Record<string, any>[]> => {
  assertIdent(name, "table name");
  const stmts: InStatement[] = [];
  for (const { id, data } of changes) {
    const set = setClause(data, cols);
    stmts.push(set
      ? { sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=? RETURNING *`, args: [...set.args, id as InValue] }
      : { sql: `SELECT * FROM ${qid(name)} WHERE ${qid("id")}=?`, args: [id as InValue] });
  }
  return (await runAll(client, stmts)).flatMap(r => decodeResult(r, cols));
};

export const updateWhereIn = async (client: Client, name: string, data: Record<string, any>, whereSql: string, args: unknown[], cols: Columns): Promise<Record<string, any>[]> => {
  assertIdent(name, "table name");
  const set = setClause(data, cols);
  if (!set) return selectRowsIn(client, name, whereSql, args, cols);
  const r = await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${whereSql} RETURNING *`, args: [...set.args, ...args] as InValue[] });
  return decodeResult(r, cols);
};

export const deleteWhereIn = async (client: Client, name: string, whereSql: string, args: unknown[], cols: Columns, ids?: unknown[]): Promise<Record<string, any>[]> => {
  assertIdent(name, "table name");
  const idClause = ids ? ` AND ${qid("id")} IN (SELECT value FROM json_each(?))` : "";
  const r = await client.execute({
    sql: `DELETE FROM ${qid(name)} WHERE (${whereSql})${idClause} RETURNING *`,
    args: [...args, ...(ids ? [JSON.stringify(ids)] : [])] as InValue[],
  });
  return decodeResult(r, cols);
};

export interface SelectOptions { orderSql?: string; limit?: number; offset?: number; }

export const selectRowsIn = async (client: Client, table: string, whereSql: string, args: unknown[], cols?: Columns, opts: SelectOptions = {}): Promise<any[]> => {
  assertIdent(table, "table name");
  if (!cols && !(await tableExistsIn(client, table))) return [];
  const c = cols ?? await getColumnsIn(client, table);
  let sql = `SELECT * FROM ${qid(table)} WHERE ${whereSql || "1"}`;
  const all = [...args] as InValue[];
  if (opts.orderSql) sql += ` ORDER BY ${opts.orderSql}`;
  if (opts.limit !== undefined || opts.offset !== undefined) {
    sql += " LIMIT ? OFFSET ?";
    all.push(opts.limit ?? -1, opts.offset ?? 0);
  }
  return decodeResult(await client.execute({ sql, args: all }), c);
};

export const countRowsIn = async (client: Client, table: string, whereSql: string, args: unknown[]): Promise<number> => {
  assertIdent(table, "table name");
  const r = await client.execute({ sql: `SELECT COUNT(*) AS n FROM ${qid(table)} WHERE ${whereSql || "1"}`, args: args as InValue[] });
  return Number((r.rows[0] as any)?.n ?? 0);
};

export const tableNamesIn = async (client: Client): Promise<string[]> => {
  const r = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return r.rows.map((row: any) => row.name as string);
};

export const clean = (rows: any[]) => rows.map(({ pw, pubkey: _pk, ...r }) => r);

export const makeRateLimiter = (windowMs: number, max: number) => {
  const buckets = new Map<string, number[]>();
  const fresh = (key: string): number[] => {
    const now = Date.now();
    const hits = (buckets.get(key) || []).filter(t => now - t < windowMs);
    if (hits.length) buckets.set(key, hits); else buckets.delete(key);
    return hits;
  };
  const check = (key: string): boolean => fresh(key).length >= max;
  const record = (key: string): void => {
    const hits = fresh(key);
    hits.push(Date.now());
    buckets.set(key, hits);
  };
  const limited = (key: string): boolean => {
    record(key);
    return (buckets.get(key) || []).length > max;
  };
  const sweep = () => {
    const now = Date.now();
    for (const [k, hits] of buckets) {
      const fresh = hits.filter(t => now - t < windowMs);
      if (fresh.length) buckets.set(k, fresh); else buckets.delete(k);
    }
  };
  return { limited, check, record, sweep };
};

export const cosineDistance = (a: number[], b: number[]): number | null => {
  if (a.length !== b.length || !a.length) return null;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return null;
  return 1 - dot / (Math.sqrt(na) * Math.sqrt(nb));
};

export const parseVector = (v: unknown): number[] | null => {
  let arr: unknown = v;
  if (typeof v === "string") {
    if (!v) return null;
    try { arr = JSON.parse(v); } catch { return null; }
  }
  return Array.isArray(arr) && arr.length > 0 && arr.every(n => typeof n === "number" && Number.isFinite(n)) ? arr as number[] : null;
};

export const MAX_ROWS_FETCHED = 50_000;

export const vecSearchIn = async (client: Client, table: string, whereSql: string, args: unknown[], cols: Columns, embedding: number[], limit: number, outerOrderSql?: string): Promise<any[]> => {
  assertIdent(table, "table name");
  if (!cols.has("vector") || !embedding.length || !embedding.every(Number.isFinite)) return [];
  const v = qid("vector");
  const vectorOk = `CASE WHEN json_valid(${v}) THEN json_type(${v}) = 'array' AND json_array_length(${v}) = ? AND NOT EXISTS (SELECT 1 FROM json_each(${v}) WHERE type NOT IN ('integer','real')) ELSE 0 END`;
  const inner = `SELECT *, CASE WHEN ${vectorOk} THEN vector_distance_cos(vector32(${v}), vector32(?)) END AS _distance FROM ${qid(table)} WHERE ${whereSql || "1"}`;
  const ranked = `SELECT * FROM (${inner}) WHERE _distance IS NOT NULL ORDER BY _distance LIMIT ?`;
  const sql = outerOrderSql ? `SELECT * FROM (${ranked}) ORDER BY ${outerOrderSql}` : ranked;
  const r = await client.execute({ sql, args: [embedding.length, JSON.stringify(embedding), ...args, limit] as InValue[] });
  const withDistance = new Map(cols);
  withDistance.set("_distance", "REAL");
  return decodeResult(r, withDistance);
};

const parseJsonObj = (s: unknown): Record<string, any> => {
  try {
    const v = JSON.parse(typeof s === "string" && s ? s : "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
};

export const makeUser = (u: any) => ({
  id: u.id, email: u.email || null, role: u.role || "authenticated",
  user_metadata: parseJsonObj(u.meta),
  app_metadata: parseJsonObj(u.app_meta),
  identities: [], aud: "authenticated",
  created_at: u.created, updated_at: u.updated || u.created,
  last_sign_in_at: u.last_sign_in || u.created,
  email_confirmed_at: u.email ? u.created : null,
  is_anonymous: !u.email,
});

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const makeSession = (token: string, refresh: string, exp: number, user: any) => ({
  access_token: token, refresh_token: refresh,
  token_type: "bearer", expires_in: Math.max(0, Math.round((exp - Date.now()) / 1000)),
  expires_at: Math.floor(exp / 1000), user,
});

export const hashToken = async (token: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Buffer.from(digest).toString("hex");
};

export const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export const issueSessionIn = async (client: Client, uid: string) => {
  const token = crypto.randomUUID(), refresh = crypto.randomUUID();
  const exp = Date.now() + SESSION_TTL_MS;
  const tokenHash = await hashToken(token), refreshHash = await hashToken(refresh);
  await client.execute({ sql: "INSERT INTO _sessions (token, refresh, uid, exp) VALUES (?, ?, ?, ?)", args: [tokenHash, refreshHash, uid, exp] });
  return { token, refresh, exp };
};

export const findSessionByTokenIn = async (client: Client, token: string) => {
  const tokenHash = await hashToken(token);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE token=? AND exp>?", args: [tokenHash, Date.now()] });
  const s = sessions.rows[0] as any;
  if (!s || !timingSafeEqual(String(s.token), tokenHash)) return null;
  return s;
};

export const findSessionByRefreshIn = async (client: Client, refresh: string) => {
  const refreshHash = await hashToken(refresh);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE refresh=? AND exp>?", args: [refreshHash, Date.now()] });
  const s = sessions.rows[0] as any;
  if (!s || !timingSafeEqual(String(s.refresh), refreshHash)) return null;
  return s;
};

export const deleteSessionByTokenIn = async (client: Client, token: string) => {
  const tokenHash = await hashToken(token);
  await client.execute({ sql: "DELETE FROM _sessions WHERE token=?", args: [tokenHash] });
};

export const bearerToken = (r: Request): string | null => {
  const header = r.headers.get("Authorization");
  if (!header) return null;
  const m = header.match(/^\s*Bearer\s+(\S+)\s*$/i);
  return m ? m[1] : null;
};

export const getUserByTokenIn = async (client: Client, token: string | null) => {
  if (!token) return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s) return null;
  const users = await client.execute({ sql: "SELECT * FROM _users WHERE id = ?", args: [s.uid] });
  return users.rows[0] ? makeUser(users.rows[0]) : null;
};

export const getUserFromRequestIn = (client: Client, r: Request) => getUserByTokenIn(client, bearerToken(r));

export const sweepExpiredIn = async (client: Client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
};

const OPS: Record<string, string> = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
const RANGE_OPS = new Set([">", ">=", "<", "<="]);
const isNumericLiteral = (v: string) => v.trim() !== "" && Number.isFinite(Number(v));

type ColumnInfo = Set<string> | Columns;
const typeOf = (columns: ColumnInfo | undefined, col: string): string | undefined =>
  columns instanceof Map ? columns.get(col) : undefined;

const bindFor = (decl: string | undefined, v: string): InValue => {
  if (decl === "BOOLEAN") {
    const lower = v.toLowerCase();
    if (lower === "true") return 1;
    if (lower === "false") return 0;
  }
  if (isNumericColumn(decl) && isNumericLiteral(v)) return Number(v);
  return v;
};

const cmpExprArgs = (col: string, s: string, v: string, args: unknown[], decl?: string): string => {
  if (isNumericColumn(decl)) {
    args.push(bindFor(decl, v));
    return `${qid(col)} ${s} ?`;
  }
  if (RANGE_OPS.has(s) && isNumericLiteral(v)) {
    args.push(Number(v));
    return `CAST(${qid(col)} AS REAL) ${s} ?`;
  }
  args.push(v);
  return `${qid(col)} ${s} ?`;
};

export interface FilterArgs { sql: string; args: unknown[]; }

const parseInList = (s: string): string[] => {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === "\\" && i + 1 < s.length) { cur += s[++i]; }
      else if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
};

const splitTopLevel = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0, quoted = false, cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === "\\" && i + 1 < s.length) { cur += ch + s[++i]; continue; }
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && depth === 0 && ch === ",") { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
};

const unquoteValue = (s: string): string =>
  s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? parseInList(s)[0] : s;

export const RESERVED_PARAMS = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey", "on_conflict", "columns"]);
const FILTER_OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in"]);

export const toFilterArgs = (p: Record<string, string>, columns?: ColumnInfo): FilterArgs => {
  const checkCol = (col: string): void => {
    if (!validId(col)) throw new Error(`Invalid column in filter: ${col}`);
    if (columns && !columns.has(col)) throw new Error(`Unknown column in filter: ${col}`);
  };
  const parts: string[] = [];
  const args: unknown[] = [];

  const condition = (col: string, op: string, val: string, negate: boolean): string => {
    checkCol(col);
    const decl = typeOf(columns, col);
    let sql: string;
    if (op === "in") {
      const vals = parseInList(val.replace(/^\(/, "").replace(/\)$/, ""));
      for (const v of vals) args.push(bindFor(decl, v));
      sql = `${qid(col)} IN (${vals.map(() => "?").join(",")})`;
    } else if (op === "like" || op === "ilike") {
      const pattern = val.replace(/\*/g, "%");
      args.push(pattern);
      sql = op === "like" ? `${qid(col)} LIKE ?` : `LOWER(${qid(col)}) LIKE LOWER(?)`;
    } else if (op === "is") {
      const upper = val.trim().toUpperCase();
      if (upper === "NULL") sql = `${qid(col)} IS NULL`;
      else if (upper === "TRUE") sql = `${qid(col)} IN ('true','1')`;
      else if (upper === "FALSE") sql = `${qid(col)} IN ('false','0')`;
      else throw new Error(`Invalid is filter value: ${val}`);
    } else if (OPS[op]) {
      sql = cmpExprArgs(col, OPS[op], val, args, decl);
    } else {
      throw new Error(`Invalid operator in filter: ${op}`);
    }
    return negate ? `NOT (${sql})` : sql;
  };

  const orClause = (raw: string): string => {
    const body = raw.startsWith("(") && raw.endsWith(")") ? raw.slice(1, -1) : raw;
    const clauses = splitTopLevel(body).filter(c => c.length);
    if (!clauses.length) throw new Error("Invalid or filter");
    const out = clauses.map(clause => {
      const nested = clause.match(/^(and|or)\((.*)\)$/s);
      if (nested) {
        const inner = splitTopLevel(nested[2]).map(c => conditionFromDotted(c));
        return `(${inner.join(nested[1] === "and" ? " AND " : " OR ")})`;
      }
      return conditionFromDotted(clause);
    });
    return `(${out.join(" OR ")})`;
  };

  const conditionFromDotted = (clause: string): string => {
    const m = clause.match(/^([^.]+)\.(not\.)?([a-z]+)\.(.*)$/s);
    if (!m || !FILTER_OPS.has(m[3])) throw new Error("Invalid or filter");
    return condition(m[1], m[3], m[3] === "in" ? m[4] : unquoteValue(m[4]), !!m[2]);
  };

  for (const [k, val] of Object.entries(p)) {
    if (RESERVED_PARAMS.has(k)) continue;
    if (typeof val !== "string") throw new Error(`Invalid filter value for ${k}`);
    if (k.includes("\0") || val.includes("\0")) throw new Error("Invalid filter: null byte not allowed");
    if (k === "or") { parts.push(orClause(val)); continue; }
    if (k === "and") {
      const body = val.startsWith("(") && val.endsWith(")") ? val.slice(1, -1) : val;
      parts.push(`(${splitTopLevel(body).map(c => conditionFromDotted(c)).join(" AND ")})`);
      continue;
    }
    if (k.startsWith("not.")) {
      const rest = k.slice(4), dot = rest.indexOf(".");
      const col = dot >= 0 ? rest.slice(0, dot) : rest, op = dot >= 0 ? rest.slice(dot + 1) : "eq";
      if (!FILTER_OPS.has(op)) throw new Error(`Invalid operator in filter: ${op}`);
      parts.push(condition(col, op, val, true));
      continue;
    }
    const prefixed = k.match(/^([a-z]+)\.(.+)$/);
    if (prefixed && FILTER_OPS.has(prefixed[1])) {
      parts.push(condition(prefixed[2], prefixed[1], val, false));
      continue;
    }
    const postgrest = val.match(/^(not\.)?([a-z]+)\.(.*)$/s);
    if (validIdent(k) && postgrest && FILTER_OPS.has(postgrest[2])) {
      parts.push(condition(k, postgrest[2], postgrest[3], !!postgrest[1]));
      continue;
    }
    throw new Error(`Unsupported query parameter: ${k}`);
  }
  return { sql: parts.join(" AND "), args };
};

const numericKeySql = (c: string): string =>
  `CASE WHEN typeof(${c}) IN ('integer','real') THEN 0 WHEN typeof(${c}) = 'text' AND (CASE WHEN json_valid(${c}) THEN json_type(${c}) IN ('integer','real') ELSE 0 END) THEN 0 ELSE 1 END`;

export interface OrderTerm { col: string; asc: boolean; nullsFirst: boolean; }

export const parseOrder = (order: string, isKnown: (col: string) => boolean): OrderTerm[] => {
  const terms: OrderTerm[] = [];
  for (const raw of order.split(",").map(k => k.trim()).filter(Boolean)) {
    const [col, ...mods] = raw.split(".");
    if (!validIdent(col)) throw new Error(`Invalid column name in order: ${col}`);
    if (!isKnown(col)) throw new Error(`Unknown column in order: ${col}`);
    let asc = true, nulls: boolean | null = null;
    for (const m of mods) {
      if (m === "asc") asc = true;
      else if (m === "desc") asc = false;
      else if (m === "nullsfirst") nulls = true;
      else if (m === "nullslast") nulls = false;
      else throw new Error(`Invalid order modifier: ${m}`);
    }
    terms.push({ col, asc, nullsFirst: nulls ?? !asc });
  }
  return terms;
};

export const orderSql = (terms: OrderTerm[], cols: Columns): string =>
  terms.map(({ col, asc, nullsFirst }) => {
    const c = qid(col), dir = asc ? "ASC" : "DESC";
    const parts = [`(${c} IS NULL) ${nullsFirst ? "DESC" : "ASC"}`];
    const decl = cols.get(col);
    if (decl === undefined || affinityOf(decl) === "TEXT" || decl === "JSON") {
      parts.push(`${numericKeySql(c)} ${dir}`, `(CASE WHEN ${numericKeySql(c)} = 0 THEN CAST(${c} AS REAL) END) ${dir}`);
    }
    parts.push(`${c} ${dir}`);
    return parts.join(", ");
  }).join(", ");

let defaultClient: Client | null = null;
export const getDb = (): Client => (defaultClient ??= openClient(DIR));

export const tableNames = () => tableNamesIn(getDb());
