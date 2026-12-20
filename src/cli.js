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

// src/query.ts
class QueryBuilder {
  state;
  exec;
  mode = "many";
  head = false;
  shouldThrow = false;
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
var quoteListValue = (v) => {
  const s = String(v);
  return /[",()\s]/.test(s) || s === "" ? `"${s.replace(/"/g, '""')}"` : s;
}, cleanSelect = (cols) => {
  let quoted = false, out = "";
  for (const ch of cols) {
    if (ch === '"')
      quoted = !quoted;
    if (!quoted && /\s/.test(ch))
      continue;
    out += ch;
  }
  return out || "*";
}, filterValue = (v) => v === null ? "null" : String(v), multipleRows = (n) => ({
  message: n ? "JSON object requested, multiple rows returned" : "JSON object requested, no rows returned",
  code: 406,
  details: `Results contain ${n} rows`
}), makeTable = (exec, table) => ({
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
}), toParams = (s) => {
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
}, toQueryString = (s) => toParams(s).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&"), preferHeader = (s) => s.prefer.size ? { Prefer: [...s.prefer].join(",") } : {}, parseContentRangeTotal = (h) => {
  const total = h?.split("/")[1];
  return total && total !== "*" && /^\d+$/.test(total) ? parseInt(total, 10) : undefined;
}, compare = (a, b) => {
  const na = Number(a), nb = Number(b);
  if (a !== null && a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb))
    return na - nb;
  const sa = String(a);
  return sa < b ? -1 : sa > b ? 1 : 0;
}, matchesChangeFilter = (filter, payload) => {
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
}, listenerMatches = (h, p) => h.table === p.table && (h.event === "*" || h.event === p.eventType) && matchesChangeFilter(h.filter, p);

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
var DIR, CORS_ORIGIN, cors, json = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...cors, ...extra } }), ok = (data, status = 200, extra = {}) => json({ data, error: null }, status, extra), err = (msg, code = 400, hint = "") => json({ data: null, error: { message: msg, hint, code } }, code), INTERNAL_TABLES, IDENT, validIdent = (s) => typeof s === "string" && IDENT.test(s), validId = (s) => validIdent(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_"), assertIdent = (s, label) => {
  if (!validIdent(s))
    throw new TypeError(`Invalid ${label}: ${s}`);
}, qid = (s) => `"${s}"`, isUniqueViolation = (e) => /UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e)), openClient = (dir) => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
}, initAuthTablesFor = async (client) => {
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
}, tableExistsIn = async (client, name) => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
}, openTblIn = async (client, name) => await tableExistsIn(client, name) ? name : null, getColumnsIn = async (client, name) => {
  assertIdent(name, "table name");
  const info = await client.execute(`PRAGMA table_info(${qid(name)})`);
  return new Map(info.rows.map((r) => [String(r.name), String(r.type ?? "").toUpperCase()]));
}, inferColumnType = (v) => {
  if (typeof v === "boolean")
    return "BOOLEAN";
  if (typeof v === "number")
    return Number.isInteger(v) ? "INTEGER" : "REAL";
  if (typeof v === "bigint")
    return "INTEGER";
  if (v !== null && typeof v === "object")
    return "JSON";
  return "TEXT";
}, affinityOf = (decl) => {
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
}, isNumericColumn = (decl) => {
  if (decl === undefined)
    return false;
  const a = affinityOf(decl);
  return decl !== "JSON" && (a === "INTEGER" || a === "REAL" || a === "NUMERIC");
}, encodeValue = (v, decl = "TEXT") => {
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
}, decodeValue = (v, decl) => {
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
}, decodeRow = (row, cols) => {
  const out = {};
  for (const k of Object.keys(row))
    out[k] = decodeValue(row[k], cols.get(k));
  return out;
}, decodeResult = (r, cols) => r.rows.map((row) => decodeRow(row, cols)), sampleRow = (rows) => {
  const sample = {};
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (!(k in sample) || sample[k] == null && v != null)
        sample[k] = v;
    }
  }
  return sample;
}, mkTblIn = async (client, name, row) => {
  assertIdent(name, "table name");
  for (const k of Object.keys(row))
    assertIdent(k, "column name");
  const cols = Object.keys(row).map((k) => `${qid(k)} ${inferColumnType(row[k])}`).join(", ");
  await client.execute(`CREATE TABLE IF NOT EXISTS ${qid(name)} (${cols})`);
  return name;
}, ensureColsIn = async (client, name, row) => {
  const existing = await getColumnsIn(client, name);
  for (const k of Object.keys(row)) {
    if (existing.has(k))
      continue;
    assertIdent(k, "column name");
    await client.execute(`ALTER TABLE ${qid(name)} ADD COLUMN ${qid(k)} ${inferColumnType(row[k])}`).catch(() => {});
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
    const cols = await getColumnsIn(client, name);
    if (cols.has("id")) {
      await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(`uq_${name}_id`)} ON ${qid(name)} (${qid("id")})`).catch(() => {});
    }
    return cols;
  });
  locks.set(name, next.catch(() => {}));
  return next;
}, ensureUniqueIndexIn = async (client, table, cols) => {
  assertIdent(table, "table name");
  for (const c of cols)
    assertIdent(c, "column name");
  const name = `uq_${table}_${cols.join("_")}`;
  await client.execute(`CREATE UNIQUE INDEX IF NOT EXISTS ${qid(name)} ON ${qid(table)} (${cols.map(qid).join(", ")})`).catch(() => {});
}, runAll = async (client, stmts) => {
  if (!stmts.length)
    return [];
  if (stmts.length === 1)
    return [await client.execute(stmts[0])];
  return client.batch(stmts, "write");
}, insertStmt = (name, row, cols, conflict) => {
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
}, insertRowsIn = async (client, name, rows, cols, conflict) => {
  assertIdent(name, "table name");
  const results = await runAll(client, rows.map((row) => insertStmt(name, row, cols, conflict)));
  return results.flatMap((r) => decodeResult(r, cols));
}, dbInsertIn = async (client, name, row) => {
  assertIdent(name, "table name");
  const keys = Object.keys(row);
  for (const k of keys)
    assertIdent(k, "column name");
  await client.execute({
    sql: `INSERT INTO ${qid(name)} (${keys.map(qid).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    args: keys.map((k) => encodeValue(row[k]))
  });
}, setClause = (data, cols) => {
  const keys = Object.keys(data).filter((k) => k !== "id");
  for (const k of keys)
    assertIdent(k, "column name");
  if (!keys.length)
    return null;
  return { sql: keys.map((k) => `${qid(k)}=?`).join(", "), args: keys.map((k) => encodeValue(data[k], cols.get(k))) };
}, dbUpdateByIdIn = async (client, name, id, data) => {
  assertIdent(name, "table name");
  const set = setClause(data, new Map);
  if (!set)
    return;
  await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=?`, args: [...set.args, id] });
}, updateRowsByIdIn = async (client, name, changes, cols) => {
  assertIdent(name, "table name");
  const stmts = [];
  for (const { id, data } of changes) {
    const set = setClause(data, cols);
    stmts.push(set ? { sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${qid("id")}=? RETURNING *`, args: [...set.args, id] } : { sql: `SELECT * FROM ${qid(name)} WHERE ${qid("id")}=?`, args: [id] });
  }
  return (await runAll(client, stmts)).flatMap((r) => decodeResult(r, cols));
}, updateWhereIn = async (client, name, data, whereSql, args, cols) => {
  assertIdent(name, "table name");
  const set = setClause(data, cols);
  if (!set)
    return selectRowsIn(client, name, whereSql, args, cols);
  const r = await client.execute({ sql: `UPDATE ${qid(name)} SET ${set.sql} WHERE ${whereSql} RETURNING *`, args: [...set.args, ...args] });
  return decodeResult(r, cols);
}, deleteWhereIn = async (client, name, whereSql, args, cols, ids) => {
  assertIdent(name, "table name");
  const idClause = ids ? ` AND ${qid("id")} IN (SELECT value FROM json_each(?))` : "";
  const r = await client.execute({
    sql: `DELETE FROM ${qid(name)} WHERE (${whereSql})${idClause} RETURNING *`,
    args: [...args, ...ids ? [JSON.stringify(ids)] : []]
  });
  return decodeResult(r, cols);
}, selectRowsIn = async (client, table, whereSql, args, cols, opts = {}) => {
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
}, countRowsIn = async (client, table, whereSql, args) => {
  assertIdent(table, "table name");
  const r = await client.execute({ sql: `SELECT COUNT(*) AS n FROM ${qid(table)} WHERE ${whereSql || "1"}`, args });
  return Number(r.rows[0]?.n ?? 0);
}, tableNamesIn = async (client) => {
  const r = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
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
}, vecSearchIn = async (client, table, whereSql, args, cols, embedding, limit, outerOrderSql) => {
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
  email_confirmed_at: u.email ? u.created : null,
  is_anonymous: !u.email
}), SESSION_TTL_MS, makeSession = (token, refresh, exp, user) => ({
  access_token: token,
  refresh_token: refresh,
  token_type: "bearer",
  expires_in: Math.max(0, Math.round((exp - Date.now()) / 1000)),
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
  const exp = Date.now() + SESSION_TTL_MS;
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
}, bearerToken = (r) => {
  const header = r.headers.get("Authorization");
  if (!header)
    return null;
  const m = header.match(/^\s*Bearer\s+(\S+)\s*$/i);
  return m ? m[1] : null;
}, getUserByTokenIn = async (client, token) => {
  if (!token)
    return null;
  const s = await findSessionByTokenIn(client, token);
  if (!s)
    return null;
  const users = await client.execute({ sql: "SELECT * FROM _users WHERE id = ?", args: [s.uid] });
  return users.rows[0] ? makeUser(users.rows[0]) : null;
}, getUserFromRequestIn = (client, r) => getUserByTokenIn(client, bearerToken(r)), sweepExpiredIn = async (client) => {
  const now = Date.now();
  await client.execute({ sql: "DELETE FROM _sessions WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _nonces WHERE exp < ?", args: [now] }).catch(() => {});
  await client.execute({ sql: "DELETE FROM _reset_tokens WHERE exp < ?", args: [now] }).catch(() => {});
}, OPS, RANGE_OPS, isNumericLiteral = (v) => v.trim() !== "" && Number.isFinite(Number(v)), typeOf = (columns, col) => columns instanceof Map ? columns.get(col) : undefined, bindFor = (decl, v) => {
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
}, cmpExprArgs = (col, s, v, args, decl) => {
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
}, parseInList = (s) => {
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
}, splitTopLevel = (s) => {
  const out = [];
  let depth = 0, quoted = false, cur = "";
  for (const ch of s) {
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
}, RESERVED_PARAMS, FILTER_OPS, toFilterArgs = (p, columns) => {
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
    return condition(m[1], m[3], m[4], !!m[2]);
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
}, numericKeySql = (c) => `CASE WHEN typeof(${c}) IN ('integer','real') THEN 0 WHEN typeof(${c}) = 'text' AND (CASE WHEN json_valid(${c}) THEN json_type(${c}) IN ('integer','real') ELSE 0 END) THEN 0 ELSE 1 END`, parseOrder = (order, isKnown) => {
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
}, orderSql = (terms, cols) => terms.map(({ col, asc, nullsFirst }) => {
  const c = qid(col), dir = asc ? "ASC" : "DESC";
  const parts = [`(${c} IS NULL) ${nullsFirst ? "DESC" : "ASC"}`];
  const decl = cols.get(col);
  if (decl === undefined || affinityOf(decl) === "TEXT" || decl === "JSON") {
    parts.push(`${numericKeySql(c)} ${dir}`, `(CASE WHEN ${numericKeySql(c)} = 0 THEN CAST(${c} AS REAL) END) ${dir}`);
  }
  parts.push(`${c} ${dir}`);
  return parts.join(", ");
}).join(", "), defaultClient = null, getDb = () => defaultClient ??= openClient(DIR), tableNames = () => tableNamesIn(getDb());
var init_db = __esm(() => {
  DIR = process.env.BUSYBASE_DIR || "busybase_data";
  CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";
  cors = {
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,apikey,Prefer,Range,Range-Unit,X-Client-Info,Accept-Profile,Content-Profile",
    "Access-Control-Expose-Headers": "Content-Range,Content-Location,Preference-Applied",
    "Access-Control-Max-Age": "86400",
    ...CORS_ORIGIN === "*" ? {} : { Vary: "Origin" }
  };
  INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
  IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
  tableLocksByClient = new WeakMap;
  SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  OPS = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  RANGE_OPS = new Set([">", ">=", "<", "<="]);
  RESERVED_PARAMS = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey", "on_conflict", "columns"]);
  FILTER_OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in"]);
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
}, changePayload = (table, eventType, newRow, oldRow) => ({
  event: eventType,
  schema: "public",
  table,
  eventType,
  commit_timestamp: new Date().toISOString(),
  new: newRow ?? null,
  old: oldRow ?? null,
  errors: null
}), encode = (ws, f) => ws.data.vsn === "2.0.0" ? JSON.stringify([f.join_ref, f.ref, f.topic, f.event, f.payload]) : JSON.stringify(f), decode = (raw) => {
  const m = JSON.parse(raw);
  if (Array.isArray(m)) {
    const [join_ref, ref, topic, event, payload] = m;
    return { join_ref, ref, topic, event, payload };
  }
  return m && typeof m === "object" && typeof m.topic === "string" ? m : null;
}, send = (ws, f) => {
  if (!ws.data.closed)
    ws.send(encode(ws, f));
}, reply = (ws, f, status, response = {}) => send(ws, { join_ref: f.join_ref, ref: f.ref, topic: f.topic, event: "phx_reply", payload: { status, response } }), phoenixFrames = (ws, p) => {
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
}, broadcastChange = (table, eventType, newRow, oldRow) => {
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
}, currentUser = async (ws, token) => {
  const offered = typeof token === "string" && token && token !== ws.data.apikey ? token : null;
  const t = offered ?? ws.data.token;
  if (!t)
    return null;
  return await getUserByTokenIn(getDb(), t).catch(() => null) ?? undefined;
}, mayRead = async (user, table) => {
  if (!validId(table))
    return false;
  if (!hooks.canAccess)
    return true;
  return !await fireHook("canAccess", { user, table, method: "GET" });
}, resubscribeTables = (ws) => {
  const wanted = new Set;
  for (const ch of ws.data.channels?.values() ?? [])
    for (const b of ch.bindings)
      wanted.add(b.table);
  for (const t of [...ws.data.tables])
    if (!wanted.has(t))
      unsub(ws, t);
  for (const t of wanted)
    sub(ws, t);
}, handlePhoenix = async (ws, f) => {
  if (f.topic === "phoenix" && f.event === "heartbeat")
    return reply(ws, f, "ok");
  ws.data.channels ??= new Map;
  if (f.event === "phx_join") {
    const user = await currentUser(ws, f.payload?.access_token);
    if (user === undefined)
      return reply(ws, f, "error", { reason: "Invalid or expired access token" });
    const requested = Array.isArray(f.payload?.config?.postgres_changes) ? f.payload.config.postgres_changes : [];
    const bindings = [];
    for (const pc of requested) {
      const table = typeof pc?.table === "string" ? pc.table : "";
      if (!await mayRead(user, table))
        return reply(ws, f, "error", { reason: `Unauthorized or invalid table: ${table || "(none)"}` });
      ws.data.nextId = (ws.data.nextId ?? 0) + 1;
      bindings.push({ id: ws.data.nextId, event: String(pc.event ?? "*").toUpperCase() === "*" ? "*" : String(pc.event).toUpperCase(), schema: pc.schema, table, filter: pc.filter });
    }
    if (ws.data.closed)
      return;
    ws.data.user = user;
    ws.data.channels.set(f.topic, { joinRef: f.join_ref ?? f.ref, bindings });
    resubscribeTables(ws);
    return reply(ws, f, "ok", {
      postgres_changes: requested.map((pc, i) => ({ id: bindings[i].id, event: pc.event, schema: pc.schema, table: pc.table, ...pc.filter !== undefined ? { filter: pc.filter } : {} }))
    });
  }
  if (f.event === "phx_leave") {
    ws.data.channels.delete(f.topic);
    resubscribeTables(ws);
    return reply(ws, f, "ok");
  }
  if (f.event === "access_token") {
    if (typeof f.payload?.access_token === "string")
      ws.data.token = f.payload.access_token;
    return;
  }
  if (f.ref)
    reply(ws, f, "ok");
}, handleSimple = async (ws, msg) => {
  if (msg?.type === "subscribe" && typeof msg.table === "string" && msg.table) {
    if (!validId(msg.table))
      return;
    if (ws.data.token) {
      const fresh = await getUserByTokenIn(getDb(), ws.data.token).catch(() => null);
      if (!fresh)
        return;
      ws.data.user = fresh;
    }
    if (!await mayRead(ws.data.user ?? null, msg.table))
      return;
    if (ws.data.closed)
      return;
    sub(ws, msg.table);
  } else if (msg?.type === "unsubscribe" && typeof msg.table === "string" && msg.table)
    unsub(ws, msg.table);
}, wsHandlers;
var init_realtime = __esm(async () => {
  init_db();
  await init_hooks();
  registry = new Map;
  wsHandlers = {
    open(ws) {
      ws.data.tables = new Set;
      ws.data.closed = false;
    },
    message(ws, raw) {
      (async () => {
        try {
          const text = typeof raw === "string" ? raw : raw.toString();
          if (ws.data.vsn) {
            const f = decode(text);
            if (f)
              await handlePhoenix(ws, f);
          } else
            await handleSimple(ws, JSON.parse(text));
        } catch {}
      })();
    },
    close(ws) {
      ws.data.closed = true;
      ws.data.channels?.clear();
      for (const table of [...ws.data?.tables ?? []])
        unsub(ws, table);
    }
  };
});

// src/auth.ts
var authAttemptsLimiter, authFailureLimiter, importPubKey = (b64) => crypto.subtle.importKey("raw", Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { name: "Ed25519" }, false, ["verify"]), initAuthTables = (client = getDb()) => initAuthTablesFor(client), sweepExpired = async (client = getDb()) => {
  authAttemptsLimiter.sweep();
  authFailureLimiter.sweep();
  await sweepExpiredIn(client);
}, MIN_PASSWORD_LENGTH, EMAIL_RE, emailError = (email) => typeof email !== "string" || !EMAIL_RE.test(email.trim()) || email.length > 320 ? "Invalid email address" : null, passwordError = (password) => typeof password !== "string" ? "Password must be a string" : password.length < MIN_PASSWORD_LENGTH ? `Password should be at least ${MIN_PASSWORD_LENGTH} characters` : password.length > 1024 ? "Password is too long" : null, isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v), usersWhere = (client, where, args) => selectRowsIn(client, "_users", where, args, new Map), RATE_LIMITED_ACTIONS, dummyHash = null, verifyDummy = async (password) => {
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
}, handleAuthDefault = (action, req, B, ip = "unknown") => handleAuth(getDb(), action, req, B, ip);
var init_auth = __esm(async () => {
  init_db();
  await init_hooks();
  authAttemptsLimiter = makeRateLimiter(60000, 30);
  authFailureLimiter = makeRateLimiter(60000, 10);
  MIN_PASSWORD_LENGTH = Math.max(1, parseInt(process.env.BUSYBASE_MIN_PASSWORD_LENGTH || "") || 6);
  EMAIL_RE = /^[^\s@]+@[^\s@]+$/;
  RATE_LIMITED_ACTIONS = new Set(["signup", "token", "recover", "keypair"]);
});

// src/rest.ts
var isPlainRow = (r) => !!r && typeof r === "object" && !Array.isArray(r), invalidFilter = (e) => err(e instanceof Error ? e.message : "Invalid filter", 400), pageParam = (v, label) => {
  if (v === undefined)
    return -1;
  if (!/^\d+$/.test(v))
    return err(`Invalid ${label}: ${v}`, 400);
  return parseInt(v, 10);
}, sameValue = (a, b) => a === b || a !== null && b !== null && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b), DATA_HOOKS, restRateLimiter, DEFAULT_LIMIT = 1000, parseSelect = (select) => {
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
}, project = (rows, projection) => projection ? rows.map((r) => Object.fromEntries(projection.map((p) => [p.alias, r[p.col] ?? null]))) : rows, fail = (e) => {
  if (isUniqueViolation(e))
    return err("Duplicate key value violates unique constraint", 409);
  throw e;
}, handleRest = async (client, table, req, P, B, broadcast = broadcastChange, ip = "unknown") => {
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
}, handleRestDefault = (table, req, P, B, ip = "unknown") => handleRest(getDb(), table, req, P, B, broadcastChange, ip);
var init_rest = __esm(async () => {
  init_db();
  await __promiseAll([
    init_hooks(),
    init_realtime()
  ]);
  DATA_HOOKS = ["canAccess", "beforeSelect", "afterSelect", "beforeInsert", "afterInsert", "beforeUpdate", "afterUpdate", "beforeDelete", "afterDelete"];
  restRateLimiter = makeRateLimiter(60000, 300);
});

// src/compat.ts
var SUPABASE_CLIENT, wantsPostgrest = (req) => req.headers.has("accept-profile") || req.headers.has("content-profile") || (req.headers.get("accept") || "").includes("application/vnd.pgrst") || SUPABASE_CLIENT.test(req.headers.get("x-client-info") || ""), wantsGotrue = (req) => req.headers.has("x-supabase-api-version") || SUPABASE_CLIENT.test(req.headers.get("x-client-info") || ""), PGRST_CODES, passHeaders = (res) => {
  const out = { ...cors };
  const range = res.headers.get("Content-Range");
  if (range)
    out["Content-Range"] = range;
  return out;
}, readEnvelope = async (res) => {
  const text = await res.text().catch(() => "");
  if (!text)
    return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}, toPostgrest = async (req, res) => {
  if (req.method === "HEAD" || res.status === 204)
    return res;
  const headers = passHeaders(res);
  const body = await readEnvelope(res);
  if (!body)
    return new Response(null, { status: res.status, headers });
  if (body.error) {
    const status = res.status >= 400 ? res.status : 400;
    return Response.json({
      code: PGRST_CODES[status] ?? "PGRST000",
      message: body.error.message ?? "Request failed",
      details: body.error.details ?? null,
      hint: body.error.hint || null
    }, { status, headers });
  }
  const prefer = req.headers.get("prefer") || "";
  if (req.method !== "GET" && !prefer.includes("return=representation")) {
    return new Response(null, { status: req.method === "POST" ? 201 : 204, headers });
  }
  const rows = Array.isArray(body.data) ? body.data : [];
  if ((req.headers.get("accept") || "").includes("application/vnd.pgrst.object+json")) {
    if (rows.length !== 1) {
      return Response.json({
        code: "PGRST116",
        message: "JSON object requested, multiple (or no) rows returned",
        details: `The result contains ${rows.length} rows`,
        hint: null
      }, { status: 406, headers });
    }
    return Response.json(rows[0], { status: res.status, headers });
  }
  return Response.json(rows, { status: res.status, headers });
}, gotrueCode = (status, message) => {
  if (status === 429)
    return "over_request_rate_limit";
  if (/Invalid login credentials/i.test(message))
    return "invalid_credentials";
  if (/already registered/i.test(message))
    return "user_already_exists";
  if (/already in use/i.test(message))
    return "email_exists";
  if (/at least \d+ characters|too long/i.test(message))
    return "weak_password";
  if (/Invalid email/i.test(message))
    return "email_address_invalid";
  if (/refresh token/i.test(message))
    return "refresh_token_not_found";
  if (/expired/i.test(message))
    return "otp_expired";
  if (status === 401)
    return "no_authorization";
  if (status === 404)
    return "not_found";
  return status >= 500 ? "unexpected_failure" : "validation_failed";
}, toGotrue = async (action, res) => {
  const headers = { ...cors, "X-Supabase-Api-Version": "2024-01-01" };
  const body = await readEnvelope(res);
  if (!body)
    return new Response(null, { status: res.status, headers });
  if (body.error) {
    const status = res.status >= 400 ? res.status : 400;
    const message = body.error.message ?? "Request failed";
    return Response.json({ code: gotrueCode(status, message), error_code: gotrueCode(status, message), msg: message, message }, { status, headers });
  }
  const data = body.data ?? {};
  if (action === "logout")
    return new Response(null, { status: 204, headers });
  if (action === "token" || action === "verify")
    return Response.json(data.session ?? data, { status: res.status, headers });
  if (action === "signup")
    return Response.json(data.session ?? data.user ?? data, { status: res.status, headers });
  if (action === "user" || action === "update")
    return Response.json(data.user ?? data, { status: res.status, headers });
  return Response.json(data, { status: res.status, headers });
};
var init_compat = __esm(() => {
  init_db();
  SUPABASE_CLIENT = /^(supabase|postgrest|gotrue|auth)-(js|py|dart|swift|kt|csharp)/i;
  PGRST_CODES = {
    400: "PGRST100",
    401: "PGRST301",
    403: "42501",
    404: "42P01",
    405: "PGRST105",
    406: "PGRST116",
    409: "23505",
    429: "PGRST429"
  };
});

// studio/index.html
var studio_default = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BusyBase Studio</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f8fafc; color: #1e293b; display: flex; height: 100vh; overflow: hidden; }
    #sidebar { width: 220px; background: #1e293b; color: #e2e8f0; display: flex; flex-direction: column; padding: 0; flex-shrink: 0; }
    #sidebar-header { padding: 20px 16px 16px; border-bottom: 1px solid #334155; }
    #sidebar-header .logo { font-size: 18px; font-weight: 700; color: #fff; }
    #sidebar-header .sub { font-size: 11px; color: #64748b; margin-top: 2px; }
    #nav { padding: 12px 8px; flex: 1; }
    .nav-item { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 8px; cursor: pointer; font-size: 14px; color: #94a3b8; margin-bottom: 2px; transition: background 0.15s, color 0.15s; user-select: none; }
    .nav-item:hover { background: #334155; color: #e2e8f0; }
    .nav-item.active { background: #6366f1; color: #fff; }
    .nav-icon { font-size: 16px; width: 20px; text-align: center; }
    #main { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
    #topbar { padding: 16px 24px; border-bottom: 1px solid #e2e8f0; background: #fff; display: flex; align-items: center; gap: 12px; }
    #topbar-title { font-size: 16px; font-weight: 600; }
    #app { flex: 1; padding: 24px; overflow: auto; }
    #loading { color: #6b7280; font-size: 14px; }
  </style>
</head>
<body>
  <div id="sidebar">
    <div id="sidebar-header">
      <div class="logo">BusyBase</div>
      <div class="sub">Studio</div>
    </div>
    <nav id="nav">
      <div class="nav-item active" data-panel="tables" role="button" tabindex="0" aria-current="page"><span class="nav-icon">&#9783;</span>Tables</div>
      <div class="nav-item" data-panel="auth" role="button" tabindex="0"><span class="nav-icon">&#128100;</span>Auth</div>
      <div class="nav-item" data-panel="realtime" role="button" tabindex="0"><span class="nav-icon">&#9889;</span>Realtime</div>
      <div class="nav-item" data-panel="sql" role="button" tabindex="0"><span class="nav-icon">&#128269;</span>SQL</div>
      <div class="nav-item" data-panel="settings" role="button" tabindex="0"><span class="nav-icon">&#9881;</span>Settings</div>
    </nav>
  </div>
  <div id="main">
    <div id="topbar">
      <div id="topbar-title">Tables</div>
    </div>
    <div id="app"><div id="loading">Loading...</div></div>
  </div>

  <script type="module">
    const panels = { tables: 'Tables', auth: 'Auth', realtime: 'Realtime', sql: 'SQL', settings: 'Settings' };
    let currentPanel = 'tables';
    let moduleCache = {};
    let disposePanel = null;

    const app = document.getElementById('app');
    const topbarTitle = document.getElementById('topbar-title');

    async function loadPanel(name) {
      if (disposePanel) { try { disposePanel(); } catch {} disposePanel = null; }
      topbarTitle.textContent = panels[name];
      app.innerHTML = '<div id="loading">Loading...</div>';
      try {
        if (!moduleCache[name]) {
          moduleCache[name] = await import(\`./\${name}.js\`);
        }
        app.innerHTML = '';
        const cleanup = await moduleCache[name].render(app);
        if (typeof cleanup === 'function') disposePanel = cleanup;
      } catch (e) {
        const errBox = document.createElement('div');
        errBox.style.color = '#ef4444';
        errBox.textContent = \`Error loading panel: \${e.message}\`;
        app.replaceChildren(errBox);
      }
    }

    document.querySelectorAll('.nav-item').forEach(el => {
      const activate = () => {
        document.querySelectorAll('.nav-item').forEach(n => { n.classList.remove('active'); n.removeAttribute('aria-current'); });
        el.classList.add('active');
        el.setAttribute('aria-current', 'page');
        currentPanel = el.dataset.panel;
        loadPanel(currentPanel);
      };
      el.addEventListener('click', activate);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } });
    });

    loadPanel(currentPanel);
  </script>
</body>
</html>
`;
var init_studio = () => {};

// studio/auth.js
var auth_default = `import { esc, apiJson } from './util.js';

export async function render(container) {
  let users = [], email = '', password = '', message = '';

  const loadUsers = async () => {
    try {
      const r = await fetch('/studio/api/users');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error?.message || \`HTTP \${r.status}\`);
      users = j.data || [];
    } catch (e) { users = []; message = \`Failed to load users: \${e.message}\`; }
  };

  const draw = () => {
    container.innerHTML = \`
      <div>
        <div style="font-size:20px;font-weight:700;margin-bottom:16px">Users</div>
        \${message ? \`<div style="padding:8px 12px;background:\${message.startsWith('Error')?'#fee2e2':'#d1fae5'};border-radius:6px;margin-bottom:12px;font-size:13px">\${esc(message)}</div>\` : ''}
        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:24px">
          <thead><tr style="background:#f9fafb">
            <th style="text-align:left;padding:8px;border:1px solid #e5e7eb">ID</th>
            <th style="text-align:left;padding:8px;border:1px solid #e5e7eb">Email</th>
            <th style="text-align:left;padding:8px;border:1px solid #e5e7eb">Role</th>
            <th style="text-align:left;padding:8px;border:1px solid #e5e7eb">Created</th>
          </tr></thead>
          <tbody>
            \${users.length === 0 ? '<tr><td colspan="4" style="padding:12px 8px;color:#6b7280;border:1px solid #e5e7eb">No users found</td></tr>' :
              users.map(u => \`<tr>
                <td style="padding:8px;border:1px solid #e5e7eb;font-family:monospace;font-size:11px">\${esc(u.id)}</td>
                <td style="padding:8px;border:1px solid #e5e7eb">\${esc(u.email)}</td>
                <td style="padding:8px;border:1px solid #e5e7eb">\${esc(u.role||'authenticated')}</td>
                <td style="padding:8px;border:1px solid #e5e7eb">\${esc(u.created)}</td>
              </tr>\`).join('')}
          </tbody>
        </table>

        <div style="padding:16px;background:#f9fafb;border-radius:8px;max-width:400px">
          <div style="font-weight:600;margin-bottom:12px">Create User</div>
          <div style="margin-bottom:8px">
            <label style="display:block;font-size:13px;margin-bottom:4px">Email</label>
            <input id="auth-email" type="email" value="\${esc(email)}" placeholder="user@example.com"
              style="width:100%;padding:8px;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;box-sizing:border-box" />
          </div>
          <div style="margin-bottom:12px">
            <label style="display:block;font-size:13px;margin-bottom:4px">Password</label>
            <input id="auth-password" type="password" value="\${esc(password)}" placeholder="\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"
              style="width:100%;padding:8px;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;box-sizing:border-box" />
          </div>
          <button id="auth-submit"
            style="padding:8px 16px;background:#6366f1;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px">
            Create User
          </button>
        </div>
      </div>\`;

    container.querySelector('#auth-email').addEventListener('input', e => { email = e.target.value; });
    container.querySelector('#auth-password').addEventListener('input', e => { password = e.target.value; });
    container.querySelector('#auth-submit').addEventListener('click', async () => {
      if (!email || !password) { message = 'Error: Email and password required'; draw(); return; }
      const { status, body: j } = await apiJson('/auth/v1/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (j.error) { message = \`Error: \${j.error.message}\`; draw(); return; }
      if (status >= 400) { message = \`Error: HTTP \${status}\`; draw(); return; }
      message = \`Created user: \${email}\`; email = ''; password = '';
      await loadUsers(); draw();
    });
  };

  await loadUsers();
  draw();
}
`;
var init_auth2 = () => {};

// studio/realtime.js
var realtime_default = `import { esc } from './util.js';

export function render(container) {
  let ws = null, events = [], connected = false;

  const draw = () => {
    const scroller = container.querySelector('#rt-events');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    container.innerHTML = \`
      <div style="height:100%;display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
          <div style="font-size:20px;font-weight:700">Realtime Events</div>
          <span style="padding:3px 10px;border-radius:12px;font-size:12px;font-weight:600;background:\${connected?'#d1fae5':'#fee2e2'};color:\${connected?'#065f46':'#991b1b'}">
            \${connected ? 'Connected' : 'Disconnected'}
          </span>
          <button id="rt-clear" style="margin-left:auto;padding:4px 12px;background:#f3f4f6;border:1px solid #e5e7eb;border-radius:6px;cursor:pointer;font-size:13px">Clear</button>
          <button id="rt-toggle" style="padding:4px 12px;background:\${connected?'#fee2e2':'#d1fae5'};border:1px solid \${connected?'#fca5a5':'#6ee7b7'};border-radius:6px;cursor:pointer;font-size:13px">
            \${connected ? 'Disconnect' : 'Connect'}
          </button>
          <input id="rt-table" placeholder="table name" aria-label="Table name to subscribe" style="padding:4px 8px;border:1px solid #e5e7eb;border-radius:6px;font-size:13px" />
          <button id="rt-subscribe" style="padding:4px 12px;background:#f3f4f6;border:1px solid #e5e7eb;border-radius:6px;cursor:pointer;font-size:13px">Subscribe</button>
        </div>
        <div id="rt-events" style="flex:1;overflow:auto;background:#0f172a;border-radius:8px;padding:12px;font-family:monospace;font-size:12px">
          \${events.length === 0 ? '<div style="color:#475569">Waiting for events...</div>' :
            events.map(e => \`<div style="margin-bottom:6px;color:#e2e8f0">
              <span style="color:#64748b">\${e.ts}</span>
              <span style="color:\${e.type==='INSERT'?'#34d399':e.type==='UPDATE'?'#fbbf24':e.type==='DELETE'?'#f87171':'#a78bfa'};margin:0 6px">\${e.type}</span>
              <span style="color:#7dd3fc">\${esc(e.table||'*')}</span>
              <span style="color:#94a3b8;margin-left:6px">\${esc(JSON.stringify(e.payload))}</span>
            </div>\`).join('')}
        </div>
      </div>\`;

    const restored = container.querySelector('#rt-events');
    if (restored) restored.scrollTop = scrollTop;
    container.querySelector('#rt-clear').addEventListener('click', () => { events = []; draw(); });
    container.querySelector('#rt-toggle').addEventListener('click', () => {
      if (connected) disconnect(); else connect();
    });
    container.querySelector('#rt-subscribe')?.addEventListener('click', () => {
      const input = container.querySelector('#rt-table');
      const t = input?.value.trim();
      if (!t || !ws) return;
      ws.send(JSON.stringify({ type: 'subscribe', table: t }));
      input.value = '';
    });
  };

  const subscribeToTables = async () => {
    const r = await fetch('/studio/api/tables');
    if (!r.ok) return;
    const j = await r.json();
    const tables = (j.data || []).filter(t => !t.startsWith('_'));
    if (!ws) return;
    for (const t of tables) { if (!ws) return; ws.send(JSON.stringify({ type: 'subscribe', table: t })); }
  };

  const connect = () => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(\`\${proto}//\${location.host}/realtime/v1/websocket\`);
    ws.onopen = () => {
      connected = true;
      subscribeToTables();
      draw();
    };
    ws.onmessage = e => {
      try {
        const msg = JSON.parse(e.data);
        events.unshift({
          ts: new Date().toLocaleTimeString(),
          type: msg.eventType || msg.event,
          table: msg.table || '',
          payload: msg.new || msg.old || msg
        });
        if (events.length > 200) events = events.slice(0, 200);
        draw();
      } catch {}
    };
    ws.onclose = () => { connected = false; ws = null; draw(); };
    ws.onerror = () => { connected = false; draw(); };
  };

  const disconnect = () => { if (ws) { ws.close(); ws = null; } connected = false; draw(); };

  draw();
  connect();
  return () => disconnect();
}
`;
var init_realtime2 = () => {};

// studio/settings.js
var settings_default = `import { esc } from './util.js';

export async function render(container) {
  let config = null, error = null;

  const r = await fetch('/studio/config');
  if (r.ok) { const j = await r.json(); config = j.data || j; }
  else { error = 'Failed to load config'; }

  const origin = location.origin;

  container.innerHTML = \`
    <div>
      <div style="font-size:20px;font-weight:700;margin-bottom:16px">Settings</div>
      \${error ? \`<div style="color:#ef4444;margin-bottom:12px">\${esc(error)}</div>\` : ''}
      \${config ? \`
        <div style="margin-bottom:24px">
          <div style="font-weight:600;margin-bottom:8px">Server Configuration</div>
          <table style="border-collapse:collapse;font-size:13px;min-width:400px">
            <thead><tr style="background:#f9fafb">
              <th style="text-align:left;padding:8px 12px;border:1px solid #e5e7eb">Key</th>
              <th style="text-align:left;padding:8px 12px;border:1px solid #e5e7eb">Value</th>
            </tr></thead>
            <tbody>
              \${Object.entries(config).map(([k,v]) => \`<tr>
                <td style="padding:8px 12px;border:1px solid #e5e7eb;font-family:monospace;font-weight:600">\${esc(k)}</td>
                <td style="padding:8px 12px;border:1px solid #e5e7eb;font-family:monospace">\${esc(v)}</td>
              </tr>\`).join('')}
            </tbody>
          </table>
        </div>
      \` : ''}

      <div style="margin-bottom:24px">
        <div style="font-weight:600;margin-bottom:8px">SDK Quick Start</div>
        <pre style="background:#0f172a;color:#e2e8f0;padding:16px;border-radius:8px;font-size:12px;overflow:auto"><code>import { createClient } from 'busybase';

const db = createClient('\${origin}', 'your-anon-key');

// Email auth
const { data: { user } } = await db.auth.signUp({ email: 'user@example.com', password: 'password' });
const { data: { session } } = await db.auth.signInWithPassword({ email: 'user@example.com', password: 'password' });

// CRUD
const { data } = await db.from('todos').select('*');
await db.from('todos').insert({ id: crypto.randomUUID(), title: 'Hello' });
await db.from('todos').update({ title: 'Updated' }).eq('id', '...');
await db.from('todos').delete().eq('id', '...');

// Realtime
db.channel('changes')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'todos' }, row => console.log('New:', row))
  .subscribe();</code></pre>
      </div>

      <div>
        <div style="font-weight:600;margin-bottom:8px">Embedded Mode</div>
        <pre style="background:#0f172a;color:#e2e8f0;padding:16px;border-radius:8px;font-size:12px;overflow:auto"><code>import { createEmbedded } from 'busybase/embedded';

const db = await createEmbedded({ dir: './data' });
const { data } = await db.from('items').select('*');</code></pre>
      </div>
    </div>\`;
}
`;
var init_settings = () => {};

// studio/sql.js
var sql_default = `import { esc, display } from './util.js';

export async function render(container) {
  let tables = [], selected = '', filter = '', rows = [], cols = [], error = null, loading = false;

  const loadTables = async () => {
    const r = await fetch('/studio/api/tables');
    if (!r.ok) return;
    const j = await r.json();
    tables = (j.data || []).filter(t => !t.startsWith('_'));
    if (tables.length > 0 && !selected) selected = tables[0];
  };

  const runQuery = async () => {
    if (!selected) return;
    loading = true; error = null; draw();
    const rawFilter = filter.trim().replace(/^\\?/, '');
    const url = rawFilter ? \`/rest/v1/\${encodeURIComponent(selected)}?\${rawFilter}\` : \`/rest/v1/\${encodeURIComponent(selected)}\`;
    const r = await fetch(encodeURI(url));
    const j = await r.json().catch(() => ({}));
    if (j.error) { error = j.error.message; rows = []; cols = []; }
    else if (!r.ok) { error = \`HTTP \${r.status}\`; rows = []; cols = []; }
    else {
      rows = j.data || [];
      cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
    }
    loading = false; draw();
  };

  const draw = () => {
    container.innerHTML = \`
      <div>
        <div style="font-size:20px;font-weight:700;margin-bottom:16px">Query</div>
        <div style="display:flex;gap:8px;margin-bottom:12px;align-items:flex-end">
          <div>
            <label style="display:block;font-size:12px;color:#6b7280;margin-bottom:4px">Table</label>
            <select id="sql-table" style="padding:8px;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;min-width:160px">
              \${tables.map(t => \`<option value="\${esc(t)}" \${t===selected?'selected':''}>\${esc(t)}</option>\`).join('')}
            </select>
          </div>
          <div style="flex:1">
            <label style="display:block;font-size:12px;color:#6b7280;margin-bottom:4px">Filter (e.g. eq.name=Alice)</label>
            <input id="sql-filter" value="\${esc(filter)}" placeholder="eq.status=active"
              style="width:100%;padding:8px;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;box-sizing:border-box" />
          </div>
          <button id="sql-run" style="padding:8px 20px;background:#6366f1;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px;white-space:nowrap">
            \${loading ? 'Running...' : 'Run'}
          </button>
        </div>
        \${error ? \`<div style="padding:8px 12px;background:#fee2e2;color:#991b1b;border-radius:6px;margin-bottom:12px;font-size:13px">Error: \${esc(error)}</div>\` : ''}
        \${rows.length === 0 && !error ? '<div style="color:#6b7280;font-size:13px">No results. Select a table and click Run.</div>' : ''}
        \${rows.length > 0 ? \`
          <div style="overflow:auto">
            <div style="font-size:12px;color:#6b7280;margin-bottom:6px">\${rows.length} row\${rows.length===1?'':'s'}</div>
            <table style="width:100%;border-collapse:collapse;font-size:12px">
              <thead><tr style="background:#f9fafb">
                \${cols.map(c => \`<th style="text-align:left;padding:6px 8px;border:1px solid #e5e7eb;white-space:nowrap">\${esc(c)}</th>\`).join('')}
              </tr></thead>
              <tbody>
                \${rows.map(row => \`<tr>\${cols.map(c => \`<td style="padding:6px 8px;border:1px solid #e5e7eb;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${esc(display(row[c]))}</td>\`).join('')}</tr>\`).join('')}
              </tbody>
            </table>
          </div>
        \` : ''}
      </div>\`;

    container.querySelector('#sql-table')?.addEventListener('change', e => { selected = e.target.value; });
    container.querySelector('#sql-filter')?.addEventListener('input', e => { filter = e.target.value; });
    container.querySelector('#sql-filter')?.addEventListener('keydown', e => { if (e.key === 'Enter') runQuery(); });
    container.querySelector('#sql-run')?.addEventListener('click', runQuery);
  };

  await loadTables();
  draw();
}
`;
var init_sql = () => {};

// studio/tables.js
var tables_default = `import { esc, display, parseCell } from './util.js';

const BASE = '/rest/v1';

async function fetchTables() {
  const r = await fetch('/studio/api/tables');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || \`HTTP \${r.status}\`);
  return (j.data || []).filter(t => !t.startsWith('_'));
}

async function fetchRows(table) {
  const r = await fetch(\`\${BASE}/\${encodeURIComponent(table)}?count=exact&limit=1000\`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || \`HTTP \${r.status}\`);
  return j.data || [];
}

async function deleteRow(table, id) {
  const r = await fetch(\`\${BASE}/\${encodeURIComponent(table)}?eq.id=\${encodeURIComponent(id)}\`, { method: 'DELETE' });
  const j = await r.json().catch(() => ({}));
  return j.error ? j.error.message : null;
}

async function addRow(table, row) {
  const r = await fetch(\`\${BASE}/\${encodeURIComponent(table)}\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(row)
  });
  const j = await r.json().catch(() => ({}));
  return j.error ? j.error.message : null;
}

async function updateRow(table, id, key, value) {
  const r = await fetch(\`\${BASE}/\${encodeURIComponent(table)}?eq.id=\${encodeURIComponent(id)}\`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [key]: value })
  });
  const j = await r.json().catch(() => ({}));
  return j.error ? j.error.message : null;
}

export async function render(container) {
  let tables = [], selected = null, rows = [], editCell = null, newRow = {}, message = '';

  const refresh = async () => {
    if (!selected) return;
    try { rows = await fetchRows(selected); }
    catch (e) { message = \`Failed to load rows: \${e.message}\`; rows = []; }
  };

  const draw = () => {
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
    container.innerHTML = \`
      <div style="display:flex;gap:12px;height:100%">
        <div style="width:180px;border-right:1px solid #e5e7eb;padding-right:12px">
          <div style="font-weight:600;margin-bottom:8px">Tables</div>
          \${tables.map(t => \`<div data-table="\${esc(t)}" style="cursor:pointer;padding:4px 8px;border-radius:6px;background:\${t===selected?'#6366f1':'transparent'};color:\${t===selected?'#fff':'inherit'}">\${esc(t)}</div>\`).join('')}
        </div>
        <div style="flex:1;overflow:auto">
          \${!selected ? '<div style="color:#6b7280">Select a table</div>' + (message ? \`<div style="padding:6px 10px;background:#fee2e2;color:#991b1b;border-radius:6px;margin-bottom:8px;font-size:13px">\${esc(message)}</div>\` : '') : \`
            <div style="font-weight:600;margin-bottom:8px">\${esc(selected)} <span style="font-size:12px;color:#6b7280">(\${rows.length} rows)</span></div>
            \${message ? \`<div style="padding:6px 10px;background:#fee2e2;color:#991b1b;border-radius:6px;margin-bottom:8px;font-size:13px">\${esc(message)}</div>\` : ''}
            \${rows.length === 0 ? '<div style="color:#6b7280">No rows</div>' : \`
              <table style="width:100%;border-collapse:collapse;font-size:13px">
                <thead><tr style="background:#f9fafb">\${cols.map(c=>\`<th style="text-align:left;padding:6px 8px;border:1px solid #e5e7eb">\${esc(c)}</th>\`).join('')}<th style="border:1px solid #e5e7eb">Actions</th></tr></thead>
                <tbody>\${rows.map(row => \`<tr>\${cols.map(c => {
                  const isEdit = editCell && editCell.id === row.id && editCell.col === c;
                  return \`<td style="padding:4px 8px;border:1px solid #e5e7eb" data-row="\${esc(row.id)}" data-col="\${esc(c)}">
                    \${isEdit ? \`<input value="\${esc(display(row[c]))}" data-save="\${esc(row.id)}" data-key="\${esc(c)}" style="width:100%;border:1px solid #6366f1;border-radius:3px;padding:2px 4px" />\` : \`<span data-edit="\${esc(row.id)}" data-editcol="\${esc(c)}" style="cursor:pointer">\${esc(display(row[c]))}</span>\`}
                  </td>\`;
                }).join('')}<td style="padding:4px 8px;border:1px solid #e5e7eb"><button data-del="\${esc(row.id)}" style="color:#ef4444;background:none;border:none;cursor:pointer">Delete</button></td></tr>\`).join('')}</tbody>
              </table>
            \`}
            <div style="margin-top:16px;padding:12px;background:#f9fafb;border-radius:8px">
              <div style="font-weight:600;margin-bottom:8px">Add Row</div>
              \${cols.filter(c=>c!=='id'&&c!=='vector').map(c=>\`<input placeholder="\${esc(c)}" data-newkey="\${esc(c)}" value="\${esc(newRow[c]||'')}" style="margin:4px;padding:6px 8px;border:1px solid #e5e7eb;border-radius:6px" />\`).join('')}
              <button data-addrow="1" style="margin:4px;padding:6px 12px;background:#6366f1;color:#fff;border:none;border-radius:6px;cursor:pointer">Add</button>
            </div>
          \`}
        </div>
      </div>\`;

    container.querySelectorAll('[data-table]').forEach(el => el.addEventListener('click', async () => {
      selected = el.dataset.table; editCell = null; newRow = {}; message = ''; await refresh(); draw();
    }));
    container.querySelectorAll('[data-del]').forEach(el => el.addEventListener('click', async () => {
      message = await deleteRow(selected, el.dataset.del) || '';
      await refresh(); draw();
    }));
    container.querySelectorAll('[data-edit]').forEach(el => el.addEventListener('click', () => {
      editCell = { id: el.dataset.edit, col: el.dataset.editcol }; draw();
    }));
    container.querySelectorAll('[data-save]').forEach(inp => {
      let saving = false;
      const save = async () => {
        if (saving) return;
        saving = true;
        const original = rows.find(r => String(r.id) === inp.dataset.save)?.[inp.dataset.key];
        message = await updateRow(selected, inp.dataset.save, inp.dataset.key, parseCell(inp.value, original)) || '';
        await refresh(); editCell = null; draw();
      };
      inp.addEventListener('blur', save);
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') { saving = true; editCell = null; inp.blur(); draw(); }
      });
    });
    container.querySelectorAll('[data-newkey]').forEach(inp => inp.addEventListener('input', () => { newRow[inp.dataset.newkey] = inp.value; }));
    container.querySelector('[data-addrow]')?.addEventListener('click', async () => {
      if (!selected) return;
      message = await addRow(selected, { id: crypto.randomUUID(), ...newRow }) || '';
      await refresh(); if (!message) newRow = {}; draw();
    });
  };

  try {
    tables = await fetchTables();
    if (tables.length && !selected) { selected = tables[0]; await refresh(); }
  } catch (e) { message = \`Failed to load tables: \${e.message}\`; }
  draw();
}
`;
var init_tables = () => {};

// studio/util.js
var util_default = `export function display(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

export function parseCell(input, original) {
  if (typeof original === 'string' || original === undefined) return input;
  if (input === '' && original === null) return null;
  try { return JSON.parse(input); } catch { return input; }
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export async function apiJson(url, opts) {
  const r = await fetch(url, opts);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, body };
}
`;
var init_util = () => {};

// src/gui.html
var gui_default = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>BusyBase</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/anentrypoint-design@1.0.34/dist/247420.css"/>
<style>
  body{margin:0;font-family:system-ui,sans-serif}
  .bb-nav-item{padding:.5rem 1rem;cursor:pointer;border-radius:.375rem;margin:.1rem .5rem;font-size:.875rem}
  .bb-nav-item:hover{background:rgba(127,127,127,.12)}
  .bb-nav-item.active{background:var(--ds-accent,#6366f1);color:#fff}
  .bb-cell-edit{outline:none;background:transparent;width:100%;font-size:.85rem;padding:2px 4px}
  .bb-toasts{position:fixed;bottom:1.5rem;right:1.5rem;z-index:999;display:flex;flex-direction:column;gap:.5rem;max-width:320px}
  pre{background:#1e1e2e;color:#cdd6f4;padding:1rem;border-radius:.5rem;overflow:auto;font-size:.8rem;max-height:300px}
  .bb-editable-table{width:100%;border-collapse:collapse;font-size:.85rem}
  .bb-editable-table th,.bb-editable-table td{padding:.4rem .6rem;white-space:nowrap;text-align:left;border-bottom:1px solid rgba(127,127,127,.15)}
  .bb-data-layout{display:flex;gap:1rem;height:100%}
  .bb-data-side{width:12rem;flex-shrink:0}
  @media (max-width:640px){.bb-data-layout{flex-direction:column;height:auto}.bb-data-side{width:auto}}
</style>
</head>
<body>
<div id="app"></div>
<script type="module">
import { h, webjsx, mount, components, initTheme } from "https://cdn.jsdelivr.net/npm/anentrypoint-design@1.0.34/dist/247420.js";
const { Btn, TextField, Alert, Panel, Topbar, Side, AppShell } = components;

const S = {
  tab: "data",
  tables: [],
  activeTable: null,
  rows: [],
  schema: [],
  toasts: [],
  loading: false,
  sql: "",
  sqlResult: null,
  logs: [],
  editCell: null,
  newRow: {},
  newFieldName: "",
  totalRows: 0,
  loadError: "",
  newTableName: "",
  filter: "",
  session: null,
  loginEmail: "", loginPass: "", loginError: "",
};

const BASE = location.origin;
let render;

const api = async (path, opts = {}) => {
  const headers = { "Content-Type": "application/json", apikey: "local", ...(S.session ? { Authorization: \`Bearer \${S.session.access_token}\` } : {}) };
  try {
    const r = await fetch(BASE + path, { ...opts, headers: { ...headers, ...opts.headers } });
    const text = await r.text().catch(() => "");
    let j;
    try { j = text ? JSON.parse(text) : { data: null, error: null }; }
    catch { j = { data: null, error: { message: text || \`HTTP \${r.status}\` } }; }
    log(\`\${opts.method || "GET"} \${path}\`, j);
    return j;
  } catch(e) { log("ERROR", e.message); return { error: { message: e.message } }; }
};

const toast = (msg, kind = "info") => {
  const id = Date.now();
  S.toasts.push({ id, msg, kind });
  render();
  setTimeout(() => { S.toasts = S.toasts.filter(t => t.id !== id); render(); }, 3000);
};

const redact = (v) => {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, (k === "access_token" || k === "refresh_token") ? "[redacted]" : redact(val)]));
  return v;
};

const log = (label, data) => {
  S.logs.unshift({ ts: new Date().toLocaleTimeString(), label, data: JSON.stringify(redact(data), null, 2) });
  if (S.logs.length > 50) S.logs.pop();
};

const saveSession = (s) => {
  S.session = s;
  try {
    if (s) localStorage.setItem("_bb_gui_session", JSON.stringify(s));
    else localStorage.removeItem("_bb_gui_session");
  } catch {}
};

const cellText = (v) => v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
const cellValue = (input, original) => {
  if (typeof original === "string" || original === undefined) return input;
  if (input === "" && original === null) return null;
  try { return JSON.parse(input); } catch { return input; }
};
const unionKeys = (rows) => [...new Set(rows.flatMap(r => Object.keys(r)))];

const load = async (table, append = false) => {
  S.activeTable = table; S.loading = true; S.loadError = ""; if (!append) { S.newRow = {}; S.editCell = null; } render();
  const offset = append ? S.rows.length : 0;
  const r = await api(\`/rest/v1/\${encodeURIComponent(table)}?count=exact&limit=1000&offset=\${offset}\`);
  S.loading = false;
  if (r.error) { S.loadError = r.error.message || "Failed to load rows"; if (!append) { S.rows = []; S.schema = []; S.totalRows = 0; } render(); return; }
  const page = Array.isArray(r.data) ? r.data : [];
  S.rows = append ? [...S.rows, ...page] : page;
  S.totalRows = typeof r.count === "number" ? r.count : S.rows.length;
  S.schema = unionKeys(S.rows);
  render();
};

const loadTables = async () => {
  let stored = [];
  try { stored = JSON.parse(localStorage.getItem("_bb_gui_tables") || "[]"); } catch { stored = []; }
  if (!Array.isArray(stored)) stored = [];
  const r = await api("/studio/api/tables");
  if (Array.isArray(r.data)) {
    const server = r.data.filter(t => !String(t).startsWith("_"));
    S.tables = [...stored.filter(t => server.includes(t)), ...server.filter(t => !stored.includes(t))];
    saveTables();
  } else {
    S.tables = stored;
  }
  render();
};

const saveTables = () => localStorage.setItem("_bb_gui_tables", JSON.stringify(S.tables));

const addTable = async (rawName) => {
  const name = String(rawName || "").trim();
  if (!name) return;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === "_users" || name === "_sessions") { toast(\`Invalid table name: \${name}\`, "danger"); return; }
  if (S.tables.includes(name)) { toast("Table already listed", "warning"); return; }
  S.tables.push(name); saveTables();
  await load(name);
};

const removeTable = (name) => {
  S.tables = S.tables.filter(t => t !== name);
  if (S.activeTable === name) { S.activeTable = S.tables[0] || null; S.rows = []; S.schema = []; }
  saveTables(); render();
};

const tryLogin = async () => {
  const r = await api("/auth/v1/token", { method: "POST", body: JSON.stringify({ email: S.loginEmail, password: S.loginPass }) });
  if (r.error) { S.loginError = r.error.message; render(); return; }
  saveSession(r.data?.session || null);
  S.loginPass = "";
  S.loginError = ""; render();
};

const tryKeypairLogin = async () => {
  if (localStorage.getItem("_bb_privkey") && localStorage.getItem("_bb_pubkey")) {
    if (await tryRestoreKeypair()) return;
    S.loginError = "Saved keypair sign-in failed \u2014 your existing keys were not overwritten"; render(); return;
  }
  const kpRaw = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const [pub, priv] = await Promise.all([
    crypto.subtle.exportKey("raw", kpRaw.publicKey),
    crypto.subtle.exportKey("pkcs8", kpRaw.privateKey),
  ]);
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const pubkey = b64(pub), privkey = b64(priv);
  localStorage.setItem("_bb_pubkey", pubkey); localStorage.setItem("_bb_privkey", privkey);
  const nr = await api("/auth/v1/keypair");
  const nonce = nr.data?.nonce;
  const sig = b64(await crypto.subtle.sign("Ed25519", kpRaw.privateKey, new TextEncoder().encode(nonce)));
  const r = await api("/auth/v1/keypair", { method: "POST", body: JSON.stringify({ pubkey, nonce, signature: sig }) });
  if (r.error) { S.loginError = r.error.message; render(); return; }
  saveSession(r.data?.session || null); S.loginError = ""; render();
};

const tryRestoreKeypair = async () => {
  try {
    const pubkey = localStorage.getItem("_bb_pubkey"), privkey = localStorage.getItem("_bb_privkey");
    if (!pubkey || !privkey) return false;
    const nr = await api("/auth/v1/keypair");
    const nonce = nr.data?.nonce;
    if (!nonce) return false;
    const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const privCrypto = await crypto.subtle.importKey("pkcs8", unb64(privkey), { name: "Ed25519" }, false, ["sign"]);
    const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const sig = b64(await crypto.subtle.sign("Ed25519", privCrypto, new TextEncoder().encode(nonce)));
    const r = await api("/auth/v1/keypair", { method: "POST", body: JSON.stringify({ pubkey, nonce, signature: sig }) });
    if (r.data?.session) { saveSession(r.data.session); render(); return true; }
  } catch {}
  return false;
};

const boot = async () => {
  try {
    const raw = localStorage.getItem("_bb_gui_session");
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved?.access_token && (!saved.expires_at || saved.expires_at * 1000 > Date.now())) {
        S.session = saved;
        const u = await api("/auth/v1/user");
        if (u.data?.user) saveSession({ ...saved, user: u.data.user });
        else saveSession(null);
      }
    }
  } catch {}
  if (!S.session) await tryRestoreKeypair();
  render();
};

const DataTab = () => {
  const cols = S.schema.filter(c => c !== "vector");
  const filtered = S.filter
    ? S.rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(S.filter.toLowerCase())))
    : S.rows;

  const insertRow = async () => {
    if (!S.activeTable || !Object.keys(S.newRow).length) return;
    const r = await api(\`/rest/v1/\${encodeURIComponent(S.activeTable)}\`, { method: "POST", body: JSON.stringify(S.newRow) });
    if (r.error) { toast(r.error.message, "danger"); return; }
    S.newRow = {}; toast("Inserted"); await load(S.activeTable);
  };

  const deleteRow = async (row) => {
    if (row.id == null) { toast("Row has no id; cannot delete by id", "danger"); return; }
    const r = await api(\`/rest/v1/\${encodeURIComponent(S.activeTable)}?eq.id=\${encodeURIComponent(row.id)}\`, { method: "DELETE" });
    if (r.error) { toast(r.error.message || "Delete failed", "danger"); return; }
    toast("Deleted"); await load(S.activeTable);
  };

  const saveCell = async (row, col, val) => {
    if (S.editCell === null) return;
    S.editCell = null;
    if (row.id == null) { toast("Row has no id; cannot edit by id", "danger"); render(); return; }
    const r = await api(\`/rest/v1/\${encodeURIComponent(S.activeTable)}?eq.id=\${encodeURIComponent(row.id)}\`, { method: "PATCH", body: JSON.stringify({ [col]: val }) });
    if (r.error) { toast(r.error.message || "Save failed", "danger"); render(); return; }
    toast("Saved"); await load(S.activeTable);
  };

  return h("div", { class: "bb-data-layout" },
    h("div", { class: "bb-data-side" },
      h("div", { style: "display:flex;gap:.5rem;margin-bottom:.75rem" },
        TextField({ value: S.newTableName, placeholder: "table name", key: "new-tbl",
          onInput: v => { S.newTableName = v; } }),
        Btn({ variant: "primary", size: "sm", onClick: () => { addTable(S.newTableName); S.newTableName = ""; render(); }, children: "+" }),
      ),
      S.tables.map(t => h("div", { key: t, class: \`bb-nav-item \${t === S.activeTable ? "active" : ""}\`, role: "button", tabindex: "0",
          "aria-label": \`Open table \${t}\`,
          style: "display:flex;justify-content:space-between;align-items:center",
          onclick: () => load(t),
          onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); load(t); } } },
        h("span", null, t),
        h("span", { style: "font-size:.75rem;opacity:.5", role: "button", tabindex: "0", "aria-label": \`Forget table \${t} (local list only)\`,
          onclick: e => { e.stopPropagation(); removeTable(t); },
          onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); removeTable(t); } } }, "x")
      ))
    ),
    h("div", { style: "flex:1;overflow:auto" },
      !S.activeTable
        ? h("div", { key: "empty-state", style: "opacity:.6;margin-top:2rem;text-align:center" }, "Add a table name to get started")
        : h("div", { key: "table-view" },
            h("div", { style: "display:flex;gap:.5rem;margin-bottom:.75rem;align-items:center" },
              TextField({ value: S.filter, placeholder: "filter loaded rows...", key: "filter",
                onInput: v => { S.filter = v; render(); } }),
              Btn({ variant: "ghost", size: "sm", onClick: () => load(S.activeTable), children: "Refresh" }),
              h("span", { style: "font-size:.85rem;opacity:.7" }, \`\${filtered.length} of \${S.totalRows} rows\`),
              S.rows.length < S.totalRows && Btn({ variant: "ghost", size: "sm", onClick: () => load(S.activeTable, true), children: "Load more" }),
            ),
            S.loadError && Alert({ kind: "danger", children: S.loadError }),
            h("div", { style: "display:flex;gap:.5rem;margin-bottom:.75rem;align-items:center" },
              TextField({ value: S.newFieldName, placeholder: "new field name", key: "new-field",
                onInput: v => { S.newFieldName = v; } }),
              Btn({ variant: "ghost", size: "sm", onClick: () => {
                const f = String(S.newFieldName || "").trim();
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(f)) { toast("Invalid field name", "danger"); return; }
                if (!S.schema.includes(f)) S.schema = [...S.schema, f];
                if (!(f in S.newRow)) S.newRow[f] = "";
                S.newFieldName = ""; render();
              }, children: "Add field" }),
              h("span", { style: "font-size:.8rem;opacity:.6" }, "Needed to insert the first row of an empty table"),
            ),
            S.loading
              ? h("div", { style: "padding:2rem;text-align:center" }, "Loading...")
              : h("div", { style: "overflow-x:auto" },
                  h("table", { class: "bb-editable-table" },
                    h("thead", null, h("tr", null,
                      ...cols.map(c => h("th", { key: c }, c)),
                      h("th", null, "")
                    )),
                    h("tbody", null,
                      h("tr", null,
                        ...cols.map(c => h("td", { key: c },
                          h("input", { class: "bb-cell-edit", placeholder: c, value: S.newRow[c] || "",
                            oninput: e => { S.newRow[c] = e.target.value; } })
                        )),
                        h("td", null, Btn({ variant: "primary", size: "sm", onClick: insertRow, children: "Add" }))
                      ),
                      ...filtered.map((row, rowIdx) => h("tr", { key: row.id ?? \`row-\${rowIdx}\` },
                        ...cols.map(col => {
                          const editing = S.editCell?.row === row.id && S.editCell?.col === col;
                          return h("td", { key: col, ondblclick: () => { S.editCell = { row: row.id, col }; render(); } },
                            editing
                              ? h("input", { class: "bb-cell-edit", value: cellText(row[col]), "aria-label": \`Edit \${col}\`,
                                  onblur: e => { if (e.target.dataset.cancelled) { S.editCell = null; render(); return; } saveCell(row, col, cellValue(e.target.value, row[col])); },
                                  onkeydown: e => { if (e.key === "Enter") saveCell(row, col, cellValue(e.target.value, row[col])); if (e.key === "Escape") { e.target.dataset.cancelled = "1"; e.target.blur(); } },
                                  ref: el => el?.focus() })
                              : h("span", null, cellText(row[col]))
                          );
                        }),
                        h("td", null, row.id == null
                          ? h("span", { style: "opacity:.5", title: "Row has no id and cannot be deleted by id" }, "no id")
                          : Btn({ variant: "danger", size: "sm", onClick: () => deleteRow(row), children: "Delete" }))
                      ))
                    )
                  )
                )
          )
    )
  );
};

const AuthTab = () => {
  const exportKey = async () => {
    const pk = localStorage.getItem("_bb_privkey"), pub = localStorage.getItem("_bb_pubkey");
    if (!pk) { toast("No keypair found", "warning"); return; }
    const text = JSON.stringify({ privkey: pk, pubkey: pub });
    try {
      await navigator.clipboard.writeText(text);
      toast("Keypair copied to clipboard");
    } catch {
      prompt("Copy your keypair:", text);
    }
  };

  const importKey = async () => {
    const raw = prompt("Paste keypair JSON:");
    if (!raw) return;
    try {
      const { privkey, pubkey } = JSON.parse(raw);
      if (!privkey || !pubkey) throw new Error("missing keys");
      localStorage.setItem("_bb_privkey", privkey); localStorage.setItem("_bb_pubkey", pubkey);
      const restored = await tryRestoreKeypair();
      toast(restored ? "Keypair restored" : "Keypair saved but sign-in failed", restored ? "info" : "danger");
    } catch { toast("Invalid keypair", "danger"); }
  };

  return h("div", { style: "max-width:32rem" },
    S.session
      ? h("div", { style: "display:flex;flex-direction:column;gap:1rem" },
          Alert({ kind: "success", children: "Signed in as: " + (S.session.user?.email || S.session.user?.id || "anonymous") }),
          Panel({ title: "Session", children:
            h("div", null,
              h("pre", null, JSON.stringify(S.session.user, null, 2)),
              h("div", { style: "display:flex;gap:.5rem" },
                Btn({ variant: "default", size: "sm", onClick: exportKey, children: "Export keypair" }),
                Btn({ variant: "ghost", size: "sm", onClick: importKey, children: "Import keypair" }),
                Btn({ variant: "danger", size: "sm", onClick: async () => {
                  await api("/auth/v1/logout", { method: "POST" });
                  saveSession(null); render();
                }, children: "Sign out" }),
              )
            )
          })
        )
      : h("div", { style: "display:flex;flex-direction:column;gap:1rem" },
          Panel({ title: "Anonymous (keypair)", children:
            h("div", null,
              h("p", { style: "font-size:.85rem;opacity:.7" }, "No signup required. Your keypair is your identity."),
              h("div", { style: "display:flex;gap:.5rem" },
                Btn({ variant: "primary", onClick: async () => { await tryKeypairLogin(); loadTables(); }, children: "Sign in anonymously" }),
                Btn({ variant: "ghost", onClick: importKey, children: "Restore from key" }),
              )
            )
          }),
          Panel({ title: "Email / Password", children:
            h("div", { style: "display:flex;flex-direction:column;gap:.5rem" },
              S.loginError && Alert({ kind: "danger", children: S.loginError }),
              TextField({ label: "Email", type: "email", value: S.loginEmail,
                onInput: v => { S.loginEmail = v; } }),
              TextField({ label: "Password", type: "password", value: S.loginPass,
                onInput: v => { S.loginPass = v; } }),
              h("div", { style: "display:flex;gap:.5rem" },
                Btn({ variant: "primary", onClick: tryLogin, children: "Sign in" }),
                Btn({ variant: "ghost", onClick: async () => {
                  const r = await api("/auth/v1/signup", { method: "POST", body: JSON.stringify({ email: S.loginEmail, password: S.loginPass }) });
                  if (r.error) { S.loginError = r.error.message; render(); } else { S.loginError = ""; toast("Account created \u2014 sign in"); render(); }
                }, children: "Sign up" }),
              )
            )
          })
        )
  );
};

const ApiTab = () => {
  const examples = [
    ["GET all rows", () => S.activeTable ? \`GET /rest/v1/\${S.activeTable}\` : "GET /rest/v1/mytable"],
    ["Filter eq",   () => \`GET /rest/v1/\${S.activeTable || "mytable"}?eq.id=1\`],
    ["Insert",      () => \`POST /rest/v1/\${S.activeTable || "mytable"}\\n\${JSON.stringify({ name: "Alice", score: 10 }, null, 2)}\`],
    ["Update",      () => \`PATCH /rest/v1/\${S.activeTable || "mytable"}?eq.id=1\\n\${JSON.stringify({ name: "Bob" }, null, 2)}\`],
    ["Delete",      () => \`DELETE /rest/v1/\${S.activeTable || "mytable"}?eq.id=1\`],
    ["Sign up",     () => \`POST /auth/v1/signup\\n\${JSON.stringify({ email: "user@example.com", password: "secret" }, null, 2)}\`],
    ["Sign in",     () => \`POST /auth/v1/token\\n\${JSON.stringify({ email: "user@example.com", password: "secret" }, null, 2)}\`],
    ["Get user",    () => \`GET /auth/v1/user\`],
    ["Keypair nonce", () => \`GET /auth/v1/keypair\`],
    ["Vector search", () => \`GET /rest/v1/\${S.activeTable || "embeddings"}?vec=[1,0,0,0]&limit=5\`],
  ];

  const run = async () => {
    const lines = S.sql.trim().split("\\n");
    const [method, path] = (lines[0] || "").trim().split(/\\s+/);
    if (!method || !path) { toast("Enter a request line like: GET /rest/v1/todos", "danger"); return; }
    const body = lines.slice(1).join("\\n").trim();
    const opts = { method };
    if (body) { try { opts.body = JSON.stringify(JSON.parse(body)); } catch { opts.body = body; } }
    const r = await api(path, opts);
    S.sqlResult = r; render();
  };

  return h("div", { style: "display:flex;flex-direction:column;gap:1rem;max-width:42rem" },
    h("div", { style: "display:flex;flex-wrap:wrap;gap:.5rem" },
      ...examples.map(([label, fn]) => Btn({ key: label, variant: "ghost", size: "sm",
        onClick: () => { S.sql = fn(); S.sqlResult = null; render(); }, children: label }))
    ),
    h("textarea", { style: "font-family:monospace;font-size:.85rem;height:8rem;width:100%;box-sizing:border-box;padding:.5rem", placeholder: "METHOD /path\\n{body json}", value: S.sql,
      oninput: e => { S.sql = e.target.value; } }),
    Btn({ variant: "primary", onClick: run, children: "Run" }),
    S.sqlResult && h("pre", null, JSON.stringify(S.sqlResult, null, 2))
  );
};

const LogsTab = () =>
  h("div", { style: "display:flex;flex-direction:column;gap:.5rem" },
    h("div", { style: "margin-bottom:.5rem" },
      Btn({ variant: "ghost", size: "sm", onClick: () => { S.logs = []; render(); }, children: "Clear" })
    ),
    ...S.logs.map((l, i) => Panel({ key: i, title: \`\${l.ts} \u2014 \${l.label}\`, children:
      h("pre", { style: "max-height:10rem" }, l.data)
    }))
  );

const TABS = [
  ["data", "Data", DataTab],
  ["auth", "Auth", AuthTab],
  ["api", "API Explorer", ApiTab],
  ["logs", "Logs", LogsTab],
];

const App = () => AppShell({
  topbar: Topbar({
    brand: "BusyBase",
    items: TABS.map(([id, label]) => [label, \`#\${id}\`]),
    active: TABS.find(([id]) => id === S.tab)?.[1] || "",
    onNav: (label) => { const found = TABS.find(([, l]) => l === label); if (found) { S.tab = found[0]; render(); } },
  }),
  side: Side({
    sections: [{
      group: "Views",
      items: TABS.map(([id, label]) => ({
        label, active: id === S.tab,
        onClick: (e) => { e.preventDefault(); S.tab = id; render(); },
        href: \`#\${id}\`,
      })),
    }],
  }),
  main: h("div", null,
    (TABS.find(([id]) => id === S.tab)?.[2] || DataTab)(),
    h("div", { class: "bb-toasts" },
      ...S.toasts.map(t => Alert({ key: t.id, kind: t.kind, children: t.msg }))
    )
  ),
  status: S.session ? h("span", null, S.session.user?.email || "anonymous") : null,
});

initTheme();
render = mount(document.getElementById("app"), () => App());
loadTables();
boot();
</script>
</body>
</html>
`;
var init_gui = () => {};

// docs/docs.html
var docs_default = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BusyBase Documentation</title>
<meta name="description" content="Full documentation for BusyBase \u2014 REST API, Auth, Vector Search, Hooks, SDK, CLI, and Self-hosting.">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css">
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/typescript.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/languages/bash.min.js"></script>
<style>
  :root {
    --bg: #0d0d14;
    --bg2: #12121e;
    --bg3: #1a1a2a;
    --bg4: #22223a;
    --border: #2a2a42;
    --accent: #7c6af7;
    --accent2: #a78bfa;
    --accent3: #38bdf8;
    --green: #34d399;
    --red: #f87171;
    --yellow: #fbbf24;
    --text: #e2e8f0;
    --muted: #8892a4;
    --sidebar-w: 280px;
    --radius: 10px;
    --radius-sm: 6px;
    --font-mono: 'JetBrains Mono', 'Fira Code', monospace;
    --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
  }
  [data-theme="light"] {
    --bg: #fafafa;
    --bg2: #ffffff;
    --bg3: #f1f5f9;
    --bg4: #e2e8f0;
    --border: #cbd5e1;
    --text: #0f172a;
    --muted: #64748b;
  }
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html { scroll-behavior: smooth; }
  body {
    font-family: var(--font-sans);
    background: var(--bg);
    color: var(--text);
    line-height: 1.7;
    font-size: 15px;
  }

  /* \u2500\u2500 Top bar \u2500\u2500 */
  .topbar {
    position: fixed;
    top: 0; left: 0; right: 0;
    height: 56px;
    background: rgba(13,13,20,0.9);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    border-bottom: 1px solid var(--border);
    z-index: 200;
    display: flex;
    align-items: center;
    padding: 0 1.5rem;
    gap: 1.5rem;
  }
  [data-theme="light"] .topbar { background: rgba(250,250,250,0.9); }
  .topbar-logo {
    font-family: var(--font-mono);
    font-size: 1rem;
    font-weight: 700;
    color: var(--accent2);
    text-decoration: none;
    white-space: nowrap;
  }
  .topbar-logo span { color: var(--accent3); }
  .topbar-sep { height: 20px; width: 1px; background: var(--border); }
  .topbar-title {
    font-size: 0.85rem;
    color: var(--muted);
    flex: 1;
  }
  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .topbar-link {
    color: var(--muted);
    text-decoration: none;
    font-size: 0.85rem;
    transition: color 0.2s;
  }
  .topbar-link:hover { color: var(--text); }
  .theme-btn {
    background: var(--bg3);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius-sm);
    width: 34px; height: 34px;
    display: flex; align-items: center; justify-content: center;
    cursor: pointer;
    font-size: 0.9rem;
    transition: all 0.2s;
  }
  .theme-btn:hover { background: var(--bg4); }
  .menu-btn {
    display: none;
    background: var(--bg3);
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: var(--radius-sm);
    width: 34px; height: 34px;
    align-items: center; justify-content: center;
    cursor: pointer;
    font-size: 1.1rem;
  }

  /* \u2500\u2500 Layout \u2500\u2500 */
  .layout {
    display: flex;
    margin-top: 56px;
    min-height: calc(100vh - 56px);
  }

  /* \u2500\u2500 Sidebar \u2500\u2500 */
  .sidebar {
    width: var(--sidebar-w);
    flex-shrink: 0;
    position: fixed;
    top: 56px;
    left: 0;
    bottom: 0;
    overflow-y: auto;
    border-right: 1px solid var(--border);
    background: var(--bg2);
    padding: 1.5rem 0;
    transition: transform 0.25s;
    z-index: 150;
  }
  .sidebar::-webkit-scrollbar { width: 4px; }
  .sidebar::-webkit-scrollbar-track { background: transparent; }
  .sidebar::-webkit-scrollbar-thumb { background: var(--border); border-radius: 2px; }

  .sidebar-section {
    margin-bottom: 1.5rem;
    padding: 0 1rem;
  }
  .sidebar-section-label {
    font-size: 0.7rem;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    padding: 0 0.5rem;
    margin-bottom: 0.4rem;
  }
  .sidebar-items { list-style: none; }
  .sidebar-items li a {
    display: block;
    padding: 0.35rem 0.75rem;
    border-radius: var(--radius-sm);
    text-decoration: none;
    font-size: 0.875rem;
    color: var(--muted);
    transition: all 0.15s;
    border-left: 2px solid transparent;
  }
  .sidebar-items li a:hover {
    background: var(--bg3);
    color: var(--text);
  }
  .sidebar-items li a.active {
    background: rgba(124,106,247,0.1);
    color: var(--accent2);
    border-left-color: var(--accent);
  }

  /* \u2500\u2500 Main content \u2500\u2500 */
  .main {
    flex: 1;
    margin-left: var(--sidebar-w);
    min-width: 0;
    padding: 3rem 4rem 6rem;
    max-width: 900px;
  }

  /* \u2500\u2500 Sections \u2500\u2500 */
  .doc-section {
    margin-bottom: 5rem;
    scroll-margin-top: 80px;
  }
  h1.doc-title {
    font-size: 2.4rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    margin-bottom: 0.75rem;
    color: var(--text);
    line-height: 1.2;
  }
  .doc-intro {
    font-size: 1.05rem;
    color: var(--muted);
    margin-bottom: 2.5rem;
    max-width: 600px;
    line-height: 1.75;
  }
  h2 {
    font-size: 1.6rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    margin: 2.5rem 0 1rem;
    color: var(--text);
    padding-bottom: 0.5rem;
    border-bottom: 1px solid var(--border);
    scroll-margin-top: 80px;
  }
  h3 {
    font-size: 1.15rem;
    font-weight: 600;
    margin: 2rem 0 0.75rem;
    color: var(--text);
    scroll-margin-top: 80px;
  }
  h4 {
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--accent2);
    margin: 1.5rem 0 0.5rem;
    font-family: var(--font-mono);
    scroll-margin-top: 80px;
  }
  p { margin-bottom: 1rem; color: var(--text); }
  p:last-child { margin-bottom: 0; }

  a { color: var(--accent2); text-decoration: none; }
  a:hover { text-decoration: underline; }

  code {
    font-family: var(--font-mono);
    font-size: 0.85em;
    background: var(--bg3);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.15em 0.4em;
    color: var(--accent2);
  }

  /* Override highlight.js code blocks */
  pre {
    margin: 1rem 0 1.5rem;
    border-radius: var(--radius);
    border: 1px solid var(--border);
    overflow: hidden;
    position: relative;
  }
  pre code {
    font-size: 0.875rem !important;
    line-height: 1.75 !important;
    border: none;
    background: none;
    padding: 1.5rem !important;
    display: block;
    overflow-x: auto;
    color: inherit;
  }
  .hljs { background: #1a1a2e !important; }
  [data-theme="light"] .hljs { background: #f8f8ff !important; }
  .copy-btn {
    position: absolute;
    top: 0.6rem; right: 0.6rem;
    background: var(--bg4);
    border: 1px solid var(--border);
    color: var(--muted);
    border-radius: 4px;
    padding: 0.25rem 0.6rem;
    font-size: 0.72rem;
    cursor: pointer;
    font-family: var(--font-mono);
    transition: all 0.2s;
    z-index: 1;
  }
  .copy-btn:hover { background: var(--accent); color: #fff; border-color: var(--accent); }
  .copy-btn.copied { background: var(--green); color: #fff; border-color: var(--green); }

  /* \u2500\u2500 Callouts \u2500\u2500 */
  .callout {
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    margin: 1.5rem 0;
    border-left: 3px solid;
    font-size: 0.9rem;
  }
  .callout-title {
    font-weight: 700;
    margin-bottom: 0.25rem;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .callout.info { background: rgba(56,189,248,0.07); border-color: var(--accent3); }
  .callout.info .callout-title { color: var(--accent3); }
  .callout.tip { background: rgba(52,211,153,0.07); border-color: var(--green); }
  .callout.tip .callout-title { color: var(--green); }
  .callout.warn { background: rgba(251,191,36,0.07); border-color: var(--yellow); }
  .callout.warn .callout-title { color: var(--yellow); }
  .callout.danger { background: rgba(248,113,113,0.07); border-color: var(--red); }
  .callout.danger .callout-title { color: var(--red); }

  /* \u2500\u2500 Tables \u2500\u2500 */
  .table-wrap { overflow-x: auto; margin: 1rem 0 1.5rem; border-radius: var(--radius); border: 1px solid var(--border); }
  table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
  th {
    background: var(--bg3);
    padding: 0.75rem 1rem;
    text-align: left;
    font-weight: 600;
    color: var(--muted);
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }
  td { padding: 0.75rem 1rem; border-bottom: 1px solid rgba(42,42,66,0.4); vertical-align: top; }
  [data-theme="light"] td { border-bottom-color: rgba(203,213,225,0.5); }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: rgba(124,106,247,0.03); }
  td code { font-size: 0.82em; }

  /* \u2500\u2500 Param blocks \u2500\u2500 */
  .param-block {
    background: var(--bg2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    margin: 1rem 0 1.5rem;
  }
  .param-row {
    display: grid;
    grid-template-columns: 200px 120px 1fr;
    gap: 1rem;
    padding: 0.75rem 1.25rem;
    border-bottom: 1px solid var(--border);
    align-items: baseline;
    font-size: 0.875rem;
  }
  .param-row:last-child { border-bottom: none; }
  .param-name { font-family: var(--font-mono); color: var(--accent2); }
  .param-type { font-family: var(--font-mono); color: var(--accent3); font-size: 0.8rem; }
  .param-desc { color: var(--muted); }
  .param-header {
    display: grid;
    grid-template-columns: 200px 120px 1fr;
    gap: 1rem;
    padding: 0.5rem 1.25rem;
    background: var(--bg3);
    border-bottom: 1px solid var(--border);
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--muted);
  }
  .badge-req {
    display: inline-block;
    font-size: 0.65rem;
    padding: 0.1rem 0.4rem;
    background: rgba(248,113,113,0.15);
    color: var(--red);
    border-radius: 3px;
    font-weight: 700;
    vertical-align: middle;
    margin-left: 0.3rem;
  }
  .badge-opt {
    display: inline-block;
    font-size: 0.65rem;
    padding: 0.1rem 0.4rem;
    background: rgba(52,211,153,0.1);
    color: var(--green);
    border-radius: 3px;
    font-weight: 700;
    vertical-align: middle;
    margin-left: 0.3rem;
  }

  /* \u2500\u2500 Hook cards \u2500\u2500 */
  .hook-card {
    background: var(--bg2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin-bottom: 1.5rem;
    overflow: hidden;
    transition: border-color 0.2s;
  }
  .hook-card:hover { border-color: rgba(124,106,247,0.4); }
  .hook-header {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
    border-bottom: 1px solid var(--border);
    background: var(--bg3);
  }
  .hook-name {
    font-family: var(--font-mono);
    font-size: 1rem;
    font-weight: 700;
    color: var(--accent2);
  }
  .hook-category {
    font-size: 0.72rem;
    padding: 0.2rem 0.6rem;
    border-radius: 100px;
    font-weight: 600;
    font-family: var(--font-mono);
  }
  .cat-auth { background: rgba(124,106,247,0.15); color: var(--accent2); }
  .cat-data { background: rgba(56,189,248,0.12); color: var(--accent3); }
  .cat-req  { background: rgba(52,211,153,0.12); color: var(--green); }
  .cat-email { background: rgba(251,191,36,0.12); color: var(--yellow); }
  .cat-session { background: rgba(248,113,113,0.12); color: var(--red); }
  .hook-body { padding: 1.25rem; }
  .hook-sig {
    font-family: var(--font-mono);
    font-size: 0.82rem;
    color: var(--muted);
    background: var(--bg);
    border-radius: var(--radius-sm);
    padding: 0.6rem 0.9rem;
    margin-bottom: 0.75rem;
    border: 1px solid var(--border);
    overflow-x: auto;
    white-space: pre;
  }
  .hook-desc { font-size: 0.9rem; color: var(--muted); margin-bottom: 0.5rem; }
  .hook-return { font-size: 0.85rem; color: var(--muted); }
  .hook-return strong { color: var(--text); }

  /* \u2500\u2500 Method badges \u2500\u2500 */
  .method {
    display: inline-block;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 700;
    padding: 0.2rem 0.5rem;
    border-radius: 4px;
    margin-right: 0.4rem;
  }
  .get    { background: rgba(52,211,153,0.15); color: var(--green); }
  .post   { background: rgba(56,189,248,0.15); color: var(--accent3); }
  .patch  { background: rgba(251,191,36,0.15); color: var(--yellow); }
  .put    { background: rgba(124,106,247,0.15); color: var(--accent2); }
  .delete { background: rgba(248,113,113,0.15); color: var(--red); }

  /* \u2500\u2500 Endpoint rows \u2500\u2500 */
  .endpoint {
    background: var(--bg2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    margin-bottom: 0.75rem;
    font-family: var(--font-mono);
    font-size: 0.875rem;
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .endpoint-path { color: var(--text); font-weight: 600; }
  .endpoint-desc { color: var(--muted); font-family: var(--font-sans); font-size: 0.85rem; margin-left: auto; }

  /* \u2500\u2500 Env var table \u2500\u2500 */
  .env-name {
    font-family: var(--font-mono);
    font-size: 0.875rem;
    color: var(--accent3);
    white-space: nowrap;
  }

  /* \u2500\u2500 CLI command blocks \u2500\u2500 */
  .cli-cmd {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin-bottom: 1.5rem;
  }
  .cli-cmd-line {
    font-family: var(--font-mono);
    font-size: 0.875rem;
    background: var(--bg3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 0.6rem 1rem;
    color: var(--text);
  }
  .cli-prompt { color: var(--green); margin-right: 0.5rem; }

  /* \u2500\u2500 Responsive \u2500\u2500 */
  @media (max-width: 900px) {
    .sidebar { transform: translateX(-100%); }
    .sidebar.open { transform: translateX(0); }
    .main { margin-left: 0; padding: 2rem 1.5rem 4rem; }
    .menu-btn { display: flex !important; }
    .param-row { grid-template-columns: 1fr; gap: 0.25rem; }
    .param-header { display: none; }
  }
  @media (max-width: 600px) {
    h1.doc-title { font-size: 1.8rem; }
    h2 { font-size: 1.3rem; }
    .main { padding: 1.5rem 1rem 4rem; }
  }

  /* \u2500\u2500 Progress indicator \u2500\u2500 */
  #reading-progress {
    position: fixed;
    top: 56px; left: 0;
    height: 2px;
    background: linear-gradient(90deg, var(--accent), var(--accent3));
    z-index: 300;
    transition: width 0.1s;
    width: 0%;
  }

  /* \u2500\u2500 Back to top \u2500\u2500 */
  .back-top {
    position: fixed;
    bottom: 2rem; right: 2rem;
    background: var(--accent);
    color: #fff;
    border: none;
    border-radius: 50%;
    width: 40px; height: 40px;
    display: flex; align-items: center; justify-content: center;
    cursor: pointer;
    font-size: 1.1rem;
    box-shadow: 0 4px 20px rgba(124,106,247,0.4);
    transition: all 0.2s;
    opacity: 0;
    pointer-events: none;
    z-index: 100;
  }
  .back-top.visible { opacity: 1; pointer-events: all; }
  .back-top:hover { background: var(--accent2); transform: translateY(-2px); }

  /* overlay for mobile sidebar */
  .overlay {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.5);
    z-index: 140;
  }
  .overlay.open { display: block; }

  ul, ol { padding-left: 1.5rem; margin-bottom: 1rem; }
  li { margin-bottom: 0.25rem; }
</style>
</head>
<body>

<div id="reading-progress"></div>

<!-- Top bar -->
<header class="topbar">
  <button class="menu-btn" onclick="toggleSidebar()" aria-label="Menu">\u2630</button>
  <a href="index.html" class="topbar-logo">Busy<span>Base</span></a>
  <div class="topbar-sep"></div>
  <span class="topbar-title">Documentation</span>
  <div class="topbar-actions">
    <a href="index.html" class="topbar-link">Home</a>
    <a href="https://github.com/AnEntrypoint/busybase" class="topbar-link" target="_blank" rel="noopener">GitHub</a>
    <button class="theme-btn" onclick="toggleTheme()" aria-label="Toggle theme" title="Toggle light/dark mode">\u2600</button>
  </div>
</header>

<div class="overlay" id="overlay" onclick="toggleSidebar()"></div>

<div class="layout">

  <!-- Sidebar -->
  <nav class="sidebar" id="sidebar">

    <div class="sidebar-section">
      <div class="sidebar-section-label">Getting Started</div>
      <ul class="sidebar-items">
        <li><a href="#intro">Introduction</a></li>
        <li><a href="#install">Installation</a></li>
        <li><a href="#quickstart">Quick Start</a></li>
        <li><a href="#configuration">Configuration</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">API Reference</div>
      <ul class="sidebar-items">
        <li><a href="#rest-api">REST API</a></li>
        <li><a href="#filters">Filters &amp; Operators</a></li>
        <li><a href="#auth-api">Auth Endpoints</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">Auth</div>
      <ul class="sidebar-items">
        <li><a href="#keypair-auth">Keypair Auth (Ed25519)</a></li>
        <li><a href="#email-auth">Email / Password</a></li>
        <li><a href="#sessions">Sessions</a></li>
        <li><a href="#password-reset">Password Reset</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">Features</div>
      <ul class="sidebar-items">
        <li><a href="#vector-search">Vector Search</a></li>
        <li><a href="#realtime">Realtime (WebSocket)</a></li>
        <li><a href="#studio">Studio UI</a></li>
        <li><a href="#embedded">Embedded Mode</a></li>
        <li><a href="#hooks">Hooks System</a></li>
        <li><a href="#email-smtp">Email / SMTP</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">SDK</div>
      <ul class="sidebar-items">
        <li><a href="#sdk">SDK Reference</a></li>
        <li><a href="#sdk-auth">auth.*</a></li>
        <li><a href="#sdk-from">from().*</a></li>
        <li><a href="#sdk-filters">Filters</a></li>
        <li><a href="#sdk-modifiers">Modifiers</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">CLI</div>
      <ul class="sidebar-items">
        <li><a href="#cli">CLI Reference</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">Self-Hosting</div>
      <ul class="sidebar-items">
        <li><a href="#self-hosting">Deployment</a></li>
        <li><a href="#binary">Standalone Binary</a></li>
      </ul>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-section-label">Examples</div>
      <ul class="sidebar-items">
        <li><a href="#examples">Code Examples</a></li>
      </ul>
    </div>

  </nav>

  <!-- Main content -->
  <main class="main">

    <!-- \u2500\u2500 Introduction \u2500\u2500 -->
    <div class="doc-section" id="intro">
      <h1 class="doc-title">BusyBase Docs</h1>
      <p class="doc-intro">
        BusyBase is a minimal, self-hosted backend built on <strong>Bun</strong> and <strong>libSQL</strong> (SQLite).
        It provides a Supabase JS v2-compatible API, Ed25519 keypair authentication, vector search,
        and a pluggable hooks system \u2014 with zero config, no Docker, and no external database process.
      </p>

      <div class="callout tip">
        <div class="callout-title">Drop-in Supabase compatibility</div>
        BusyBase mirrors the Supabase JS client v2 API. Change your URL and most existing Supabase code will work unchanged.
      </div>

      <h3>Key facts</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Property</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>Runtime</td><td>Bun (TypeScript, zero transpile)</td></tr>
            <tr><td>Storage</td><td>libSQL (SQLite) \u2014 single file, no server process</td></tr>
            <tr><td>Auth</td><td>Ed25519 keypair (WebCrypto) + email/password (hashing via Bun.password, argon2id)</td></tr>
            <tr><td>Sessions</td><td>SHA-256 hashes of the tokens, 7-day expiry, stored in the <code>_sessions</code> table</td></tr>
            <tr><td>Vector search</td><td>Native libSQL <code>vector_distance_cos</code> over a JSON <code>vector</code> column \u2014 store a <code>vector</code> field, query with <code>.vec(embedding, limit)</code></td></tr>
            <tr><td>Response shape</td><td><code>&#123; data, error &#125;</code> \u2014 Supabase v2 compatible throughout</td></tr>
            <tr><td>Default port</td><td>54321 (same as Supabase local dev)</td></tr>
            <tr><td>License</td><td>ISC</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- \u2500\u2500 Installation \u2500\u2500 -->
    <div class="doc-section" id="install">
      <h2>Installation</h2>

      <h3>Run with Bun (recommended)</h3>
<pre><code class="language-bash"># Run directly without installing
bunx busybase serve

# Or install globally
bun install -g busybase
busybase serve</code></pre>

      <h3>Download a standalone binary</h3>
      <p>Pre-built binaries are available for every release \u2014 no Bun or Node.js required:</p>
<pre><code class="language-bash"># Linux x64
curl -L https://github.com/AnEntrypoint/busybase/releases/latest/download/busybase-linux-x64 -o busybase
chmod +x busybase && ./busybase serve

# macOS ARM64
curl -L https://github.com/AnEntrypoint/busybase/releases/latest/download/busybase-macos-arm64 -o busybase
chmod +x busybase && ./busybase serve

# Windows x64
# Download busybase-windows-x64.exe from Releases</code></pre>

      <h3>SDK install</h3>
<pre><code class="language-bash"># npm / bun / yarn / pnpm
bun add busybase
npm install busybase</code></pre>
    </div>

    <!-- \u2500\u2500 Quick Start \u2500\u2500 -->
    <div class="doc-section" id="quickstart">
      <h2>Quick Start</h2>

<pre><code class="language-bash"># 1. Start the server
bunx busybase serve
# \u2192 BusyBase: http://localhost:54321</code></pre>

<pre><code class="language-typescript">// 2. Connect and use (SDK)
import BB from "busybase";

const db = BB("http://localhost:54321", "local");

// Auto sign-in with keypair (anonymous, no email needed)
const { data: { user, session } } = await db.auth.keypair.signIn();

// Insert data (table created automatically)
await db.from("todos").insert({ title: "Learn BusyBase", done: false });

// Query
const { data: todos } = await db.from("todos").select("*").eq("done", false);
console.log(todos); // [{ id: "...", title: "Learn BusyBase", done: "false" }]

// Vector search
await db.from("docs").insert([
  { text: "Bun is fast", vector: [0.9, 0.1] },
  { text: "SQLite rocks", vector: [0.1, 0.9] },
]);
const { data: results } = await db.from("docs").select("*").vec([0.85, 0.15], 1);
// results[0].text === "Bun is fast"</code></pre>

<pre><code class="language-bash"># 3. Test everything works
bunx busybase test
# \u2192 50+ passed, 0 failed</code></pre>
    </div>

    <!-- \u2500\u2500 Configuration \u2500\u2500 -->
    <div class="doc-section" id="configuration">
      <h2>Configuration</h2>
      <p>BusyBase is configured entirely through environment variables \u2014 no config files required.</p>

      <h3>Server environment variables</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Variable</th><th>Default</th><th>Description</th></tr></thead>
          <tbody>
            <tr>
              <td class="env-name">BUSYBASE_PORT</td>
              <td><code>54321</code></td>
              <td>HTTP port the server listens on</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_HOST</td>
              <td><code>127.0.0.1</code></td>
              <td>Host/interface the server binds to</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_UNIX_SOCKET</td>
              <td>\u2014</td>
              <td>When set, listen on this Unix socket path instead of host/port</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_DIR</td>
              <td><code>busybase_data</code></td>
              <td>Directory where the SQLite database file is stored</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_URL</td>
              <td><code>http://localhost:54321</code></td>
              <td>Public URL \u2014 used in password reset email links</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_HOOKS</td>
              <td>\u2014</td>
              <td>Path to your hooks file (e.g. <code>./hooks.ts</code>)</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_CORS_ORIGIN</td>
              <td><code>*</code></td>
              <td>CORS <code>Access-Control-Allow-Origin</code> header value</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_STUDIO_TOKEN</td>
              <td>\u2014</td>
              <td>When set, gates all <code>/studio*</code> routes behind a token check (<code>?token=</code> query param or <code>Authorization: Bearer</code> header)</td>
            </tr>
            <tr>
              <td class="env-name">BUSYBASE_MAX_BODY_SIZE</td>
              <td><code>10485760</code> (10MB)</td>
              <td>Max request body size in bytes</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>SMTP email variables</h3>
      <p>Set these to enable built-in email sending for password resets. All are optional \u2014 if not set, emails are logged to stdout only.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Variable</th><th>Default</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td class="env-name">BUSYBASE_SMTP_HOST</td><td>\u2014</td><td>SMTP server hostname (e.g. <code>smtp.sendgrid.net</code>)</td></tr>
            <tr><td class="env-name">BUSYBASE_SMTP_PORT</td><td><code>587</code></td><td>SMTP port (587 = STARTTLS, 465 = SSL)</td></tr>
            <tr><td class="env-name">BUSYBASE_SMTP_USER</td><td>\u2014</td><td>SMTP username / login</td></tr>
            <tr><td class="env-name">BUSYBASE_SMTP_PASS</td><td>\u2014</td><td>SMTP password</td></tr>
            <tr><td class="env-name">BUSYBASE_SMTP_FROM</td><td><em>SMTP_USER</em></td><td>From address (defaults to BUSYBASE_SMTP_USER)</td></tr>
          </tbody>
        </table>
      </div>

      <h3>CLI environment variables</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Variable</th><th>Default</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td class="env-name">BUSYBASE_URL</td><td><code>http://localhost:54321</code></td><td>Server URL for CLI commands</td></tr>
            <tr><td class="env-name">BUSYBASE_KEY</td><td><code>local</code></td><td>API key sent in <code>apikey</code> / <code>Authorization</code> headers</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Example .env</h3>
<pre><code class="language-bash">BUSYBASE_PORT=8080
BUSYBASE_DIR=/var/data/busybase
BUSYBASE_URL=https://api.myapp.com
BUSYBASE_HOOKS=./hooks.ts

# SMTP
BUSYBASE_SMTP_HOST=smtp.resend.com
BUSYBASE_SMTP_PORT=587
BUSYBASE_SMTP_USER=resend
BUSYBASE_SMTP_PASS=re_secret_key
BUSYBASE_SMTP_FROM=noreply@myapp.com</code></pre>
    </div>

    <!-- \u2500\u2500 REST API \u2500\u2500 -->
    <div class="doc-section" id="rest-api">
      <h2>REST API</h2>
      <p>BusyBase exposes a PostgREST-compatible REST API under <code>/rest/v1/</code>. All responses use the <code>&#123; data, error &#125;</code> shape.</p>

      <h3>Database endpoints</h3>

      <div class="endpoint">
        <span class="method get">GET</span>
        <span class="endpoint-path">/rest/v1/:table</span>
        <span class="endpoint-desc">Query rows</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/rest/v1/:table</span>
        <span class="endpoint-desc">Insert row(s)</span>
      </div>
      <div class="endpoint">
        <span class="method patch">PATCH</span>
        <span class="endpoint-path">/rest/v1/:table?eq.col=val</span>
        <span class="endpoint-desc">Update rows matching filter</span>
      </div>
      <div class="endpoint">
        <span class="method put">PUT</span>
        <span class="endpoint-path">/rest/v1/:table?eq.col=val</span>
        <span class="endpoint-desc">Update rows (alias for PATCH)</span>
      </div>
      <div class="endpoint">
        <span class="method delete">DELETE</span>
        <span class="endpoint-path">/rest/v1/:table?eq.col=val</span>
        <span class="endpoint-desc">Delete rows matching filter</span>
      </div>

      <h3>Query parameters</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Parameter</th><th>Example</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><code>select</code></td><td><code>select=id,title</code></td><td>Comma-separated column list (default: <code>*</code>)</td></tr>
            <tr><td><code>order</code></td><td><code>order=created.desc</code></td><td>Sort column + direction (<code>asc</code> or <code>desc</code>)</td></tr>
            <tr><td><code>limit</code></td><td><code>limit=20</code></td><td>Max rows to return (default: 1000)</td></tr>
            <tr><td><code>offset</code></td><td><code>offset=40</code></td><td>Skip N rows</td></tr>
            <tr><td><code>count</code></td><td><code>count=exact</code></td><td>Include <code>count</code> in response + <code>Content-Range</code> header</td></tr>
            <tr><td><code>vec</code></td><td><code>vec=[0.9,0.1]</code></td><td>Vector search \u2014 JSON array, returns sorted by <code>_distance</code></td></tr>
            <tr><td><code>eq.col</code></td><td><code>eq.done=false</code></td><td>Filter: column equals value</td></tr>
            <tr><td><code>neq.col</code></td><td><code>neq.status=draft</code></td><td>Filter: not equal</td></tr>
            <tr><td><code>gt.col</code></td><td><code>gt.score=80</code></td><td>Filter: greater than</td></tr>
            <tr><td><code>gte.col</code></td><td><code>gte.score=80</code></td><td>Filter: greater than or equal</td></tr>
            <tr><td><code>lt.col</code></td><td><code>lt.price=100</code></td><td>Filter: less than</td></tr>
            <tr><td><code>lte.col</code></td><td><code>lte.price=100</code></td><td>Filter: less than or equal</td></tr>
            <tr><td><code>like.col</code></td><td><code>like.name=%25Ali%25</code></td><td>Filter: LIKE val (use <code>%</code> wildcards)</td></tr>
            <tr><td><code>ilike.col</code></td><td><code>ilike.name=ali</code></td><td>Filter: case-insensitive LIKE</td></tr>
            <tr><td><code>is.col</code></td><td><code>is.deleted=null</code></td><td>Filter: IS NULL, IS TRUE or IS FALSE</td></tr>
            <tr><td><code>in.col</code></td><td><code>in.status=active,pending</code></td><td>Filter: value in list</td></tr>
            <tr><td><code>not.col.op</code></td><td><code>not.role.eq=admin</code></td><td>Filter: NOT (col op val)</td></tr>
            <tr><td><code>or</code></td><td><code>or=name.eq.Alice,name.eq.Bob</code></td><td>OR filter clause</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Request headers</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Header</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><code>Authorization: Bearer &lt;token&gt;</code></td><td>Session token for authenticated requests</td></tr>
            <tr><td><code>apikey: &lt;key&gt;</code></td><td>API key (passed through, not validated by default)</td></tr>
            <tr><td><code>Prefer: return=minimal</code></td><td>Return <code>204 No Content</code> instead of inserted/updated data</td></tr>
            <tr><td><code>Prefer: count=exact</code></td><td>Include total count in response and <code>Content-Range</code> header</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Raw HTTP examples</h3>
<pre><code class="language-bash"># Insert
curl -X POST http://localhost:54321/rest/v1/todos \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Buy milk","done":false}'

# Query with filter
curl "http://localhost:54321/rest/v1/todos?eq.done=false&order=title.asc&limit=10"

# Update
curl -X PATCH "http://localhost:54321/rest/v1/todos?eq.title=Buy%20milk" \\
  -H "Content-Type: application/json" \\
  -d '{"done":true}'

# Delete
curl -X DELETE "http://localhost:54321/rest/v1/todos?eq.done=true"

# Vector search
curl "http://localhost:54321/rest/v1/docs?vec=[0.9,0.1,0.0]&limit=5"

# With count
curl "http://localhost:54321/rest/v1/todos?count=exact"
# Response headers include: Content-Range: 0-9/42
# Response body: { data: [...], error: null, count: 42 }</code></pre>
    </div>

    <!-- \u2500\u2500 Filters reference \u2500\u2500 -->
    <div class="doc-section" id="filters">
      <h2>Filters &amp; Operators</h2>
      <p>Filters are applied as query parameters. Multiple filters are ANDed together. The <code>or</code> parameter creates OR clauses within a request.</p>

<pre><code class="language-bash"># Single filter
GET /rest/v1/users?eq.role=admin

# Multiple filters (AND)
GET /rest/v1/products?gt.price=10&lte.price=100&eq.active=true

# OR filter
GET /rest/v1/users?or=role.eq.admin,role.eq.moderator

# IN filter
GET /rest/v1/orders?in.status=pending,processing,shipped

# NOT filter
GET /rest/v1/users?not.role.eq=banned

# LIKE filter (case-sensitive; % and _ are wildcards)
GET /rest/v1/users?like.name=%ali%
# matches "Alice", "Alistair", etc.

# IS NULL
GET /rest/v1/posts?is.deleted_at=null</code></pre>
    </div>

    <!-- \u2500\u2500 Auth API \u2500\u2500 -->
    <div class="doc-section" id="auth-api">
      <h2>Auth Endpoints</h2>

      <div class="endpoint">
        <span class="method get">GET</span>
        <span class="endpoint-path">/auth/v1/keypair</span>
        <span class="endpoint-desc">Get a nonce for keypair sign-in</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/keypair</span>
        <span class="endpoint-desc">Verify Ed25519 signature, get/create user + session</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/signup</span>
        <span class="endpoint-desc">Register with email + password</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/token</span>
        <span class="endpoint-desc">Sign in with email + password</span>
      </div>
      <div class="endpoint">
        <span class="method get">GET</span>
        <span class="endpoint-path">/auth/v1/user</span>
        <span class="endpoint-desc">Get current user (requires Bearer token)</span>
      </div>
      <div class="endpoint">
        <span class="method patch">PATCH</span>
        <span class="endpoint-path">/auth/v1/update</span>
        <span class="endpoint-desc">Update email, password, or metadata</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/logout</span>
        <span class="endpoint-desc">Invalidate session token</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/recover</span>
        <span class="endpoint-desc">Request password reset email</span>
      </div>
      <div class="endpoint">
        <span class="method post">POST</span>
        <span class="endpoint-path">/auth/v1/verify</span>
        <span class="endpoint-desc">Verify reset token + set new password</span>
      </div>
    </div>

    <!-- \u2500\u2500 Keypair Auth \u2500\u2500 -->
    <div class="doc-section" id="keypair-auth">
      <h2>Keypair Auth (Ed25519)</h2>
      <p>BusyBase's primary auth flow is <strong>anonymous-first keypair auth</strong> using Ed25519 via the WebCrypto API. Users get a persistent cryptographic identity without any sign-up form.</p>

      <div class="callout info">
        <div class="callout-title">How it works</div>
        On first call, BusyBase generates an Ed25519 keypair in the browser/runtime, stores it in <code>localStorage</code> (browser) or memory (server), signs a server-issued nonce, and receives a session. The same keypair always maps to the same user ID \u2014 across devices, after restoring from backup.
      </div>

      <h3>Flow diagram</h3>
      <ol>
        <li>Client calls <code>GET /auth/v1/keypair</code> \u2192 receives a one-time nonce (60s TTL)</li>
        <li>Client signs the nonce with its Ed25519 private key</li>
        <li>Client posts <code>&#123; pubkey, nonce, signature &#125;</code> to <code>POST /auth/v1/keypair</code></li>
        <li>Server verifies signature with <code>crypto.subtle.verify("Ed25519", ...)</code></li>
        <li>Server finds or creates user by pubkey, issues 7-day session</li>
        <li>User can later add an email/password to their account</li>
      </ol>

<pre><code class="language-typescript">import BB from "busybase";
const db = BB("http://localhost:54321", "local");

// \u2500\u2500 Anonymous sign-in (auto-generates keypair on first call) \u2500\u2500
const { data, error } = await db.auth.keypair.signIn();
console.log(data.user.id);          // persistent UUID
console.log(data.session.access_token);

// \u2500\u2500 Backup your keypair \u2500\u2500
const keys = db.auth.keypair.export();
// Save keys.privkey + keys.pubkey somewhere safe

// \u2500\u2500 Restore on a new device \u2500\u2500
const { data: restored } = await db.auth.keypair.restore(
  keys.privkey,
  keys.pubkey
);
// restored.user.id === original user.id \u2713

// \u2500\u2500 Generate a fresh keypair manually \u2500\u2500
const kp = await db.auth.keypair.generate();
// kp.privkey, kp.pubkey (base64)

// \u2500\u2500 Remove local keys (soft logout \u2014 can restore later) \u2500\u2500
db.auth.keypair.forget();</code></pre>

      <h3>Upgrading to email/password</h3>
      <p>After signing in with a keypair, users can add an email and password to their account without losing their data:</p>
<pre><code class="language-typescript">// Must be signed in with keypair first
await db.auth.updateUser({
  email: "user@example.com",
  password: "securepassword",
  data: { name: "Alice" }
});
// Same user.id, now has email too</code></pre>
    </div>

    <!-- \u2500\u2500 Email Auth \u2500\u2500 -->
    <div class="doc-section" id="email-auth">
      <h2>Email / Password Auth</h2>

<pre><code class="language-typescript">// \u2500\u2500 Sign up \u2500\u2500
const { data, error } = await db.auth.signUp({
  email: "user@example.com",
  password: "mypassword",
  options: {
    data: { name: "Alice", plan: "free" }  // stored as user_metadata
  }
});
// data.user.id, data.user.email, data.user.user_metadata

// \u2500\u2500 Sign in \u2500\u2500
const { data: { user, session } } = await db.auth.signInWithPassword({
  email: "user@example.com",
  password: "mypassword"
});
// session.access_token \u2014 use in Authorization header
// session.expires_in === 604800 (7 days)

// \u2500\u2500 Get current user \u2500\u2500
const { data: { user } } = await db.auth.getUser();

// \u2500\u2500 Update user \u2500\u2500
await db.auth.updateUser({
  email: "new@example.com",   // triggers onEmailChange hook
  password: "newpassword",
  data: { name: "Alice B." }  // merged into user_metadata
});

// \u2500\u2500 Sign out \u2500\u2500
await db.auth.signOut();  // invalidates session token on server</code></pre>

      <h3>User object shape</h3>
<pre><code class="language-typescript">interface User {
  id: string;                        // UUID
  email: string | null;
  role: "authenticated";
  user_metadata: Record&lt;string, any&gt;; // from signup options.data
  app_metadata: Record&lt;string, any&gt;;  // admin-managed metadata
  identities: [];
  aud: "authenticated";
  created_at: string;                 // ISO 8601
  updated_at: string;
  last_sign_in_at: string;
  email_confirmed_at: string | null;
}</code></pre>
    </div>

    <!-- \u2500\u2500 Sessions \u2500\u2500 -->
    <div class="doc-section" id="sessions">
      <h2>Sessions</h2>
      <p>Session tokens are stored as SHA-256 hashes in the <code>_sessions</code> table. They expire after 7 days.</p>

<pre><code class="language-typescript">// \u2500\u2500 Get current session (local, no network call) \u2500\u2500
const { data: { session } } = await db.auth.getSession();
// session.access_token
// session.refresh_token
// session.expires_in  === 604800
// session.expires_at  === Unix timestamp
// session.token_type  === "bearer"

// \u2500\u2500 Auth state listener \u2500\u2500
const { data: { subscription } } = db.auth.onAuthStateChange((event, session) => {
  console.log(event);  // "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED"
  console.log(session?.access_token);
});

// Unsubscribe
subscription.unsubscribe();

// \u2500\u2500 Manually set session (e.g. from server-side rendering) \u2500\u2500
await db.auth.setSession({
  access_token: "...",
  refresh_token: "..."
});</code></pre>

      <div class="callout info">
        <div class="callout-title">Authorization header</div>
        All REST API requests requiring auth must include <code>Authorization: Bearer &lt;access_token&gt;</code>. The SDK sets this automatically after sign-in.
      </div>
    </div>

    <!-- \u2500\u2500 Password Reset \u2500\u2500 -->
    <div class="doc-section" id="password-reset">
      <h2>Password Reset</h2>
      <p>BusyBase supports email-based password reset. A signed reset token is sent via SMTP (or your custom <code>sendEmail</code> hook). Reset tokens expire in 1 hour.</p>

<pre><code class="language-bash"># 1. Request reset (POST /auth/v1/recover)
curl -X POST http://localhost:54321/auth/v1/recover \\
  -H "Content-Type: application/json" \\
  -d '{"email":"user@example.com"}'
# Always returns { data: {}, error: null } (no email leak)</code></pre>

<pre><code class="language-bash"># 2. User clicks link: GET /auth/v1/verify?token=&lt;TOKEN&gt;&type=recovery
# On your page, collect new password, then:

# 3. Verify token + set new password (POST /auth/v1/verify)
curl -X POST http://localhost:54321/auth/v1/verify \\
  -H "Content-Type: application/json" \\
  -d '{"token":"&lt;TOKEN&gt;","type":"recovery","password":"newpassword"}'
# Returns { data: { user, session }, error: null }</code></pre>

      <div class="callout tip">
        <div class="callout-title">Custom reset email</div>
        Use the <a href="#hooks"><code>onPasswordReset</code></a> hook to customize the reset email, or the <code>sendEmail</code> hook to use a different email provider entirely.
      </div>
    </div>

    <!-- \u2500\u2500 Vector Search \u2500\u2500 -->
    <div class="doc-section" id="vector-search">
      <h2>Vector Search</h2>
      <p>Every table can store a <code>vector</code> field alongside regular data. BusyBase scores candidate rows with libSQL's native <code>vector_distance_cos</code> to find similar rows \u2014 there is no ANN index, so cost scales with the number of rows matching your other filters. Rows without a vector (or whose vector length doesn't match the query embedding) are excluded from results, never padded with a sentinel.</p>

      <h3>Insert with vectors</h3>
<pre><code class="language-typescript">// Insert rows with a "vector" field
await db.from("articles").insert([
  { title: "Cats",   topic: "pets",  vector: [0.9, 0.1, 0.0, 0.0] },
  { title: "Dogs",   topic: "pets",  vector: [0.1, 0.9, 0.0, 0.0] },
  { title: "Python", topic: "code",  vector: [0.0, 0.0, 0.9, 0.1] },
  { title: "Rust",   topic: "code",  vector: [0.0, 0.0, 0.1, 0.9] },
]);

// Mixed tables are fine \u2014 non-vector rows just won't appear in .vec() results
await db.from("articles").insert({ title: "No vector here", body: "..." });</code></pre>

      <h3>Vector search</h3>
<pre><code class="language-typescript">// .vec(embedding, limit) \u2014 sorted by cosine similarity
const { data } = await db.from("articles").select("*").vec([0.85, 0.15, 0.0, 0.0], 3);
// data[0].title === "Cats"       (_distance ~0.01)
// data[1].title === "Dogs"       (_distance ~0.15)
// data[2].title === "Python"     (_distance ~0.95)

// Each result includes _distance \u2014 lower = more similar
console.log(data[0]._distance);  // number</code></pre>

      <h3>Combine with filters</h3>
<pre><code class="language-typescript">// Vector search with topic filter
const { data } = await db.from("articles")
  .select("title,topic")
  .vec([0.85, 0.15, 0.0, 0.0], 5)
  .eq("topic", "pets");
// Only returns pet-related articles, sorted by similarity</code></pre>

      <h3>Using real embeddings (OpenAI)</h3>
<pre><code class="language-typescript">import OpenAI from "openai";
const openai = new OpenAI();

// Generate and store embedding
const text = "How to train a golden retriever";
const resp = await openai.embeddings.create({
  model: "text-embedding-3-small",
  input: text,
});
const embedding = resp.data[0].embedding; // 1536-dimensional float array

await db.from("knowledge").insert({
  text,
  source: "guide.pdf",
  vector: embedding,
});

// Search by semantic similarity
const query = "tips for dog training";
const qResp = await openai.embeddings.create({
  model: "text-embedding-3-small",
  input: query,
});
const { data: results } = await db.from("knowledge")
  .select("text,source")
  .vec(qResp.data[0].embedding, 5);
// results[0] is the most semantically similar document</code></pre>

      <h3>REST API for vector search</h3>
<pre><code class="language-bash"># GET /rest/v1/:table?vec=[...]&limit=5
curl "http://localhost:54321/rest/v1/articles?vec=%5B0.9%2C0.1%2C0.0%2C0.0%5D&limit=3"
# Returns sorted by _distance ascending</code></pre>
    </div>

    <!-- \u2500\u2500 Realtime (WebSocket) \u2500\u2500 -->
    <div class="doc-section" id="realtime">
      <h2>Realtime (WebSocket)</h2>
      <p>BusyBase supports real-time subscriptions over WebSocket, compatible with the Supabase <code>channel()</code> API pattern. Clients receive <code>INSERT</code>, <code>UPDATE</code>, and <code>DELETE</code> events as they happen.</p>

      <div class="callout tip">
        <div class="callout-title">Supabase-compatible</div>
        The SDK's <code>channel().on().subscribe()</code> API mirrors Supabase's realtime interface. Switch your URL and existing realtime code works.
      </div>

      <h3>WebSocket endpoint</h3>
      <p>Connect to <code>ws://localhost:54321/realtime/v1/websocket</code>. Send JSON messages to subscribe/unsubscribe:</p>
<pre><code class="language-typescript">// Raw WebSocket usage
const ws = new WebSocket("ws://localhost:54321/realtime/v1/websocket");

// Subscribe to a table
ws.send(JSON.stringify({ type: "subscribe", table: "todos" }));

// Receive events
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  // msg.eventType: "INSERT" | "UPDATE" | "DELETE"
  // msg.table: "todos"
  // msg.new: { id, title, done, ... } | null
  // msg.old: { id, title, done, ... } | null
  console.log(msg.eventType, msg.new, msg.old);
};

// Unsubscribe
ws.send(JSON.stringify({ type: "unsubscribe", table: "todos" }));</code></pre>

      <h3>SDK channel API</h3>
<pre><code class="language-typescript">import { createClient } from "busybase";
const db = createClient("http://localhost:54321", "local");

// Subscribe to all changes on "todos"
const channel = db.channel("my-channel")
  .on("postgres_changes", { event: "*", schema: "public", table: "todos" },
    (payload) => {
      console.log(payload.eventType); // INSERT, UPDATE, or DELETE
      console.log(payload.new);       // new row (null on DELETE)
      console.log(payload.old);       // old row (null on INSERT)
    })
  .subscribe((status) => {
    console.log("Channel status:", status); // "SUBSCRIBED"
  });

// Filter by event type
db.channel("inserts-only")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "todos" },
    (payload) => console.log("New todo:", payload.new))
  .subscribe();

// Cleanup
channel.unsubscribe();
db.removeAllChannels();</code></pre>

      <h3>Event payload shape</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Field</th><th>Type</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><code>event</code></td><td>string</td><td>Same as eventType</td></tr>
            <tr><td><code>eventType</code></td><td>"INSERT" | "UPDATE" | "DELETE"</td><td>The type of change</td></tr>
            <tr><td><code>table</code></td><td>string</td><td>Table that changed</td></tr>
            <tr><td><code>new</code></td><td>object | null</td><td>New row data (null on DELETE)</td></tr>
            <tr><td><code>old</code></td><td>object | null</td><td>Previous row data (null on INSERT)</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- \u2500\u2500 Studio UI \u2500\u2500 -->
    <div class="doc-section" id="studio">
      <h2>Studio UI</h2>
      <p>BusyBase includes a zero-dependency browser UI served directly from the running server. Access it at <code>http://localhost:54321/studio</code>.</p>

      <h3>Panels</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Panel</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><strong>Tables</strong></td><td>Browse all tables, view rows, inline edit cells, add/delete rows</td></tr>
            <tr><td><strong>Auth</strong></td><td>List users from <code>_users</code>, create new users via signup form</td></tr>
            <tr><td><strong>Realtime</strong></td><td>Live event log \u2014 see INSERT/UPDATE/DELETE events in real time via WebSocket</td></tr>
            <tr><td><strong>SQL</strong></td><td>Query panel with table dropdown and filter syntax input</td></tr>
            <tr><td><strong>Settings</strong></td><td>View current config (env vars, no secrets exposed) and SDK usage snippet</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Studio API routes</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Route</th><th>Response</th></tr></thead>
          <tbody>
            <tr><td><code>GET /studio</code></td><td>301 redirects to <code>/studio/</code></td></tr>
            <tr><td><code>GET /studio/*.js</code></td><td>Serves panel JavaScript modules</td></tr>
            <tr><td><code>GET /studio/config</code></td><td>Returns <code>{ BUSYBASE_DIR, BUSYBASE_PORT, BUSYBASE_CORS_ORIGIN }</code> (no secrets)</td></tr>
            <tr><td><code>GET /studio/api/tables</code></td><td>Returns <code>{ data: string[] }</code> of all table names</td></tr>
            <tr><td><code>GET /studio/api/users</code></td><td>Returns <code>{ data }</code> of all users with password hashes and public keys stripped</td></tr>
          </tbody>
        </table>
      </div>

      <div class="callout warning">
        <div class="callout-title">Security note</div>
        Studio is reachable from localhost without a token for zero-config local use. Remote requests are rejected unless <code>BUSYBASE_STUDIO_TOKEN</code> is set and supplied, so set it (plus a reverse proxy or firewall) before exposing Studio beyond localhost.
      </div>
    </div>

    <!-- \u2500\u2500 Embedded Mode \u2500\u2500 -->
    <div class="doc-section" id="embedded">
      <h2>Embedded Mode</h2>
      <p>BusyBase can run entirely in-process with no HTTP server. Use <code>createEmbedded()</code> for zero-config local usage \u2014 same API as the HTTP SDK but operating directly on libSQL.</p>

      <h3>Setup</h3>
<pre><code class="language-typescript">import { createEmbedded } from "busybase/embedded";

const db = await createEmbedded({ dir: "./my-data" });

// Same API as the HTTP client:
await db.from("todos").insert({ title: "Buy milk", done: false });
const { data } = await db.from("todos").select("*").eq("done", false);

// Auth works too:
await db.auth.signUp({ email: "user@test.com", password: "pass123" });
const { data: session } = await db.auth.signInWithPassword({
  email: "user@test.com", password: "pass123"
});</code></pre>

      <h3>Configuration</h3>
<pre><code class="language-typescript">interface EmbeddedConfig {
  dir?: string;     // Data directory (default: "busybase_data")
  hooks?: Hooks;    // Hook functions (same interface as BUSYBASE_HOOKS file)
  backend?: string; // Storage backend: "libsql" (default), "plugkit" or a registered one
  url?: string;     // Override the database URL instead of <dir>/db.sqlite
}</code></pre>

      <h3>Realtime in embedded mode</h3>
      <p>Realtime events fire via Node.js <code>EventEmitter</code> instead of WebSocket:</p>
<pre><code class="language-typescript">const db = await createEmbedded();

db.channel("my-channel")
  .on("postgres_changes", { event: "*", schema: "public", table: "todos" },
    (payload) => console.log(payload.eventType, payload.new))
  .subscribe((status) => console.log(status)); // "SUBSCRIBED"

await db.from("todos").insert({ title: "Test" });
// Logs: INSERT { id: "...", title: "Test" }</code></pre>

      <h3>Hooks in embedded mode</h3>
<pre><code class="language-typescript">import type { Hooks } from "busybase/hooks";

const hooks: Hooks = {
  beforeInsert: (table, rows) => {
    if (table === "protected") return { error: "Cannot insert into protected table" };
  },
  canAccess: ({ user, table, method }) => {
    if (!user && table !== "public") return { error: "Auth required" };
  }
};

const db = await createEmbedded({ hooks });</code></pre>

      <div class="callout tip">
        <div class="callout-title">When to use embedded mode</div>
        Use embedded mode for CLI tools, desktop apps, serverless functions, or any context where running a separate HTTP server is unnecessary. The same data directory can be shared between embedded and server modes (but not simultaneously).
      </div>
    </div>

    <!-- \u2500\u2500 Hooks System \u2500\u2500 -->
    <div class="doc-section" id="hooks">
      <h2>Hooks System</h2>
      <p>BusyBase loads a hooks file at startup. Point <code>BUSYBASE_HOOKS</code> to a TypeScript (or JS) file that exports hook functions. Every hook is optional.</p>

<pre><code class="language-bash">BUSYBASE_HOOKS=./hooks.ts bunx busybase serve</code></pre>

      <div class="callout info">
        <div class="callout-title">Return values</div>
        <ul style="margin:0.5rem 0 0;padding-left:1.25rem;">
          <li>Return <strong>nothing / <code>void</code></strong> \u2192 operation proceeds normally</li>
          <li>Return <strong><code>&#123; error: "message" &#125;</code></strong> or <strong><code>false</code></strong> \u2192 operation aborted, error returned to client</li>
          <li>Return <strong>a value</strong> from pipe hooks (<code>beforeSelect</code>, <code>afterSelect</code>, <code>afterInsert</code>, <code>afterUpdate</code>) \u2192 value replaces the original rows/params</li>
          <li>Throw an error \u2192 error message returned to client</li>
        </ul>
      </div>

      <h3>All hooks</h3>

      <!-- Auth hooks -->
      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onSignup</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onSignup?(user: HookUser): any</div>
          <div class="hook-desc">Called before a new user row is written \u2014 either via email signup or first keypair sign-in. Return <code>&#123; error &#125;</code> to reject the signup.</div>
<pre><code class="language-typescript">export const onSignup = async (user) => {
  await sendWelcomeEmail(user.email);
  await db.from("profiles").insert({ user_id: user.id, plan: "free" });
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onSignin</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onSignin?(user: HookUser): any</div>
          <div class="hook-desc">Called after a successful sign-in (email/password or keypair). Return <code>&#123; error &#125;</code> to reject the sign-in.</div>
<pre><code class="language-typescript">export const onSignin = async (user) => {
  console.log(\`[audit] user signed in: \${user.id}\`);
  // Update login count, check ban status, etc.
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onSignout</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onSignout?(user: HookUser): any</div>
          <div class="hook-desc">Called when a user signs out. The session has already been deleted from the database at this point.</div>
<pre><code class="language-typescript">export const onSignout = async (user) => {
  console.log(\`[audit] user signed out: \${user.id}\`);
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onEmailChange</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onEmailChange?(user: HookUser, newEmail: string): any</div>
          <div class="hook-desc">Called when a user updates their email address. Return <code>&#123; error &#125;</code> to reject the change. <code>user</code> still has the old email.</div>
<pre><code class="language-typescript">export const onEmailChange = async (user, newEmail) => {
  if (newEmail.endsWith("@banned.com"))
    return { error: "Email domain not allowed" };
  // Send verification email, etc.
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onPasswordReset</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onPasswordReset?(email: string, token: string): any</div>
          <div class="hook-desc">Called when a password reset is requested. If this hook is defined, BusyBase will NOT send the built-in SMTP email \u2014 you're responsible for sending the email. Use <code>token</code> to build your reset link.</div>
<pre><code class="language-typescript">export const onPasswordReset = async (email, token) => {
  const url = \`https://myapp.com/reset?token=\${token}\`;
  await resend.emails.send({
    from: "noreply@myapp.com",
    to: email,
    subject: "Reset your password",
    html: \`&lt;a href="\${url}"&gt;Click to reset&lt;/a&gt; \u2014 expires in 1 hour.\`,
  });
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onUserUpdate</span>
          <span class="hook-category cat-auth">auth</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onUserUpdate?(user: HookUser, changes: Record&lt;string, any&gt;): any</div>
          <div class="hook-desc">Called when user metadata is updated via <code>PATCH /auth/v1/update</code>.</div>
<pre><code class="language-typescript">export const onUserUpdate = async (user, changes) => {
  await analytics.track("user_updated", { userId: user.id, ...changes });
};</code></pre>
        </div>
      </div>

      <!-- Request middleware -->
      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onRequest</span>
          <span class="hook-category cat-req">middleware</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onRequest?(req: Request): Response | void | Promise&lt;Response | void&gt;</div>
          <div class="hook-desc">Global request middleware \u2014 runs before every request. Return a <code>Response</code> to short-circuit (bypass the rest of BusyBase). Return nothing to let the request proceed normally.</div>
<pre><code class="language-typescript">export const onRequest = async (req) => {
  const origin = req.headers.get("Origin") || "";
  if (!origin.includes("myapp.com") && req.method !== "OPTIONS")
    return new Response("Forbidden", { status: 403 });

  // Rate limiting, logging, auth checks, etc.
  console.log(\`[req] \${req.method} \${new URL(req.url).pathname}\`);
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">canAccess</span>
          <span class="hook-category cat-req">access control</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">canAccess?(opts: &#123; user: HookUser | null; table: string; method: string &#125;): any</div>
          <div class="hook-desc">Row-level access control \u2014 called before every <code>/rest/v1/</code> request. <code>user</code> is <code>null</code> for unauthenticated requests. Return <code>&#123; error &#125;</code> or <code>false</code> to deny. Return nothing to allow.</div>
<pre><code class="language-typescript">export const canAccess = ({ user, table, method }) => {
  // Require auth for all writes
  if (!user && method !== "GET")
    return { error: "Authentication required" };

  // Only admins can access _admin tables
  if (table.startsWith("_admin") && user?.role !== "admin")
    return { error: "Admin access required" };

  // Users can only access their own data
  // (combine with beforeSelect to add user_id filter)
};</code></pre>
        </div>
      </div>

      <!-- Data hooks -->
      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">beforeInsert</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">beforeInsert?(table: string, rows: any[]): any</div>
          <div class="hook-desc">Called before rows are inserted. Mutate <code>rows</code> directly to transform data, or return <code>&#123; error &#125;</code> to abort.</div>
<pre><code class="language-typescript">export const beforeInsert = (table, rows) => {
  if (table === "comments") {
    rows.forEach(r => {
      r.created_at = new Date().toISOString();
      r.content = sanitize(r.content);  // XSS prevention
    });
  }
  if (table === "orders" && rows.some(r => r.amount < 0))
    return { error: "Amount must be positive" };
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">afterInsert</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">afterInsert?(rows: any[], table: string): any</div>
          <div class="hook-desc">Pipe hook \u2014 transforms the rows before they are written. Return modified rows to replace what gets stored and returned to the client, or return nothing to pass through.</div>
<pre><code class="language-typescript">export const afterInsert = async (rows, table) => {
  if (table === "orders") {
    await notifyFulfillment(rows);
    // Return rows as-is (or return modified rows)
  }
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">beforeUpdate</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">beforeUpdate?(table: string, rows: any[], changes: any): any</div>
          <div class="hook-desc">Called before rows are updated. <code>rows</code> is the existing data, <code>changes</code> is the incoming patch. Return <code>&#123; error &#125;</code> to abort.</div>
<pre><code class="language-typescript">export const beforeUpdate = (table, rows, changes) => {
  if (table === "posts" && changes.published && rows.some(r => !r.title))
    return { error: "Cannot publish post without a title" };
  changes.updated_at = new Date().toISOString();
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">afterUpdate</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">afterUpdate?(rows: any[], table: string): any</div>
          <div class="hook-desc">Pipe hook \u2014 transforms the rows before they are written. Return modified rows to change what is stored and returned to the client.</div>
<pre><code class="language-typescript">export const afterUpdate = async (rows, table) => {
  if (table === "users") {
    await invalidateCache(rows.map(r => r.id));
  }
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">beforeDelete</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">beforeDelete?(table: string, rows: any[]): any</div>
          <div class="hook-desc">Called before rows are deleted. <code>rows</code> contains the rows about to be deleted. Return <code>&#123; error &#125;</code> to abort.</div>
<pre><code class="language-typescript">export const beforeDelete = (table, rows) => {
  if (table === "users" && rows.some(r => r.role === "admin"))
    return { error: "Cannot delete admin users" };
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">afterDelete</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">afterDelete?(table: string, rows: any[]): any</div>
          <div class="hook-desc">Called after rows are deleted. <code>rows</code> contains the deleted rows for cleanup/audit.</div>
<pre><code class="language-typescript">export const afterDelete = async (table, rows) => {
  if (table === "uploads") {
    await Promise.all(rows.map(r => storage.delete(r.file_key)));
  }
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">beforeSelect</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">beforeSelect?(params: Record&lt;string, string&gt;, table: string): any</div>
          <div class="hook-desc">Pipe hook \u2014 called before a query executes with the raw query parameters. Return modified params to change the query (e.g. inject user_id filter for row-level security).</div>
<pre><code class="language-typescript">export const beforeSelect = (params, table) => {
  // Inject user_id filter for user-owned tables
  const ownedTables = ["notes", "todos", "files"];
  if (ownedTables.includes(table) && currentUserId) {
    return { ...params, "eq.user_id": currentUserId };
  }
};</code></pre>
        </div>
      </div>

      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">afterSelect</span>
          <span class="hook-category cat-data">data</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">afterSelect?(rows: any[], table: string): any</div>
          <div class="hook-desc">Pipe hook \u2014 called after rows are fetched. Return modified rows to filter/transform what the client receives.</div>
<pre><code class="language-typescript">export const afterSelect = (rows, table) => {
  if (table === "products") {
    // Remove internal cost fields
    return rows.map(({ internal_cost, ...r }) => r);
  }
};</code></pre>
        </div>
      </div>

      <!-- Email hook -->
      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">sendEmail</span>
          <span class="hook-category cat-email">email</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">sendEmail?(opts: &#123; to: string; subject: string; html: string; text?: string &#125;): any</div>
          <div class="hook-desc">Override BusyBase's built-in SMTP email transport entirely. If defined, this hook is called for ALL emails (password resets, etc.) instead of the SMTP implementation. Use any email provider you want.</div>
<pre><code class="language-typescript">import { Resend } from "resend";
const resend = new Resend(process.env.RESEND_API_KEY);

export const sendEmail = async ({ to, subject, html }) => {
  await resend.emails.send({
    from: "BusyBase &lt;noreply@myapp.com&gt;",
    to, subject, html,
  });
};</code></pre>
        </div>
      </div>

      <!-- Session hook -->
      <div class="hook-card">
        <div class="hook-header">
          <span class="hook-name">onIssueSession</span>
          <span class="hook-category cat-session">session</span>
        </div>
        <div class="hook-body">
          <div class="hook-sig">onIssueSession?(user: HookUser): Record&lt;string, any&gt; | void | Promise&lt;Record&lt;string, any&gt; | void&gt;</div>
          <div class="hook-desc">Called when a new session is created. Return an object to merge custom claims into the session payload.</div>
<pre><code class="language-typescript">export const onIssueSession = async (user) => {
  const profile = await getProfile(user.id);
  return {
    plan: profile.plan,
    org_id: profile.org_id,
  };
};</code></pre>
        </div>
      </div>

      <h3>HookUser type</h3>
<pre><code class="language-typescript">interface HookUser {
  id: string;
  email: string | null;
  role: string;
  user_metadata: Record&lt;string, any&gt;;
  app_metadata: Record&lt;string, any&gt;;
  created_at: string;
}</code></pre>

      <h3>Full hooks.ts template</h3>
<pre><code class="language-typescript">// hooks.ts \u2014 set BUSYBASE_HOOKS=./hooks.ts
import type { Hooks } from "busybase/hooks";

export const onSignup: Hooks["onSignup"] = async (user) => {
  console.log("New user:", user.id);
};

export const onSignin: Hooks["onSignin"] = async (user) => {};

export const onSignout: Hooks["onSignout"] = async (user) => {};

export const onEmailChange: Hooks["onEmailChange"] = async (user, newEmail) => {
  // return { error: "..." } to reject
};

export const onPasswordReset: Hooks["onPasswordReset"] = async (email, token) => {
  // Send your own email \u2014 if defined, built-in SMTP is skipped
};

export const onUserUpdate: Hooks["onUserUpdate"] = async (user, changes) => {};

export const onRequest: Hooks["onRequest"] = async (req) => {
  // Return a Response to short-circuit, or nothing to continue
};

export const canAccess: Hooks["canAccess"] = ({ user, table, method }) => {
  // Return { error: "..." } or false to deny
};

export const beforeInsert: Hooks["beforeInsert"] = (table, rows) => {};
export const afterInsert:  Hooks["afterInsert"]  = (rows, table) => {};
export const beforeUpdate: Hooks["beforeUpdate"] = (table, rows, changes) => {};
export const afterUpdate:  Hooks["afterUpdate"]  = (rows, table) => {};
export const beforeDelete: Hooks["beforeDelete"] = (table, rows) => {};
export const afterDelete:  Hooks["afterDelete"]  = (table, rows) => {};
export const beforeSelect: Hooks["beforeSelect"] = (params, table) => {};
export const afterSelect:  Hooks["afterSelect"]  = (rows, table) => {};

export const sendEmail: Hooks["sendEmail"] = async ({ to, subject, html }) => {};

export const onIssueSession: Hooks["onIssueSession"] = async (user) => {};</code></pre>
    </div>

    <!-- \u2500\u2500 Email / SMTP \u2500\u2500 -->
    <div class="doc-section" id="email-smtp">
      <h2>Email / SMTP</h2>
      <p>BusyBase includes a built-in SMTP client (using Bun TCP, zero dependencies) for sending password reset emails. Configure it with environment variables.</p>

<pre><code class="language-bash">BUSYBASE_SMTP_HOST=smtp.resend.com
BUSYBASE_SMTP_PORT=587
BUSYBASE_SMTP_USER=resend
BUSYBASE_SMTP_PASS=re_your_secret_key
BUSYBASE_SMTP_FROM=noreply@myapp.com</code></pre>

      <div class="callout tip">
        <div class="callout-title">Prefer a third-party provider?</div>
        Use the <code>sendEmail</code> hook to route emails through Resend, SendGrid, AWS SES, Postmark, or any other provider. The hook completely replaces the SMTP transport.
      </div>

      <p>If no SMTP is configured and no <code>sendEmail</code> hook is set, BusyBase logs the email to stdout:</p>
<pre><code class="language-bash">[BusyBase] No email transport configured. Would send to user@example.com: Reset your password</code></pre>
    </div>

    <!-- \u2500\u2500 SDK Reference \u2500\u2500 -->
    <div class="doc-section" id="sdk">
      <h2>SDK Reference</h2>
      <p>The BusyBase SDK mirrors the Supabase JS client v2 API. Import and initialize:</p>

<pre><code class="language-typescript">import BB from "busybase";
// or: import { createClient } from "busybase";
// or: const BB = require("busybase");

const db = BB("http://localhost:54321", "your-api-key");
// db.from(table)
// db.auth</code></pre>

      <p>All methods return <code>Promise&lt;&#123; data: T | null, error: Error | null &#125;&gt;</code>.</p>
    </div>

    <div class="doc-section" id="sdk-auth">
      <h2>auth.*</h2>

      <h4>auth.keypair.signIn(privkeyB64?)</h4>
      <p>Sign in anonymously with a keypair. On first call (no stored keypair), generates a new Ed25519 keypair, persists it in <code>localStorage</code> (browser) or memory (server), and creates a new user. Subsequent calls reuse the stored keypair.</p>
      <p>Pass a <code>privkeyB64</code> string to sign in with a specific private key (must have been previously stored with its pubkey).</p>

      <h4>auth.keypair.restore(privkey, pubkey)</h4>
      <p>Restore from a saved backup. Sets the keypair in storage and calls <code>signIn</code>. Returns the same user as the original keypair.</p>

      <h4>auth.keypair.generate()</h4>
      <p>Generate a new Ed25519 keypair without signing in. Returns <code>&#123; privkey: string, pubkey: string &#125;</code> (base64 encoded).</p>

      <h4>auth.keypair.export()</h4>
      <p>Returns the current keypair from storage: <code>&#123; privkey: string | null, pubkey: string | null &#125;</code>. Save these for account recovery.</p>

      <h4>auth.keypair.forget()</h4>
      <p>Remove the keypair from local storage. The account still exists on the server \u2014 restore it later with <code>auth.keypair.restore()</code>.</p>

      <h4>auth.signUp(&#123; email, password, options? &#125;)</h4>
      <p>Register a new user with email + password. <code>options.data</code> is stored as <code>user_metadata</code>. Returns <code>&#123; data: &#123; user, session: null &#125;, error &#125;</code> \u2014 no auto sign-in.</p>

      <h4>auth.signInWithPassword(&#123; email, password &#125;)</h4>
      <p>Sign in with email + password. Returns <code>&#123; data: &#123; user, session &#125;, error &#125;</code>.</p>

      <h4>auth.signOut()</h4>
      <p>Sign out and invalidate the current session token on the server.</p>

      <h4>auth.getUser()</h4>
      <p>Fetch the current user from the server (requires valid session token). Returns <code>&#123; data: &#123; user &#125;, error &#125;</code>.</p>

      <h4>auth.getSession()</h4>
      <p>Return the current in-memory session object (no network call). Returns <code>&#123; data: &#123; session &#125;, error: null &#125;</code>.</p>

      <h4>auth.updateUser(&#123; email?, password?, data? &#125;)</h4>
      <p>Update the current user's email, password, or metadata. <code>data</code> is merged (not replaced) into <code>user_metadata</code>.</p>

      <h4>auth.setSession(&#123; access_token, refresh_token &#125;)</h4>
      <p>Manually set the session (e.g. from SSR). The SDK will use this token for all subsequent requests.</p>

      <h4>auth.onAuthStateChange(callback)</h4>
      <p>Subscribe to auth state changes. The callback fires immediately with <code>INITIAL_SESSION</code>, then on sign-in, sign-out, and user updates. Returns <code>&#123; data: &#123; subscription: &#123; unsubscribe() &#125; &#125; &#125;</code>.</p>

<pre><code class="language-typescript">const { data: { subscription } } = db.auth.onAuthStateChange((event, session) => {
  // event: "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED"
});
subscription.unsubscribe();</code></pre>
    </div>

    <div class="doc-section" id="sdk-from">
      <h2>from().*</h2>

      <h4>from(table).select(columns?)</h4>
      <p>Start a SELECT query. <code>columns</code> is a comma-separated string (default: <code>"*"</code>). Chain filters and modifiers, then <code>await</code> to execute.</p>
<pre><code class="language-typescript">const { data } = await db.from("todos").select("id,title,done");</code></pre>

      <h4>from(table).insert(data)</h4>
      <p>Insert one or more rows. <code>data</code> can be an object or array. <code>id</code> is auto-generated as a UUID if not provided. Tables are created automatically on first insert.</p>
<pre><code class="language-typescript">const { data } = await db.from("todos").insert({ title: "Buy milk" });
await db.from("todos").insert([{ title: "A" }, { title: "B" }]);</code></pre>

      <h4>from(table).update(data)</h4>
      <p>Update rows matching a filter. Must chain at least one filter method. Returns updated rows.</p>
<pre><code class="language-typescript">const { data } = await db.from("todos").update({ done: true }).eq("id", "abc");</code></pre>

      <h4>from(table).upsert(data)</h4>
      <p>Checks for an existing row by <code>id</code> and issues an update or insert accordingly (application-level upsert; SQLite's native <code>INSERT ... ON CONFLICT</code> is not used).</p>

      <h4>from(table).delete()</h4>
      <p>Delete rows matching a filter. Must chain at least one filter method.</p>
<pre><code class="language-typescript">await db.from("todos").delete().eq("done", true);</code></pre>
    </div>

    <div class="doc-section" id="sdk-filters">
      <h2>Filters</h2>
      <p>Chain filter methods onto any query. Multiple filters are ANDed together.</p>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Method</th><th>SQL equivalent</th><th>Example</th></tr></thead>
          <tbody>
            <tr><td><code>.eq(col, val)</code></td><td><code>col = val</code></td><td><code>.eq("done", false)</code></td></tr>
            <tr><td><code>.neq(col, val)</code></td><td><code>col != val</code></td><td><code>.neq("status", "draft")</code></td></tr>
            <tr><td><code>.gt(col, val)</code></td><td><code>col > val</code></td><td><code>.gt("score", 80)</code></td></tr>
            <tr><td><code>.gte(col, val)</code></td><td><code>col >= val</code></td><td><code>.gte("score", 80)</code></td></tr>
            <tr><td><code>.lt(col, val)</code></td><td><code>col &lt; val</code></td><td><code>.lt("price", 100)</code></td></tr>
            <tr><td><code>.lte(col, val)</code></td><td><code>col &lt;= val</code></td><td><code>.lte("price", 100)</code></td></tr>
            <tr><td><code>.like(col, val)</code></td><td><code>col LIKE '%val%'</code></td><td><code>.like("name", "ali")</code></td></tr>
            <tr><td><code>.ilike(col, val)</code></td><td><code>col LIKE '%val%'</code> (case-insensitive)</td><td><code>.ilike("name", "ali")</code></td></tr>
            <tr><td><code>.is(col, val)</code></td><td><code>col IS val</code></td><td><code>.is("deleted", null)</code></td></tr>
            <tr><td><code>.in(col, vals[])</code></td><td><code>col IN (a, b, c)</code></td><td><code>.in("status", ["active","pending"])</code></td></tr>
            <tr><td><code>.not(col, op, val)</code></td><td><code>NOT col op val</code></td><td><code>.not("role", "eq", "admin")</code></td></tr>
            <tr><td><code>.or(clause)</code></td><td><code>col1 = a OR col2 = b</code></td><td><code>.or("role.eq.admin,role.eq.mod")</code></td></tr>
            <tr><td><code>.filter(col, op, val)</code></td><td>generic filter</td><td><code>.filter("score", "gt", 50)</code></td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="doc-section" id="sdk-modifiers">
      <h2>Modifiers</h2>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Method</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><code>.order(col, &#123; ascending &#125;)</code></td><td>Sort results. <code>ascending</code> defaults to <code>true</code>.</td></tr>
            <tr><td><code>.limit(n)</code></td><td>Return at most <code>n</code> rows (default: 1000)</td></tr>
            <tr><td><code>.offset(n)</code></td><td>Skip <code>n</code> rows</td></tr>
            <tr><td><code>.range(from, to)</code></td><td>Return rows from index <code>from</code> to <code>to</code> inclusive</td></tr>
            <tr><td><code>.count("exact")</code></td><td>Include <code>count</code> in response and <code>Content-Range</code> header</td></tr>
            <tr><td><code>.single()</code></td><td>Expect exactly one row \u2014 returns object (not array). Error if 0 or multiple rows.</td></tr>
            <tr><td><code>.maybeSingle()</code></td><td>Return first row as object, or <code>null</code> if no rows. No error on empty.</td></tr>
            <tr><td><code>.select(cols)</code></td><td>Override column selection on a query chain</td></tr>
            <tr><td><code>.vec(embedding, limit)</code></td><td>Vector similarity search \u2014 returns rows sorted by <code>_distance</code> ascending</td></tr>
          </tbody>
        </table>
      </div>

<pre><code class="language-typescript">// Pagination example
const PAGE_SIZE = 20;
const page = 2;
const { data, count } = await db.from("posts")
  .select("id,title,created_at")
  .eq("published", true)
  .order("created_at", { ascending: false })
  .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)
  .count("exact");
// count = total rows matching filter
// data = 20 rows for page 2</code></pre>
    </div>

    <!-- \u2500\u2500 CLI Reference \u2500\u2500 -->
    <div class="doc-section" id="cli">
      <h2>CLI Reference</h2>
      <p>The BusyBase CLI uses the same SDK client for all operations \u2014 making it a first-class test runner and operational tool.</p>

      <h3>busybase serve</h3>
      <p>Start the HTTP server. Reads <code>BUSYBASE_PORT</code>, <code>BUSYBASE_DIR</code>, <code>BUSYBASE_HOOKS</code>.</p>
<pre><code class="language-bash">busybase serve
BUSYBASE_PORT=8080 BUSYBASE_DIR=./data BUSYBASE_HOOKS=./hooks.ts busybase serve</code></pre>

      <h3>busybase test</h3>
      <p>Run the full SDK end-to-end test suite against a live server. Tests all auth flows, CRUD, filters, modifiers, vector search, and HTTP compatibility headers.</p>
<pre><code class="language-bash">busybase test
BUSYBASE_URL=http://localhost:54321 busybase test</code></pre>

      <h3>busybase signup &lt;email&gt; &lt;password&gt;</h3>
<pre><code class="language-bash">busybase signup user@example.com mypassword
# \u2192 { data: { user: {...}, session: null }, error: null }</code></pre>

      <h3>busybase signin &lt;email&gt; &lt;password&gt;</h3>
<pre><code class="language-bash">busybase signin user@example.com mypassword
# \u2192 { data: { user: {...}, session: { access_token: "..." } }, error: null }</code></pre>

      <h3>busybase user</h3>
<pre><code class="language-bash">busybase user
# \u2192 { data: { user: {...} }, error: null }</code></pre>

      <h3>busybase insert &lt;table&gt; &lt;json&gt;</h3>
<pre><code class="language-bash">busybase insert todos '{"title":"Buy milk","done":false}'
busybase insert todos '[{"title":"A"},{"title":"B"}]'</code></pre>

      <h3>busybase query &lt;table&gt; [col=val ...]</h3>
<pre><code class="language-bash">busybase query todos
busybase query todos done=false
busybase query todos done=false status=active</code></pre>

      <h3>busybase update &lt;table&gt; &lt;json&gt; [col=val ...]</h3>
<pre><code class="language-bash">busybase update todos '{"done":true}' title=Buy\\ milk</code></pre>

      <h3>busybase delete &lt;table&gt; &lt;col=val&gt; ...</h3>
<pre><code class="language-bash">busybase delete todos done=true
busybase delete todos title=Buy\\ milk</code></pre>

      <h3>busybase vec &lt;table&gt; &lt;json-vec&gt; [limit]</h3>
<pre><code class="language-bash">busybase vec articles '[0.9,0.1,0.0,0.0]' 5
# \u2192 sorted by _distance, top 5 results</code></pre>
    </div>

    <!-- \u2500\u2500 Self-hosting \u2500\u2500 -->
    <div class="doc-section" id="self-hosting">
      <h2>Self-Hosting</h2>

      <h3>Requirements</h3>
      <ul>
        <li>Bun v1.0+ (for running from source)</li>
        <li>Or: no requirements (standalone binary)</li>
        <li>~50MB disk for the binary</li>
        <li>Data directory writable by the process</li>
      </ul>

      <h3>Production with Bun</h3>
<pre><code class="language-bash"># Run in production
BUSYBASE_PORT=8080 \\
BUSYBASE_DIR=/var/data/busybase \\
BUSYBASE_URL=https://api.myapp.com \\
BUSYBASE_HOOKS=./hooks.ts \\
bunx busybase serve</code></pre>

      <h3>systemd service</h3>
<pre><code class="language-bash"># /etc/systemd/system/busybase.service
[Unit]
Description=BusyBase
After=network.target

[Service]
Type=simple
User=busybase
WorkingDirectory=/opt/busybase
ExecStart=/usr/local/bin/busybase-linux-x64 serve
Restart=on-failure
Environment=BUSYBASE_PORT=8080
Environment=BUSYBASE_DIR=/var/data/busybase
Environment=BUSYBASE_URL=https://api.myapp.com
Environment=BUSYBASE_HOOKS=/opt/busybase/hooks.ts

[Install]
WantedBy=multi-user.target</code></pre>
<pre><code class="language-bash">systemctl enable busybase && systemctl start busybase</code></pre>

      <h3>Reverse proxy (nginx)</h3>
<pre><code class="language-bash">server {
    listen 443 ssl;
    server_name api.myapp.com;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}</code></pre>

      <h3>Backup</h3>
      <p>BusyBase data is plain files in <code>BUSYBASE_DIR</code>. Back it up with:</p>
<pre><code class="language-bash">cp -r /var/data/busybase /backup/busybase-$(date +%Y%m%d)
# Or use rsync, rclone, etc.</code></pre>
    </div>

    <!-- \u2500\u2500 Standalone Binary \u2500\u2500 -->
    <div class="doc-section" id="binary">
      <h2>Standalone Binary</h2>
      <p>Every push to <code>main</code> builds self-contained executables via GitHub Actions + <code>bun build --compile</code>. No runtime, no Node.js, no Bun needed on the target machine.</p>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Platform</th><th>Binary</th></tr></thead>
          <tbody>
            <tr><td>Linux x64</td><td><code>busybase-linux-x64</code></td></tr>
            <tr><td>macOS ARM64 (Apple Silicon)</td><td><code>busybase-macos-arm64</code></td></tr>
            <tr><td>Windows x64</td><td><code>busybase-windows-x64.exe</code></td></tr>
          </tbody>
        </table>
      </div>

      <p>Download from <a href="https://github.com/AnEntrypoint/busybase/releases" target="_blank" rel="noopener">GitHub Releases</a>.</p>

<pre><code class="language-bash"># Quick deploy on a fresh Linux server
wget https://github.com/AnEntrypoint/busybase/releases/latest/download/busybase-linux-x64
chmod +x busybase-linux-x64
BUSYBASE_PORT=8080 ./busybase-linux-x64 serve</code></pre>
    </div>

    <!-- \u2500\u2500 Examples \u2500\u2500 -->
    <div class="doc-section" id="examples">
      <h2>Examples</h2>

      <h3>Row-level security with hooks</h3>
<pre><code class="language-typescript">// hooks.ts
let currentUser: any = null;

export const onRequest = async (req) => {
  // Parse user from token for use in other hooks
  const token = req.headers.get("Authorization")?.split(" ")[1];
  if (token) currentUser = await getUserFromToken(token);
  else currentUser = null;
};

export const canAccess = ({ user, table, method }) => {
  if (!user && method !== "GET")
    return { error: "Authentication required" };
};

export const beforeSelect = (params, table) => {
  // Users can only see their own rows
  const ownedTables = ["todos", "notes", "files"];
  if (ownedTables.includes(table) && currentUser) {
    return { ...params, "eq.user_id": currentUser.id };
  }
};

export const beforeInsert = (table, rows) => {
  // Auto-set user_id on insert
  const ownedTables = ["todos", "notes", "files"];
  if (ownedTables.includes(table) && currentUser) {
    rows.forEach(r => r.user_id = currentUser.id);
  }
};</code></pre>

      <h3>Semantic search API</h3>
<pre><code class="language-typescript">import BB from "busybase";
import OpenAI from "openai";

const db = BB("http://localhost:54321", "local");
const openai = new OpenAI();

// Index documents
async function indexDoc(text: string, metadata: object) {
  const { data } = await openai.embeddings.create({
    model: "text-embedding-3-small", input: text
  });
  await db.from("docs").insert({
    text,
    ...metadata,
    vector: data[0].embedding,
  });
}

// Search
async function search(query: string, limit = 5) {
  const { data: embed } = await openai.embeddings.create({
    model: "text-embedding-3-small", input: query
  });
  const { data } = await db.from("docs")
    .select("text,title,url")
    .vec(embed[0].embedding, limit);
  return data;
}

// Usage
await indexDoc("Bun is a fast JavaScript runtime", { title: "About Bun", url: "/bun" });
const results = await search("fast JS runtimes");
// results[0].title === "About Bun"</code></pre>

      <h3>Supabase migration</h3>
<pre><code class="language-typescript">// Before (Supabase)
import { createClient } from "@supabase/supabase-js";
const db = createClient("https://xxx.supabase.co", "your-anon-key");

// After (BusyBase) \u2014 one line change
import { createClient } from "busybase";
const db = createClient("http://localhost:54321", "local");

// Everything else stays the same:
const { data, error } = await db.from("todos").select("*").eq("done", false);
await db.auth.signInWithPassword({ email, password });</code></pre>

      <h3>Express-style middleware with onRequest</h3>
<pre><code class="language-typescript">// hooks.ts
const rateLimit = new Map&lt;string, number[]&gt;();

export const onRequest = async (req) => {
  const ip = req.headers.get("x-forwarded-for") || "unknown";
  const now = Date.now();
  const window = 60_000; // 1 minute
  const limit = 100;     // requests per minute

  const times = (rateLimit.get(ip) || []).filter(t => now - t &lt; window);
  times.push(now);
  rateLimit.set(ip, times);

  if (times.length > limit) {
    return new Response(
      JSON.stringify({ data: null, error: { message: "Rate limit exceeded" } }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  }
};</code></pre>
    </div>

  </main>
</div>

<!-- Back to top -->
<button class="back-top" id="backTop" onclick="window.scrollTo({top:0,behavior:'smooth'})" aria-label="Back to top">\u2191</button>

<script>
// \u2500\u2500 Highlight.js init \u2500\u2500
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('pre code').forEach(el => {
    hljs.highlightElement(el);

    // Add copy button to each pre
    const pre = el.closest('pre');
    if (pre) {
      const btn = document.createElement('button');
      btn.className = 'copy-btn';
      btn.textContent = 'copy';
      btn.onclick = () => {
        navigator.clipboard.writeText(el.innerText).then(() => {
          btn.textContent = 'copied!';
          btn.classList.add('copied');
          setTimeout(() => { btn.textContent = 'copy'; btn.classList.remove('copied'); }, 2000);
        });
      };
      pre.appendChild(btn);
    }
  });
});

// \u2500\u2500 Theme toggle \u2500\u2500
const themeBtn = document.querySelector('.theme-btn');
function toggleTheme() {
  const html = document.documentElement;
  const isLight = html.getAttribute('data-theme') === 'light';
  html.setAttribute('data-theme', isLight ? '' : 'light');
  themeBtn.textContent = isLight ? '\u2600' : '\uD83C\uDF19';
  localStorage.setItem('bb-theme', isLight ? 'dark' : 'light');
}
// Restore saved theme
const saved = localStorage.getItem('bb-theme');
if (saved === 'light') { document.documentElement.setAttribute('data-theme', 'light'); themeBtn.textContent = '\uD83C\uDF19'; }

// \u2500\u2500 Mobile sidebar \u2500\u2500
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('overlay');
  sidebar.classList.toggle('open');
  overlay.classList.toggle('open');
}

// \u2500\u2500 Active section highlight \u2500\u2500
const sections = document.querySelectorAll('.doc-section');
const navLinks = document.querySelectorAll('.sidebar-items a');

const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      navLinks.forEach(l => l.classList.remove('active'));
      const link = document.querySelector(\`.sidebar-items a[href="#\${entry.target.id}"]\`);
      if (link) link.classList.add('active');
    }
  });
}, { rootMargin: '-56px 0px -60% 0px', threshold: 0 });

sections.forEach(s => observer.observe(s));

// \u2500\u2500 Reading progress \u2500\u2500
const progress = document.getElementById('reading-progress');
window.addEventListener('scroll', () => {
  const total = document.body.scrollHeight - window.innerHeight;
  progress.style.width = (window.scrollY / total * 100) + '%';

  // Back to top
  document.getElementById('backTop').classList.toggle('visible', window.scrollY > 400);
});

// \u2500\u2500 Close sidebar on mobile link click \u2500\u2500
navLinks.forEach(link => {
  link.addEventListener('click', () => {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('overlay').classList.remove('open');
  });
});
</script>
</body>
</html>
`;
var init_docs = () => {};

// docs/index.html
var docs_default2 = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BusyBase \u2014 Zero-Config Supabase Alternative</title>
<meta name="description" content="Minimal self-hosted backend built on Bun + libSQL (SQLite). Drop-in Supabase JS v2 API, keypair auth, vector search. No Docker.">
<style>
:root{--bg:#0a0a0f;--bg2:#11111a;--border:#2a2a40;--acc:#7c6af7;--acc2:#a78bfa;--green:#34d399;--text:#e2e8f0;--muted:#8892a4;--mono:'JetBrains Mono',monospace}
*{box-sizing:border-box;margin:0;padding:0}html{scroll-behavior:smooth}
body{font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.6}
nav{position:fixed;top:0;left:0;right:0;z-index:99;background:rgba(10,10,15,.9);backdrop-filter:blur(12px);border-bottom:1px solid var(--border);padding:0 2rem;height:56px;display:flex;align-items:center;justify-content:space-between}
.logo{font-family:var(--mono);font-size:1rem;font-weight:700;color:var(--acc2);text-decoration:none}
.nav-links{display:flex;gap:1.5rem;list-style:none}.nav-links a{color:var(--muted);text-decoration:none;font-size:.875rem;transition:color .2s}.nav-links a:hover{color:var(--text)}
.cta-btn{background:var(--acc);color:#fff!important;padding:.35rem 1rem;border-radius:6px;font-weight:600!important}
.hero{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:6rem 2rem 4rem;background:radial-gradient(ellipse 80% 50% at 50% -10%,rgba(124,106,247,.15),transparent)}
h1{font-size:clamp(2.2rem,5vw,4rem);font-weight:800;letter-spacing:-.03em;line-height:1.1;margin-bottom:1.2rem;background:linear-gradient(135deg,#fff 30%,var(--acc2) 65%,#38bdf8 90%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.sub{color:var(--muted);font-size:clamp(.95rem,1.8vw,1.2rem);max-width:580px;margin-bottom:2rem}.sub strong{color:var(--text)}
.cmd{font-family:var(--mono);background:var(--bg2);border:1px solid var(--border);color:var(--acc2);padding:.7rem 1.5rem;border-radius:8px;font-size:.95rem;margin-bottom:2rem;display:inline-block}
.btns{display:flex;gap:.75rem;flex-wrap:wrap;justify-content:center}
.btn{display:inline-flex;align-items:center;gap:.4rem;padding:.7rem 1.5rem;border-radius:7px;font-size:.9rem;font-weight:600;text-decoration:none;transition:all .2s;border:1px solid var(--border)}
.btn-p{background:var(--acc);color:#fff;border-color:var(--acc);box-shadow:0 0 24px rgba(124,106,247,.3)}.btn-p:hover{box-shadow:0 0 40px rgba(124,106,247,.5)}
.btn-s{background:var(--bg2);color:var(--text)}.btn-s:hover{border-color:var(--acc);color:var(--acc2)}
hr{border:none;border-top:1px solid var(--border)}
section{padding:5rem 2rem;max-width:1100px;margin:0 auto}
.label{font-family:var(--mono);font-size:.72rem;font-weight:700;color:var(--acc);text-transform:uppercase;letter-spacing:.1em;margin-bottom:.6rem}
h2{font-size:clamp(1.6rem,3vw,2.4rem);font-weight:800;margin-bottom:.75rem}
.desc{color:var(--muted);max-width:520px;margin-bottom:2.5rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:1.25rem}
.card{background:var(--bg2);border:1px solid var(--border);border-radius:12px;padding:1.5rem;transition:all .25s}
.card:hover{border-color:rgba(124,106,247,.4);transform:translateY(-2px);box-shadow:0 8px 32px rgba(0,0,0,.4)}
.card-icon{font-size:1.8rem;margin-bottom:.75rem}.card-title{font-weight:700;margin-bottom:.4rem}.card-desc{font-size:.875rem;color:var(--muted)}
.tag{display:inline-block;margin-top:.6rem;font-family:var(--mono);font-size:.68rem;color:var(--acc);background:rgba(124,106,247,.1);border:1px solid rgba(124,106,247,.2);padding:.15rem .5rem;border-radius:4px}
.tbl-wrap{overflow-x:auto;border-radius:10px;border:1px solid var(--border)}
table{width:100%;border-collapse:collapse;font-size:.875rem}
th{background:var(--bg2);padding:.875rem 1.1rem;text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);border-bottom:1px solid var(--border)}
th:first-child{color:var(--text)}
td{padding:.8rem 1.1rem;border-bottom:1px solid rgba(42,42,64,.5)}
td:not(:first-child){text-align:center}tr:hover td{background:rgba(124,106,247,.025)}
.ok{color:var(--green)}.no{color:#f38ba8}.half{color:#f9e2af}
pre{background:var(--bg2);border:1px solid var(--border);border-radius:10px;padding:1.5rem;font-family:var(--mono);font-size:.82rem;line-height:1.7;color:#cdd6f4;overflow-x:auto}
.cta{text-align:center;padding:5rem 2rem;border-top:1px solid var(--border);border-bottom:1px solid var(--border);background:linear-gradient(180deg,transparent,rgba(124,106,247,.04),transparent)}
footer{padding:2.5rem 2rem;max-width:1100px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem}
.fl{font-family:var(--mono);color:var(--muted);font-size:.9rem}
.footer-links{display:flex;gap:1.25rem;list-style:none;flex-wrap:wrap}
.footer-links a{color:var(--muted);text-decoration:none;font-size:.85rem}.footer-links a:hover{color:var(--text)}
@media(max-width:680px){.nav-links{display:none}.grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<nav>
  <a href="index.html" class="logo">BusyBase</a>
  <ul class="nav-links">
    <li><a href="#features">Features</a></li><li><a href="#quickstart">Quick Start</a></li>
    <li><a href="#auth">Auth</a></li><li><a href="#vectors">Vectors</a></li><li><a href="#realtime">Realtime</a></li>
    <li><a href="#compare">Compare</a></li><li><a href="docs.html">Docs</a></li>
    <li><a href="https://github.com/AnEntrypoint/busybase" target="_blank" class="cta-btn">GitHub</a></li>
  </ul>
</nav>
<div class="hero">
  <h1>BusyBase<br>Zero-Config Backend</h1>
  <p class="sub">A <strong>minimal, self-hosted backend</strong> built on Bun + libSQL. Drop-in Supabase JS v2 API, Ed25519 keypair auth, vector search \u2014 no Docker, no Postgres.</p>
  <div class="cmd">npx busybase serve</div>
  <div class="btns">
    <a href="#quickstart" class="btn btn-p">Get Started</a>
    <a href="docs.html" class="btn btn-s">Documentation</a>
    <a href="https://github.com/AnEntrypoint/busybase" class="btn btn-s" target="_blank">GitHub</a>
  </div>
</div>
<hr><section id="features">
  <div class="label">Why BusyBase</div>
  <h2>Everything you need. Nothing you don't.</h2>
  <p class="desc">Supabase ergonomics without Postgres, Docker, and microservices.</p>
  <div class="grid">
    <div class="card"><div class="card-icon">&#9889;</div><div class="card-title">Bun-native</div><div class="card-desc">Sub-millisecond startup, native TypeScript, no transpile step.</div><span class="tag">bun serve</span></div>
    <div class="card"><div class="card-icon">&#128268;</div><div class="card-title">Drop-in Supabase SDK</div><div class="card-desc">Same .from().select().eq() API. One-line URL change to migrate.</div><span class="tag">Supabase JS v2</span></div>
    <div class="card"><div class="card-icon">&#128273;</div><div class="card-title">Keypair Auth</div><div class="card-desc">Anonymous-first Ed25519 WebCrypto auth. No passwords needed.</div><span class="tag">WebCrypto</span></div>
    <div class="card"><div class="card-icon">&#129504;</div><div class="card-title">Vector Search</div><div class="card-desc">Store embeddings, query by cosine similarity. Works with any model.</div><span class="tag">native cosine (libSQL)</span></div>
    <div class="card"><div class="card-icon">&#128295;</div><div class="card-title">Studio UI</div><div class="card-desc">Built-in browser UI at /studio \u2014 browse tables, manage users, watch realtime events.</div><span class="tag">/studio</span></div>
    <div class="card"><div class="card-icon">&#128193;</div><div class="card-title">File-Based Storage</div><div class="card-desc">Single SQLite file. Back up with cp -r. No migrations.</div><span class="tag">libSQL &middot; SQLite</span></div>
    <div class="card"><div class="card-icon">&#9889;</div><div class="card-title">Realtime Events</div><div class="card-desc">WebSocket subscriptions for INSERT, UPDATE, DELETE. Supabase-compatible channel API.</div><span class="tag">WebSocket</span></div>
    <div class="card"><div class="card-icon">&#128230;</div><div class="card-title">Embedded Mode</div><div class="card-desc">Run in-process with no HTTP server. Same API for CLI tools, desktop apps, serverless.</div><span class="tag">busybase/embedded</span></div>
  </div>
</section>
<hr><section id="quickstart">
  <div class="label">Quick Start</div>
  <h2>From zero to running in under 60 seconds.</h2>
  <p class="desc">No config files. No database setup. No Docker.</p>
  <pre># 1. Start the server
npx busybase serve

# 2. Install the SDK
bun add busybase

# 3. Connect and query
import BB from 'busybase';
const db = BB('http://localhost:54321', 'local');

const { data } = await db.from('todos').insert({ title: 'Buy milk', done: false });
const { data: todos } = await db.from('todos').select('*').eq('done', false);
await db.from('todos').update({ done: true }).eq('title', 'Buy milk');

# 4. Open Studio UI
open http://localhost:54321/studio</pre>
</section>
<hr><section id="auth">
  <div class="label">Authentication</div>
  <h2>Two auth modes. Zero friction.</h2>
  <p class="desc">Start with anonymous keypair auth, upgrade to email/password when ready.</p>
  <div class="grid" style="grid-template-columns:1fr 1fr">
    <div>
      <pre style="margin-bottom:1rem">// Keypair auth (anonymous-first)
const db = BB('http://localhost:54321', 'local');

// Auto-generates Ed25519 keypair
await db.auth.signIn();

// Same key = same user, every time
// Export keys for backup
const keys = db.auth.keypair.export();

// Restore on another device
await db.auth.keypair.restore(
  keys.privkey, keys.pubkey
);</pre>
    </div>
    <div>
      <pre>// Email/password auth
await db.auth.signUp({
  email: 'user@example.com',
  password: 'secure123',
  options: { data: { name: 'Alice' } }
});

await db.auth.signInWithPassword({
  email: 'user@example.com',
  password: 'secure123'
});

const { data } = await db.auth.getUser();
await db.auth.signOut();</pre>
    </div>
  </div>
</section>
<hr><section id="vectors">
  <div class="label">Vector Search</div>
  <h2>Semantic search built in.</h2>
  <p class="desc">Store embeddings alongside your data. Query by similarity with a single method call.</p>
  <pre>// Insert with vector embeddings
await db.from('articles').insert([
  { title: 'Bun runtime',  vector: [0.9, 0.1, 0.0, 0.0] },
  { title: 'Node.js',      vector: [0.7, 0.3, 0.0, 0.0] },
  { title: 'PostgreSQL',   vector: [0.0, 0.0, 0.8, 0.2] },
]);

// Find nearest neighbors \u2014 returns results with _distance
const { data } = await db.from('articles').select('*').vec([0.9, 0.1, 0, 0], 2);
// data[0].title === 'Bun runtime', data[0]._distance === 0

// Combine with filters
const { data: filtered } = await db.from('articles')
  .select('*').eq('category', 'js').vec(embedding, 5);</pre>
</section>
<hr><section id="realtime">
  <div class="label">Realtime</div>
  <h2>Live updates over WebSocket.</h2>
  <p class="desc">Subscribe to INSERT, UPDATE, and DELETE events. Supabase-compatible channel API.</p>
  <pre>// Subscribe to changes on a table
const channel = db.channel('my-channel')
  .on('postgres_changes',
    { event: '*', schema: 'public', table: 'todos' },
    (payload) => {
      console.log(payload.eventType); // INSERT | UPDATE | DELETE
      console.log(payload.new);       // new row data
      console.log(payload.old);       // previous row data
    })
  .subscribe((status) => console.log(status)); // "SUBSCRIBED"

// Cleanup
channel.unsubscribe();
db.removeAllChannels();</pre>
</section>
<hr><section id="embedded">
  <div class="label">Embedded Mode</div>
  <h2>No server needed.</h2>
  <p class="desc">Run BusyBase in-process for CLI tools, desktop apps, or serverless functions.</p>
  <pre>import { createEmbedded } from 'busybase/embedded';

const db = await createEmbedded({ dir: './my-data' });

// Same API \u2014 no HTTP, no ports, no network
await db.from('todos').insert({ title: 'Local task' });
const { data } = await db.from('todos').select('*');
await db.auth.signUp({ email: 'a@b.com', password: 'pass' });</pre>
</section>
<hr><section id="compare">
  <div class="label">Comparison</div>
  <h2>How does BusyBase stack up?</h2>
  <p class="desc">Same API, far less operational complexity.</p>
  <div class="tbl-wrap"><table>
    <thead><tr><th>Feature</th><th>BusyBase</th><th>Supabase (self-hosted)</th><th>PocketBase</th></tr></thead>
    <tbody>
      <tr><td>Supabase JS v2 API</td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td></tr>
      <tr><td>Single binary deploy</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>No Docker required</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>Vector search</td><td><span class="ok">&#10003;</span></td><td><span class="half">~ (pgvector)</span></td><td><span class="no">&#10007;</span></td></tr>
      <tr><td>Ed25519 keypair auth</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="no">&#10007;</span></td></tr>
      <tr><td>File-based storage</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>Built-in Studio UI</td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>Zero config startup</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>Realtime (WebSocket)</td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td></tr>
      <tr><td>Embedded (in-process) mode</td><td><span class="ok">&#10003;</span></td><td><span class="no">&#10007;</span></td><td><span class="no">&#10007;</span></td></tr>
      <tr><td>Hooks / middleware</td><td><span class="ok">&#10003;</span></td><td><span class="half">~ (RLS)</span></td><td><span class="ok">&#10003;</span></td></tr>
    </tbody>
  </table></div>
</section>
<div class="cta">
  <div class="label" style="text-align:center">Open Source &middot; ISC License</div>
  <h2 style="margin-bottom:.75rem">Ready to build?</h2>
  <p style="color:var(--muted);margin-bottom:2rem">Free, open source, self-hostable forever. Your data stays yours.</p>
  <div class="btns"><a href="#quickstart" class="btn btn-p">Get Started</a><a href="docs.html" class="btn btn-s">Read the Docs</a><a href="https://github.com/AnEntrypoint/busybase" class="btn btn-s" target="_blank">GitHub</a></div>
</div>
<footer>
  <div class="fl">BusyBase</div>
  <ul class="footer-links">
    <li><a href="docs.html">Docs</a></li><li><a href="docs.html#api">REST API</a></li>
    <li><a href="docs.html#sdk">SDK</a></li><li><a href="https://github.com/AnEntrypoint/busybase" target="_blank">GitHub</a></li>
  </ul>
</footer>
</body>
</html>
`;
var init_docs2 = () => {};

// src/server.ts
var PORT, HOST, UNIX_SOCKET, STUDIO_TOKEN, TRUST_PROXY, parsedMaxBody, MAX_REQUEST_BODY_SIZE, db, mime, ext = (p) => p.slice(p.lastIndexOf(".")) || "", assetText = (v) => v, studioFiles, isLoopback = (ip) => !!ip && (ip === "::1" || ip === "::ffff:127.0.0.1" || ip.startsWith("127.")), studioAuthorized = (req, searchParams, ip) => {
  if (STUDIO_TOKEN) {
    const bearer = bearerToken(req);
    const qtoken = searchParams.get("token");
    return !!bearer && timingSafeEqual(bearer, STUDIO_TOKEN) || !!qtoken && timingSafeEqual(qtoken, STUDIO_TOKEN);
  }
  return !!UNIX_SOCKET || isLoopback(ip);
}, clientIp = (req) => {
  if (TRUST_PROXY) {
    const forwarded = req.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || req.headers.get("X-Real-IP")?.trim();
    if (forwarded)
      return forwarded;
  }
  return server.requestIP(req)?.address || "unknown";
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
  init_compat();
  init_studio();
  init_auth2();
  init_realtime2();
  init_settings();
  init_sql();
  init_tables();
  init_util();
  init_gui();
  init_docs();
  init_docs2();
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
  TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.BUSYBASE_TRUST_PROXY || "");
  parsedMaxBody = parseInt(process.env.BUSYBASE_MAX_BODY_SIZE || "");
  MAX_REQUEST_BODY_SIZE = Number.isFinite(parsedMaxBody) && parsedMaxBody > 0 ? parsedMaxBody : 10 * 1024 * 1024;
  if (!process.env.BUSYBASE_CORS_ORIGIN && false) {}
  db = getDb();
  await initAuthTables(db);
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
  studioFiles = {
    "index.html": assetText(studio_default),
    "auth.js": assetText(auth_default),
    "realtime.js": assetText(realtime_default),
    "settings.js": assetText(settings_default),
    "sql.js": assetText(sql_default),
    "tables.js": assetText(tables_default),
    "util.js": assetText(util_default)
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
          const wsToken = bearerToken(req) || searchParams.get("token") || searchParams.get("access_token");
          const wsUser = wsToken ? await getUserByTokenIn(db, wsToken).catch(() => null) : null;
          const vsn = searchParams.get("vsn");
          const upgraded = server.upgrade(req, { data: { tables: new Set, user: wsUser, token: wsToken || null, vsn: vsn === "1.0.0" || vsn === "2.0.0" ? vsn : null, apikey: searchParams.get("apikey") } });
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
        const hasBody = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
        let B = {};
        if (hasBody) {
          const text = await req.text().catch(() => "");
          if (text) {
            try {
              B = JSON.parse(text);
            } catch {
              return err("Invalid JSON body");
            }
          }
        }
        if (pathname.startsWith("/auth/v1/")) {
          const action = pathname.split("/")[3];
          const result = await handleAuthDefault(action, req, B, clientIp(req));
          if (!result)
            return err("Not found", 404);
          return wantsGotrue(req) ? toGotrue(action === "user" && req.method !== "GET" ? "update" : action, result) : result;
        }
        if (pathname.startsWith("/rest/v1/")) {
          let table;
          try {
            table = pathname.slice(9).split("/").map(decodeURIComponent).filter(Boolean)[0];
          } catch {
            return err("Invalid table name");
          }
          if (!table)
            return err("Table required");
          const ip = clientIp(req);
          const restParams = {};
          for (const [k, v] of searchParams) {
            if (k in restParams)
              return err(`Duplicate query parameter: ${k}`);
            restParams[k] = v;
          }
          const range = req.headers.get("Range")?.trim().match(/^(?:items=)?(\d+)-(\d*)$/);
          if (range && restParams.offset === undefined && restParams.limit === undefined) {
            const from = parseInt(range[1], 10), to = range[2] === "" ? null : parseInt(range[2], 10);
            if (to === null)
              restParams.offset = String(from);
            else if (to >= from) {
              restParams.offset = String(from);
              restParams.limit = String(to - from + 1);
            }
          }
          if (req.method === "HEAD") {
            const res = await handleRestDefault(table, new Request(req.url, { method: "GET", headers: req.headers }), restParams, {}, ip);
            return new Response(null, { status: res.status, headers: res.headers });
          }
          const res = await handleRestDefault(table, req, restParams, B, ip);
          return wantsPostgrest(req) ? toPostgrest(req, res) : res;
        }
        if (pathname === "/studio" || pathname === "/studio/" || pathname.startsWith("/studio/")) {
          if (!studioAuthorized(req, searchParams, server.requestIP(req)?.address))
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
          const rows = await selectRowsIn(db, "_users", "1", [], new Map, { orderSql: "created DESC" });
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
          return new Response(studioFiles["index.html"], { headers: { "Content-Type": "text/html", ...cors } });
        }
        if (pathname.startsWith("/studio/")) {
          const name = pathname.slice(8);
          const asset = studioFiles[name];
          if (asset && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes("..")) {
            return new Response(asset, {
              headers: { "Content-Type": mime[ext(name)] || "application/octet-stream", ...cors }
            });
          }
          return err("Not found", 404);
        }
        const staticRoutes = {
          "/": assetText(gui_default),
          "/gui": assetText(gui_default),
          "/docs": assetText(docs_default),
          "/site": assetText(docs_default2)
        };
        if (pathname in staticRoutes) {
          return new Response(staticRoutes[pathname], { headers: { "Content-Type": "text/html", ...cors } });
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
var memoryStore = () => {
  const m = new Map;
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => {
    m.set(k, v);
  }, removeItem: (k) => {
    m.delete(k);
  } };
};
var defaultStore = () => {
  try {
    const ls = globalThis.localStorage;
    if (!ls)
      return memoryStore();
    ls.setItem("_bb_", "1");
    ls.removeItem("_bb_");
    return ls;
  } catch {
    return memoryStore();
  }
};
var REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
var errorOf = (e) => ({ message: e instanceof Error ? e.message : String(e) });
var BB = (url, key, options = {}) => {
  let token = null;
  let session = null;
  const authListeners = [];
  const base = url.replace(/\/$/, "");
  const persist = options.auth?.persistSession !== false;
  const autoRefresh = options.auth?.autoRefreshToken !== false;
  const store = options.auth?.storage ?? (persist ? defaultStore() : memoryStore());
  const fetchImpl = options.global?.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const extraHeaders = options.global?.headers ?? {};
  const emit = (event, s) => authListeners.forEach((cb) => {
    try {
      cb(event, s);
    } catch {}
  });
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
  const headers = (extra = {}) => ({
    apikey: key,
    Authorization: `Bearer ${token || key}`,
    "Content-Type": "application/json",
    ...extraHeaders,
    ...extra
  });
  const req = async (path, opts = {}) => {
    let r;
    try {
      r = await fetchImpl(`${base}/${path}`, { ...opts, headers: headers(opts.headers) });
    } catch (e) {
      return { data: null, error: errorOf(e) };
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
  let refreshing = null;
  const refreshWith = (rt) => req("auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: rt }) }).then((r) => {
    if (r.data?.session) {
      setSession_(r.data.session);
      emit("TOKEN_REFRESHED", session);
    }
    return r;
  });
  const maybeRefresh = async () => {
    if (!autoRefresh || !session?.refresh_token || !session.expires_at)
      return;
    if (session.expires_at * 1000 - Date.now() > REFRESH_MARGIN_MS)
      return;
    refreshing ??= refreshWith(session.refresh_token).finally(() => {
      refreshing = null;
    });
    await refreshing;
  };
  const exec = async (st) => {
    await maybeRefresh();
    const qs = toQueryString(st);
    const hasBody = st.body !== undefined && st.method !== "GET" && st.method !== "HEAD";
    let r;
    try {
      r = await fetchImpl(`${base}/rest/v1/${encodeURIComponent(st.table)}${qs ? `?${qs}` : ""}`, {
        method: st.method,
        headers: headers(preferHeader(st)),
        body: hasBody ? JSON.stringify(st.body) : undefined,
        signal: st.signal
      });
    } catch (e) {
      return { data: null, error: errorOf(e), status: 0 };
    }
    const count = parseContentRangeTotal(r.headers.get("Content-Range"));
    if (st.method === "HEAD" || r.status === 204) {
      return { data: null, error: r.ok ? null : { message: `Request failed (${r.status})`, code: r.status }, count, status: r.status };
    }
    const text = await r.text().catch(() => "");
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && (("data" in parsed) || ("error" in parsed))) {
      return { data: parsed.data ?? null, error: parsed.error ?? null, count: parsed.count ?? count, status: r.status };
    }
    if (!r.ok)
      return { data: null, error: { message: text || `Request failed (${r.status})`, code: r.status }, count, status: r.status };
    return { data: parsed, error: null, count, status: r.status };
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
        return { data: null, error: errorOf(e) };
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
    export: () => ({ privkey: store.getItem("_bb_privkey"), pubkey: store.getItem("_bb_pubkey") }),
    forget: () => {
      store.removeItem("_bb_privkey");
      store.removeItem("_bb_pubkey");
    }
  };
  const signedIn = (event) => (r) => {
    if (r.data?.session) {
      setSession_(r.data.session);
      emit(event, session);
    }
    return r;
  };
  const auth = {
    signIn: () => keypair.signIn(),
    signUp: ({ email, password, options }) => req("auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password, data: options?.data }) }).then(signedIn("SIGNED_IN")),
    signInWithPassword: ({ email, password }) => req("auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) }).then(signedIn("SIGNED_IN")),
    signOut: (opts = {}) => req(`auth/v1/logout${opts.scope ? `?scope=${encodeURIComponent(opts.scope)}` : ""}`, { method: "POST" }).then((r) => {
      if (opts.scope !== "others") {
        setSession_(null);
        emit("SIGNED_OUT", null);
      }
      return r;
    }),
    getUser: async (jwt) => {
      if (!jwt)
        await maybeRefresh();
      return req("auth/v1/user", jwt ? { headers: { Authorization: `Bearer ${jwt}` } } : {});
    },
    getSession: async () => {
      await maybeRefresh().catch(() => {});
      return { data: { session }, error: null };
    },
    refreshSession: (arg) => {
      const rt = typeof arg === "string" ? arg : arg?.refresh_token ?? session?.refresh_token;
      if (!rt)
        return Promise.resolve({ data: { user: null, session: null }, error: { message: "No refresh token available" } });
      return refreshWith(rt);
    },
    updateUser: (attrs) => req("auth/v1/user", { method: "PUT", body: JSON.stringify(attrs) }).then((r) => {
      if (r.data?.user) {
        if (session)
          setSession_({ ...session, user: r.data.user });
        emit("USER_UPDATED", session);
      }
      return r;
    }),
    setSession: (s) => {
      setSession_(s);
      emit("SIGNED_IN", s);
      return Promise.resolve({ data: { session: s }, error: null });
    },
    resetPasswordForEmail: (email) => req("auth/v1/recover", { method: "POST", body: JSON.stringify({ email }) }),
    verifyOtp: ({ token, type = "recovery", password }) => req("auth/v1/verify", { method: "POST", body: JSON.stringify({ token, type, password }) }).then(signedIn("PASSWORD_RECOVERY")),
    onAuthStateChange: (cb) => {
      authListeners.push(cb);
      try {
        cb("INITIAL_SESSION", session);
      } catch {}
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
    let reconnectAttempt = 0;
    const wsUrl = base.replace(/^http/, "ws") + "/realtime/v1/websocket";
    const ch = {
      topic: name,
      on: (type, opts, cb) => {
        if (type === "postgres_changes" && opts?.table)
          handlers.push({ event: opts.event ?? "*", table: opts.table, filter: opts.filter, cb });
        return ch;
      },
      subscribe: (statusCb) => {
        manualClose = false;
        const connectWs = () => {
          const target = token ? `${wsUrl}?token=${encodeURIComponent(token)}` : wsUrl;
          ws = new globalThis.WebSocket(target);
          ws.onopen = () => {
            reconnectAttempt = 0;
            for (const t of new Set(handlers.map((h) => h.table)))
              ws.send(JSON.stringify({ type: "subscribe", table: t }));
            statusCb?.("SUBSCRIBED");
          };
          ws.onmessage = (e) => {
            let msg;
            try {
              msg = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString());
            } catch {
              return;
            }
            for (const h of handlers)
              if (listenerMatches(h, msg)) {
                try {
                  h.cb(msg);
                } catch {}
              }
          };
          ws.onerror = () => statusCb?.("CHANNEL_ERROR");
          ws.onclose = () => {
            if (manualClose) {
              statusCb?.("CLOSED");
              return;
            }
            statusCb?.("TIMED_OUT");
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(connectWs, Math.min(1000 * 2 ** reconnectAttempt, 30000));
            reconnectAttempt++;
          };
        };
        connectWs();
        channels.set(name, ch);
        return ch;
      },
      unsubscribe: () => {
        manualClose = true;
        clearTimeout(reconnectTimer);
        try {
          ws?.close();
        } catch {}
        channels.delete(name);
        return Promise.resolve("ok");
      }
    };
    return ch;
  };
  const removeChannel = (ch) => ch?.unsubscribe?.() ?? Promise.resolve("ok");
  const removeAllChannels = () => Promise.all([...channels.values()].map((ch) => ch.unsubscribe()));
  const getChannels = () => [...channels.values()];
  const from = (table) => makeTable(exec, table);
  return { from, auth, channel, removeChannel, removeAllChannels, getChannels };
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
