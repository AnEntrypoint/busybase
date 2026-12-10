#!/usr/bin/env bun
// @bun
var __esm = (fn, res, err) => () => {
  if (fn)
    try {
      res = fn(fn = 0);
    } catch (e) {
      err = [e];
    }
  if (err)
    throw err[0];
  return res;
};
var __promiseAll = (args) => Promise.all(args);

// src/hooks.ts
var smtpHost, smtpPort, smtpUser, smtpPass, smtpFrom, b64e = (s) => Buffer.from(s).toString("base64"), cleanHeader = (v) => v.replace(/[\r\n]+/g, " "), dotStuff = (body) => body.replace(/^\./gm, ".."), smtpSend = async (to, subject, html) => {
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
}, hooksFile, userHooks, hooks, fireHookOn = async (h, name, ...args) => {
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
}, pipeHookOn = async (h, name, value, ...args) => {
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
}, fireHook = (name, ...args) => fireHookOn(hooks, name, ...args), pipeHook = (name, value, ...args) => pipeHookOn(hooks, name, value, ...args), sendEmailOn = async (h, to, subject, html, text = "") => {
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
}, sendEmail = (to, subject, html, text = "") => sendEmailOn(hooks, to, subject, html, text);
var init_hooks = __esm(async () => {
  smtpHost = process.env.BUSYBASE_SMTP_HOST;
  smtpPort = parseInt(process.env.BUSYBASE_SMTP_PORT || "587");
  smtpUser = process.env.BUSYBASE_SMTP_USER || "";
  smtpPass = process.env.BUSYBASE_SMTP_PASS || "";
  smtpFrom = process.env.BUSYBASE_SMTP_FROM || smtpUser;
  hooksFile = process.env.BUSYBASE_HOOKS;
  userHooks = {};
  if (hooksFile) {
    try {
      const mod = await (hooksFile.startsWith(".") ? import(Bun.resolveSync(hooksFile, process.cwd())) : import(hooksFile));
      userHooks = mod.default ?? mod.hooks ?? mod;
      console.log(`[BusyBase] Hooks loaded: ${hooksFile}`);
    } catch (e) {
      console.warn(`[BusyBase] Could not load hooks file: ${hooksFile}`, e);
    }
  }
  hooks = userHooks;
});

