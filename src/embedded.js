// @bun
// src/embedded.ts
import { EventEmitter } from "events";
import { join as join2 } from "path";
import { pathToFileURL as pathToFileURL2 } from "url";

// src/hooks.ts
var smtpHost = process.env.BUSYBASE_SMTP_HOST;
var smtpPort = parseInt(process.env.BUSYBASE_SMTP_PORT || "587");
var smtpUser = process.env.BUSYBASE_SMTP_USER || "";
var smtpPass = process.env.BUSYBASE_SMTP_PASS || "";
var smtpFrom = process.env.BUSYBASE_SMTP_FROM || smtpUser;
var b64e = (s) => Buffer.from(s).toString("base64");
var cleanHeader = (v) => v.replace(/[\r\n]+/g, " ");
var dotStuff = (body) => body.replace(/^\./gm, "..");
var smtpSend = async (to, subject, html) => {
  if (!smtpHost)
    return false;
  const safeTo = cleanHeader(to), safeSubject = cleanHeader(subject), safeFrom = cleanHeader(smtpFrom);
  let buffer = "";
  let notify = null;
  let conn;
  const useTls = smtpPort === 465;
  const isTerminalReplyLine = (line) => !!line && /^\d{3} /.test(line);
  const isMultiLineReplyComplete = (buf) => {
    const lines = buf.split(`\r
`).filter(Boolean);
    return isTerminalReplyLine(lines[lines.length - 1]);
  };
  const handlers = {
    open() {},
    data(_s, d) {
      buffer += d.toString();
      if (isMultiLineReplyComplete(buffer))
        notify?.();
    },
    error(_s, e) {
      console.error("[SMTP]", e);
    },
    close() {}
  };
  conn = await Bun.connect({ hostname: smtpHost, port: smtpPort, tls: useTls, socket: handlers });
  const send = (l) => conn.write(l + `\r
`);
  const wait = (label) => new Promise((resolve, reject) => {
    buffer = "";
    const timer = setTimeout(() => reject(new Error(`SMTP ${label} timed out waiting for a complete reply: ${JSON.stringify(buffer)}`)), 15000);
    notify = () => {
      clearTimeout(timer);
      resolve(buffer.split(`\r
`).filter(Boolean));
    };
  });
  const expectOk = async (label) => {
    const lines = await wait(label);
    const code = parseInt(lines[lines.length - 1]?.slice(0, 3) || "0");
    if (code >= 400 || code === 0)
      throw new Error(`SMTP ${label} failed: ${lines.join(" ") || "no response"}`);
    return lines;
  };
  try {
    await expectOk("connect");
    send("EHLO busybase");
    const ehloLines = await expectOk("EHLO");
    if (!useTls && smtpUser) {
      const advertisesStartTls = ehloLines.some((l) => /STARTTLS/i.test(l));
      if (!advertisesStartTls || typeof conn.upgrade !== "function") {
        throw new Error("SMTP server does not offer STARTTLS; refusing to send credentials over plaintext (use port 465 implicit TLS)");
      }
      send("STARTTLS");
      await expectOk("STARTTLS");
      buffer = "";
      const upgraded = conn.upgrade({ tls: { servername: smtpHost }, socket: handlers });
      if (upgraded)
        conn = upgraded;
      send("EHLO busybase");
      await expectOk("EHLO after STARTTLS");
    }
    if (smtpUser) {
      send("AUTH LOGIN");
      await expectOk("AUTH LOGIN");
      send(b64e(smtpUser));
      await expectOk("AUTH username");
      send(b64e(smtpPass));
      await expectOk("AUTH password");
    }
    send(`MAIL FROM:<${safeFrom}>`);
    await expectOk("MAIL FROM");
    send(`RCPT TO:<${safeTo}>`);
    await expectOk("RCPT TO");
    send("DATA");
    await expectOk("DATA");
    send(`From: ${safeFrom}\r
To: ${safeTo}\r
Subject: ${safeSubject}\r
MIME-Version: 1.0\r
Content-Type: text/html; charset=utf-8\r
\r
${dotStuff(html)}\r
.`);
    await expectOk("message body");
    send("QUIT");
  } finally {
    try {
      conn.end();
    } catch {}
  }
  return true;
};
var hooksFile = process.env.BUSYBASE_HOOKS;
var userHooks = {};
if (hooksFile) {
  try {
    const mod = await (hooksFile.startsWith(".") ? import(Bun.resolveSync(hooksFile, process.cwd())) : import(hooksFile));
    userHooks = mod.default ?? mod.hooks ?? mod;
    console.log(`[BusyBase] Hooks loaded: ${hooksFile}`);
  } catch (e) {
    console.warn(`[BusyBase] Could not load hooks file: ${hooksFile}`, e);
  }
}
var hooks = userHooks;
var fireHookOn = async (h, name, ...args) => {
  const fn = h[name];
  if (!fn)
    return null;
  try {
    const r = await fn(...args);
    if (r === false)
      return "Access denied";
    if (r && typeof r === "object" && typeof r.error === "string")
      return r.error;
  } catch (e) {
    console.error(`[BusyBase] Hook "${String(name)}" threw:`, e);
    return e instanceof Error && e.message ? e.message : "Internal error";
  }
  return null;
};
var pipeHookOn = async (h, name, value, ...args) => {
  const fn = h[name];
  if (!fn)
    return value;
  try {
    const r = await fn(value, ...args);
    if (r === undefined || r === null)
      return value;
    if (typeof r === "object" && typeof r.error === "string") {
      console.error(`[BusyBase] Pipe hook "${String(name)}" returned an error, ignoring its result:`, r.error);
      return value;
    }
    return r;
  } catch (e) {
    console.error(`[BusyBase] Pipe hook "${String(name)}" threw, using unmodified value:`, e);
    return value;
  }
};
var fireHook = (name, ...args) => fireHookOn(hooks, name, ...args);
var pipeHook = (name, value, ...args) => pipeHookOn(hooks, name, value, ...args);
var sendEmailOn = async (h, to, subject, html, text = "") => {
  if (h.sendEmail) {
    await h.sendEmail({ to, subject, html, text });
    return;
  }
  try {
    const sent = await smtpSend(to, subject, html);
    if (!sent)
      console.log(`[BusyBase] No email transport configured. Would send to ${to}: ${subject}`);
  } catch (e) {
    console.error(`[BusyBase] Failed to send email to ${to}:`, e);
  }
};
var sendEmail = (to, subject, html, text = "") => sendEmailOn(hooks, to, subject, html, text);

