// @bun
// src/db.ts
import { createClient } from "@libsql/client";
import { mkdirSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
var DIR = process.env.BUSYBASE_DIR || "busybase_data";
var CORS_ORIGIN = process.env.BUSYBASE_CORS_ORIGIN || "*";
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
var tableExistsIn = async (client, name) => {
  const r = await client.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return r.rows.length > 0;
};
var tableLocksByClient = new WeakMap;
var MAX_ROWS_FETCHED = 50000;
var selectRowsIn = async (client, table, whereSql, args) => {
  assertIdent(table, "table name");
  if (!await tableExistsIn(client, table))
    return [];
  const r = await client.execute({ sql: `SELECT * FROM ${qid(table)} WHERE ${whereSql} LIMIT ${MAX_ROWS_FETCHED}`, args });
  return r.rows.map((row) => ({ ...row }));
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
var db = openClient(DIR);

// src/hooks.ts
var smtpHost = process.env.BUSYBASE_SMTP_HOST;
var smtpPort = parseInt(process.env.BUSYBASE_SMTP_PORT || "587");
var smtpUser = process.env.BUSYBASE_SMTP_USER || "";
var smtpPass = process.env.BUSYBASE_SMTP_PASS || "";
var smtpFrom = process.env.BUSYBASE_SMTP_FROM || smtpUser;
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
var fireHook = (name, ...args) => fireHookOn(hooks, name, ...args);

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
var wsHandlers = {
  open(ws) {
    ws.data.tables = new Set;
    ws.data.closed = false;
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
          if (ws.data.closed)
            return;
          sub(ws, msg.table);
        } else if (msg.type === "unsubscribe" && typeof msg.table === "string" && msg.table)
          unsub(ws, msg.table);
      } catch {}
    })();
  },
  close(ws) {
    ws.data.closed = true;
    for (const table of [...ws.data?.tables ?? []])
      unsub(ws, table);
  }
};
export {
  broadcastChange,
  wsHandlers
};