// src/db.ts
import { createClient } from "@libsql/client";
import { mkdirSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
var DIR, CORS_ORIGIN, cors, json = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...cors, ...extra } }), ok = (data, status = 200, extra = {}) => json({ data, error: null }, status, extra), err = (msg, code = 400, hint = "") => json({ data: null, error: { message: msg, hint, code } }, code), validId = (s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) && s !== "_users" && s !== "_sessions", validIdent = (s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s), assertIdent = (s, label) => {
  if (!validIdent(s))
    throw new TypeError(`Invalid ${label}: ${s}`);
}, qid = (s) => `"${s}"`, openClient = (dir) => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
}, initAuthTablesFor = async (client) => {
  await client.execute(`CREATE TABLE IF NOT EXISTS _users (
    id TEXT, email TEXT, pw TEXT, pubkey TEXT, role TEXT,
    meta TEXT, app_meta TEXT, created TEXT, updated TEXT, last_sign_in TEXT
  )`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _sessions (token TEXT, refresh TEXT, uid TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _nonces (nonce TEXT, exp INTEGER)`);
  await client.execute(`CREATE TABLE IF NOT EXISTS _reset_tokens (token TEXT, uid TEXT, exp INTEGER)`);
}, tableExistsIn = async (client, name) => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
}, openTblIn = async (client, name) => await tableExistsIn(client, name) ? name : null, mkTblIn = async (client, name, row) => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row))
    assertIdent(k, "column name");
  const cols = Object.keys(row).map((k) => `${qid(k)} TEXT`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
}, getTableColumnsIn = async (client, name) => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info('${name}')`);
  return new Set(info.rows.map((r) => r.name));
}, ensureColsIn = async (client, name, row) => {
  const existing = await getTableColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (!existing.has(k))
      await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} TEXT`).catch(() => {});
  }
}, tableLocksByClient, ensureTableIn = async (client, name, row) => {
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
}, toCell = (v) => v == null ? null : typeof v === "object" ? JSON.stringify(v) : String(v), dbInsertIn = async (client, name, row, exec = client) => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  const ph = keys.map(() => "?").join(", ");
  const vals = keys.map((k) => toCell(row[k]));
  await exec.execute({ sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${ph})`, args: vals });
}, MAX_ROWS_FETCHED = 50000, getAllRowsIn = async (client, name) => {
  if (!await tableExistsIn(client, name))
    return [];
  const r = await client.execute(`SELECT * FROM ${qid(name)} LIMIT ${MAX_ROWS_FETCHED}`);
  return r.rows.map((row) => ({ ...row }));
}, dbUpdateByIdIn = async (client, name, id, data) => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return;
  const sets = keys.map((k) => `${qid(k)}=?`).join(", ");
  const vals = keys.map((k) => toCell(data[k]));
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${qid("id")}=?`, args: [...vals, String(id)] });
}, selectRowsIn = async (client, table, whereSql, args) => {
  assertIdent(table, "table name");
  if (!await tableExistsIn(client, table))
    return [];
  const r = await client.execute({ sql: `SELECT * FROM ${qid(table)} WHERE ${whereSql} LIMIT ${MAX_ROWS_FETCHED}`, args });
  return r.rows.map((row) => ({ ...row }));
}, dbUpdateArgsIn = async (client, name, data, whereSql, args) => {
  assertIdent(name, "table name");
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return;
  const sets = keys.map((k) => `${qid(k)}=?`).join(", ");
  const vals = keys.map((k) => toCell(data[k]));
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${sets} WHERE ${whereSql}`, args: [...vals, ...args] });
}, dbDeleteArgsIn = async (client, name, whereSql, args) => {
  assertIdent(name, "table name");
  await client.execute({ sql: `DELETE FROM ${qid(name)} WHERE ${whereSql}`, args });
}, tableNamesIn = async (client) => {
  const r = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  return r.rows.map((row) => row.name);
}, clean = (rows) => rows.map(({ pw, pubkey: _pk, ...r }) => r), makeRateLimiter = (windowMs, max) => {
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
}, parseVector = (v) => {
  if (typeof v !== "string" || !v)
    return null;
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) && arr.every((n) => typeof n === "number") ? arr : null;
  } catch {
    return null;
  }
}, vecSearch = async (client, rows, embedding, limit) => {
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
}, parseJsonObj = (s) => {
  try {
    const v = JSON.parse(typeof s === "string" && s ? s : "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}, makeUser = (u) => ({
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
}), makeSession = (token, refresh, exp, user) => ({
  access_token: token,
  refresh_token: refresh,
  token_type: "bearer",
  expires_in: 604800,
  expires_at: Math.floor(exp / 1000),
  user
}), hashToken = async (token) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Buffer.from(digest).toString("hex");
}, timingSafeEqual = (a, b) => {
  if (a.length !== b.length)
    return false;
  let diff = 0;
  for (let i = 0;i < a.length; i++)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}, issueSessionIn = async (client, uid) => {
  const token = crypto.randomUUID(), refresh = crypto.randomUUID();
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const tokenHash = await hashToken(token), refreshHash = await hashToken(refresh);
  await client.execute({ sql: "INSERT INTO _sessions (token, refresh, uid, exp) VALUES (?, ?, ?, ?)", args: [tokenHash, refreshHash, uid, exp] });
  return { token, refresh, exp };
}, findSessionByTokenIn = async (client, token) => {
  const tokenHash = await hashToken(token);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE token=? AND exp>?", args: [tokenHash, Date.now()] });
  const s = sessions.rows[0];
  if (!s || !timingSafeEqual(String(s.token), tokenHash))
    return null;
  return s;
}, findSessionByRefreshIn = async (client, refresh) => {
  const refreshHash = await hashToken(refresh);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE refresh=? AND exp>?", args: [refreshHash, Date.now()] });
  const s = sessions.rows[0];
  if (!s || !timingSafeEqual(String(s.refresh), refreshHash))
    return null;
  return s;
}, deleteSessionByTokenIn = async (client, token) => {
  const tokenHash = await hashToken(token);
  await client.execute({ sql: "DELETE FROM _sessions WHERE token=?", args: [tokenHash] });
}, getUserFromRequestIn = async (client, r) => {
  const token = r.headers.get("Authorization")?.split(" ")[1];
  if (!token)
    return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s)
    return null;
  const users = await selectRowsIn(client, "_users", "id = ?", [s.uid]);
  return users[0] ? makeUser(users[0]) : null;
}, sweepExpiredIn = async (client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
}, cmpExprArgs = (col, s, v, args) => {
  if ((s === ">" || s === ">=" || s === "<" || s === "<=") && v !== "" && Number.isFinite(Number(v))) {
    args.push(Number(v));
    return `CAST(${qid(col)} AS REAL) ${s} ?`;
  }
  args.push(v);
  return `${qid(col)} ${s} ?`;
}, toFilterArgs = (p) => {
  const skip = new Set(["select", "order", "limit", "offset", "vec", "count"]);
  const parts = [];
  const args = [];
  for (const [k, val] of Object.entries(p)) {
    if (skip.has(k))
      continue;
    if (k.includes("\x00") || val.includes("\x00"))
      throw new Error("Invalid filter: null byte not allowed");
    if (k.startsWith("in.")) {
      const col = k.slice(3);
      if (!validId(col))
        throw new Error(`Invalid column in filter: ${col}`);
      const vals = val.split(",");
      for (const v of vals)
        args.push(v);
      parts.push(`${qid(col)} IN (${vals.map(() => "?").join(",")})`);
      continue;
    }
    if (k === "or") {
      const clauses = decodeURIComponent(val).split(",");
      const orParts = clauses.map((clause) => {
        const d1 = clause.indexOf("."), d2 = clause.indexOf(".", d1 + 1);
        if (d1 < 0 || d2 < 0)
          return null;
        const col = clause.slice(0, d1), op = clause.slice(d1 + 1, d2), v = clause.slice(d2 + 1);
        if (!validId(col))
          return null;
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
      if (!validId(col))
        throw new Error(`Invalid column in filter: ${col}`);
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
    if (!validId(col))
      throw new Error(`Invalid column in filter: ${col}`);
    if (op === "like") {
      args.push(val);
      parts.push(`${qid(col)} LIKE ?`);
    } else if (op === "ilike") {
      args.push(val);
      parts.push(`LOWER(${qid(col)}) LIKE LOWER(?)`);
    } else if (op === "is") {
      const upper = val.trim().toUpperCase();
      if (!["NULL", "TRUE", "FALSE"].includes(upper))
        throw new Error(`Invalid is filter value: ${val}`);
      parts.push(`${qid(col)} IS ${upper}`);
    } else {
      const s = op === "eq" ? "=" : op === "neq" ? "!=" : op === "gt" ? ">" : op === "gte" ? ">=" : op === "lt" ? "<" : "<=";
      parts.push(cmpExprArgs(col, s, val, args));
    }
  }
  return { sql: parts.join(" AND "), args };
}, db, getAllRows = (name) => getAllRowsIn(db, name), tableNames = () => tableNamesIn(db);
var init_db = __esm(() => {
  DIR = process.env.BUSYBASE_DIR || "busybase_data";
  CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";
  cors = {
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer"
  };
  tableLocksByClient = new WeakMap;
  db = openClient(DIR);
});

// src/realtime.ts
var registry, sub = (ws, table) => {
  ws.data.tables.add(table);
  if (!registry.has(table))
    registry.set(table, new Set);
  registry.get(table).add(ws);
}, unsub = (ws, table) => {
  ws.data.tables.delete(table);
  const subs = registry.get(table);
  if (!subs)
    return;
  subs.delete(ws);
  if (subs.size === 0)
    registry.delete(table);
}, broadcastChange = (table, eventType, newRow, oldRow) => {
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
}, wsHandlers;
var init_realtime = __esm(async () => {
  init_db();
  await init_hooks();
  registry = new Map;
  wsHandlers = {
    open(ws) {
      ws.data.tables = new Set;
    },
    message(ws, raw) {
      (async () => {
        try {
          const msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
          if (msg.type === "subscribe" && typeof msg.table === "string" && msg.table) {
            if (!validId(msg.table))
              return;
            if (ws.data.token) {
              const freshUser = await getUserFromRequestIn(db, new Request("http://busybase.local/", { headers: { Authorization: `Bearer ${ws.data.token}` } })).catch(() => null);
              if (!freshUser)
                return;
              ws.data.user = freshUser;
            }
            if (hooks.canAccess) {
              const denied = await fireHook("canAccess", { user: ws.data.user ?? null, table: msg.table, method: "GET" });
              if (denied)
                return;
            }
            sub(ws, msg.table);
          } else if (msg.type === "unsubscribe" && typeof msg.table === "string" && msg.table)
            unsub(ws, msg.table);
        } catch {}
      })();
    },
    close(ws) {
      for (const table of [...ws.data?.tables ?? []])
        unsub(ws, table);
    }
  };
});

// src/auth.ts
var authAttemptsLimiter, authFailureLimiter, importPubKey = (b64) => crypto.subtle.importKey("raw", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { name: "Ed25519" }, false, ["verify"]), initAuthTables = (client = db) => initAuthTablesFor(client), sweepExpired = async (client = db) => {
  authAttemptsLimiter.sweep();
  authFailureLimiter.sweep();
  await sweepExpiredIn(client);
}, RATE_LIMITED_ACTIONS, dummyHash = null, verifyDummy = async (password) => {
  dummyHash ??= Bun.password.hash(crypto.randomUUID());
  await Bun.password.verify(password, await dummyHash).catch(() => false);
  return false;
}, issueSessionWithHook = async (client, uid, user) => {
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
}, handleAuth = async (client, action, req, B, ip = "unknown") => {
  if (ip !== null && action === "token" && authFailureLimiter.check(`${ip}:token`)) {
    return err("Too many requests, please try again later", 429);
  }
  if (ip !== null && action !== "token" && RATE_LIMITED_ACTIONS.has(action) && authAttemptsLimiter.limited(`${ip}:${action}`)) {
    return err("Too many requests, please try again later", 429);
  }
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
    await client.execute({ sql: "DELETE FROM _nonces WHERE nonce=?", args: [nonce] });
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
    const session = await issueSessionWithHook(client, u.id, user);
    await fireHook("onSignin", user);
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
    await dbInsertIn(client, "_users", u);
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
    const session = await issueSessionWithHook(client, u.id, user);
    await fireHook("onSignin", user);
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
    const merged = { email: newEmail, pw: B.password ? await Bun.password.hash(B.password) : u.pw, meta: JSON.stringify({ ...JSON.parse(u.meta || "{}"), ...B.data || {} }), app_meta: JSON.stringify({ ...JSON.parse(u.app_meta || "{}"), ...B.app_metadata || {} }), updated: now };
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
      await dbInsertIn(client, "_reset_tokens", { token: resetToken, uid: users[0].id, exp: Date.now() + 60 * 60000 });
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
      const entries = await selectRowsIn(client, "_reset_tokens", "token = ?", [token]);
      const entry = entries[0];
      if (!entry || entry.exp < Date.now())
        return err("Invalid or expired token", 401);
      if (!password)
        return err("New password required");
      await client.execute({ sql: "DELETE FROM _reset_tokens WHERE token=?", args: [token] });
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
}, handleAuthDefault = (action, req, B, ip = "unknown") => handleAuth(db, action, req, B, ip);
var init_auth = __esm(async () => {
  init_db();
  await init_hooks();
  authAttemptsLimiter = makeRateLimiter(60000, 30);
  authFailureLimiter = makeRateLimiter(60000, 10);
  RATE_LIMITED_ACTIONS = new Set(["signup", "token", "recover", "keypair"]);
});

// src/rest.ts
var isPlainRow = (r) => !!r && typeof r === "object" && !Array.isArray(r), invalidFilter = (e) => err(e instanceof Error ? e.message : "Invalid filter", 400), pageParam = (v, label) => {
  if (v === undefined)
    return -1;
  if (!/^-?\d+$/.test(v) || parseInt(v, 10) < 0)
    return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
}, restRateLimiter, handleRest = async (client, table, req, P, B, broadcast = broadcastChange, ip = "unknown") => {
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
    let filterArgs;
    try {
      filterArgs = toFilterArgs(paramsHooked);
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
    let knownCols = rows.length ? new Set(rows.flatMap((r) => Object.keys(r))) : null;
    if (!knownCols && (paramsHooked.select && paramsHooked.select !== "*" || paramsHooked.order) && await tableExistsIn(client, table)) {
      knownCols = await getTableColumnsIn(client, table);
    }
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
      const [col, dir] = paramsHooked.order.split(".");
      if (!validId(col) && col !== "_distance")
        return err(`Invalid column name in order: ${col}`);
      if (knownCols && !knownCols.has(col) && col !== "_distance")
        return err(`Unknown column in order: ${col}`);
      const numCmp = (x, y) => {
        const nx = Number(x), ny = Number(y);
        if (x !== "" && x != null && y !== "" && y != null && Number.isFinite(nx) && Number.isFinite(ny))
          return nx - ny;
        return x > y ? 1 : x < y ? -1 : 0;
      };
      rows.sort((a, b) => dir === "desc" ? numCmp(b[col], a[col]) : numCmp(a[col], b[col]));
    }
    const rawLimit = pageParam(paramsHooked.limit, "limit");
    if (rawLimit instanceof Response)
      return rawLimit;
    const rawOffset = pageParam(paramsHooked.offset, "offset");
    if (rawOffset instanceof Response)
      return rawOffset;
    const limit = isVecSearch ? rows.length : rawLimit < 0 ? 1000 : rawLimit;
    const offset = isVecSearch ? 0 : rawOffset < 0 ? 0 : rawOffset;
    const page = clean(rows).slice(offset, offset + limit);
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
    const tx = await client.transaction("write").catch(() => null);
    if (tx) {
      try {
        for (const row of rows)
          await dbInsertIn(client, table, row, tx);
        await tx.commit();
      } catch (e) {
        await tx.rollback().catch(() => {});
        throw e;
      }
    } else {
      for (const row of rows)
        await dbInsertIn(client, table, row);
    }
    for (const row of clean(rows))
      broadcast(table, "INSERT", row, null);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(clean(rows), 201);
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
    if (Array.isArray(B) || !isPlainRow(B))
      return err("Array body not supported for PUT/PATCH; update rows individually or by id");
    const data = B;
    if (Object.keys(data).some((k) => !validId(k)))
      return err("Invalid column name");
    const knownCols = await getTableColumnsIn(client, table);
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
      for (let i = 0;i < updated.length; i++)
        await dbUpdateByIdIn(client, table, existing[i].id, updated[i]);
    } else {
      await dbUpdateArgsIn(client, table, data, filterArgs.sql, filterArgs.args);
    }
    for (let i = 0;i < updated.length; i++)
      broadcast(table, "UPDATE", clean([updated[i]])[0], clean([existing[i]])[0]);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok(clean(updated));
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
    const toDelete = await selectRowsIn(client, table, filterArgs.sql, filterArgs.args);
    const preErr = await fireHook("beforeDelete", table, toDelete);
    if (preErr)
      return err(preErr, 400);
    await dbDeleteArgsIn(client, table, filterArgs.sql, filterArgs.args);
    await fireHook("afterDelete", table, toDelete);
    for (const row of clean(toDelete))
      broadcast(table, "DELETE", null, row);
    if (returnMinimal)
      return new Response(null, { status: 204, headers: cors });
    return ok([]);
  }
  return err("Method not allowed", 405);
}, handleRestDefault = (table, req, P, B, ip = "unknown") => handleRest(db, table, req, P, B, broadcastChange, ip);
var init_rest = __esm(async () => {
  init_db();
  await __promiseAll([
    init_hooks(),
    init_realtime()
  ]);
  restRateLimiter = makeRateLimiter(60000, 300);
});

// src/server.ts
var PORT, HOST, UNIX_SOCKET, STUDIO_TOKEN, parsedMaxBody, MAX_REQUEST_BODY_SIZE, mime, ext = (p) => p.slice(p.lastIndexOf(".")) || "", studioAuthorized = (req, searchParams) => {
  if (!STUDIO_TOKEN)
    return true;
  const bearer = req.headers.get("Authorization")?.split(" ")[1];
  const qtoken = searchParams.get("token");
  return !!bearer && timingSafeEqual(bearer, STUDIO_TOKEN) || !!qtoken && timingSafeEqual(qtoken, STUDIO_TOKEN);
}, server, shuttingDown = false, shutdown = async (signal) => {
  if (shuttingDown)
    return;
  shuttingDown = true;
  console.log(`[BusyBase] Received ${signal}, shutting down gracefully...`);
  try {
    await server.stop();
  } catch {}
  try {
    db.close();
  } catch {}
  process.exit(0);
};
var init_server = __esm(async () => {
  init_db();
  await __promiseAll([
    init_hooks(),
    init_realtime(),
    init_auth(),
    init_rest()
  ]);
  PORT = parseInt(process.env.BUSYBASE_PORT || "") || 54321;
  HOST = process.env.BUSYBASE_HOST || "127.0.0.1";
  UNIX_SOCKET = process.env.BUSYBASE_UNIX_SOCKET || null;
  STUDIO_TOKEN = process.env.BUSYBASE_STUDIO_TOKEN;
  parsedMaxBody = parseInt(process.env.BUSYBASE_MAX_BODY_SIZE || "");
  MAX_REQUEST_BODY_SIZE = Number.isFinite(parsedMaxBody) && parsedMaxBody > 0 ? parsedMaxBody : 10 * 1024 * 1024;
  if (!process.env.BUSYBASE_CORS_ORIGIN && false) {}
  await initAuthTables();
  setInterval(() => sweepExpired(), 5 * 60000).unref();
  setInterval(() => restRateLimiter.sweep(), 5 * 60000).unref();
  mime = {
    ".js": "text/javascript",
    ".html": "text/html",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2"
  };
  server = Bun.serve({
    ...UNIX_SOCKET ? { unix: UNIX_SOCKET } : { hostname: HOST, port: PORT },
    maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
    websocket: wsHandlers,
    fetch: async (req) => {
      try {
        const { pathname, searchParams } = new URL(req.url);
        if (req.headers.get("upgrade") === "websocket" && pathname === "/realtime/v1/websocket") {
          if (hooks.onRequest) {
            const response = await hooks.onRequest(req);
            if (response)
              return response;
          }
          const wsToken = req.headers.get("Authorization")?.split(" ")[1] || searchParams.get("token");
          const wsUser = wsToken ? await getUserFromRequestIn(db, new Request(req.url, { headers: { Authorization: `Bearer ${wsToken}` } })).catch(() => null) : null;
          const upgraded = server.upgrade(req, { data: { tables: new Set, user: wsUser, token: wsToken || null } });
          return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }
        if (req.method === "OPTIONS")
          return new Response(null, { status: 204, headers: cors });
        if (pathname === "/healthz")
          return Response.json({ status: "ok" }, { headers: cors });
        if (hooks.onRequest) {
          const r = await hooks.onRequest(req);
          if (r)
            return r;
        }
        const P = Object.fromEntries(searchParams);
        const hasBody = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
        const B = hasBody ? await req.json().catch(() => ({})) : {};
        if (pathname.startsWith("/auth/v1/")) {
          const action = pathname.split("/")[3];
          const ip = server.requestIP(req)?.address || "unknown";
          const result = await handleAuthDefault(action, req, B, ip);
          return result ?? err("Not found", 404);
        }
        if (pathname.startsWith("/rest/v1/")) {
          const table = pathname.slice(9).split("/").map(decodeURIComponent).filter(Boolean)[0];
          if (!table)
            return err("Table required");
          const ip = server.requestIP(req)?.address || "unknown";
          return handleRestDefault(table, req, P, B, ip);
        }
        if (pathname === "/studio" || pathname === "/studio/" || pathname.startsWith("/studio/")) {
          if (!studioAuthorized(req, searchParams))
            return err("Studio access requires a valid token", 401);
        }
        if (pathname === "/studio/config") {
          const data = {
            BUSYBASE_DIR: process.env.BUSYBASE_DIR || "busybase_data",
            BUSYBASE_PORT: String(PORT),
            BUSYBASE_CORS_ORIGIN: process.env.BUSYBASE_CORS_ORIGIN || "*"
          };
          return Response.json({ data, error: null }, { headers: cors });
        }
        if (pathname === "/studio/api/tables") {
          const data = await tableNames();
          return Response.json({ data, error: null }, { headers: cors });
        }
        if (pathname === "/studio/api/users") {
          const rows = await getAllRows("_users");
          return Response.json({ data: clean(rows), error: null }, { headers: cors });
        }
        if (pathname === "/studio") {
          const redirectUrl = new URL(req.url);
          redirectUrl.pathname = "/studio/";
          return new Response(null, {
            status: 301,
            headers: { Location: redirectUrl.pathname + redirectUrl.search, ...cors }
          });
        }
        if (pathname === "/studio/") {
          const file = Bun.file(new URL("../studio/index.html", import.meta.url));
          if (await file.exists())
            return new Response(file, { headers: { "Content-Type": "text/html", ...cors } });
          return err("Studio not found", 404);
        }
        if (pathname.startsWith("/studio/")) {
          const name = pathname.slice(8);
          if (name && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes("..")) {
            const file = Bun.file(new URL(`../studio/${name}`, import.meta.url));
            if (await file.exists())
              return new Response(file, {
                headers: { "Content-Type": mime[ext(name)] || "application/octet-stream", ...cors }
              });
          }
          return err("Not found", 404);
        }
        const staticRoutes = {
          "/": "./gui.html",
          "/gui": "./gui.html",
          "/docs": "../docs/docs.html",
          "/site": "../docs/index.html"
        };
        if (pathname in staticRoutes) {
          const file = Bun.file(new URL(staticRoutes[pathname], import.meta.url));
          if (await file.exists())
            return new Response(file, { headers: { "Content-Type": "text/html", ...cors } });
          return err("Not found", 404);
        }
        return err("Not found", 404);
      } catch (e) {
        console.error("[BusyBase] Unhandled request error:", e);
        return err("Internal server error", 500);
      }
    }
  });
  console.log(`BusyBase: http://localhost:${PORT}  |  Studio: http://localhost:${PORT}/studio`);
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
});

// src/sdk.ts
var b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0;i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};
var unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
var genKeypair = async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const [pub, priv] = await Promise.all([
    crypto.subtle.exportKey("raw", kp.publicKey),
    crypto.subtle.exportKey("pkcs8", kp.privateKey)
  ]);
  return { pubkey: b64(pub), privkey: b64(priv) };
};
var sign = async (privkeyB64, message) => {
  const key = await crypto.subtle.importKey("pkcs8", unb64(privkeyB64), { name: "Ed25519" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(message)));
};
var makeStore = () => {
  try {
    localStorage.setItem("_bb_", "1");
    localStorage.removeItem("_bb_");
    return localStorage;
  } catch {
    const m = new Map;
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  }
};
var BB = (url, key) => {
  let token = null;
  let session = null;
  const authListeners = [];
  const base = url.replace(/\/$/, "");
  const store = makeStore();
  const emit = (event, s) => authListeners.forEach((cb) => cb(event, s));
  const setSession_ = (s) => {
    session = s;
    token = s?.access_token ?? null;
    try {
      if (s)
        store.setItem("_bb_session", JSON.stringify(s));
      else
        store.removeItem("_bb_session");
    } catch {}
  };
  try {
    const raw = store.getItem("_bb_session");
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved?.access_token && (!saved.expires_at || saved.expires_at * 1000 > Date.now()))
        setSession_(saved);
      else
        store.removeItem("_bb_session");
    }
  } catch {}
  const req = async (path, opts = {}) => {
    let r;
    try {
      r = await globalThis.fetch(`${base}/${path}`, {
        ...opts,
        headers: { apikey: key, Authorization: `Bearer ${token || key}`, "Content-Type": "application/json", ...opts.headers }
      });
    } catch (e) {
      return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
    }
    const text = await r.text().catch(() => "");
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    if (parsed && typeof parsed === "object")
      return parsed;
    if (!r.ok)
      return { data: null, error: { message: text || `Request failed (${r.status})`, code: r.status } };
    return { data: parsed, error: null };
  };
  const keypair = {
    generate: genKeypair,
    signIn: async (privkeyB64, pubkeyB64) => {
      let privkey = privkeyB64 ?? store.getItem("_bb_privkey");
      let pubkey = pubkeyB64 ?? store.getItem("_bb_pubkey");
      if (privkeyB64 && !pubkeyB64 && store.getItem("_bb_privkey") && store.getItem("_bb_privkey") !== privkeyB64) {
        return { data: null, error: { message: "Pubkey missing for a different private key \u2014 call keypair.restore(privkey, pubkey)" } };
      }
      if (!privkey) {
        const kp = await genKeypair();
        privkey = kp.privkey;
        pubkey = kp.pubkey;
        store.setItem("_bb_privkey", privkey);
        store.setItem("_bb_pubkey", pubkey);
      } else if (!pubkey) {
        return { data: null, error: { message: "Pubkey missing \u2014 call keypair.restore(privkey, pubkey)" } };
      }
      const nonceRes = await req("auth/v1/keypair");
      if (nonceRes.error)
        return nonceRes;
      const nonce = nonceRes.data.nonce;
      let signature;
      try {
        signature = await sign(privkey, nonce);
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
      }
      const r = await req("auth/v1/keypair", { method: "POST", body: JSON.stringify({ pubkey, nonce, signature }) });
      if (r.data?.session) {
        setSession_(r.data.session);
        store.setItem("_bb_privkey", privkey);
        store.setItem("_bb_pubkey", pubkey);
        emit("SIGNED_IN", session);
      }
      return r;
    },
    restore: async (privkey, pubkey) => {
      store.setItem("_bb_privkey", privkey);
      store.setItem("_bb_pubkey", pubkey);
      return keypair.signIn(privkey);
    },
    export: () => ({
      privkey: store.getItem("_bb_privkey"),
      pubkey: store.getItem("_bb_pubkey")
    }),
    forget: () => {
      store.removeItem("_bb_privkey");
      store.removeItem("_bb_pubkey");
    }
  };
  const enc = (v) => encodeURIComponent(String(v));
  const Q = (table, method, body) => {
    const q = { filters: [], order: "", limit: -1, offset: -1, select: "*", vec: "", count: "" };
    let _single = false, _maybeSingle = false;
    const qs = () => {
      const p = [`select=${enc(q.select)}`, ...q.filters];
      if (q.order)
        p.push(`order=${enc(q.order)}`);
      if (q.limit >= 0)
        p.push(`limit=${q.limit}`);
      if (q.offset >= 0)
        p.push(`offset=${q.offset}`);
      if (q.vec)
        p.push(`vec=${encodeURIComponent(q.vec)}`);
      if (q.count)
        p.push(`count=${enc(q.count)}`);
      return p.join("&");
    };
    const run = () => method && body !== undefined ? req(`rest/v1/${enc(table)}?${qs()}`, { method, body: JSON.stringify(body) }) : req(`rest/v1/${enc(table)}?${qs()}`);
    const resolve = async () => {
      const res = await run();
      if (res.error)
        return res;
      const data = res.data ?? res;
      if (_single) {
        if (!Array.isArray(data) || !data.length)
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: data[0], error: null };
      }
      if (_maybeSingle)
        return { data: Array.isArray(data) ? data[0] ?? null : data, error: null };
      return { data, error: null, ...res.count !== undefined ? { count: res.count } : {} };
    };
    const b = {
      select: (cols = "*") => (q.select = cols, b),
      eq: (col, val) => (q.filters.push(`eq.${col}=${enc(val)}`), b),
      neq: (col, val) => (q.filters.push(`neq.${col}=${enc(val)}`), b),
      gt: (col, val) => (q.filters.push(`gt.${col}=${enc(val)}`), b),
      gte: (col, val) => (q.filters.push(`gte.${col}=${enc(val)}`), b),
      lt: (col, val) => (q.filters.push(`lt.${col}=${enc(val)}`), b),
      lte: (col, val) => (q.filters.push(`lte.${col}=${enc(val)}`), b),
      like: (col, val) => (q.filters.push(`like.${col}=${enc(val)}`), b),
      ilike: (col, val) => (q.filters.push(`ilike.${col}=${enc(val)}`), b),
      is: (col, val) => (q.filters.push(`is.${col}=${enc(val)}`), b),
      in: (col, vals) => (q.filters.push(`in.${col}=${vals.map(enc).join(",")}`), b),
      not: (col, op, val) => (q.filters.push(`not.${col}.${op}=${enc(val)}`), b),
      or: (clause) => (q.filters.push(`or=${enc(clause)}`), b),
      filter: (col, op, val) => (q.filters.push(`${op}.${col}=${enc(val)}`), b),
      order: (col, { ascending = true } = {}) => (q.order = `${col}.${ascending ? "asc" : "desc"}`, b),
      limit: (n) => (q.limit = n, b),
      offset: (n) => (q.offset = n, b),
      range: (from, to) => (q.offset = from, q.limit = to - from + 1, b),
      count: (type = "exact") => (q.count = type, b),
      single: () => (_single = true, b),
      maybeSingle: () => (_maybeSingle = true, b),
      vec: (embedding, limit = 10) => (q.vec = JSON.stringify(embedding), q.limit = limit, b),
      then: (res, rej) => resolve().then(res, rej)
    };
    return b;
  };
  const wrap = (p) => p.then((r) => r?.error !== undefined ? r : { data: r, error: null });
  const from = (table) => ({
    select: (cols = "*") => Q(table).select(cols),
    insert: (data) => wrap(req(`rest/v1/${enc(table)}`, { method: "POST", body: JSON.stringify(Array.isArray(data) ? data : [data]) })),
    upsert: (data) => {
      const rows = Array.isArray(data) ? data : [data];
      const withIds = rows.map((r) => ({ ...r, id: r.id ?? crypto.randomUUID() }));
      const doRow = async (r) => {
        const existing = await req(`rest/v1/${enc(table)}?eq.id=${encodeURIComponent(r.id)}`);
        if (existing?.error)
          return existing;
        if (existing?.data?.length) {
          return req(`rest/v1/${enc(table)}?eq.id=${encodeURIComponent(r.id)}`, { method: "PATCH", body: JSON.stringify(r) });
        }
        return req(`rest/v1/${enc(table)}`, { method: "POST", body: JSON.stringify([r]) });
      };
      return wrap(Promise.all(withIds.map(doRow)).then((results) => {
        const firstError = results.find((r) => r?.error)?.error ?? null;
        return { data: results.flatMap((r) => r?.data ?? []), error: firstError };
      }));
    },
    update: (data) => Q(table, "PATCH", data),
    delete: () => Q(table, "DELETE", null)
  });
  const auth = {
    signIn: () => keypair.signIn(),
    signUp: ({ email, password, options }) => req("auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password, data: options?.data }) }).then((r) => {
      if (r.data?.session) {
        setSession_(r.data.session);
        emit("SIGNED_IN", session);
      }
      return r;
    }),
    signInWithPassword: ({ email, password }) => req("auth/v1/token", { method: "POST", body: JSON.stringify({ email, password }) }).then((r) => {
      if (r.data?.session) {
        setSession_(r.data.session);
        emit("SIGNED_IN", session);
      }
      return r;
    }),
    signOut: () => req("auth/v1/logout", { method: "POST" }).then((r) => {
      setSession_(null);
      emit("SIGNED_OUT", null);
      return r;
    }),
    getUser: () => req("auth/v1/user"),
    getSession: () => Promise.resolve({ data: { session }, error: null }),
    refreshSession: (refreshToken) => {
      const rt = refreshToken ?? session?.refresh_token;
      if (!rt)
        return Promise.resolve({ data: null, error: { message: "No refresh token available" } });
      return req("auth/v1/token", { method: "POST", body: JSON.stringify({ refresh_token: rt }) }).then((r) => {
        if (r.data?.session) {
          setSession_(r.data.session);
          emit("TOKEN_REFRESHED", session);
        }
        return r;
      });
    },
    updateUser: (attrs) => req("auth/v1/update", { method: "PATCH", body: JSON.stringify(attrs) }).then((r) => {
      if (r.data?.user) {
        if (session)
          session = { ...session, user: r.data.user };
        emit("USER_UPDATED", session);
      }
      return r;
    }),
    setSession: (s) => {
      setSession_(s);
      return Promise.resolve({ data: { session: s }, error: null });
    },
    resetPasswordForEmail: (email) => req("auth/v1/recover", { method: "POST", body: JSON.stringify({ email }) }),
    onAuthStateChange: (cb) => {
      authListeners.push(cb);
      cb("INITIAL_SESSION", session);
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
    let ws = null;
    let manualClose = false;
    let reconnectTimer = null;
    const wsUrl = base.replace(/^http/, "ws") + "/realtime/v1/websocket";
    const ch = {
      on: (type, opts, cb) => {
        handlers.push({ event: opts.event, table: opts.table, cb });
        return ch;
      },
      subscribe: (statusCb) => {
        manualClose = false;
        const connectWs = () => {
          const url = token ? `${wsUrl}?token=${encodeURIComponent(token)}` : wsUrl;
          ws = new globalThis.WebSocket(url);
          ws.onopen = () => {
            const tables = [...new Set(handlers.map((h) => h.table))];
            for (const t of tables)
              ws.send(JSON.stringify({ type: "subscribe", table: t }));
            statusCb?.("SUBSCRIBED");
          };
          ws.onmessage = (e) => {
            try {
              const msg = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString());
              for (const h of handlers) {
                if (h.table === msg.table && (h.event === "*" || h.event === msg.eventType))
                  h.cb(msg);
              }
            } catch {}
          };
          ws.onerror = () => statusCb?.("CHANNEL_ERROR");
          ws.onclose = () => {
            statusCb?.("CLOSED");
            if (!manualClose) {
              clearTimeout(reconnectTimer);
              reconnectTimer = setTimeout(connectWs, 1000);
            }
          };
        };
        connectWs();
        channels.set(name, ch);
        return ch;
      },
      unsubscribe: () => {
        manualClose = true;
        clearTimeout(reconnectTimer);
        ws?.close();
        channels.delete(name);
      }
    };
    return ch;
  };
  const removeAllChannels = () => {
    for (const ch of channels.values())
      ch.unsubscribe();
  };
  return { from, auth, channel, removeAllChannels };
};
var sdk_default = BB;