// src/db.ts
import { createClient } from "@libsql/client";
import { mkdirSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
var DIR = process.env.BUSYBASE_DIR || "busybase_data";
var CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";
var cors = {
  "Access-Control-Allow-Origin": CORS_ORIGIN,
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer"
};
var json = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...cors, ...extra } });
var ok = (data, status = 200, extra = {}) => json({ data, error: null }, status, extra);
var err = (msg, code = 400, hint = "") => json({ data: null, error: { message: msg, hint, code } }, code);
var INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
var validId = (s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_");
var validIdent = (s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s);
var assertIdent = (s, label) => {
  if (!validIdent(s))
    throw new TypeError(`Invalid ${label}: ${s}`);
};
var qid = (s) => `"${s}"`;
var openClient = (dir) => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
};
var initAuthTablesFor = async (client) => {
  await client.execute(`CREATE TABLE IF NOT EXISTS _users (
    id TEXT, email TEXT, pw TEXT, pubkey TEXT, role TEXT,
    meta TEXT, app_meta TEXT, created TEXT, updated TEXT, last_sign_in TEXT
  )`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _sessions (token TEXT, refresh TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _nonces (nonce TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _reset_tokens (token TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON _users(email) WHERE email <> '' AND email IS NOT NULL`).catch(() => {});
};
var tableExistsIn = async (client, name) => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
};
var openTblIn = async (client, name) => await tableExistsIn(client, name) ? name : null;
var mkTblIn = async (client, name, row) => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row))
    assertIdent(k, "column name");
  const cols = Object.keys(row).map((k) => `${qid(k)} TEXT`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
};
var getTableColumnsIn = async (client, name) => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info('${name}')`);
  return new Set(info.rows.map((r) => r.name));
};
var ensureColsIn = async (client, name, row) => {
  const existing = await getTableColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (!existing.has(k))
      await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} TEXT`).catch(() => {});
  }
};
var tableLocksByClient = new WeakMap;
var ensureTableIn = async (client, name, row) => {
  let locks = tableLocksByClient.get(client);
  if (!locks) {
    locks = new Map;
    tableLocksByClient.set(client, locks);
  }
  const prior = locks.get(name) || Promise.resolve();
  const next = prior.then(async () => {
    if (!await tableExistsIn(client, name))
      await mkTblIn(client, name, row);
    else
      await ensureColsIn(client, name, row);
    const cols = await getTableColumnsIn(client, name).catch(() => new Set);
    if (cols.has("id")) {
      await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(`uq_${name}_id`)} ON ${qid(name)} (${qid("id")})`).catch(() => {});
    }
  });
  locks.set(name, next.catch(() => {}));
  await next;
};
var toCell = (v) => v == null ? null : typeof v === "object" ? JSON.stringify(v) : String(v);
var dbInsertIn = async (client, name, row, exec = client) => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const vals = keys.map((k) => toCell(row[k]));
  await exec.execute({ sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph})`, args: vals });
};
var ensureUniqueIndexIn = async (client, table, cols) => {
  assertIdent(table, "table name");
  for (const c of cols)
    assertIdent(c, "column name");
  const name = `uq_${table}_${cols.join("_")}`;
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(name)} ON ${qid(table)} (${cols.map(qid).join(", ")})`).catch(() => {});
};
var dbUpsertIn = async (client, name, row, conflictCols, resolution, exec = client) => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const vals = keys.map((k) => toCell(row[k]));
  const sets = keys.filter((k) => k !== "id" && !conflictCols.includes(k)).map((k) => `${qid(k)}=excluded.${qid(k)}`);
  const action = resolution === "ignore" || !sets.length ? "DO NOTHING" : `DO UPDATE SET ${sets.join(", ")}`;
  await exec.execute({
    sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph}) ON CONFLICT (${conflictCols.map(qid).join(", ")}) ${action}`,
    args: vals
  });
};
var MAX_ROWS_FETCHED = 50000;
var getAllRowsIn = async (client, name) => {
  if (!await tableExistsIn(client, name))
    return [];
  const r = await client.execute(`SELECT * FROM ${qid(name)} LIMIT ${MAX_ROWS_FETCHED}`);
  return r.rows.map((row) => ({ ...row }));
};
var dbUpdateByIdIn = async (client, name, id, data, exec = client) => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return;
  const sets = keys.map((k) => `${qid(k)}=?`).join(", ");
  const vals = keys.map((k) => toCell(data[k]));
  await exec.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${qid("id")}=?`, args: [...vals, String(id)] });
};
var selectRowsIn = async (client, table, whereSql, args) => {
  assertIdent(table, "table name");
  if (!await tableExistsIn(client, table))
    return [];
  const r = await client.execute({ sql: `SELECT * FROM ${qid(table)} WHERE ${whereSql} LIMIT ${MAX_ROWS_FETCHED}`, args });
  return r.rows.map((row) => ({ ...row }));
};
var dbUpdateArgsIn = async (client, name, data, whereSql, args) => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return;
  const sets = keys.map((k) => `${qid(k)}=?`).join(", ");
  const vals = keys.map((k) => toCell(data[k]));
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${whereSql}`, args: [...vals, ...args] });
};
var dbDeleteArgsIn = async (client, name, whereSql, args) => {
  assertIdent(name, "table name");
  await client.execute({ sql: `DELETE FROM ${qid(name)} WHERE ${whereSql}`, args });
};
var makeRateLimiter = (windowMs, max) => {
  const buckets = new Map;
  const fresh = (key) => {
    const now = Date.now();
    const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (hits.length)
      buckets.set(key, hits);
    else
      buckets.delete(key);
    return hits;
  };
  const check = (key) => fresh(key).length >= max;
  const record = (key) => {
    const hits = fresh(key);
    hits.push(Date.now());
    buckets.set(key, hits);
  };
  const limited = (key) => {
    record(key);
    return (buckets.get(key) || []).length > max;
  };
  const sweep = () => {
    const now = Date.now();
    for (const [k, hits] of buckets) {
      const fresh = hits.filter((t) => now - t < windowMs);
      if (fresh.length)
        buckets.set(k, fresh);
      else
        buckets.delete(k);
    }
  };
  return { limited, check, record, sweep };
};
var parseVector = (v) => {
  if (typeof v !== "string" || !v)
    return null;
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) && arr.every((n) => typeof n === "number") ? arr : null;
  } catch {
    return null;
  }
};
var vecSearch = async (client, rows, embedding, limit) => {
  const candidates = [];
  for (const row of rows) {
    const rowVec = parseVector(row.vector);
    if (!rowVec || rowVec.length !== embedding.length || !embedding.length)
      continue;
    if (!embedding.every(Number.isFinite) || !rowVec.every(Number.isFinite))
      continue;
    candidates.push({ row, vec: rowVec });
  }
  if (!candidates.length)
    return [];
  const r = await client.execute({
    sql: "SELECT key, vector_distance_cos(vector32(value), vector32(?)) as dist FROM json_each(?) ORDER BY dist LIMIT ?",
    args: [JSON.stringify(embedding), JSON.stringify(candidates.map((c) => JSON.stringify(c.vec))), limit]
  });
  return r.rows.map((row) => ({ ...candidates[row.key].row, _distance: row.dist }));
};
var parseJsonObj = (s) => {
  try {
    const v = JSON.parse(typeof s === "string" && s ? s : "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};
var makeUser = (u) => ({
  id: u.id,
  email: u.email || null,
  role: u.role || "authenticated",
  user_metadata: parseJsonObj(u.meta),
  app_metadata: parseJsonObj(u.app_meta),
  identities: [],
  aud: "authenticated",
  created_at: u.created,
  updated_at: u.updated || u.created,
  last_sign_in_at: u.last_sign_in || u.created,
  email_confirmed_at: u.email ? u.created : null
});
var makeSession = (token, refresh, exp, user) => ({
  access_token: token,
  refresh_token: refresh,
  token_type: "bearer",
  expires_in: 604800,
  expires_at: Math.floor(exp / 1000),
  user
});
var hashToken = async (token) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Buffer.from(digest).toString("hex");
};
var timingSafeEqual = (a, b) => {
  if (a.length !== b.length)
    return false;
  let diff = 0;
  for (let i = 0;i < a.length; i++)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
var issueSessionIn = async (client, uid) => {
  const token = crypto.randomUUID(), refresh = crypto.randomUUID();
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const tokenHash = await hashToken(token), refreshHash = await hashToken(refresh);
  await client.execute({ sql: "INSERT INTO _sessions (token, refresh, uid, exp) VALUES (?, ?, ?, ?)", args: [tokenHash, refreshHash, uid, exp] });
  return { token, refresh, exp };
};
var findSessionByTokenIn = async (client, token) => {
  const tokenHash = await hashToken(token);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE token=? AND exp>?", args: [tokenHash, Date.now()] });
  const s = sessions.rows[0];
  if (!s || !timingSafeEqual(String(s.token), tokenHash))
    return null;
  return s;
};
var findSessionByRefreshIn = async (client, refresh) => {
  const refreshHash = await hashToken(refresh);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE refresh=? AND exp>?", args: [refreshHash, Date.now()] });
  const s = sessions.rows[0];
  if (!s || !timingSafeEqual(String(s.refresh), refreshHash))
    return null;
  return s;
};
var deleteSessionByTokenIn = async (client, token) => {
  const tokenHash = await hashToken(token);
  await client.execute({ sql: "DELETE FROM _sessions WHERE token=?", args: [tokenHash] });
};
var getUserFromRequestIn = async (client, r) => {
  const token = r.headers.get("Authorization")?.split(" ")[1];
  if (!token)
    return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s)
    return null;
  const users = await selectRowsIn(client, "_users", "id = ?", [s.uid]);
  return users[0] ? makeUser(users[0]) : null;
};
var sweepExpiredIn = async (client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
};
var cmpExprArgs = (col, s, v, args) => {
  if ((s === ">" || s === ">=" || s === "<" || s === "<=") && v !== "" && Number.isFinite(Number(v))) {
    args.push(Number(v));
    return `CAST(${qid(col)} AS REAL) ${s} ?`;
  }
  args.push(v);
  return `${qid(col)} ${s} ?`;
};
var parseInList = (s) => {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0;i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"')
        quoted = false;
      else
        cur += ch;
    } else if (ch === '"')
      quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else
      cur += ch;
  }
  out.push(cur);
  return out;
};
var toFilterArgs = (p, columns) => {
  const checkCol = (col) => {
    if (!validId(col))
      throw new Error(`Invalid column in filter: ${col}`);
    if (columns && !columns.has(col))
      throw new Error(`Unknown column in filter: ${col}`);
  };
  const skip = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey"]);
  const parts = [];
  const args = [];
  for (const [k, val] of Object.entries(p)) {
    if (skip.has(k))
      continue;
    if (k.includes("\x00") || val.includes("\x00"))
      throw new Error("Invalid filter: null byte not allowed");
    if (k.startsWith("in.")) {
      const col = k.slice(3);
      checkCol(col);
      const vals = parseInList(val.replace(/^\(/, "").replace(/\)$/, ""));
      for (const v of vals)
        args.push(v);
      parts.push(`${qid(col)} IN (${vals.map(() => "?").join(",")})`);
      continue;
    }
    if (k === "or") {
      const rawClauses = val.startsWith("(") && val.endsWith(")") ? val.slice(1, -1) : val;
      const clauses = rawClauses.split(",");
      const orParts = clauses.map((clause) => {
        const d1 = clause.indexOf("."), d2 = clause.indexOf(".", d1 + 1);
        if (d1 < 0 || d2 < 0)
          return null;
        const col = clause.slice(0, d1), op = clause.slice(d1 + 1, d2), v = clause.slice(d2 + 1);
        if (!validId(col))
          return null;
        if (columns && !columns.has(col))
          throw new Error(`Unknown column in filter: ${col}`);
        const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : op === "lte" ? "<=" : null;
        return s ? cmpExprArgs(col, s, v, args) : null;
      }).filter(Boolean);
      if (orParts.length !== clauses.length || !orParts.length)
        throw new Error("Invalid or filter");
      parts.push(`(${orParts.join(" OR ")})`);
      continue;
    }
    if (k.startsWith("not.")) {
      const rest = k.slice(4), dot = rest.indexOf(".");
      const col = dot >= 0 ? rest.slice(0, dot) : rest, op = dot >= 0 ? rest.slice(dot + 1) : "eq";
      checkCol(col);
      const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : op === "lte" ? "<=" : null;
      if (!s)
        throw new Error(`Invalid operator in filter: ${op}`);
      parts.push(`NOT (${cmpExprArgs(col, s, val, args)})`);
      continue;
    }
    const op = k.match(/^(eq|neq|gt|gte|lt|lte|like|ilike|is)\./)?.[1];
    if (!op)
      throw new Error(`Unsupported query parameter: ${k}`);
    const col = k.slice(op.length + 1);
    checkCol(col);
    if (op === "like") {
      args.push(val);
      parts.push(`${qid(col)} LIKE ?`);
    } else if (op === "ilike") {
      args.push(val);
      parts.push(`LOWER(${qid(col)}) LIKE LOWER(?)`);
    } else if (op === "is") {
      const upper = val.trim().toUpperCase();
      if (upper === "NULL")
        parts.push(`${qid(col)} IS NULL`);
      else if (upper === "TRUE")
        parts.push(`${qid(col)} IN ('true','1')`);
      else if (upper === "FALSE")
        parts.push(`${qid(col)} IN ('false','0')`);
      else
        throw new Error(`Invalid is filter value: ${val}`);
    } else {
      const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : "<=";
      parts.push(cmpExprArgs(col, s, val, args));
    }
  }
  return { sql: parts.join(" AND "), args };
};
var db = openClient(DIR);

// src/auth.ts
var authAttemptsLimiter = makeRateLimiter(60000, 30);
var authFailureLimiter = makeRateLimiter(60000, 10);
var importPubKey = (b64) => crypto.subtle.importKey("raw", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { name: "Ed25519" }, false, ["verify"]);
var sweepExpired = async (client = db) => {
  authAttemptsLimiter.sweep();
  authFailureLimiter.sweep();
  await sweepExpiredIn(client);
};
var RATE_LIMITED_ACTIONS = new Set(["signup", "token", "recover", "keypair"]);
var dummyHash = null;
var verifyDummy = async (password) => {
  dummyHash ??= Bun.password.hash(crypto.randomUUID());
  await Bun.password.verify(password, await dummyHash).catch(() => false);
  return false;
};
var issueSessionWithHook = async (client, uid, user) => {
  const { token, refresh, exp } = await issueSessionIn(client, uid);
  const session = makeSession(token, refresh, exp, user);
  if (hooks.onIssueSession) {
    try {
      const extra = await hooks.onIssueSession(user);
      if (extra && typeof extra === "object") {
        for (const [k, v] of Object.entries(extra)) {
          if (!["access_token", "refresh_token", "token_type", "expires_in", "expires_at", "user"].includes(k))
            session[k] = v;
        }
      }
    } catch (e) {
      console.error('[BusyBase] Hook "onIssueSession" threw:', e);
    }
  }
  return session;
};
var handleAuth = async (client, action, req, B, ip = "unknown") => {
  if (ip !== null && action === "token" && authFailureLimiter.check(`${ip}:token`)) {
    return err("Too many requests, please try again later", 429);
  }
  if (ip !== null && action !== "token" && RATE_LIMITED_ACTIONS.has(action) && authAttemptsLimiter.limited(`${ip}:${action}`)) {
    return err("Too many requests, please try again later", 429);
  }
  if (action === "user" && (req.method === "PUT" || req.method === "PATCH") && B && Object.keys(B).length)
    action = "update";
  if (action === "keypair" && req.method === "GET") {
    const nonce = crypto.randomUUID();
    await dbInsertIn(client, "_nonces", { nonce, exp: Date.now() + 60000 });
    return ok({ nonce });
  }
  if (action === "keypair" && req.method === "POST") {
    const { pubkey, nonce, signature } = B;
    if (!pubkey || !nonce || !signature)
      return err("pubkey, nonce and signature required");
    const nonceRows = await selectRowsIn(client, "_nonces", "nonce = ?", [nonce]);
    const exp = nonceRows[0]?.exp;
    if (!exp || exp < Date.now())
      return err("Invalid or expired nonce", 401);
    const nonceUsed = await client.execute({ sql: "DELETE FROM _nonces WHERE nonce=?", args: [nonce] });
    if (Number(nonceUsed.rowsAffected) !== 1)
      return err("Invalid or expired nonce", 401);
    let valid = false;
    try {
      const key = await importPubKey(pubkey);
      const sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
      valid = await crypto.subtle.verify("Ed25519", key, sig, new TextEncoder().encode(nonce));
    } catch {
      return err("Invalid signature", 401);
    }
    if (!valid)
      return err("Signature verification failed", 401);
    const now = new Date().toISOString();
    let users = await selectRowsIn(client, "_users", "pubkey = ?", [pubkey]);
    let u = users[0];
    if (!u) {
      u = { id: crypto.randomUUID(), email: "", pw: "", pubkey, role: "authenticated", meta: "{}", app_meta: "{}", created: now, updated: now, last_sign_in: now };
      const hookErr = await fireHook("onSignup", makeUser(u));
      if (hookErr)
        return err(hookErr, 400);
      await dbInsertIn(client, "_users", u);
    } else {
      await dbUpdateByIdIn(client, "_users", u.id, { last_sign_in: now, updated: now });
      u = { ...u, last_sign_in: now, updated: now };
    }
    const user = makeUser(u);
    const signinErr = await fireHook("onSignin", user);
    if (signinErr)
      return err(signinErr, 400);
    const session = await issueSessionWithHook(client, u.id, user);
    return ok({ user, session });
  }
  if (action === "signup") {
    if (!B.email || !B.password)
      return err("Email & password required");
    const emailLower = B.email.toLowerCase();
    if ((await selectRowsIn(client, "_users", "email = ?", [emailLower])).length)
      return err("User already registered", 400, "Check if user already exists");
    const now = new Date().toISOString();
    const u = { id: crypto.randomUUID(), email: emailLower, pw: await Bun.password.hash(B.password), pubkey: "", role: "authenticated", meta: JSON.stringify(B.data || {}), app_meta: "{}", created: now, updated: now, last_sign_in: now };
    const signupHookErr = await fireHook("onSignup", makeUser(u));
    if (signupHookErr)
      return err(signupHookErr, 400);
    try {
      await dbInsertIn(client, "_users", u);
    } catch (e) {
      if (/UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e)))
        return err("User already registered", 400, "Check if user already exists");
      throw e;
    }
    return ok({ user: makeUser(u), session: null });
  }
  if (action === "token") {
    if (B.refresh_token) {
      const s = await findSessionByRefreshIn(client, String(B.refresh_token)).catch(() => null);
      const users = s ? await selectRowsIn(client, "_users", "id = ?", [s.uid]) : [];
      const u = users[0];
      if (!s || !u) {
        if (ip !== null)
          authFailureLimiter.record(`${ip}:token`);
        return err("Invalid refresh token", 400);
      }
      await client.execute({ sql: "DELETE FROM _sessions WHERE token=?", args: [s.token] });
      const user = makeUser(u);
      const session = await issueSessionWithHook(client, u.id, user);
      return ok({ user, session });
    }
    const emailLower = (B.email || "").toLowerCase();
    const users = await selectRowsIn(client, "_users", "email = ?", [emailLower]);
    const u = users[0];
    const pwOk = u?.pw ? await Bun.password.verify(B.password || "", u.pw).catch(() => false) : await verifyDummy(B.password || "");
    if (!u || !pwOk) {
      if (ip !== null)
        authFailureLimiter.record(`${ip}:token`);
      return err("Invalid login credentials", 400);
    }
    const now = new Date().toISOString();
    await dbUpdateByIdIn(client, "_users", u.id, { last_sign_in: now, updated: now });
    const user = makeUser({ ...u, last_sign_in: now, updated: now });
    const signinErr = await fireHook("onSignin", user);
    if (signinErr)
      return err(signinErr, 400);
    const session = await issueSessionWithHook(client, u.id, user);
    return ok({ user, session });
  }
  if (action === "user") {
    const user = await getUserFromRequestIn(client, req);
    if (!user)
      return err("Not authenticated", 401);
    return ok({ user });
  }
  if (action === "update") {
    const user = await getUserFromRequestIn(client, req);
    if (!user)
      return err("Not authenticated", 401);
    const existing = await selectRowsIn(client, "_users", "id = ?", [user.id]);
    const u = existing[0];
    if (!u)
      return err("User not found", 404);
    const now = new Date().toISOString();
    const newEmail = B.email ? B.email.toLowerCase() : u.email;
    if (B.email && newEmail !== u.email) {
      const taken = await selectRowsIn(client, "_users", "email = ?", [newEmail]);
      if (taken.length)
        return err("Email already in use", 400);
      const emailHookErr = await fireHook("onEmailChange", makeUser(u), newEmail);
      if (emailHookErr)
        return err(emailHookErr, 400);
    }
    const merged = { email: newEmail, pw: B.password ? await Bun.password.hash(B.password) : u.pw, meta: JSON.stringify({ ...JSON.parse(u.meta || "{}"), ...B.data || {} }), app_meta: u.app_meta, updated: now };
    await dbUpdateByIdIn(client, "_users", u.id, merged);
    const updatedUser = makeUser({ ...u, ...merged });
    await fireHook("onUserUpdate", updatedUser, B);
    return ok({ user: updatedUser });
  }
  if (action === "logout") {
    const token = req.headers.get("Authorization")?.split(" ")[1];
    const user = token ? await getUserFromRequestIn(client, req).catch(() => null) : null;
    if (token)
      await deleteSessionByTokenIn(client, token).catch(() => {});
    if (user)
      await fireHook("onSignout", user);
    return ok({});
  }
  if (action === "recover") {
    const email = (B.email || "").toLowerCase();
    if (!email)
      return err("Email required");
    const users = await selectRowsIn(client, "_users", "email = ?", [email]);
    if (users[0]) {
      const resetToken = crypto.randomUUID();
      await dbInsertIn(client, "_reset_tokens", { token: await hashToken(resetToken), uid: users[0].id, exp: Date.now() + 60 * 60000 });
      await fireHook("onPasswordReset", email, resetToken);
      if (!hooks.onPasswordReset) {
        const siteUrl = process.env.BUSYBASE_URL || `http://localhost:${process.env.BUSYBASE_PORT || 54321}`;
        await sendEmail(email, "Reset your password", `<p>Click <a href="${siteUrl}/auth/v1/verify?token=${resetToken}&type=recovery">here</a> to reset your password. This link expires in 1 hour.</p>`);
      }
    } else {
      await verifyDummy(crypto.randomUUID());
    }
    return ok({});
  }
  if (action === "verify") {
    const token = B.token ?? new URL(req.url).searchParams.get("token");
    const type = B.type ?? new URL(req.url).searchParams.get("type");
    const password = B.password;
    if (type === "recovery" && token) {
      const tokenHash = await hashToken(String(token));
      const entries = await selectRowsIn(client, "_reset_tokens", "token = ?", [tokenHash]);
      const entry = entries[0];
      if (!entry || entry.exp < Date.now())
        return err("Invalid or expired token", 401);
      if (!password)
        return err("New password required");
      await client.execute({ sql: "DELETE FROM _reset_tokens WHERE token=?", args: [tokenHash] });
      const users = await selectRowsIn(client, "_users", "id = ?", [entry.uid]);
      const u = users[0];
      if (!u)
        return err("User not found", 404);
      const now = new Date().toISOString();
      await dbUpdateByIdIn(client, "_users", u.id, { pw: await Bun.password.hash(password), updated: now });
      const user = makeUser({ ...u, updated: now });
      const session = await issueSessionWithHook(client, u.id, user);
      return ok({ user, session });
    }
    return err("Invalid verification type", 400);
  }
  return null;
};

