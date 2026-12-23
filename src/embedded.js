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
var hooksLoadError = null;
if (hooksFile) {
  try {
    const mod = await (hooksFile.startsWith(".") ? import(Bun.resolveSync(hooksFile, process.cwd())) : import(hooksFile));
    userHooks = mod.default ?? mod.hooks ?? mod;
    console.log(`[BusyBase] Hooks loaded: ${hooksFile}`);
  } catch (e) {
    hooksLoadError = e;
    console.error(`[BusyBase] Could not load hooks file: ${hooksFile}
  ${e instanceof Error ? e.message : String(e)}`);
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
  "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer,Range,Range-Unit,X-Client-Info,Accept-Profile,Content-Profile",
  "Access-Control-Expose-Headers": "Content-Range,Content-Location,Preference-Applied",
  "Access-Control-Max-Age": "86400",
  ...CORS_ORIGIN === "*" ? {} : { Vary: "Origin" }
};
var json = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...cors, ...extra } });
var ok = (data, status = 200, extra = {}) => json({ data, error: null }, status, extra);
var err = (msg, code = 400, hint = "") => json({ data: null, error: { message: msg, hint, code } }, code);
var INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
var IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var validIdent = (s) => typeof s === "string" && IDENT.test(s);
var validId = (s) => validIdent(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_");
var assertIdent = (s, label) => {
  if (!validIdent(s))
    throw new TypeError(`Invalid ${label}: ${s}`);
};
var qid = (s) => `"${s}"`;
var isUniqueViolation = (e) => /UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e));
var openClient = (dir) => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
};
var initAuthTablesFor = async (client) => {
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
    `CREATE INDEX IF NOT EXISTS ix_reset_tokens_token ON _reset_tokens(token)`
  ];
  for (const sql of indexes)
    await client.execute(sql).catch(() => {});
};
var tableExistsIn = async (client, name) => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
};
var openTblIn = async (client, name) => await tableExistsIn(client, name) ? name : null;
var getColumnsIn = async (client, name) => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info(${qid(name)})`);
  return new Map(info.rows.map((r) => [String(r.name), String(r.type ?? "").toUpperCase()]));
};
var inferColumnType = (v) => {
  if (typeof v === "boolean")
    return "BOOLEAN";
  if (typeof v === "number")
    return Number.isInteger(v) ? "INTEGER" : "REAL";
  if (typeof v === "bigint")
    return "INTEGER";
  if (v !== null && typeof v === "object")
    return "JSON";
  return "TEXT";
};
var affinityOf = (decl) => {
  const d = decl.toUpperCase();
  if (d.includes("INT"))
    return "INTEGER";
  if (/CHAR|CLOB|TEXT/.test(d))
    return "TEXT";
  if (d === "" || d.includes("BLOB"))
    return "BLOB";
  if (/REAL|FLOA|DOUB/.test(d))
    return "REAL";
  return "NUMERIC";
};
var isNumericColumn = (decl) => {
  if (decl === undefined)
    return false;
  const a = affinityOf(decl);
  return decl !== "JSON" && (a === "INTEGER" || a === "REAL" || a === "NUMERIC");
};
var encodeValue = (v, decl = "TEXT") => {
  if (v === undefined || v === null)
    return null;
  if (decl === "JSON")
    return JSON.stringify(v);
  if (decl === "BOOLEAN" && typeof v === "string") {
    const lower = v.toLowerCase();
    if (lower === "true")
      return 1;
    if (lower === "false")
      return 0;
  }
  if (typeof v === "object")
    return v instanceof Uint8Array || v instanceof ArrayBuffer ? v : JSON.stringify(v);
  if (affinityOf(decl) === "TEXT")
    return String(v);
  if (typeof v === "boolean")
    return v ? 1 : 0;
  return v;
};
var decodeValue = (v, decl) => {
  if (v === null || v === undefined)
    return null;
  if (decl === "BOOLEAN") {
    if (v === 1 || v === 1n || v === "1" || v === "true")
      return true;
    if (v === 0 || v === 0n || v === "0" || v === "false")
      return false;
    return v;
  }
  if (decl === "JSON" && typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
};
var decodeRow = (row, cols) => {
  const out = {};
  for (const k of Object.keys(row))
    out[k] = decodeValue(row[k], cols.get(k));
  return out;
};
var decodeResult = (r, cols) => r.rows.map((row) => decodeRow(row, cols));
var sampleRow = (rows) => {
  const sample = {};
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (!(k in sample) || sample[k] == null && v != null)
        sample[k] = v;
    }
  }
  return sample;
};
var mkTblIn = async (client, name, row) => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row))
    assertIdent(k, "column name");
  const cols = Object.keys(row).map((k) => `${qid(k)} ${inferColumnType(row[k])}`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
};
var ensureColsIn = async (client, name, row) => {
  const existing = await getColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (existing.has(k))
      continue;
    assertIdent(k, "column name");
    await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} ${inferColumnType(row[k])}`).catch(() => {});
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
    const cols = await getColumnsIn(client, name);
    if (cols.has("id")) {
      await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(`uq_${name}_id`)} ON ${qid(name)} (${qid("id")})`).catch(() => {});
    }
    return cols;
  });
  locks.set(name, next.catch(() => {}));
  return next;
};
var ensureUniqueIndexIn = async (client, table, cols) => {
  assertIdent(table, "table name");
  for (const c of cols)
    assertIdent(c, "column name");
  const name = `uq_${table}_${cols.join("_")}`;
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(name)} ON ${qid(table)} (${cols.map(qid).join(", ")})`).catch(() => {});
};
var runAll = async (client, stmts) => {
  if (!stmts.length)
    return [];
  if (stmts.length === 1)
    return [await client.execute(stmts[0])];
  return client.batch(stmts, "write");
};
var insertStmt = (name, row, cols, conflict) => {
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const args = keys.map((k) => encodeValue(row[k], cols.get(k)));
  let sql = `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph})`;
  if (conflict) {
    const sets = keys.filter((k) => k !== "id" && !conflict.cols.includes(k)).map((k) => `${qid(k)}=excluded.${qid(k)}`);
    const action = conflict.resolution === "ignore" || !sets.length ? "DO NOTHING" : `DO UPDATE SET ${sets.join(", ")}`;
    sql += ` ON CONFLICT (${conflict.cols.map(qid).join(", ")}) ${action}`;
  }
  return { sql: sql + " RETURNING *", args };
};
var insertRowsIn = async (client, name, rows, cols, conflict) => {
  assertIdent(name, "table name");
  const results = await runAll(client, rows.map((row) => insertStmt(name, row, cols, conflict)));
  return results.flatMap((r) => decodeResult(r, cols));
};
var dbInsertIn = async (client, name, row) => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  await client.execute({
    sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    args: keys.map((k) => encodeValue(row[k]))
  });
};
var setClause = (data, cols) => {
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return null;
  return { sql: keys.map((k) => `${qid(k)}=?`).join(", "), args: keys.map((k) => encodeValue(data[k], cols.get(k))) };
};
var dbUpdateByIdIn = async (client, name, id, data) => {
  assertIdent(name, "table name");
  const set = setClause(data, new Map);
  if (!set)
    return;
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=?`, args: [...set.args, id] });
};
var updateRowsByIdIn = async (client, name, changes, cols) => {
  assertIdent(name, "table name");
  const stmts = [];
  for (const { id, data } of changes) {
    const set = setClause(data, cols);
    stmts.push(set ? { sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=? RETURNING *`, args: [...set.args, id] } : { sql: `SELECT * FROM ${qid(name)} WHERE ${qid("id")}=?`, args: [id] });
  }
  return (await runAll(client, stmts)).flatMap((r) => decodeResult(r, cols));
};
var updateWhereIn = async (client, name, data, whereSql, args, cols) => {
  assertIdent(name, "table name");
  const set = setClause(data, cols);
  if (!set)
    return selectRowsIn(client, name, whereSql, args, cols);
  const r = await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${whereSql} RETURNING *`, args: [...set.args, ...args] });
  return decodeResult(r, cols);
};
var deleteWhereIn = async (client, name, whereSql, args, cols, ids) => {
  assertIdent(name, "table name");
  const idClause = ids ? ` AND ${qid("id")} IN (SELECT value FROM json_each(?))` : "";
  const r = await client.execute({
    sql: `DELETE FROM ${qid(name)} WHERE (${whereSql})${idClause} RETURNING *`,
    args: [...args, ...ids ? [JSON.stringify(ids)] : []]
  });
  return decodeResult(r, cols);
};
var selectRowsIn = async (client, table, whereSql, args, cols, opts = {}) => {
  assertIdent(table, "table name");
  if (!cols && !await tableExistsIn(client, table))
    return [];
  const c = cols ?? await getColumnsIn(client, table);
  let sql = `SELECT * FROM ${qid(table)} WHERE ${whereSql || "1"}`;
  const all = [...args];
  if (opts.orderSql)
    sql += ` ORDER BY ${opts.orderSql}`;
  if (opts.limit !== undefined || opts.offset !== undefined) {
    sql += " LIMIT ? OFFSET ?";
    all.push(opts.limit ?? -1, opts.offset ?? 0);
  }
  return decodeResult(await client.execute({ sql, args: all }), c);
};
var countRowsIn = async (client, table, whereSql, args) => {
  assertIdent(table, "table name");
  const r = await client.execute({ sql: `SELECT COUNT(*) AS n FROM ${qid(table)} WHERE ${whereSql || "1"}`, args });
  return Number(r.rows[0]?.n ?? 0);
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
var vecSearchIn = async (client, table, whereSql, args, cols, embedding, limit, outerOrderSql) => {
  assertIdent(table, "table name");
  if (!cols.has("vector") || !embedding.length || !embedding.every(Number.isFinite))
    return [];
  const v = qid("vector");
  const vectorOk = `CASE WHEN json_valid(${v}) THEN json_type(${v}) = 'array' AND json_array_length(${v}) = ? AND NOT EXISTS (SELECT 1 FROM json_each(${v}) WHERE type NOT IN ('integer','real')) ELSE 0 END`;
  const inner = `SELECT *, CASE WHEN ${vectorOk} THEN vector_distance_cos(vector32(${v}), vector32(?)) END AS _distance FROM ${qid(table)} WHERE ${whereSql || "1"}`;
  const ranked = `SELECT * FROM (${inner}) WHERE _distance IS NOT NULL ORDER BY _distance LIMIT ?`;
  const sql = outerOrderSql ? `SELECT * FROM (${ranked}) ORDER BY ${outerOrderSql}` : ranked;
  const r = await client.execute({ sql, args: [embedding.length, JSON.stringify(embedding), ...args, limit] });
  const withDistance = new Map(cols);
  withDistance.set("_distance", "REAL");
  return decodeResult(r, withDistance);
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
  email_confirmed_at: u.email ? u.created : null,
  is_anonymous: !u.email
});
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
var makeSession = (token, refresh, exp, user) => ({
  access_token: token,
  refresh_token: refresh,
  token_type: "bearer",
  expires_in: Math.max(0, Math.round((exp - Date.now()) / 1000)),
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
  const exp = Date.now() + SESSION_TTL_MS;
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
var bearerToken = (r) => {
  const header = r.headers.get("Authorization");
  if (!header)
    return null;
  const m = header.match(/^\s*Bearer\s+(\S+)\s*$/i);
  return m ? m[1] : null;
};
var getUserByTokenIn = async (client, token) => {
  if (!token)
    return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s)
    return null;
  const users = await client.execute({ sql: "SELECT * FROM _users WHERE id = ?", args: [s.uid] });
  return users.rows[0] ? makeUser(users.rows[0]) : null;
};
var getUserFromRequestIn = (client, r) => getUserByTokenIn(client, bearerToken(r));
var sweepExpiredIn = async (client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
};
var OPS = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
var RANGE_OPS = new Set([">", ">=", "<", "<="]);
var isNumericLiteral = (v) => v.trim() !== "" && Number.isFinite(Number(v));
var typeOf = (columns, col) => columns instanceof Map ? columns.get(col) : undefined;
var bindFor = (decl, v) => {
  if (decl === "BOOLEAN") {
    const lower = v.toLowerCase();
    if (lower === "true")
      return 1;
    if (lower === "false")
      return 0;
  }
  if (isNumericColumn(decl) && isNumericLiteral(v))
    return Number(v);
  return v;
};
var cmpExprArgs = (col, s, v, args, decl) => {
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
var parseInList = (s) => {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0;i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === "\\" && i + 1 < s.length) {
        cur += s[++i];
      } else if (ch === '"' && s[i + 1] === '"') {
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
var splitTopLevel = (s) => {
  const out = [];
  let depth = 0, quoted = false, cur = "";
  for (let i = 0;i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === "\\" && i + 1 < s.length) {
      cur += ch + s[++i];
      continue;
    }
    if (ch === '"')
      quoted = !quoted;
    if (!quoted && ch === "(")
      depth++;
    if (!quoted && ch === ")")
      depth--;
    if (!quoted && depth === 0 && ch === ",") {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
};
var unquoteValue = (s) => s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? parseInList(s)[0] : s;
var RESERVED_PARAMS = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey", "on_conflict", "columns"]);
var FILTER_OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in"]);
var toFilterArgs = (p, columns) => {
  const checkCol = (col) => {
    if (!validId(col))
      throw new Error(`Invalid column in filter: ${col}`);
    if (columns && !columns.has(col))
      throw new Error(`Unknown column in filter: ${col}`);
  };
  const parts = [];
  const args = [];
  const condition = (col, op, val, negate) => {
    checkCol(col);
    const decl = typeOf(columns, col);
    let sql;
    if (op === "in") {
      const vals = parseInList(val.replace(/^\(/, "").replace(/\)$/, ""));
      for (const v of vals)
        args.push(bindFor(decl, v));
      sql = `${qid(col)} IN (${vals.map(() => "?").join(",")})`;
    } else if (op === "like" || op === "ilike") {
      const pattern = val.replace(/\*/g, "%");
      args.push(pattern);
      sql = op === "like" ? `${qid(col)} LIKE ?` : `LOWER(${qid(col)}) LIKE LOWER(?)`;
    } else if (op === "is") {
      const upper = val.trim().toUpperCase();
      if (upper === "NULL")
        sql = `${qid(col)} IS NULL`;
      else if (upper === "TRUE")
        sql = `${qid(col)} IN ('true','1')`;
      else if (upper === "FALSE")
        sql = `${qid(col)} IN ('false','0')`;
      else
        throw new Error(`Invalid is filter value: ${val}`);
    } else if (OPS[op]) {
      sql = cmpExprArgs(col, OPS[op], val, args, decl);
    } else {
      throw new Error(`Invalid operator in filter: ${op}`);
    }
    return negate ? `NOT (${sql})` : sql;
  };
  const orClause = (raw) => {
    const body = raw.startsWith("(") && raw.endsWith(")") ? raw.slice(1, -1) : raw;
    const clauses = splitTopLevel(body).filter((c) => c.length);
    if (!clauses.length)
      throw new Error("Invalid or filter");
    const out = clauses.map((clause) => {
      const nested = clause.match(/^(and|or)\((.*)\)$/s);
      if (nested) {
        const inner = splitTopLevel(nested[2]).map((c) => conditionFromDotted(c));
        return `(${inner.join(nested[1] === "and" ? " AND " : " OR ")})`;
      }
      return conditionFromDotted(clause);
    });
    return `(${out.join(" OR ")})`;
  };
  const conditionFromDotted = (clause) => {
    const m = clause.match(/^([^.]+)\.(not\.)?([a-z]+)\.(.*)$/s);
    if (!m || !FILTER_OPS.has(m[3]))
      throw new Error("Invalid or filter");
    return condition(m[1], m[3], m[3] === "in" ? m[4] : unquoteValue(m[4]), !!m[2]);
  };
  for (const [k, val] of Object.entries(p)) {
    if (RESERVED_PARAMS.has(k))
      continue;
    if (typeof val !== "string")
      throw new Error(`Invalid filter value for ${k}`);
    if (k.includes("\x00") || val.includes("\x00"))
      throw new Error("Invalid filter: null byte not allowed");
    if (k === "or") {
      parts.push(orClause(val));
      continue;
    }
    if (k === "and") {
      const body = val.startsWith("(") && val.endsWith(")") ? val.slice(1, -1) : val;
      parts.push(`(${splitTopLevel(body).map((c) => conditionFromDotted(c)).join(" AND ")})`);
      continue;
    }
    if (k.startsWith("not.")) {
      const rest = k.slice(4), dot = rest.indexOf(".");
      const col = dot >= 0 ? rest.slice(0, dot) : rest, op = dot >= 0 ? rest.slice(dot + 1) : "eq";
      if (!FILTER_OPS.has(op))
        throw new Error(`Invalid operator in filter: ${op}`);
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
var numericKeySql = (c) => `CASE WHEN typeof(${c}) IN ('integer','real') THEN 0 WHEN typeof(${c}) = 'text' AND (CASE WHEN json_valid(${c}) THEN json_type(${c}) IN ('integer','real') ELSE 0 END) THEN 0 ELSE 1 END`;
var parseOrder = (order, isKnown) => {
  const terms = [];
  for (const raw of order.split(",").map((k) => k.trim()).filter(Boolean)) {
    const [col, ...mods] = raw.split(".");
    if (!validIdent(col))
      throw new Error(`Invalid column name in order: ${col}`);
    if (!isKnown(col))
      throw new Error(`Unknown column in order: ${col}`);
    let asc = true, nulls = null;
    for (const m of mods) {
      if (m === "asc")
        asc = true;
      else if (m === "desc")
        asc = false;
      else if (m === "nullsfirst")
        nulls = true;
      else if (m === "nullslast")
        nulls = false;
      else
        throw new Error(`Invalid order modifier: ${m}`);
    }
    terms.push({ col, asc, nullsFirst: nulls ?? !asc });
  }
  return terms;
};
var orderSql = (terms, cols) => terms.map(({ col, asc, nullsFirst }) => {
  const c = qid(col), dir = asc ? "ASC" : "DESC";
  const parts = [`(${c} IS NULL) ${nullsFirst ? "DESC" : "ASC"}`];
  const decl = cols.get(col);
  if (decl === undefined || affinityOf(decl) === "TEXT" || decl === "JSON") {
    parts.push(`${numericKeySql(c)} ${dir}`, `(CASE WHEN ${numericKeySql(c)} = 0 THEN CAST(${c} AS REAL) END) ${dir}`);
  }
  parts.push(`${c} ${dir}`);
  return parts.join(", ");
}).join(", ");
var defaultClient = null;
var getDb = () => defaultClient ??= openClient(DIR);

// src/auth.ts
var authAttemptsLimiter = makeRateLimiter(60000, 30);
var authFailureLimiter = makeRateLimiter(60000, 10);
var importPubKey = (b64) => crypto.subtle.importKey("raw", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { name: "Ed25519" }, false, ["verify"]);
var sweepExpired = async (client = getDb()) => {
  authAttemptsLimiter.sweep();
  authFailureLimiter.sweep();
  await sweepExpiredIn(client);
};
var MIN_PASSWORD_LENGTH = Math.max(1, parseInt(process.env.BUSYBASE_MIN_PASSWORD_LENGTH || "") || 6);
var EMAIL_RE = /^[^\s@]+@[^\s@]+$/;
var emailError = (email) => typeof email !== "string" || !EMAIL_RE.test(email.trim()) || email.length > 320 ? "Invalid email address" : null;
var passwordError = (password) => typeof password !== "string" ? "Password must be a string" : password.length < MIN_PASSWORD_LENGTH ? `Password should be at least ${MIN_PASSWORD_LENGTH} characters` : password.length > 1024 ? "Password is too long" : null;
var isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
var usersWhere = (client, where, args) => selectRowsIn(client, "_users", where, args, new Map);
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
  if (!isPlainObject(B))
    B = {};
  if (action === "user" && (req.method === "PUT" || req.method === "PATCH") && B && Object.keys(B).length)
    action = "update";
  if (action === "keypair" && req.method === "GET") {
    const nonce = crypto.randomUUID();
    await dbInsertIn(client, "_nonces", { nonce, exp: Date.now() + 60000 });
    return ok({ nonce });
  }
  if (action === "keypair" && req.method === "POST") {
    const { pubkey, nonce, signature } = B;
    if (typeof pubkey !== "string" || typeof nonce !== "string" || typeof signature !== "string" || !pubkey || !nonce || !signature)
      return err("pubkey, nonce and signature required");
    const nonceRows = await selectRowsIn(client, "_nonces", "nonce = ?", [nonce], new Map);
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
    let u = (await usersWhere(client, "pubkey = ?", [pubkey]))[0];
    if (!u) {
      const fresh = { id: crypto.randomUUID(), email: "", pw: "", pubkey, role: "authenticated", meta: "{}", app_meta: "{}", created: now, updated: now, last_sign_in: now };
      const hookErr = await fireHook("onSignup", makeUser(fresh));
      if (hookErr)
        return err(hookErr, 400);
      try {
        await dbInsertIn(client, "_users", fresh);
        u = fresh;
      } catch (e) {
        if (!isUniqueViolation(e))
          throw e;
        u = (await usersWhere(client, "pubkey = ?", [pubkey]))[0];
        if (!u)
          throw e;
      }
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
    const badInput = emailError(B.email) ?? passwordError(B.password) ?? (B.data !== undefined && B.data !== null && !isPlainObject(B.data) ? "data must be an object" : null);
    if (badInput)
      return err(badInput, 400);
    const emailLower = B.email.trim().toLowerCase();
    if ((await usersWhere(client, "email = ?", [emailLower])).length)
      return err("User already registered", 400, "Check if user already exists");
    const now = new Date().toISOString();
    const u = { id: crypto.randomUUID(), email: emailLower, pw: await Bun.password.hash(B.password), pubkey: "", role: "authenticated", meta: JSON.stringify(B.data || {}), app_meta: "{}", created: now, updated: now, last_sign_in: now };
    const signupHookErr = await fireHook("onSignup", makeUser(u));
    if (signupHookErr)
      return err(signupHookErr, 400);
    try {
      await dbInsertIn(client, "_users", u);
    } catch (e) {
      if (isUniqueViolation(e))
        return err("User already registered", 400, "Check if user already exists");
      throw e;
    }
    return ok({ user: makeUser(u), session: null });
  }
  if (action === "token") {
    if (B.refresh_token) {
      const s = await findSessionByRefreshIn(client, String(B.refresh_token)).catch(() => null);
      const users = s ? await usersWhere(client, "id = ?", [s.uid]) : [];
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
    const emailLower = typeof B.email === "string" ? B.email.trim().toLowerCase() : "";
    const password = typeof B.password === "string" ? B.password : "";
    const u = emailLower ? (await usersWhere(client, "email = ?", [emailLower]))[0] : undefined;
    const pwOk = u?.pw ? await Bun.password.verify(password, u.pw).catch(() => false) : await verifyDummy(password);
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
    const u = (await usersWhere(client, "id = ?", [user.id]))[0];
    if (!u)
      return err("User not found", 404);
    const badInput = (B.email !== undefined && B.email !== null && B.email !== "" ? emailError(B.email) : null) ?? (B.password !== undefined && B.password !== null && B.password !== "" ? passwordError(B.password) : null) ?? (B.data !== undefined && B.data !== null && !isPlainObject(B.data) ? "data must be an object" : null);
    if (badInput)
      return err(badInput, 400);
    const now = new Date().toISOString();
    const newEmail = B.email ? B.email.trim().toLowerCase() : u.email;
    if (B.email && newEmail !== u.email) {
      const taken = await usersWhere(client, "email = ?", [newEmail]);
      if (taken.length)
        return err("Email already in use", 400);
      const emailHookErr = await fireHook("onEmailChange", makeUser(u), newEmail);
      if (emailHookErr)
        return err(emailHookErr, 400);
    }
    const merged = { email: newEmail, pw: B.password ? await Bun.password.hash(B.password) : u.pw, meta: JSON.stringify({ ...JSON.parse(u.meta || "{}"), ...B.data || {} }), app_meta: u.app_meta, updated: now };
    try {
      await dbUpdateByIdIn(client, "_users", u.id, merged);
    } catch (e) {
      if (isUniqueViolation(e))
        return err("Email already in use", 400);
      throw e;
    }
    const updatedUser = makeUser({ ...u, ...merged });
    await fireHook("onUserUpdate", updatedUser, B);
    return ok({ user: updatedUser });
  }
  if (action === "logout") {
    const token = bearerToken(req);
    const user = token ? await getUserFromRequestIn(client, req).catch(() => null) : null;
    const scope = new URL(req.url).searchParams.get("scope") ?? (typeof B.scope === "string" ? B.scope : "local");
    if (!["local", "global", "others"].includes(scope))
      return err("Invalid logout scope", 400);
    if (user && scope !== "local") {
      const keep = scope === "others" && token ? await hashToken(token) : "";
      await client.execute({ sql: "DELETE FROM _sessions WHERE uid=? AND token<>?", args: [user.id, keep] }).catch(() => {});
    }
    if (token && scope !== "others")
      await deleteSessionByTokenIn(client, token).catch(() => {});
    if (user)
      await fireHook("onSignout", user);
    return ok({});
  }
  if (action === "recover") {
    const email = typeof B.email === "string" ? B.email.trim().toLowerCase() : "";
    if (!email)
      return err("Email required");
    const users = await usersWhere(client, "email = ?", [email]);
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
      const entries = await selectRowsIn(client, "_reset_tokens", "token = ?", [tokenHash], new Map);
      const entry = entries[0];
      if (!entry || entry.exp < Date.now())
        return err("Invalid or expired token", 401);
      if (!password)
        return err("New password required");
      const badPassword = passwordError(password);
      if (badPassword)
        return err(badPassword, 400);
      const consumed = await client.execute({ sql: "DELETE FROM _reset_tokens WHERE token=?", args: [tokenHash] });
      if (Number(consumed.rowsAffected) < 1)
        return err("Invalid or expired token", 401);
      const u = (await usersWhere(client, "id = ?", [entry.uid]))[0];
      if (!u)
        return err("User not found", 404);
      const now = new Date().toISOString();
      await dbUpdateByIdIn(client, "_users", u.id, { pw: await Bun.password.hash(password), updated: now });
      await client.execute({ sql: "DELETE FROM _sessions WHERE uid=?", args: [u.id] });
      await client.execute({ sql: "DELETE FROM _reset_tokens WHERE uid=?", args: [u.id] });
      const user = makeUser({ ...u, updated: now });
      const session = await issueSessionWithHook(client, u.id, user);
      return ok({ user, session });
    }
    return err("Invalid verification type", 400);
  }
  return null;
};

// src/tabular.ts
var cellText = (v) => v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
var csvCell = (v) => {
  const s = cellText(v);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
};
var csvLine = (values) => values.map(csvCell).join(",");
var columnsOf = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r)))];
var toCsv = (rows, columns = columnsOf(rows)) => [csvLine(columns), ...rows.map((r) => csvLine(columns.map((c) => r[c])))].join(`
`);

// src/query.ts
var quoteListValue = (v) => {
  const s = String(v);
  return /[",()\s]/.test(s) || s === "" ? `"${s.replace(/"/g, '""')}"` : s;
};
var cleanSelect = (cols) => {
  let quoted = false, out = "";
  for (const ch of cols) {
    if (ch === '"')
      quoted = !quoted;
    if (!quoted && /\s/.test(ch))
      continue;
    out += ch;
  }
  return out || "*";
};
var filterValue = (v) => v === null ? "null" : String(v);
var multipleRows = (n) => ({
  message: n ? "JSON object requested, multiple rows returned" : "JSON object requested, no rows returned",
  code: 406,
  details: `Results contain ${n} rows`
});