// src/cli.ts
var BASE_URL = process.env.BUSYBASE_URL || `http://localhost:${process.env.BUSYBASE_PORT || 54321}`;
var KEY = process.env.BUSYBASE_KEY || "local";
var [cmd, ...args] = process.argv.slice(2);
var db2 = sdk_default(BASE_URL, KEY);
var done = (r) => {
  console.log(JSON.stringify(r, null, 2));
  if (r?.error)
    process.exit(1);
};
var die = (msg) => {
  console.error("Error:", msg);
  process.exit(1);
};
var parseFilter = (q, filters) => {
  for (const f of filters) {
    const eq = f.indexOf("=");
    if (eq < 1)
      die(`Invalid filter "${f}" (expected col=value)`);
    q.eq(f.slice(0, eq), f.slice(eq + 1));
  }
  return q;
};
var parseJsonArg = (s, label) => {
  try {
    return JSON.parse(s);
  } catch (e) {
    die(`Invalid JSON for ${label}: ${e instanceof Error ? e.message : String(e)}`);
  }
};
if (cmd === "serve") {
  await init_server().then(() => ({}));
} else if (cmd === "signup") {
  const [email, password] = args;
  if (!email || !password)
    die("Usage: busybase signup <email> <password>");
  const r = await db2.auth.signUp({ email, password });
  done(r);
} else if (cmd === "signin") {
  const [email, password] = args;
  if (!email || !password)
    die("Usage: busybase signin <email> <password>");
  const r = await db2.auth.signInWithPassword({ email, password });
  done(r);
} else if (cmd === "user") {
  const r = await db2.auth.getUser();
  done(r);
} else if (cmd === "insert") {
  const [table, jsonStr] = args;
  if (!table || !jsonStr)
    die("Usage: busybase insert <table> <json>");
  const data = parseJsonArg(jsonStr, "insert body");
  const r = await db2.from(table).insert(data);
  done(r);
} else if (cmd === "query") {
  const [table, ...filters] = args;
  if (!table)
    die("Usage: busybase query <table> [col=val ...]");
  let q = db2.from(table).select("*");
  q = parseFilter(q, filters);
  const r = await q;
  done(r);
} else if (cmd === "update") {
  const [table, jsonStr, ...filters] = args;
  if (!table || !jsonStr)
    die("Usage: busybase update <table> <json> [col=val ...]");
  const data = parseJsonArg(jsonStr, "update body");
  let q = db2.from(table).update(data);
  q = parseFilter(q, filters);
  const r = await q;
  done(r);
} else if (cmd === "delete") {
  const [table, ...filters] = args;
  if (!table || !filters.length)
    die("Usage: busybase delete <table> <col=val> ...");
  let q = db2.from(table).delete();
  q = parseFilter(q, filters);
  const r = await q;
  done(r);
} else if (cmd === "vec") {
  const [table, jsonStr, limitStr] = args;
  if (!table || !jsonStr)
    die("Usage: busybase vec <table> <embedding-json> [limit]");
  const embedding = parseJsonArg(jsonStr, "embedding");
  if (!Array.isArray(embedding) || !embedding.every((n) => typeof n === "number"))
    die("Embedding must be a JSON array of numbers, e.g. '[1,0,0,0]'");
  const vecLimit = limitStr === undefined ? 10 : parseInt(limitStr, 10);
  if (!Number.isFinite(vecLimit) || vecLimit < 0)
    die(`Invalid limit: ${limitStr}`);
  const r = await db2.from(table).select("*").vec(embedding, vecLimit);
  done(r);
} else if (cmd === "test") {
  let pass = 0, fail = 0;
  const check = (name, ok, got) => {
    if (ok) {
      console.log(`  \u2713 ${name}`);
      pass++;
    } else {
      console.error(`  \u2717 ${name}`, got !== undefined ? JSON.stringify(got).slice(0, 120) : "");
      fail++;
    }
  };
  console.log(`
Testing against ${BASE_URL}
`);
  console.log("[auth.keypair \u2014 anonymous sign-in]");
  const kp1 = await db2.auth.keypair.signIn();
  check("keypair signIn returns {data,error}", kp1.data !== undefined && "error" in kp1, kp1);
  check("keypair user.id exists", !!kp1.data?.user?.id, kp1.data?.user);
  check("keypair session.access_token", !!kp1.data?.session?.access_token, kp1.data?.session);
  check("keypair session.refresh_token", !!kp1.data?.session?.refresh_token, kp1.data?.session);
  check("keypair session.expires_at is number", typeof kp1.data?.session?.expires_at === "number", kp1.data?.session);
  console.log(`
[auth.keypair \u2014 same key = same user]`);
  const exported = db2.auth.keypair.export();
  const db22 = sdk_default(BASE_URL, "local");
  const kp2 = await db22.auth.keypair.restore(exported.privkey, exported.pubkey);
  check("restore returns same user.id", kp2.data?.user?.id === kp1.data?.user?.id, { kp1: kp1.data?.user?.id, kp2: kp2.data?.user?.id });
  console.log(`
[auth.keypair \u2014 new keypair = new user]`);
  const db3 = sdk_default(BASE_URL, "local");
  const kp3 = await db3.auth.keypair.signIn();
  check("different keypair = different user", kp3.data?.user?.id !== kp1.data?.user?.id, { id1: kp1.data?.user?.id, id3: kp3.data?.user?.id });
  console.log(`
[keypair user \u2014 progressively add email]`);
  const dbKp = sdk_default(BASE_URL, "local");
  await dbKp.auth.keypair.restore(exported.privkey, exported.pubkey);
  const upgr = await dbKp.auth.updateUser({ email: `keypair_${Date.now()}@test.com`, data: { name: "Anon" } });
  check("updateUser on keypair account works", !!upgr.data?.user?.email, upgr.data);
  check("metadata stored", upgr.data?.user?.user_metadata?.name === "Anon", upgr.data?.user);
  console.log(`
[auth.signUp]`);
  const rawEmail = `Test_${Date.now()}@BB.com`;
  const su = await db2.auth.signUp({ email: rawEmail, password: "pass123" });
  check("returns {data,error}", su.data !== undefined && "error" in su, su);
  check("data.user has id", !!su.data?.user?.id, su.data);
  check("email lowercased", su.data?.user?.email === rawEmail.toLowerCase(), su.data?.user);
  check("user has role=authenticated", su.data?.user?.role === "authenticated", su.data?.user);
  check("user has user_metadata", typeof su.data?.user?.user_metadata === "object", su.data?.user);
  check("user has app_metadata", typeof su.data?.user?.app_metadata === "object", su.data?.user);
  check("user has created_at", !!su.data?.user?.created_at, su.data?.user);
  const email = su.data?.user?.email;
  console.log(`
[auth.signInWithPassword]`);
  const si = await db2.auth.signInWithPassword({ email, password: "pass123" });
  check("returns {data,error}", si.data !== undefined && "error" in si, si);
  check("data.session.access_token", !!si.data?.session?.access_token, si.data);
  check("data.session.refresh_token", !!si.data?.session?.refresh_token, si.data?.session);
  check("data.session.expires_at is number", typeof si.data?.session?.expires_at === "number", si.data?.session);
  check("data.session.expires_in = 604800", si.data?.session?.expires_in === 604800, si.data?.session);
  check("data.user.email matches", si.data?.user?.email === email, si.data?.user);
  check("data.user.last_sign_in_at", !!si.data?.user?.last_sign_in_at, si.data?.user);
  console.log(`
[auth.signInWithPassword - bad creds]`);
  const bad = await db2.auth.signInWithPassword({ email, password: "wrong" });
  check("error on bad creds", !!bad.error, bad);
  console.log(`
[auth.getUser]`);
  const gu = await db2.auth.getUser();
  check("returns {data,error}", gu.data !== undefined && "error" in gu, gu);
  check("data.user.email matches", gu.data?.user?.email === email, gu.data);
  console.log(`
[auth.getSession]`);
  const gs = await db2.auth.getSession();
  check("returns {data,error}", gs.data !== undefined && "error" in gs, gs);
  check("data.session.access_token", !!gs.data?.session?.access_token, gs.data);
  check("data.session.refresh_token", !!gs.data?.session?.refresh_token, gs.data?.session);
  console.log(`
[auth.updateUser]`);
  const uu = await db2.auth.updateUser({ data: { name: "Alice" } });
  check("returns {data,error}", uu.data !== undefined && "error" in uu, uu);
  check("user_metadata updated", uu.data?.user?.user_metadata?.name === "Alice", uu.data?.user);
  console.log(`
[auth.onAuthStateChange]`);
  let fired = false;
  const { data: { subscription } } = db2.auth.onAuthStateChange((event, sess) => {
    fired = true;
  });
  await Bun.sleep(10);
  check("INITIAL_SESSION fires", fired);
  subscription.unsubscribe();
  const tbl = `test_${Date.now()}`;
  console.log(`
[from.insert \u2014 table: ${tbl}]`);
  const ins1 = await db2.from(tbl).insert({ name: "Alice", score: "10" });
  check("returns {data,error}", ins1.data !== undefined && "error" in ins1, ins1);
  check("data[0].name = Alice", ins1.data?.[0]?.name === "Alice", ins1.data);
  const ins2 = await db2.from(tbl).insert([{ name: "Bob", score: "20" }, { name: "Carol", score: "30" }]);
  check("batch insert data.length=2", ins2.data?.length === 2, ins2.data);
  console.log(`
[from.select]`);
  const all = await db2.from(tbl).select("*");
  check("returns {data,error}", all.data !== undefined && "error" in all, all);
  check("data.length=3", all.data?.length === 3, all.data);
  console.log(`
[filters]`);
  const feq = await db2.from(tbl).select("*").eq("name", "Alice");
  check(".eq \u2014 1 row", feq.data?.length === 1, feq.data);
  const fneq = await db2.from(tbl).select("*").neq("name", "Alice");
  check(".neq \u2014 2 rows", fneq.data?.length === 2, fneq.data);
  const fin = await db2.from(tbl).select("*").in("name", ["Alice", "Bob"]);
  check(".in \u2014 2 rows", fin.data?.length === 2, fin.data);
  const flike = await db2.from(tbl).select("*").like("name", "Ali%");
  check(".like \u2014 1 row", flike.data?.length === 1, flike.data);
  const for_ = await db2.from(tbl).select("*").or("name.eq.Alice,name.eq.Bob");
  check(".or \u2014 2 rows", for_.data?.length === 2, for_.data);
  const fnot = await db2.from(tbl).select("*").not("name", "eq", "Alice");
  check(".not \u2014 2 rows", fnot.data?.length === 2, fnot.data);
  console.log(`
[modifiers]`);
  const ord = await db2.from(tbl).select("*").order("name", { ascending: true });
  check(".order asc \u2014 first=Alice", ord.data?.[0]?.name === "Alice", ord.data);
  const lim = await db2.from(tbl).select("*").limit(2);
  check(".limit(2) \u2014 2 rows", lim.data?.length === 2, lim.data);
  const off = await db2.from(tbl).select("*").order("name", { ascending: true }).offset(1).limit(1);
  check(".offset(1) \u2014 Bob", off.data?.[0]?.name === "Bob", off.data);
  const rng = await db2.from(tbl).select("*").order("name", { ascending: true }).range(0, 1);
  check(".range(0,1) \u2014 2 rows", rng.data?.length === 2, rng.data);
  const cnt = await db2.from(tbl).select("*").count("exact");
  check(".count \u2014 count=3", cnt.count === 3, cnt);
  const sng = await db2.from(tbl).select("*").eq("name", "Alice").single();
  check(".single() \u2014 returns object", !Array.isArray(sng.data) && sng.data?.name === "Alice", sng.data);
  const ms = await db2.from(tbl).select("*").eq("name", "Nobody").maybeSingle();
  check(".maybeSingle() \u2014 null if no rows", ms.data === null && !ms.error, ms);
  const sel = await db2.from(tbl).select("name");
  check(".select(cols) \u2014 only name key", sel.data?.[0] && Object.keys(sel.data[0]).length === 1, sel.data?.[0]);
  console.log(`
[vector search]`);
  const vecTbl = `vec_${Date.now()}`;
  await db2.from(vecTbl).insert([
    { label: "cats", vector: JSON.stringify([0.9, 0.1, 0, 0]) },
    { label: "dogs", vector: JSON.stringify([0.1, 0.9, 0, 0]) },
    { label: "no_vector" }
  ]);
  const vecRes = await db2.from(vecTbl).select("*").vec([0.85, 0.15, 0, 0], 5);
  check(".vec \u2014 returns {data,error}", vecRes.data !== undefined && "error" in vecRes, vecRes);
  check(".vec \u2014 closest match is cats", vecRes.data?.[0]?.label === "cats", vecRes.data);
  check(".vec \u2014 includes _distance", typeof vecRes.data?.[0]?._distance === "number", vecRes.data?.[0]);
  check(".vec \u2014 excludes rows without a vector", vecRes.data?.every((r) => r.label !== "no_vector"), vecRes.data);
  check(".vec \u2014 sorted ascending by _distance", (vecRes.data?.length ?? 0) < 2 || vecRes.data[0]._distance <= vecRes.data[1]._distance, vecRes.data);
  const vecLimited = await db2.from(vecTbl).select("*").vec([0.85, 0.15, 0, 0], 1);
  check(".vec \u2014 limit respected", vecLimited.data?.length === 1, vecLimited.data);
  console.log(`
[column validation]`);
  const badSelectNonEmpty = await db2.from(tbl).select("bogus_col");
  check("select unknown column (non-empty result set) \u2014 400", !!badSelectNonEmpty.error, badSelectNonEmpty);
  const badOrderNonEmpty = await db2.from(tbl).select("*").order("bogus_col");
  check("order unknown column (non-empty result set) \u2014 400", !!badOrderNonEmpty.error, badOrderNonEmpty);
  const badSelectEmpty = await db2.from(tbl).select("bogus_col").eq("name", "NoSuchPersonAtAll");
  check("select unknown column (empty result set) \u2014 400", !!badSelectEmpty.error, badSelectEmpty);
  const badOrderEmpty = await db2.from(tbl).select("*").eq("name", "NoSuchPersonAtAll").order("bogus_col");
  check("order unknown column (empty result set) \u2014 400", !!badOrderEmpty.error, badOrderEmpty);
  const goodSelectEmpty = await db2.from(tbl).select("name").eq("name", "NoSuchPersonAtAll");
  check("select known column (empty result set) \u2014 ok", !goodSelectEmpty.error, goodSelectEmpty);
  console.log(`
[update + delete]`);
  const upd = await db2.from(tbl).update({ score: "99" }).eq("name", "Alice");
  check(".update.eq \u2014 score=99", upd.data?.[0]?.score === "99", upd.data);
  const del = await db2.from(tbl).delete().eq("name", "Carol");
  check(".delete.eq \u2014 ok", !del.error, del);
  const afterDel = await db2.from(tbl).select("*");
  check("2 rows remain after delete", afterDel.data?.length === 2, afterDel.data);
  console.log(`
[Prefer: return=minimal]`);
  const minRes = await globalThis.fetch(`${BASE_URL}/rest/v1/${tbl}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ name: "Dave", score: "5" })
  });
  check("POST return=minimal \u2192 204", minRes.status === 204, minRes.status);
  console.log(`
[Content-Range header]`);
  const crRes = await globalThis.fetch(`${BASE_URL}/rest/v1/${tbl}?count=exact`);
  check("Content-Range header present", crRes.headers.has("content-range"), crRes.headers.get("content-range"));
  console.log(`
[auth.signOut]`);
  await db2.auth.signOut();
  const afterOut = await db2.auth.getUser();
  check("getUser after signOut = error", !!afterOut.error, afterOut);
  console.log(`
[auth.setSession]`);
  const ss = await db2.auth.setSession({ access_token: "fake", refresh_token: "fake" });
  check("setSession returns {data,error}", ss.data !== undefined && "error" in ss, ss);
  const rpf = await db2.auth.resetPasswordForEmail("anyone@example.com");
  check("resetPasswordForEmail hits real /auth/v1/recover endpoint", !rpf.error, rpf);
  const rtTbl = `rt_${Date.now()}`;
  console.log(`
[realtime \u2014 table: ${rtTbl}]`);
  const wsUrl = BASE_URL.replace(/^http/, "ws") + "/realtime/v1/websocket";
  const wsWait = (ws, eventName) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${eventName}`)), 3000);
    ws[`on${eventName}`] = (e) => {
      clearTimeout(t);
      res(e);
    };
  });
  const ws1 = new globalThis.WebSocket(wsUrl);
  await wsWait(ws1, "open");
  ws1.send(JSON.stringify({ type: "subscribe", table: rtTbl }));
  const recv1 = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout INSERT event")), 3000);
    ws1.onmessage = (e) => {
      clearTimeout(t);
      res(JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()));
    };
  });
  await db2.from(rtTbl).insert({ name: "rt_alice", score: "1" });
  let rtMsg;
  try {
    rtMsg = await recv1;
  } catch {
    rtMsg = null;
  }
  check("realtime INSERT event received", rtMsg?.eventType === "INSERT", rtMsg);
  check("realtime INSERT event.table correct", rtMsg?.table === rtTbl, rtMsg);
  check("realtime INSERT event.new has name", rtMsg?.new?.name === "rt_alice", rtMsg);
  check("realtime INSERT event.old is null", rtMsg?.old === null, rtMsg);
  const recv2 = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout UPDATE event")), 3000);
    ws1.onmessage = (e) => {
      clearTimeout(t);
      res(JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()));
    };
  });
  await db2.from(rtTbl).update({ score: "99" }).eq("name", "rt_alice");
  let rtUpd;
  try {
    rtUpd = await recv2;
  } catch {
    rtUpd = null;
  }
  check("realtime UPDATE event received", rtUpd?.eventType === "UPDATE", rtUpd);
  check("realtime UPDATE new.score=99", rtUpd?.new?.score === "99", rtUpd);
  check("realtime UPDATE old.score=1", rtUpd?.old?.score === "1", rtUpd);
  const recv3 = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout DELETE event")), 3000);
    ws1.onmessage = (e) => {
      clearTimeout(t);
      res(JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()));
    };
  });
  await db2.from(rtTbl).delete().eq("name", "rt_alice");
  let rtDel;
  try {
    rtDel = await recv3;
  } catch {
    rtDel = null;
  }
  check("realtime DELETE event received", rtDel?.eventType === "DELETE", rtDel);
  check("realtime DELETE event.new is null", rtDel?.new === null, rtDel);
  check("realtime DELETE old.name=rt_alice", rtDel?.old?.name === "rt_alice", rtDel);
  ws1.close();
  const rtAuthTbl = `rtauth_${Date.now()}`;
  const kpReauth = await db2.auth.keypair.signIn();
  const authToken = kpReauth.data?.session?.access_token;
  const ws2 = new globalThis.WebSocket(`${wsUrl}?token=${authToken}`);
  await wsWait(ws2, "open");
  ws2.send(JSON.stringify({ type: "subscribe", table: rtAuthTbl }));
  const recv4 = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout authenticated subscribe INSERT")), 3000);
    ws2.onmessage = (e) => {
      clearTimeout(t);
      res(JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()));
    };
  });
  await db2.from(rtAuthTbl).insert({ name: "auth_probe" });
  let rtAuthMsg;
  try {
    rtAuthMsg = await recv4;
  } catch {
    rtAuthMsg = null;
  }
  check("realtime subscribe with ?token= still receives events", rtAuthMsg?.eventType === "INSERT", rtAuthMsg);
  ws2.close();
  const rtTbl2 = `rt2_${Date.now()}`;
  const chEvents = [];
  const ch = db2.channel("test-ch").on("postgres_changes", { event: "*", schema: "public", table: rtTbl2 }, (payload) => chEvents.push(payload)).subscribe();
  await Bun.sleep(200);
  await db2.from(rtTbl2).insert({ label: "sdk_test" });
  await Bun.sleep(300);
  check("SDK channel INSERT event received", chEvents.some((e) => e.eventType === "INSERT" && e.new?.label === "sdk_test"), chEvents);
  ch.unsubscribe();
  console.log(`
${"=".repeat(40)}`);
  console.log(`${pass} passed, ${fail} failed`);
  if (fail > 0)
    process.exit(1);
} else if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log(`BusyBase CLI

Commands:
  serve                            Start the server
  test                             Run full SDK test suite
  signup <email> <pass>            Register user
  signin <email> <pass>            Sign in
  user                             Get current user
  insert <table> <json>            Insert row(s)
  query <table> [col=val ...]      Query with filters
  update <table> <json> [col=val]  Update rows
  delete <table> <col=val> ...     Delete rows
  vec <table> <embedding-json> [limit]  Vector similarity search

Environment:
  BUSYBASE_URL   Server URL (default: http://localhost:54321)
  BUSYBASE_KEY   API key (default: local)
  BUSYBASE_DIR   Data dir for 'serve' (default: busybase_data)
  BUSYBASE_PORT  Port for 'serve' (default: 54321)
`);
} else {
  console.error(`Unknown command: ${cmd}`);
  process.exit(1);
}