// src/realtime.ts
var registry = new Map;
var unsub = (ws, table) => {
  ws.data.tables.delete(table);
  const subs = registry.get(table);
  if (!subs)
    return;
  subs.delete(ws);
  if (subs.size === 0)
    registry.delete(table);
};
var broadcastChange = (table, eventType, newRow, oldRow) => {
  const subs = registry.get(table);
  if (!subs?.size)
    return;
  const msg = JSON.stringify({ event: eventType, table, eventType, new: newRow ?? null, old: oldRow ?? null });
  for (const ws of subs) {
    try {
      ws.send(msg);
    } catch (e) {
      console.error(`[BusyBase] Realtime send failed for table "${table}":`, e);
      unsub(ws, table);
    }
  }
};

// src/rest.ts
var isPlainRow = (r) => !!r && typeof r === "object" && !Array.isArray(r);
var invalidFilter = (e) => err(e instanceof Error ? e.message : "Invalid filter", 400);
var pageParam = (v, label) => {
  if (v === undefined)
    return -1;
  if (!/^-?\d+$/.test(v) || parseInt(v, 10) < 0)
    return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
};
var restRateLimiter = makeRateLimiter(60000, 300);
var handleRest = async (client, table, req, P, B, broadcast = broadcastChange, ip = "unknown") => {
  if (!validId(table))
    return err("Invalid table name");
  const isMutating = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
  if (ip !== null && isMutating && restRateLimiter.limited(ip))
    return err("Too many requests, please try again later", 429);
  if (hooks.canAccess) {
    const reqUser = await getUserFromRequestIn(client, req).catch(() => null);
    const denied = await fireHook("canAccess", { user: reqUser, table, method: req.method });
    if (denied)
      return err(denied, 403);
  }
  const prefer = req.headers.get("Prefer") || "";
  const returnMinimal = prefer.includes("return=minimal");
  if (req.method === "GET") {
    const paramsHooked = await pipeHook("beforeSelect", P, table);
    const tableCols = await tableExistsIn(client, table) ? await getTableColumnsIn(client, table) : undefined;
    let filterArgs;
    try {
      filterArgs = toFilterArgs(paramsHooked, tableCols);
    } catch (e) {
      return invalidFilter(e);
    }
    let rows = filterArgs.sql ? await selectRowsIn(client, table, filterArgs.sql, filterArgs.args) : await getAllRowsIn(client, table);
    rows = await pipeHook("afterSelect", rows, table);
    let isVecSearch = false;
    if (paramsHooked.vec) {
      let embedding;
      try {
        embedding = JSON.parse(paramsHooked.vec);
      } catch {
        return err("Invalid vec: must be a JSON array of numbers");
      }
      if (!Array.isArray(embedding) || !embedding.every((n) => typeof n === "number"))
        return err("Invalid vec: must be a JSON array of numbers");
      isVecSearch = true;
      const vecLimit = pageParam(paramsHooked.limit, "limit");
      if (vecLimit instanceof Response)
        return vecLimit;
      rows = await vecSearch(client, rows, embedding, vecLimit < 0 ? 10 : vecLimit);
    }
    const knownCols = rows.length ? new Set(rows.flatMap((r) => Object.keys(r))) : tableCols ?? null;
    if (paramsHooked.select && paramsHooked.select !== "*") {
      const requested = paramsHooked.select.split(",");
      const invalidSyntax = requested.filter((c) => !validId(c) && c !== "_distance");
      if (invalidSyntax.length)
        return err(`Invalid column name in select: ${invalidSyntax.join(", ")}`);
      const unknown = knownCols ? requested.filter((c) => !knownCols.has(c) && c !== "_distance") : [];
      if (unknown.length)
        return err(`Unknown column in select: ${unknown.join(", ")}`);
      rows = rows.map((r) => Object.fromEntries(requested.map((c) => [c, r[c]])));
    }
    if (paramsHooked.order) {
      const keys = paramsHooked.order.split(",").map((k) => k.trim()).filter(Boolean);
      const parsed = [];
      for (const k of keys) {
        const [col, dir] = k.split(".");
        if (!validId(col) && col !== "_distance")
          return err(`Invalid column name in order: ${col}`);
        if (knownCols && !knownCols.has(col) && col !== "_distance")
          return err(`Unknown column in order: ${col}`);
        parsed.push([col, dir !== "desc"]);
      }
      const cmp = (x, y) => {
        if (x === y)
          return 0;
        if (x == null)
          return 1;
        if (y == null)
          return -1;
        const nx = Number(x), ny = Number(y);
        if (x !== "" && y !== "" && Number.isFinite(nx) && Number.isFinite(ny))
          return nx - ny;
        return x > y ? 1 : x < y ? -1 : 0;
      };
      rows.sort((a, b) => {
        for (const [col, asc] of parsed) {
          const d = cmp(a[col], b[col]);
          if (d)
            return asc ? d : -d;
        }
        return 0;
      });
    }
    const rawLimit = pageParam(paramsHooked.limit, "limit");
    if (rawLimit instanceof Response)
      return rawLimit;
    const rawOffset = pageParam(paramsHooked.offset, "offset");
    if (rawOffset instanceof Response)
      return rawOffset;
    const limit = isVecSearch ? rows.length : rawLimit < 0 ? 1000 : rawLimit;
    const offset = isVecSearch ? 0 : rawOffset < 0 ? 0 : rawOffset;
    const page = rows.slice(offset, offset + limit);
    const rangeEnd = page.length ? offset + page.length - 1 : 0;
    const extra = {};
    if (paramsHooked.count === "exact" || prefer.includes("count=exact")) {
      extra["Content-Range"] = page.length ? `${offset}-${rangeEnd}/${rows.length}` : `*`;
      return Response.json({ data: page, error: null, count: rows.length }, { status: 200, headers: { ...cors, ...extra } });
    }
    extra["Content-Range"] = page.length ? `${offset}-${rangeEnd}/*` : `*`;
    return ok(page, 200, extra);
  }
  if (req.method === "POST") {
    let rows = Array.isArray(B) ? B : [B];
    if (!rows.length || !rows.every(isPlainRow))
      return err("Empty body");
    if (rows.some((r) => !Object.keys(r).length))
      return err("Empty body");
    if (rows.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name");
    const preErr = await fireHook("beforeInsert", table, rows);
    if (preErr)
      return err(preErr, 400);
    rows = await pipeHook("afterInsert", rows.map((r) => ({ id: r.id ?? crypto.randomUUID(), ...r })), table);
    if (!Array.isArray(rows) || !rows.length || !rows.every(isPlainRow))
      return err("Invalid rows after afterInsert hook");
    if (rows.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name after afterInsert hook");
    for (const row of rows)
      await ensureTableIn(client, table, row);
    const onConflict = (P.on_conflict || "").split(",").map((s) => s.trim()).filter(Boolean);
    const resolution = prefer.includes("resolution=ignore-duplicates") ? "ignore" : prefer.includes("resolution=merge-duplicates") ? "merge" : null;
    if (onConflict.length) {
      const bad = onConflict.filter((c) => !validIdent(c));
      if (bad.length)
        return err(`Invalid on_conflict column: ${bad.join(", ")}`);
      const missing = [...new Set(rows.flatMap((r) => onConflict.filter((c) => !(c in r))))];
      if (missing.length)
        return err(`on_conflict column missing from row: ${missing.join(", ")}`);
      await ensureUniqueIndexIn(client, table, onConflict);
    }
    const writeRow = async (row, exec) => resolution && onConflict.length ? dbUpsertIn(client, table, row, onConflict, resolution, exec) : dbInsertIn(client, table, row, exec);
    try {
      const tx = await client.transaction("write").catch(() => null);
      if (tx) {
        try {
          for (const row of rows)
            await writeRow(row, tx);
          await tx.commit();
        } catch (e) {
          await tx.rollback().catch(() => {});
          throw e;
        }
      } else {
        for (const row of rows)
          await writeRow(row);
      }
    } catch (e) {
      if (/UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e)))
        return err("Duplicate key value violates unique constraint", 409);
      throw e;
    }
    for (const row of rows)
      broadcast(table, "INSERT", row, null);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(rows, 201);
  }
  if (req.method === "PUT" || req.method === "PATCH") {
    let filterArgs;
    try {
      filterArgs = toFilterArgs(P);
    } catch (e) {
      return invalidFilter(e);
    }
    if (!filterArgs.sql)
      return err("No filter provided");
    if (!await openTblIn(client, table))
      return err("Table not found", 404);
    const knownCols = await getTableColumnsIn(client, table);
    try {
      filterArgs = toFilterArgs(P, knownCols);
    } catch (e) {
      return invalidFilter(e);
    }
    if (Array.isArray(B) || !isPlainRow(B))
      return err("Array body not supported for PUT/PATCH; update rows individually or by id");
    const data = B;
    if (Object.keys(data).some((k) => !validId(k)))
      return err("Invalid column name");
    const unknownCols = Object.keys(data).filter((k) => k !== "id" && !knownCols.has(k));
    if (unknownCols.length)
      return err(`Unknown column in update: ${unknownCols.join(", ")}`);
    let existing = await selectRowsIn(client, table, filterArgs.sql, filterArgs.args);
    if (!existing.length)
      return ok([]);
    const preErr = await fireHook("beforeUpdate", table, existing, data);
    if (preErr)
      return err(preErr, 400);
    let updated = existing.map((r) => ({ ...r, ...data }));
    updated = await pipeHook("afterUpdate", updated, table);
    if (!Array.isArray(updated) || updated.length !== existing.length || !updated.every(isPlainRow))
      return err("Invalid rows after afterUpdate hook");
    if (updated.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name after afterUpdate hook");
    for (const r of updated)
      await ensureColsIn(client, table, r);
    if (existing.every((r) => r.id != null)) {
      const tx = await client.transaction("write").catch(() => null);
      try {
        for (let i = 0;i < updated.length; i++)
          await dbUpdateByIdIn(client, table, existing[i].id, updated[i], tx ?? client);
        if (tx)
          await tx.commit();
      } catch (e) {
        if (tx)
          await tx.rollback().catch(() => {});
        throw e;
      }
    } else {
      await dbUpdateArgsIn(client, table, data, filterArgs.sql, filterArgs.args);
    }
    for (let i = 0;i < updated.length; i++)
      broadcast(table, "UPDATE", updated[i], existing[i]);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(updated);
  }
  if (req.method === "DELETE") {
    let filterArgs;
    try {
      filterArgs = toFilterArgs(P);
    } catch (e) {
      return invalidFilter(e);
    }
    if (!filterArgs.sql)
      return err("No filter provided");
    if (!await openTblIn(client, table))
      return err("Table not found", 404);
    try {
      filterArgs = toFilterArgs(P, await getTableColumnsIn(client, table));
    } catch (e) {
      return invalidFilter(e);
    }
    const toDelete = await selectRowsIn(client, table, filterArgs.sql, filterArgs.args);
    const preErr = await fireHook("beforeDelete", table, toDelete);
    if (preErr)
      return err(preErr, 400);
    await dbDeleteArgsIn(client, table, filterArgs.sql, filterArgs.args);
    await fireHook("afterDelete", table, toDelete);
    for (const row of toDelete)
      broadcast(table, "DELETE", null, row);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    if (prefer.includes("return=representation"))
      return ok(toDelete);
    return ok([]);
  }
  return err("Method not allowed", 405);
};

// src/embedded.ts
var backendFactories = new Map;
var registerBackend = (name, factory) => {
  backendFactories.set(name, factory);
};
var plugkitFactory = null;
var openBackendClient = async (config) => {
  const url = config.url || pathToFileURL2(join2(config.dir, "db.sqlite")).href;
  const name = config.backend || "libsql";
  const factory = backendFactories.get(name);
  if (factory)
    return factory({ url, dir: config.dir });
  if (name === "plugkit") {
    plugkitFactory ??= (async () => {
      const mod = await import("libsql-plugkit-client");
      const createClient = mod.createClient ?? mod.default?.createClient ?? mod.default;
      if (typeof createClient !== "function")
        throw new Error("libsql-plugkit-client does not export createClient");
      return (cfg) => createClient({ url: cfg.url });
    })();
    const resolved = await plugkitFactory.catch((e) => {
      plugkitFactory = null;
      throw e;
    });
    return resolved({ url, dir: config.dir });
  }
  if (name !== "libsql")
    throw new Error(`Unknown embedded backend: ${name}`);
  return openClient(config.dir);
};
var createEmbedded = async (config = {}) => {
  const dir = config.dir || "busybase_data";
  for (const k of Object.keys(hooks))
    delete hooks[k];
  if (config.hooks)
    Object.assign(hooks, config.hooks);
  const db = await openBackendClient({ ...config, dir });
  await initAuthTablesFor(db);
  const bus = new EventEmitter;
  bus.setMaxListeners(0);
  const broadcast = (table, eventType, newRow, oldRow) => {
    const p = { event: eventType, table, eventType, new: newRow ?? null, old: oldRow ?? null };
    bus.emit(`table:${table}`, p);
    bus.emit("*", p);
  };
  const sweepTimer = setInterval(() => {
    sweepExpired(db);
  }, 300000);
  sweepTimer.unref();
  const authCall = (action, req, B) => handleAuth(db, action, req, B, null);
  let currentToken = null, currentSession = null;
  const authListeners = [];
  const emitAuth = (e, s) => authListeners.forEach((cb) => cb(e, s));
  const NO_BODY_METHODS = new Set(["GET", "HEAD"]);
  const authedRequest = (method, body, headers = {}) => new Request("embedded://local/", {
    method,
    headers: { ...currentToken ? { Authorization: `Bearer ${currentToken}` } : {}, ...headers },
    body: body !== undefined && !NO_BODY_METHODS.has(method) ? JSON.stringify(body) : undefined
  });
  const unwrap = async (res) => res.json();
  const Q = (table, method, body) => {
    const q = { filters: [], order: "", limit: -1, offset: -1, select: "*", count: "", vec: "" };
    let _single = false, _maybe = false;
    const resolve = async () => {
      const P = {};
      for (const f of q.filters) {
        if (f.startsWith("or=")) {
          P.or = f.slice(3);
          continue;
        }
        const eq = f.indexOf("=");
        if (eq < 0)
          continue;
        P[f.slice(0, eq)] = f.slice(eq + 1);
      }
      if (q.select)
        P.select = q.select;
      if (q.order)
        P.order = q.order;
      if (q.limit >= 0)
        P.limit = String(q.limit);
      if (q.offset >= 0)
        P.offset = String(q.offset);
      if (q.count)
        P.count = q.count;
      if (q.vec)
        P.vec = q.vec;
      const req = authedRequest(method || "GET", method === "PATCH" || method === "PUT" ? body : undefined);
      const res = await handleRest(db, table, req, P, method === "PATCH" || method === "PUT" ? body : {}, broadcast, null);
      const json = await unwrap(res);
      if (json.error)
        return json;
      const data = json.data;
      if (_single) {
        if (!Array.isArray(data) || data.length !== 1)
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: data[0], error: null };
      }
      if (_maybe) {
        if (Array.isArray(data) && data.length > 1)
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: Array.isArray(data) ? data[0] ?? null : data, error: null };
      }
      return { data, error: null, ...json.count !== undefined ? { count: json.count } : {} };
    };
    const b = {
      select: (c = "*") => (q.select = c, b),
      eq: (c, v) => (q.filters.push(`eq.${c}=${v}`), b),
      neq: (c, v) => (q.filters.push(`neq.${c}=${v}`), b),
      gt: (c, v) => (q.filters.push(`gt.${c}=${v}`), b),
      gte: (c, v) => (q.filters.push(`gte.${c}=${v}`), b),
      lt: (c, v) => (q.filters.push(`lt.${c}=${v}`), b),
      lte: (c, v) => (q.filters.push(`lte.${c}=${v}`), b),
      like: (c, v) => (q.filters.push(`like.${c}=${v}`), b),
      ilike: (c, v) => (q.filters.push(`ilike.${c}=${v}`), b),
      is: (c, v) => (q.filters.push(`is.${c}=${v}`), b),
      in: (c, vs) => (q.filters.push(`in.${c}=${vs.map((v) => {
        const s = String(v);
        return /[",()]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(",")}`), b),
      not: (c, op, v) => (q.filters.push(`not.${c}.${op}=${v}`), b),
      or: (cl) => (q.filters.push(`or=${cl}`), b),
      filter: (c, op, v) => (q.filters.push(`${op}.${c}=${v}`), b),
      order: (c, { ascending = true } = {}) => (q.order = `${c}.${ascending ? "asc" : "desc"}`, b),
      limit: (n) => (q.limit = n, b),
      offset: (n) => (q.offset = n, b),
      range: (from, to) => (q.offset = from, q.limit = to - from + 1, b),
      count: (t = "exact") => (q.count = t, b),
      vec: (embedding, limit = 10) => (q.vec = JSON.stringify(embedding), q.limit = limit, b),
      single: () => (_single = true, b),
      maybeSingle: () => (_maybe = true, b),
      then: (res, rej) => resolve().then(res, rej)
    };
    return b;
  };
  const from = (table) => ({
    select: (cols = "*") => Q(table).select(cols),
    insert: async (data) => {
      const req = authedRequest("POST", data);
      const res = await handleRest(db, table, req, {}, data, broadcast, null);
      return unwrap(res);
    },
    upsert: async (data, opts = {}) => {
      const rows = Array.isArray(data) ? data : [data];
      const prefer = opts.ignoreDuplicates ? "resolution=ignore-duplicates" : "resolution=merge-duplicates";
      const req = authedRequest("POST", rows, { Prefer: prefer });
      const res = await handleRest(db, table, req, { on_conflict: opts.onConflict ?? "id" }, rows, broadcast, null);
      return unwrap(res);
    },
    update: (data) => Q(table, "PATCH", data),
    delete: () => Q(table, "DELETE", null)
  });
  const b64 = (buf) => Buffer.from(buf).toString("base64");
  const unb64 = (s) => Uint8Array.from(Buffer.from(s, "base64"));
  const genKeypair = async () => {
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const [pub, priv] = await Promise.all([
      crypto.subtle.exportKey("raw", kp.publicKey),
      crypto.subtle.exportKey("pkcs8", kp.privateKey)
    ]);
    return { pubkey: b64(pub), privkey: b64(priv) };
  };
  const signNonce = async (privkeyB64, nonce) => {
    const key = await crypto.subtle.importKey("pkcs8", unb64(privkeyB64), { name: "Ed25519" }, false, ["sign"]);
    return b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(nonce)));
  };
  let heldPrivkey = null, heldPubkey = null;
  const keypair = {
    generate: genKeypair,
    signIn: async (privkeyB64, pubkeyB64) => {
      let privkey = privkeyB64 ?? heldPrivkey;
      let pubkey = pubkeyB64 ?? heldPubkey;
      if (privkeyB64 && !pubkeyB64 && heldPrivkey && heldPrivkey !== privkeyB64) {
        return { data: null, error: { message: "Pubkey missing for a different private key -- call keypair.restore(privkey, pubkey)" } };
      }
      if (!privkey) {
        const kp = await genKeypair();
        privkey = kp.privkey;
        pubkey = kp.pubkey;
      } else if (!pubkey) {
        return { data: null, error: { message: "Pubkey missing -- call keypair.signIn(privkey, pubkey) or keypair.restore(privkey, pubkey)" } };
      }
      heldPrivkey = privkey;
      heldPubkey = pubkey;
      const nonceReq = authedRequest("GET");
      const nonceRes = await authCall("keypair", nonceReq, {});
      const { data: nonceData, error: nonceError } = await unwrap(nonceRes);
      if (nonceError)
        return { data: null, error: nonceError };
      let signature;
      try {
        signature = await signNonce(privkey, nonceData.nonce);
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
      }
      const req = authedRequest("POST", { pubkey, nonce: nonceData.nonce, signature });
      const res = await authCall("keypair", req, { pubkey, nonce: nonceData.nonce, signature });
      const json = await unwrap(res);
      if (json.data?.session) {
        currentToken = json.data.session.access_token;
        currentSession = json.data.session;
        emitAuth("SIGNED_IN", currentSession);
      }
      return json;
    },
    restore: async (privkey, pubkey) => {
      heldPrivkey = privkey;
      heldPubkey = pubkey;
      return keypair.signIn(privkey, pubkey);
    },
    export: () => ({ privkey: heldPrivkey, pubkey: heldPubkey }),
    forget: () => {
      heldPrivkey = null;
      heldPubkey = null;
    }
  };
  const auth = {
    signUp: async ({ email, password, options }) => {
      const req = authedRequest("POST", { email, password, data: options?.data });
      const res = await authCall("signup", req, { email, password, data: options?.data });
      return unwrap(res);
    },
    signInWithPassword: async ({ email, password }) => {
      const req = authedRequest("POST", { email, password });
      const res = await authCall("token", req, { email, password });
      const json = await unwrap(res);
      if (json.data?.session) {
        currentToken = json.data.session.access_token;
        currentSession = json.data.session;
        emitAuth("SIGNED_IN", currentSession);
      }
      return json;
    },
    signIn: async () => keypair.signIn(),
    signOut: async () => {
      const req = authedRequest("POST");
      const res = await authCall("logout", req, {});
      currentToken = null;
      currentSession = null;
      emitAuth("SIGNED_OUT", null);
      return unwrap(res);
    },
    getUser: async () => {
      const req = authedRequest("GET");
      const res = await authCall("user", req, {});
      return unwrap(res);
    },
    getSession: () => Promise.resolve({ data: { session: currentSession }, error: null }),
    refreshSession: async (refreshToken) => {
      const rt = refreshToken ?? currentSession?.refresh_token;
      if (!rt)
        return { data: null, error: { message: "No refresh token available" } };
      const req = authedRequest("POST", { refresh_token: rt });
      const res = await authCall("token", req, { refresh_token: rt });
      const json = await unwrap(res);
      if (json.data?.session) {
        currentToken = json.data.session.access_token;
        currentSession = json.data.session;
        emitAuth("TOKEN_REFRESHED", currentSession);
      }
      return json;
    },
    updateUser: async (attrs) => {
      const req = authedRequest("PATCH", attrs);
      const res = await authCall("update", req, attrs);
      const json = await unwrap(res);
      if (json.data?.user) {
        if (currentSession)
          currentSession = { ...currentSession, user: json.data.user };
        emitAuth("USER_UPDATED", currentSession);
      }
      return json;
    },
    setSession: (s) => {
      currentToken = s.access_token;
      currentSession = s;
      return Promise.resolve({ data: { session: s }, error: null });
    },
    resetPasswordForEmail: async (email) => {
      const req = authedRequest("POST", { email });
      const res = await authCall("recover", req, { email });
      return unwrap(res);
    },
    onAuthStateChange: (cb) => {
      authListeners.push(cb);
      cb("INITIAL_SESSION", currentSession);
      return { data: { subscription: { unsubscribe: () => {
        const i = authListeners.indexOf(cb);
        if (i > -1)
          authListeners.splice(i, 1);
      } } } };
    },
    keypair
  };
  const channels = new Map;
  const channel = (name) => {
    const handlers = [];
    const ch = {
      on: (type, opts, cb) => {
        const listener = (p) => {
          if (opts.event === "*" || opts.event === p.eventType)
            cb(p);
        };
        handlers.push({ ...opts, cb, listener });
        return ch;
      },
      subscribe: (statusCb) => {
        for (const h of handlers)
          bus.on(`table:${h.table}`, h.listener);
        statusCb?.("SUBSCRIBED");
        channels.set(name, ch);
        return ch;
      },
      unsubscribe: () => {
        for (const h of handlers)
          bus.off(`table:${h.table}`, h.listener);
        channels.delete(name);
      }
    };
    return ch;
  };
  const close = async () => {
    for (const ch of [...channels.values()])
      ch.unsubscribe();
    clearInterval(sweepTimer);
    try {
      db.close?.();
    } catch {}
  };
  return { from, auth, channel, removeAllChannels: () => {
    for (const ch of channels.values())
      ch.unsubscribe();
  }, close, _bus: bus };
};
export {
  createEmbedded,
  registerBackend
};
