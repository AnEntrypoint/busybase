import type { ServerWebSocket } from "bun";
import { validId, getDb, getUserByTokenIn } from "./db.ts";
import { fireHook, hooks, type HookUser } from "./hooks.ts";
import { matchesChangeFilter, type ChangePayload } from "./query.ts";

type WSUser = HookUser | null;
type Binding = { id: number; event: string; schema?: string; table: string; filter?: string };
type PhoenixChannel = { joinRef: string | null; bindings: Binding[] };
type WSData = {
  tables: Set<string>;
  user?: WSUser;
  token?: string | null;
  closed?: boolean;
  vsn?: "1.0.0" | "2.0.0" | null;
  apikey?: string | null;
  channels?: Map<string, PhoenixChannel>;
  nextId?: number;
};
type Frame = { join_ref: string | null; ref: string | null; topic: string; event: string; payload: any };

const registry = new Map<string, Set<ServerWebSocket<WSData>>>();

const sub = (ws: ServerWebSocket<WSData>, table: string) => {
  ws.data.tables.add(table);
  if (!registry.has(table)) registry.set(table, new Set());
  registry.get(table)!.add(ws);
};

const unsub = (ws: ServerWebSocket<WSData>, table: string) => {
  ws.data.tables.delete(table);
  const subs = registry.get(table);
  if (!subs) return;
  subs.delete(ws);
  if (subs.size === 0) registry.delete(table);
};

export const changePayload = (table: string, eventType: "INSERT" | "UPDATE" | "DELETE", newRow: any, oldRow: any): ChangePayload => ({
  event: eventType, schema: "public", table, eventType,
  commit_timestamp: new Date().toISOString(),
  new: newRow ?? null, old: oldRow ?? null, errors: null,
});

const encode = (ws: ServerWebSocket<WSData>, f: Frame): string =>
  ws.data.vsn === "2.0.0" ? JSON.stringify([f.join_ref, f.ref, f.topic, f.event, f.payload]) : JSON.stringify(f);

const decode = (raw: string): Frame | null => {
  const m = JSON.parse(raw);
  if (Array.isArray(m)) { const [join_ref, ref, topic, event, payload] = m; return { join_ref, ref, topic, event, payload }; }
  return m && typeof m === "object" && typeof m.topic === "string" ? m : null;
};

const send = (ws: ServerWebSocket<WSData>, f: Frame) => { if (!ws.data.closed) ws.send(encode(ws, f)); };
const reply = (ws: ServerWebSocket<WSData>, f: Frame, status: "ok" | "error", response: any = {}) =>
  send(ws, { join_ref: f.join_ref, ref: f.ref, topic: f.topic, event: "phx_reply", payload: { status, response } });

const phoenixFrames = (ws: ServerWebSocket<WSData>, p: ChangePayload): Frame[] => {
  const frames: Frame[] = [];
  for (const [topic, ch] of ws.data.channels ?? []) {
    const ids = ch.bindings
      .filter(b => b.table === p.table && (b.event === "*" || b.event === p.eventType) && matchesChangeFilter(b.filter, p))
      .map(b => b.id);
    if (!ids.length) continue;
    frames.push({
      join_ref: ch.joinRef, ref: null, topic, event: "postgres_changes",
      payload: {
        ids,
        data: {
          schema: p.schema, table: p.table, commit_timestamp: p.commit_timestamp, type: p.eventType,
          record: p.new ?? {}, old_record: p.old ?? {}, columns: [], errors: null,
        },
      },
    });
  }
  return frames;
};

export const broadcastChange = (table: string, eventType: "INSERT" | "UPDATE" | "DELETE", newRow: any, oldRow: any) => {
  const subs = registry.get(table);
  if (!subs?.size) return;
  const p = changePayload(table, eventType, newRow, oldRow);
  const plain = JSON.stringify(p);
  for (const ws of subs) {
    try {
      if (ws.data.vsn) for (const f of phoenixFrames(ws, p)) send(ws, f);
      else ws.send(plain);
    } catch (e) {
      console.error(`[BusyBase] Realtime send failed for table "${table}":`, e);
      unsub(ws, table);
    }
  }
};