class QueryBuilder {
  state;
  exec;
  mode = "many";
  head = false;
  shouldThrow = false;
  asCsv = false;
  constructor(exec, table, method = "GET", body) {
    this.exec = exec;
    this.state = { table, method, filters: [], order: [], prefer: new Set, body };
  }
  select(columns = "*", options = {}) {
    this.state.select = cleanSelect(columns);
    if (this.state.method !== "GET" && this.state.method !== "HEAD") {
      this.state.prefer.delete("return=minimal");
      this.state.prefer.add("return=representation");
    }
    if (options.count)
      this.state.prefer.add(`count=${options.count}`);
    if (options.head) {
      this.head = true;
      if (this.state.method === "GET")
        this.state.method = "HEAD";
    }
    return this;
  }
  filter(column, operator, value) {
    if (operator.startsWith("not."))
      return this.not(column, operator.slice(4), value);
    this.state.filters.push([`${operator}.${column}`, operator === "in" && Array.isArray(value) ? value.map(quoteListValue).join(",") : filterValue(value)]);
    return this;
  }
  eq(column, value) {
    return this.filter(column, "eq", value);
  }
  neq(column, value) {
    return this.filter(column, "neq", value);
  }
  gt(column, value) {
    return this.filter(column, "gt", value);
  }
  gte(column, value) {
    return this.filter(column, "gte", value);
  }
  lt(column, value) {
    return this.filter(column, "lt", value);
  }
  lte(column, value) {
    return this.filter(column, "lte", value);
  }
  like(column, pattern) {
    return this.filter(column, "like", pattern);
  }
  ilike(column, pattern) {
    return this.filter(column, "ilike", pattern);
  }
  is(column, value) {
    return this.filter(column, "is", value);
  }
  in(column, values) {
    return this.filter(column, "in", [...values]);
  }
  not(column, operator, value) {
    const v = operator === "in" && Array.isArray(value) ? value.map(quoteListValue).join(",") : filterValue(value);
    this.state.filters.push([`not.${column}.${operator}`, v]);
    return this;
  }
  or(filters) {
    this.state.filters.push(["or", `(${filters.replace(/^\((.*)\)$/s, "$1")})`]);
    return this;
  }
  match(query) {
    for (const [k, v] of Object.entries(query))
      this.eq(k, v);
    return this;
  }
  order(column, options = {}) {
    const { ascending = true, nullsFirst } = options;
    this.state.order.push(`${column}.${ascending ? "asc" : "desc"}${nullsFirst === undefined ? "" : nullsFirst ? ".nullsfirst" : ".nullslast"}`);
    return this;
  }
  limit(count) {
    this.state.limit = count;
    return this;
  }
  offset(count) {
    this.state.offset = count;
    return this;
  }
  range(from, to) {
    this.state.offset = from;
    this.state.limit = to - from + 1;
    return this;
  }
  count(type = "exact") {
    this.state.prefer.add(`count=${type}`);
    return this;
  }
  vec(embedding, limit = 10) {
    this.state.vec = JSON.stringify(embedding);
    this.state.limit = limit;
    return this;
  }
  abortSignal(signal) {
    this.state.signal = signal;
    return this;
  }
  throwOnError() {
    this.shouldThrow = true;
    return this;
  }
  csv() {
    this.asCsv = true;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }
  async execute() {
    let res;
    try {
      res = await this.exec(this.state);
    } catch (e) {
      res = { data: null, error: { message: e instanceof Error ? e.message : String(e) }, status: 0 };
    }
    const out = this.shape(res);
    if (out.error && this.shouldThrow)
      throw Object.assign(new Error(out.error.message), out.error);
    return out;
  }
  shape(res) {
    const base = { ...res.count !== undefined ? { count: res.count } : {}, status: res.status };
    if (res.error)
      return { data: null, error: res.error, ...base };
    if (this.head)
      return { data: null, error: null, ...base };
    const data = res.data;
    if (this.asCsv)
      return { data: toCsv(Array.isArray(data) ? data : data ? [data] : []), error: null, ...base };
    if (this.mode !== "many" && Array.isArray(data)) {
      if (data.length > 1 || this.mode === "single" && data.length === 0)
        return { data: null, error: multipleRows(data.length), ...base, status: 406 };
      return { data: data[0] ?? null, error: null, ...base };
    }
    return { data: data ?? (this.state.method === "GET" ? [] : null), error: null, ...base };
  }
  then(onfulfilled, onrejected) {
    return this.execute().then(onfulfilled, onrejected);
  }
}
var makeTable = (exec, table) => ({
  select: (columns = "*", options = {}) => new QueryBuilder(exec, table, "GET").select(columns, options),
  insert: (values, options = {}) => {
    const b = new QueryBuilder(exec, table, "POST", Array.isArray(values) ? values : [values]);
    if (options.count)
      b.count(options.count);
    return b;
  },
  upsert: (values, options = {}) => {
    const b = new QueryBuilder(exec, table, "POST", Array.isArray(values) ? values : [values]);
    b.state.onConflict = options.onConflict ?? "id";
    b.state.prefer.add(options.ignoreDuplicates ? "resolution=ignore-duplicates" : "resolution=merge-duplicates");
    if (options.count)
      b.count(options.count);
    return b;
  },
  update: (values) => new QueryBuilder(exec, table, "PATCH", values),
  delete: () => new QueryBuilder(exec, table, "DELETE")
});
var toParams = (s) => {
  const out = [];
  if (s.select)
    out.push(["select", s.select]);
  out.push(...s.filters);
  if (s.order.length)
    out.push(["order", s.order.join(",")]);
  if (s.limit !== undefined)
    out.push(["limit", String(s.limit)]);
  if (s.offset !== undefined)
    out.push(["offset", String(s.offset)]);
  if (s.vec)
    out.push(["vec", s.vec]);
  if (s.onConflict)
    out.push(["on_conflict", s.onConflict]);
  return out;
};
var preferHeader = (s) => s.prefer.size ? { Prefer: [...s.prefer].join(",") } : {};
var parseContentRangeTotal = (h) => {
  const total = h?.split("/")[1];
  return total && total !== "*" && /^\d+$/.test(total) ? parseInt(total, 10) : undefined;
};
var compare = (a, b) => {
  const na = Number(a), nb = Number(b);
  if (a !== null && a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb))
    return na - nb;
  const sa = String(a);
  return sa < b ? -1 : sa > b ? 1 : 0;
};
var matchesChangeFilter = (filter, payload) => {
  if (!filter)
    return true;
  const m = filter.match(/^([^=]+)=(eq|neq|gt|gte|lt|lte|in)\.(.*)$/s);
  if (!m)
    return true;
  const [, col, op, raw] = m;
  const row = payload.new ?? payload.old;
  if (!row || !(col in row))
    return false;
  const v = row[col];
  if (op === "in")
    return raw.replace(/^\(/, "").replace(/\)$/, "").split(",").map((s) => s.trim().replace(/^"(.*)"$/, "$1")).includes(String(v));
  const c = compare(v, raw);
  return op === "eq" ? String(v) === raw || c === 0 && v !== null : op === "neq" ? !(String(v) === raw || c === 0 && v !== null) : op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : c <= 0;
};
var listenerMatches = (h, p) => h.table === p.table && (h.event === "*" || h.event === p.eventType) && matchesChangeFilter(h.filter, p);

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
var changePayload = (table, eventType, newRow, oldRow) => ({
  event: eventType,
  schema: "public",
  table,
  eventType,
  commit_timestamp: new Date().toISOString(),
  new: newRow ?? null,
  old: oldRow ?? null,
  errors: null
});
var encode = (ws, f) => ws.data.vsn === "2.0.0" ? JSON.stringify([f.join_ref, f.ref, f.topic, f.event, f.payload]) : JSON.stringify(f);
var send = (ws, f) => {
  if (!ws.data.closed)
    ws.send(encode(ws, f));
};
var phoenixFrames = (ws, p) => {
  const frames = [];
  for (const [topic, ch] of ws.data.channels ?? []) {
    const ids = ch.bindings.filter((b) => b.table === p.table && (b.event === "*" || b.event === p.eventType) && matchesChangeFilter(b.filter, p)).map((b) => b.id);
    if (!ids.length)
      continue;
    frames.push({
      join_ref: ch.joinRef,
      ref: null,
      topic,
      event: "postgres_changes",
      payload: {
        ids,
        data: {
          schema: p.schema,
          table: p.table,
          commit_timestamp: p.commit_timestamp,
          type: p.eventType,
          record: p.new ?? {},
          old_record: p.old ?? {},
          columns: [],
          errors: null
        }
      }
    });
  }
  return frames;
};
var broadcastChange = (table, eventType, newRow, oldRow) => {
  const subs = registry.get(table);
  if (!subs?.size)
    return;
  const p = changePayload(table, eventType, newRow, oldRow);
  const plain = JSON.stringify(p);
  for (const ws of subs) {
    try {
      if (ws.data.vsn)
        for (const f of phoenixFrames(ws, p))
          send(ws, f);
      else
        ws.send(plain);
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
  if (!/^\d+$/.test(v))
    return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
};
var sameValue = (a, b) => a === b || a !== null && b !== null && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b);
var DATA_HOOKS = ["canAccess", "beforeSelect", "afterSelect", "beforeInsert", "afterInsert", "beforeUpdate", "afterUpdate", "beforeDelete", "afterDelete"];
var restRateLimiter = makeRateLimiter(60000, 300);
var DEFAULT_LIMIT = 1000;
var parseSelect = (select) => {
  if (!select || select.trim() === "*")
    return null;
  const items = select.split(",").map((s) => s.trim()).filter(Boolean);
  const out = [];
  const invalid = [];
  for (const item of items) {
    if (item === "*")
      return null;
    const [a, b] = item.includes(":") ? item.split(":", 2).map((s) => s.trim()) : [item, item];
    if (!validIdent(a) || !validIdent(b))
      invalid.push(item);
    else
      out.push({ alias: a, col: b });
  }
  if (invalid.length)
    return err(`Invalid column name in select: ${invalid.join(", ")}`);
  return out;
};
var project = (rows, projection) => projection ? rows.map((r) => Object.fromEntries(projection.map((p) => [p.alias, r[p.col] ?? null]))) : rows;
var fail = (e) => {
  if (isUniqueViolation(e))
    return err("Duplicate key value violates unique constraint", 409);
  throw e;
};
var handleRest = async (client, table, req, P, B, broadcast = broadcastChange, ip = "unknown") => {
  if (!validId(table))
    return err("Invalid table name");
  const isMutating = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
  if (ip !== null && isMutating && restRateLimiter.limited(ip))
    return err("Too many requests, please try again later", 429);
  const needsUser = DATA_HOOKS.some((h) => typeof hooks[h] === "function");
  const user = needsUser ? await getUserFromRequestIn(client, req).catch(() => null) : null;
  const ctx = { user, method: req.method, req };
  if (hooks.canAccess) {
    const denied = await fireHook("canAccess", { user, table, method: req.method, req });
    if (denied)
      return err(denied, 403);
  }
  const prefer = req.headers.get("Prefer") || "";
  const returnMinimal = prefer.includes("return=minimal");
  const writeProjection = req.method === "GET" ? null : parseSelect(P.select);
  if (writeProjection instanceof Response)
    return writeProjection;
  if (req.method === "GET") {
    const hooked = await pipeHook("beforeSelect", P, table, ctx);
    const params = isPlainRow(hooked) ? hooked : P;
    const cols = await tableExistsIn(client, table) ? await getColumnsIn(client, table) : null;
    let filter;
    try {
      filter = toFilterArgs(params, cols ?? undefined);
    } catch (e) {
      return invalidFilter(e);
    }
    const projection = parseSelect(params.select);
    if (projection instanceof Response)
      return projection;
    let embedding = null;
    if (params.vec !== undefined) {
      let parsed;
      try {
        parsed = JSON.parse(params.vec);
      } catch {
        return err("Invalid vec: must be a JSON array of numbers");
      }
      if (!Array.isArray(parsed) || !parsed.length || !parsed.every((n) => typeof n === "number" && Number.isFinite(n)))
        return err("Invalid vec: must be a JSON array of numbers");
      embedding = parsed;
    }
    let order;
    if (params.order) {
      try {
        const terms = parseOrder(params.order, (c) => c === "_distance" ? !!embedding : !cols || cols.has(c));
        const withDistance = new Map(cols ?? []);
        withDistance.set("_distance", "REAL");
        order = orderSql(terms, withDistance);
      } catch (e) {
        return invalidFilter(e);
      }
    }
    const rawLimit = pageParam(params.limit, "limit");
    if (rawLimit instanceof Response)
      return rawLimit;
    const rawOffset = pageParam(params.offset, "offset");
    if (rawOffset instanceof Response)
      return rawOffset;
    let rows = [];
    let total;
    const wantCount = params.count === "exact" || params.count === "planned" || params.count === "estimated" || /count=(exact|planned|estimated)/.test(prefer);
    const offset = embedding ? 0 : Math.max(rawOffset, 0);
    if (cols && embedding) {
      rows = await vecSearchIn(client, table, filter.sql, filter.args, cols, embedding, rawLimit < 0 ? 10 : rawLimit, order);
      if (wantCount)
        total = rows.length;
    } else if (cols) {
      const limit = rawLimit < 0 ? DEFAULT_LIMIT : rawLimit;
      rows = await selectRowsIn(client, table, filter.sql, filter.args, cols, { orderSql: order, limit, offset });
      if (wantCount)
        total = await countRowsIn(client, table, filter.sql, filter.args);
    } else if (wantCount)
      total = 0;
    const piped = await pipeHook("afterSelect", rows, table, ctx);
    if (Array.isArray(piped))
      rows = piped;
    if (projection) {
      const known = new Set([...cols?.keys() ?? [], ...embedding ? ["_distance"] : [], ...rows.flatMap((r) => Object.keys(r))]);
      const unknown = cols || rows.length ? projection.filter((p) => !known.has(p.col)).map((p) => p.col) : [];
      if (unknown.length)
        return err(`Unknown column in select: ${unknown.join(", ")}`);
      rows = project(rows, projection);
    }
    const end = offset + rows.length - 1;
    const headers = {
      "Content-Range": `${rows.length ? `${offset}-${end}` : "*"}/${total ?? "*"}`
    };
    if (total !== undefined)
      return Response.json({ data: rows, error: null, count: total }, { status: 200, headers: { ...cors, ...headers } });
    return ok(rows, 200, headers);
  }
  if (req.method === "POST") {
    let rows = Array.isArray(B) ? B : [B];
    if (!rows.length || !rows.every(isPlainRow))
      return err("Empty body");
    if (rows.some((r) => !Object.keys(r).length))
      return err("Empty body");
    if (rows.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name");
    const preErr = await fireHook("beforeInsert", table, rows, ctx);
    if (preErr)
      return err(preErr, 400);
    const withIds = rows.map((r) => Object.assign({ id: null }, r, { id: r.id ?? crypto.randomUUID() }));
    rows = await pipeHook("afterInsert", withIds, table, ctx);
    if (!Array.isArray(rows) || !rows.length || !rows.every(isPlainRow))
      return err("Invalid rows after afterInsert hook");
    if (rows.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name after afterInsert hook");
    const resolution = prefer.includes("resolution=ignore-duplicates") ? "ignore" : prefer.includes("resolution=merge-duplicates") ? "merge" : null;
    let onConflict = (P.on_conflict || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (resolution && !onConflict.length)
      onConflict = ["id"];
    if (onConflict.length) {
      const bad = onConflict.filter((c) => !validIdent(c));
      if (bad.length)
        return err(`Invalid on_conflict column: ${bad.join(", ")}`);
      const missing = [...new Set(rows.flatMap((r) => onConflict.filter((c) => !(c in r))))];
      if (missing.length)
        return err(`on_conflict column missing from row: ${missing.join(", ")}`);
    }
    const cols = await ensureTableIn(client, table, sampleRow(rows));
    if (onConflict.length)
      await ensureUniqueIndexIn(client, table, onConflict);
    const conflict = resolution && onConflict.length ? { cols: onConflict, resolution } : undefined;
    let inserted;
    try {
      inserted = await insertRowsIn(client, table, rows, cols, conflict);
    } catch (e) {
      return fail(e);
    }
    for (const row of inserted)
      broadcast(table, "INSERT", row, null);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(project(inserted, writeProjection), 201);
  }
  if (req.method === "PUT" || req.method === "PATCH") {
    let filter;
    try {
      filter = toFilterArgs(P);
    } catch (e) {
      return invalidFilter(e);
    }
    if (!filter.sql)
      return err("No filter provided");
    if (!await openTblIn(client, table))
      return err("Table not found", 404);
    let cols = await getColumnsIn(client, table);
    try {
      filter = toFilterArgs(P, cols);
    } catch (e) {
      return invalidFilter(e);
    }
    if (Array.isArray(B) || !isPlainRow(B))
      return err("Array body not supported for PUT/PATCH; update rows individually or by id");
    const data = B;
    if (Object.keys(data).some((k) => !validId(k)))
      return err("Invalid column name");
    const unknownCols = Object.keys(data).filter((k) => k !== "id" && !cols.has(k));
    if (unknownCols.length)
      return err(`Unknown column in update: ${unknownCols.join(", ")}`);
    const existing = await selectRowsIn(client, table, filter.sql, filter.args, cols);
    if (!existing.length)
      return returnMinimal ? new Response(null, { status: 204, headers: cors }) : ok([]);
    const preErr = await fireHook("beforeUpdate", table, existing, data, ctx);
    if (preErr)
      return err(preErr, 400);
    let updated = existing.map((r) => ({ ...r, ...data }));
    updated = await pipeHook("afterUpdate", updated, table, ctx);
    if (!Array.isArray(updated) || updated.length !== existing.length || !updated.every(isPlainRow))
      return err("Invalid rows after afterUpdate hook");
    if (updated.some((r) => Object.keys(r).some((k) => !validId(k))))
      return err("Invalid column name after afterUpdate hook");
    const added = sampleRow(updated.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !cols.has(k)))));
    if (Object.keys(added).length) {
      await ensureColsIn(client, table, added);
      cols = await getColumnsIn(client, table);
    }
    let result;
    try {
      if (existing.every((r) => r.id != null)) {
        const changes = updated.map((u, i) => ({
          id: existing[i].id,
          data: Object.fromEntries(Object.entries(u).filter(([k, v]) => k !== "id" && ((k in data) || !sameValue(v, existing[i][k]))))
        }));
        result = await updateRowsByIdIn(client, table, changes, cols);
      } else {
        result = await updateWhereIn(client, table, data, filter.sql, filter.args, cols);
      }
    } catch (e) {
      return fail(e);
    }
    const before = new Map(existing.map((r) => [JSON.stringify(r.id), r]));
    result.forEach((row, i) => broadcast(table, "UPDATE", row, before.get(JSON.stringify(row.id)) ?? existing[i] ?? null));
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(project(result, writeProjection));
  }
  if (req.method === "DELETE") {
    let filter;
    try {
      filter = toFilterArgs(P);
    } catch (e) {
      return invalidFilter(e);
    }
    if (!filter.sql)
      return err("No filter provided");
    if (!await openTblIn(client, table))
      return err("Table not found", 404);
    const cols = await getColumnsIn(client, table);
    try {
      filter = toFilterArgs(P, cols);
    } catch (e) {
      return invalidFilter(e);
    }
    let ids;
    if (hooks.beforeDelete) {
      const toDelete = await selectRowsIn(client, table, filter.sql, filter.args, cols);
      const preErr = await fireHook("beforeDelete", table, toDelete, ctx);
      if (preErr)
        return err(preErr, 400);
      if (toDelete.every((r) => r.id != null))
        ids = toDelete.map((r) => r.id);
    }
    const deleted = await deleteWhereIn(client, table, filter.sql, filter.args, cols, ids);
    await fireHook("afterDelete", table, deleted, ctx);
    for (const row of deleted)
      broadcast(table, "DELETE", null, row);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    if (prefer.includes("return=representation"))
      return ok(project(deleted, writeProjection));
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
    const p = changePayload(table, eventType, newRow, oldRow);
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
  const exec = async (st) => {
    const P = {};
    for (const [k, v] of toParams(st)) {
      if (k in P)
        return { data: null, error: { message: `Duplicate query parameter: ${k}`, code: 400 }, status: 400 };
      P[k] = v;
    }
    const method = st.method === "HEAD" ? "GET" : st.method;
    const body = st.body ?? (method === "GET" ? undefined : {});
    const res = await handleRest(db, st.table, authedRequest(method, body, preferHeader(st)), P, body ?? {}, broadcast, null);
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    const count = json?.count ?? parseContentRangeTotal(res.headers.get("Content-Range"));
    return { data: json?.data ?? null, error: json?.error ?? null, count, status: res.status };
  };
  const from = (table) => makeTable(exec, table);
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
    signOut: async (opts = {}) => {
      const req = new Request(`embedded://local/${opts.scope ? `?scope=${encodeURIComponent(opts.scope)}` : ""}`, { method: "POST", headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : {} });
      const res = await authCall("logout", req, {});
      if (opts.scope !== "others") {
        currentToken = null;
        currentSession = null;
        emitAuth("SIGNED_OUT", null);
      }
      return unwrap(res);
    },
    getUser: async (jwt) => {
      const req = jwt ? new Request("embedded://local/", { headers: { Authorization: `Bearer ${jwt}` } }) : authedRequest("GET");
      const res = await authCall("user", req, {});
      return unwrap(res);
    },
    getSession: () => Promise.resolve({ data: { session: currentSession }, error: null }),
    refreshSession: async (arg) => {
      const rt = typeof arg === "string" ? arg : arg?.refresh_token ?? currentSession?.refresh_token;
      if (!rt)
        return { data: { user: null, session: null }, error: { message: "No refresh token available" } };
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
    verifyOtp: async ({ token, type = "recovery", password }) => {
      const body = { token, type, password };
      const json = await unwrap(await authCall("verify", authedRequest("POST", body), body));
      if (json.data?.session) {
        currentToken = json.data.session.access_token;
        currentSession = json.data.session;
        emitAuth("PASSWORD_RECOVERY", currentSession);
      }
      return json;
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
    let subscribed = false;
    const ch = {
      topic: name,
      on: (type, opts, cb) => {
        if (type !== "postgres_changes" || !opts?.table)
          return ch;
        const h = { event: opts.event ?? "*", table: opts.table, filter: opts.filter, cb };
        h.listener = (p) => {
          if (listenerMatches(h, p)) {
            try {
              cb(p);
            } catch {}
          }
        };
        handlers.push(h);
        if (subscribed)
          bus.on(`table:${h.table}`, h.listener);
        return ch;
      },
      subscribe: (statusCb) => {
        if (!subscribed)
          for (const h of handlers)
            bus.on(`table:${h.table}`, h.listener);
        subscribed = true;
        channels.set(name, ch);
        statusCb?.("SUBSCRIBED");
        return ch;
      },
      unsubscribe: () => {
        for (const h of handlers)
          bus.off(`table:${h.table}`, h.listener);
        subscribed = false;
        channels.delete(name);
        return Promise.resolve("ok");
      }
    };
    return ch;
  };
  const removeChannel = (ch) => ch?.unsubscribe?.() ?? Promise.resolve("ok");
  const removeAllChannels = () => Promise.all([...channels.values()].map((ch) => ch.unsubscribe()));
  const getChannels = () => [...channels.values()];
  const close = async () => {
    for (const ch of [...channels.values()])
      ch.unsubscribe();
    clearInterval(sweepTimer);
    try {
      db.close?.();
    } catch {}
  };
  return { from, auth, channel, removeChannel, removeAllChannels, getChannels, close, _bus: bus };
};
export {
  createEmbedded,
  registerBackend
};
