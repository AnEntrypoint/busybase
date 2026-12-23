// @bun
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
var INTERNAL_TABLES = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
var IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var validIdent = (s) => typeof s === "string" && IDENT.test(s);
var validId = (s) => validIdent(s) && !INTERNAL_TABLES.has(s.toLowerCase()) && !s.toLowerCase().startsWith("sqlite_");
var openClient = (dir) => {
  mkdirSync(dir, { recursive: true });
  return createClient({ url: pathToFileURL(join(dir, "db.sqlite")).href });
};
var tableLocksByClient = new WeakMap;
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
var findSessionByTokenIn = async (client, token) => {
  const tokenHash = await hashToken(token);
  const sessions = await client.execute({ sql: "SELECT * FROM _sessions WHERE token=? AND exp>?", args: [tokenHash, Date.now()] });
  const s = sessions.rows[0];
  if (!s || !timingSafeEqual(String(s.token), tokenHash))
    return null;
  return s;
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
var RANGE_OPS = new Set([">", ">=", "<", "<="]);
var RESERVED_PARAMS = new Set(["select", "order", "limit", "offset", "vec", "count", "apikey", "on_conflict", "columns"]);
var FILTER_OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in"]);
var defaultClient = null;
var getDb = () => defaultClient ??= openClient(DIR);

// src/hooks.ts
var smtpHost = process.env.BUSYBASE_SMTP_HOST;
var smtpPort = parseInt(process.env.BUSYBASE_SMTP_PORT || "587");
var smtpUser = process.env.BUSYBASE_SMTP_USER || "";
var smtpPass = process.env.BUSYBASE_SMTP_PASS || "";
var smtpFrom = process.env.BUSYBASE_SMTP_FROM || smtpUser;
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
var fireHook = (name, ...args) => fireHookOn(hooks, name, ...args);

// src/query.ts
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

// src/realtime.ts
var registry = new Map;
var sub = (ws, table) => {
  ws.data.tables.add(table);
  if (!registry.has(table))
    registry.set(table, new Set);
  registry.get(table).add(ws);
};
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
var decode = (raw) => {
  const m = JSON.parse(raw);
  if (Array.isArray(m)) {
    const [join_ref, ref, topic, event, payload] = m;
    return { join_ref, ref, topic, event, payload };
  }
  return m && typeof m === "object" && typeof m.topic === "string" ? m : null;
};
var send = (ws, f) => {
  if (!ws.data.closed)
    ws.send(encode(ws, f));
};
var reply = (ws, f, status, response = {}) => send(ws, { join_ref: f.join_ref, ref: f.ref, topic: f.topic, event: "phx_reply", payload: { status, response } });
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
var currentUser = async (ws, token) => {
  const offered = typeof token === "string" && token && token !== ws.data.apikey ? token : null;
  const t = offered ?? ws.data.token;
  if (!t)
    return null;
  return await getUserByTokenIn(getDb(), t).catch(() => null) ?? undefined;
};
var mayRead = async (user, table) => {
  if (!validId(table))
    return false;
  if (!hooks.canAccess)
    return true;
  return !await fireHook("canAccess", { user, table, method: "GET" });
};
var resubscribeTables = (ws) => {
  const wanted = new Set;
  for (const ch of ws.data.channels?.values() ?? [])
    for (const b of ch.bindings)
      wanted.add(b.table);
  for (const t of [...ws.data.tables])
    if (!wanted.has(t))
      unsub(ws, t);
  for (const t of wanted)
    sub(ws, t);
};
var handlePhoenix = async (ws, f) => {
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
};
var handleSimple = async (ws, msg) => {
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
};
var wsHandlers = {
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
export {
  broadcastChange,
  changePayload,
  wsHandlers
};