const currentUser = async (ws: ServerWebSocket<WSData>, token?: unknown): Promise<WSUser | undefined> => {
  const offered = typeof token === "string" && token && token !== ws.data.apikey ? token : null;
  const t = offered ?? ws.data.token;
  if (!t) return null;
  return (await getUserByTokenIn(getDb(), t).catch(() => null)) ?? undefined;
};

const mayRead = async (user: WSUser, table: string): Promise<boolean> => {
  if (!validId(table)) return false;
  if (!hooks.canAccess) return true;
  return !(await fireHook("canAccess", { user, table, method: "GET" }));
};

const resubscribeTables = (ws: ServerWebSocket<WSData>) => {
  const wanted = new Set<string>();
  for (const ch of ws.data.channels?.values() ?? []) for (const b of ch.bindings) wanted.add(b.table);
  for (const t of [...ws.data.tables]) if (!wanted.has(t)) unsub(ws, t);
  for (const t of wanted) sub(ws, t);
};

const handlePhoenix = async (ws: ServerWebSocket<WSData>, f: Frame) => {
  if (f.topic === "phoenix" && f.event === "heartbeat") return reply(ws, f, "ok");
  ws.data.channels ??= new Map();
  if (f.event === "phx_join") {
    const user = await currentUser(ws, f.payload?.access_token);
    if (user === undefined) return reply(ws, f, "error", { reason: "Invalid or expired access token" });
    const requested: any[] = Array.isArray(f.payload?.config?.postgres_changes) ? f.payload.config.postgres_changes : [];
    const bindings: Binding[] = [];
    for (const pc of requested) {
      const table = typeof pc?.table === "string" ? pc.table : "";
      if (!(await mayRead(user, table))) return reply(ws, f, "error", { reason: `Unauthorized or invalid table: ${table || "(none)"}` });
      ws.data.nextId = (ws.data.nextId ?? 0) + 1;
      bindings.push({ id: ws.data.nextId, event: String(pc.event ?? "*").toUpperCase() === "*" ? "*" : String(pc.event).toUpperCase(), schema: pc.schema, table, filter: pc.filter });
    }
    if (ws.data.closed) return;
    ws.data.user = user;
    ws.data.channels.set(f.topic, { joinRef: f.join_ref ?? f.ref, bindings });
    resubscribeTables(ws);
    return reply(ws, f, "ok", {
      postgres_changes: requested.map((pc, i) => ({ id: bindings[i].id, event: pc.event, schema: pc.schema, table: pc.table, ...(pc.filter !== undefined ? { filter: pc.filter } : {}) })),
    });
  }
  if (f.event === "phx_leave") {
    ws.data.channels.delete(f.topic);
    resubscribeTables(ws);
    return reply(ws, f, "ok");
  }
  if (f.event === "access_token") {
    if (typeof f.payload?.access_token === "string") ws.data.token = f.payload.access_token;
    return;
  }
  if (f.ref) reply(ws, f, "ok");
};

const handleSimple = async (ws: ServerWebSocket<WSData>, msg: any) => {
  if (msg?.type === "subscribe" && typeof msg.table === "string" && msg.table) {
    if (!validId(msg.table)) return;
    if (ws.data.token) {
      const fresh = await getUserByTokenIn(getDb(), ws.data.token).catch(() => null);
      if (!fresh) return;
      ws.data.user = fresh;
    }
    if (!(await mayRead(ws.data.user ?? null, msg.table))) return;
    if (ws.data.closed) return;
    sub(ws, msg.table);
  } else if (msg?.type === "unsubscribe" && typeof msg.table === "string" && msg.table) unsub(ws, msg.table);
};

export const wsHandlers = {
  open(ws: ServerWebSocket<WSData>) { ws.data.tables = new Set(); ws.data.closed = false; },
  message(ws: ServerWebSocket<WSData>, raw: string | Buffer) {
    (async () => {
      try {
        const text = typeof raw === "string" ? raw : raw.toString();
        if (ws.data.vsn) { const f = decode(text); if (f) await handlePhoenix(ws, f); }
        else await handleSimple(ws, JSON.parse(text));
      } catch {}
    })();
  },
  close(ws: ServerWebSocket<WSData>) {
    ws.data.closed = true;
    ws.data.channels?.clear();
    for (const table of [...(ws.data?.tables ?? [])]) unsub(ws, table);
  },
};
