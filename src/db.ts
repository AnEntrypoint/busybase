import { createClient, type Client } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const DIR = process.env.BUSYBASE_DIR || "busybase_data";
export const CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";

export const cors = {
  "Access-Control-Allow-Origin": CORS_ORIGIN,
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer",
};

export const json = (data: any, status = 200, extra: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { ...cors, ...extra } });
export const ok = (data: any, status = 200, extra: Record<string, string> = {}) =>
  json({ data, error: null }, status, extra);
export const err = (msg: string, code = 400, hint = "") =>
  json({ data: null, error: { message: msg, hint, code } }, code);

export const esc = (s: string) => String(s).replace(/'/g, "''");
const INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
export const validId = (s: string) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_");
export const validIdent = (s: string) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s);
export const assertIdent = (s: string, label: string): void => {
  if (!validIdent(s)) throw new TypeError(`Invalid ${label}: ${s}`);
};

const qid = (s: string): string => `"${s}"`;

export const openClient = (dir: string): Client => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
};

export const initAuthTablesFor = async (client: Client) => {
  await client.execute(`CREATE TABLE IF NOT EXISTS _users (
    id TEXT, email TEXT, pw TEXT, pubkey TEXT, role TEXT,
    meta TEXT, app_meta TEXT, created TEXT, updated TEXT, last_sign_in TEXT
  )`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _sessions (token TEXT, refresh TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _nonces (nonce TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _reset_tokens (token TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON _users(email) WHERE email <> '' AND email IS NOT NULL`).catch(() => {});
};

export const tableExistsIn = async (client: Client, name: string): Promise<boolean> => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
};

export const openTblIn = async (client: Client, name: string): Promise<string | null> =>
  (await tableExistsIn(client, name)) ? name : null;

export const mkTblIn = async (client: Client, name: string, row: Record<string, any>): Promise<string> => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row)) assertIdent(k, "column name");
  const cols = Object.keys(row).map(k => `${qid(k)} TEXT`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
};

export const getTableColumnsIn = async (client: Client, name: string): Promise<Set<string>> => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info('${name}')`);
  return new Set(info.rows.map((r: any) => r.name as string));
};

export const ensureColsIn = async (client: Client, name: string, row: Record<string, any>): Promise<void> => {
  const existing = await getTableColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (!existing.has(k)) await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} TEXT`).catch(() => {});
  }
};

const tableLocksByClient = new WeakMap<Client, Map<string, Promise<any>>>();

export const ensureTableIn = async (client: Client, name: string, row: Record<string, any>): Promise<void> => {
  let locks = tableLocksByClient.get(client);
  if (!locks) { locks = new Map(); tableLocksByClient.set(client, locks); }
  const prior = locks.get(name) || Promise.resolve();
  const next = prior.then(async () => {
    if (!(await tableExistsIn(client, name))) await mkTblIn(client, name, row);
    else await ensureColsIn(client, name, row);
    const cols = await getTableColumnsIn(client, name).catch(() => new Set<string>());
    if (cols.has("id")) {
      await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(`uq_${name}_id`)} ON ${qid(name)} (${qid("id")})`).catch(() => {});
    }
  });
  locks.set(name, next.catch(() => {}));
  await next;
};

const toCell = (v: any): string | null =>
  v == null ? null : (typeof v === "object" ? JSON.stringify(v) : String(v));

export const dbInsertIn = async (client: Client, name: string, row: Record<string, any>, exec: Client = client): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys) assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const vals = keys.map(k => toCell(row[k]));
  await exec.execute({ sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph})`, args: vals });
};


export const ensureUniqueIndexIn = async (client: Client, table: string, cols: string[]): Promise<void> => {
  assertIdent(table, "table name");
  for (const c of cols) assertIdent(c, "column name");
  const name = `uq_${table}_${cols.join("_")}`;
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(name)} ON ${qid(table)} (${cols.map(qid).join(", ")})`).catch(() => {});
};

export const dbUpsertIn = async (client: Client, name: string, row: Record<string, any>, conflictCols: string[], resolution: "merge" | "ignore", exec: Client = client): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys) assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const vals = keys.map(k => toCell(row[k]));
  const sets = keys.filter(k => k !== "id" && !conflictCols.includes(k)).map(k => `${qid(k)}=excluded.${qid(k)}`);
  const action = resolution === "ignore" || !sets.length ? "DO NOTHING" : `DO UPDATE SET ${sets.join(", ")}`;
  await exec.execute({
    sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph}) ON CONFLICT (${conflictCols.map(qid).join(", ")}) ${action}`,
    args: vals,
  });
};

export const MAX_ROWS_FETCHED = 50_000;

export const getRowsIn = async (client: Client, name: string, where: string): Promise<any[]> => {
  if (!(await tableExistsIn(client, name))) return [];
  const r = await client.execute(`SELECT * FROM ${qid(name)} WHERE ${where} LIMIT ${MAX_ROWS_FETCHED}`);
  return r.rows.map((row: any) => ({ ...row }));
};

export const getAllRowsIn = async (client: Client, name: string): Promise<any[]> => {
  if (!(await tableExistsIn(client, name))) return [];
  const r = await client.execute(`SELECT * FROM ${qid(name)} LIMIT ${MAX_ROWS_FETCHED}`);
  return r.rows.map((row: any) => ({ ...row }));
};

export const dbUpdateIn = async (client: Client, name: string, data: Record<string, any>, where: string): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter(k => k !== "id");
  for (const k of keys) assertIdent(k, "column name");
  if (!keys.length) return;
  const sets = keys.map(k => `${qid(k)}=?`).join(", ");
  const vals = keys.map(k => toCell(data[k]));
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${where}`, args: vals });
};

export const dbUpdateByIdIn = async (client: Client, name: string, id: unknown, data: Record<string, any>, exec: Client = client): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter(k => k !== "id");
  for (const k of keys) assertIdent(k, "column name");
  if (!keys.length) return;
  const sets = keys.map(k => `${qid(k)}=?`).join(", ");
  const vals = keys.map(k => toCell(data[k]));
  await exec.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${qid("id")}=?`, args: [...vals, String(id)] });
};

export const selectRowsIn = async (client: Client, table: string, whereSql: string, args: unknown[]): Promise<any[]> => {
  assertIdent(table, "table name");
  if (!(await tableExistsIn(client, table))) return [];
  const r = await client.execute({ sql: `SELECT * FROM ${qid(table)} WHERE ${whereSql} LIMIT ${MAX_ROWS_FETCHED}`, args: args as any[] });
  return r.rows.map((row: any) => ({ ...row }));
};

export const dbUpdateArgsIn = async (client: Client, name: string, data: Record<string, any>, whereSql: string, args: unknown[]): Promise<void> => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter(k => k !== "id");
  for (const k of keys) assertIdent(k, "column name");
  if (!keys.length) return;
  const sets = keys.map(k => `${qid(k)}=?`).join(", ");
  const vals = keys.map(k => toCell(data[k]));
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${whereSql}`, args: [...vals, ...args] as any[] });
};

export const dbDeleteArgsIn = async (client: Client, name: string, whereSql: string, args: unknown[]): Promise<void> => {
  assertIdent(name, "table name");
  await client.execute({ sql: `DELETE FROM ${qid(name)} WHERE ${whereSql}`, args: args as any[] });
};

export const dbDeleteIn = async (client: Client, name: string, where: string): Promise<void> => {
  assertIdent(name, "table name");
  await client.execute(`DELETE FROM ${qid(name)} WHERE ${where}`);
};

export const tableNamesIn = async (client: Client): Promise<string[]> => {
  const r = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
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
  if (typeof v !== "string" || !v) return null;
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) && arr.every(n => typeof n === "number") ? arr : null;
  } catch { return null; }
};

export const vecSearch = async (client: Client, rows: any[], embedding: number[], limit: number): Promise<any[]> => {
  const candidates: Array<{ row: any; vec: number[] }> = [];
  for (const row of rows) {
    const rowVec = parseVector(row.vector);
    if (!rowVec || rowVec.length !== embedding.length || !embedding.length) continue;
    if (!embedding.every(Number.isFinite) || !rowVec.every(Number.isFinite)) continue;
    candidates.push({ row, vec: rowVec });
  }
  if (!candidates.length) return [];
  const r = await client.execute({
    sql: "SELECT key, vector_distance_cos(vector32(value), vector32(?)) as dist FROM json_each(?) ORDER BY dist LIMIT ?",
    args: [JSON.stringify(embedding), JSON.stringify(candidates.map(c => JSON.stringify(c.vec))), limit],
  });
  return r.rows.map((row: any) => ({ ...candidates[row.key as number].row, _distance: row.dist as number }));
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
});

export const makeSession = (token: string, refresh: string, exp: number, user: any) => ({
  access_token: token, refresh_token: refresh,
  token_type: "bearer", expires_in: 604800,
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
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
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

export const getUserFromRequestIn = async (client: Client, r: Request) => {
  const token = r.headers.get("Authorization")?.split(" ")[1];
  if (!token) return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s) return null;
  const users = await selectRowsIn(client, "_users", "id = ?", [s.uid]);
  return users[0] ? makeUser(users[0]) : null;
};

export const sweepExpiredIn = async (client: Client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
};

const cmpExprArgs = (col: string, s: string, v: string, args: unknown[]): string => {
  if ((s === ">" || s === ">=" || s === "<" || s === "<=") && v !== "" && Number.isFinite(Number(v))) {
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
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
};

export const toFilterArgs = (p: Record<string, string>, columns?: Set<string>): FilterArgs => {
  const checkCol = (col: string): void => {
    if (!validId(col)) throw new Error(`Invalid column in filter: ${col}`);
    if (columns && !columns.has(col)) throw new Error(`Unknown column in filter: ${col}`);
  };
  const skip = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey"]);
  const parts: string[] = [];
  const args: unknown[] = [];
  for (const [k, val] of Object.entries(p)) {
    if (skip.has(k)) continue;
    if (k.includes("\0") || val.includes("\0")) throw new Error("Invalid filter: null byte not allowed");
    if (k.startsWith("in.")) {
      const col = k.slice(3);
      checkCol(col);
      const vals = parseInList(val.replace(/^\(/, "").replace(/\)$/, ""));
      for (const v of vals) args.push(v);
      parts.push(`${qid(col)} IN (${vals.map(() => "?").join(",")})`); continue;
    }
    if (k === "or") {
      const rawClauses = val.startsWith("(") && val.endsWith(")") ? val.slice(1, -1) : val;
      const clauses = rawClauses.split(",");
      const orParts = clauses.map(clause => {
        const d1 = clause.indexOf("."), d2 = clause.indexOf(".", d1 + 1);
        if (d1 < 0 || d2 < 0) return null;
        const col = clause.slice(0, d1), op = clause.slice(d1 + 1, d2), v = clause.slice(d2 + 1);
        if (!validId(col)) return null;
        if (columns && !columns.has(col)) throw new Error(`Unknown column in filter: ${col}`);
        const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : op === "lte" ? "<=" : null;
        return s ? cmpExprArgs(col, s, v, args) : null;
      }).filter(Boolean);
      if (orParts.length !== clauses.length || !orParts.length) throw new Error("Invalid or filter");
      parts.push(`(${orParts.join(" OR ")})`); continue;
    }
    if (k.startsWith("not.")) {
      const rest = k.slice(4), dot = rest.indexOf(".");
      const col = dot >= 0 ? rest.slice(0, dot) : rest, op = dot >= 0 ? rest.slice(dot + 1) : "eq";
      checkCol(col);
      const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : op === "lte" ? "<=" : null;
      if (!s) throw new Error(`Invalid operator in filter: ${op}`);
      parts.push(`NOT (${cmpExprArgs(col, s, val, args)})`); continue;
    }
    const op = k.match(/^(eq|neq|gt|gte|lt|lte|like|ilike|is)\./)?.[1];
    if (!op) throw new Error(`Unsupported query parameter: ${k}`);
    const col = k.slice(op.length + 1);
    checkCol(col);
    if (op === "like") { args.push(val); parts.push(`${qid(col)} LIKE ?`); }
    else if (op === "ilike") { args.push(val); parts.push(`LOWER(${qid(col)}) LIKE LOWER(?)`); }
    else if (op === "is") {
      const upper = val.trim().toUpperCase();
      if (upper === "NULL") parts.push(`${qid(col)} IS NULL`);
      else if (upper === "TRUE") parts.push(`${qid(col)} IN ('true','1')`);
      else if (upper === "FALSE") parts.push(`${qid(col)} IN ('false','0')`);
      else throw new Error(`Invalid is filter value: ${val}`);
    } else {
      const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : "<=";
      parts.push(cmpExprArgs(col, s, val, args));
    }
  }
  return { sql: parts.join(" AND "), args };
};

export const toFilter = (p: Record<string, string>): string => {
  const { sql, args } = toFilterArgs(p);
  let i = 0;
  return sql.replace(/\?/g, () => {
    const a = args[i++];
    return typeof a === "number" ? String(a) : `'${esc(String(a))}'`;
  });
};

export const db: Client = openClient(DIR);

export const tableExists = (name: string) => tableExistsIn(db, name);
export const openTbl = (name: string) => openTblIn(db, name);
export const mkTbl = (name: string, row: Record<string, any>) => mkTblIn(db, name, row);
export const ensureCols = (name: string, row: Record<string, any>) => ensureColsIn(db, name, row);
export const ensureTable = (name: string, row: Record<string, any>) => ensureTableIn(db, name, row);
export const dbInsert = (name: string, row: Record<string, any>) => dbInsertIn(db, name, row);
export const getRows = (name: string, where: string) => getRowsIn(db, name, where);
export const getAllRows = (name: string) => getAllRowsIn(db, name);
export const dbUpdate = (name: string, data: Record<string, any>, where: string) => dbUpdateIn(db, name, data, where);
export const dbUpdateById = (name: string, id: unknown, data: Record<string, any>) => dbUpdateByIdIn(db, name, id, data);
export const dbUpdateArgs = (name: string, data: Record<string, any>, whereSql: string, args: unknown[]) => dbUpdateArgsIn(db, name, data, whereSql, args);
export const dbDeleteArgs = (name: string, whereSql: string, args: unknown[]) => dbDeleteArgsIn(db, name, whereSql, args);
export const findSessionByRefresh = (refresh: string) => findSessionByRefreshIn(db, refresh);
export const selectRows = (table: string, whereSql: string, args: unknown[]) => selectRowsIn(db, table, whereSql, args);
export const dbDelete = (name: string, where: string) => dbDeleteIn(db, name, where);
export const tableNames = () => tableNamesIn(db);
export const issueSession = (uid: string) => issueSessionIn(db, uid);
export const findSessionByToken = (token: string) => findSessionByTokenIn(db, token);
export const deleteSessionByToken = (token: string) => deleteSessionByTokenIn(db, token);
export const getUser = (r: Request) => getUserFromRequestIn(db, r);
