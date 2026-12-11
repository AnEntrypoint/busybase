import type { Client } from "@libsql/client";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Hooks } from "./hooks.ts";
import { hooks as globalHooks } from "./hooks.ts";
import { openClient, initAuthTablesFor, selectRowsIn } from "./db.ts";
import { handleAuth, sweepExpired } from "./auth.ts";
import { handleRest, type BroadcastFn } from "./rest.ts";

export interface EmbeddedConfig { dir?: string; hooks?: Hooks; backend?: string; url?: string; }
export type BackendFactory = (cfg: { url: string; dir: string }) => Client | Promise<Client>;
const backendFactories = new Map<string, BackendFactory>();
export const registerBackend = (name: string, factory: BackendFactory): void => { backendFactories.set(name, factory); };
let plugkitFactory: Promise<BackendFactory> | null = null;
const openBackendClient = async (config: EmbeddedConfig & { dir: string }): Promise<Client> => {
  const url = config.url || pathToFileURL(join(config.dir, "db.sqlite")).href;
  const name = config.backend || "libsql";
  const factory = backendFactories.get(name);
  if (factory) return factory({ url, dir: config.dir });
  if (name === "plugkit") {
    plugkitFactory ??= (async () => {
      const mod: any = await import("libsql-plugkit-client" as string);
      const createClient = mod.createClient ?? mod.default?.createClient ?? mod.default;
      if (typeof createClient !== "function") throw new Error("libsql-plugkit-client does not export createClient");
      return (cfg: { url: string }) => createClient({ url: cfg.url });
    })();
    const resolved = await plugkitFactory.catch((e) => { plugkitFactory = null; throw e; });
    return resolved({ url, dir: config.dir });
  }
  if (name !== "libsql") throw new Error(`Unknown embedded backend: ${name}`);
  return openClient(config.dir);
};

export const createEmbedded = async (config: EmbeddedConfig = {}) => {
  const dir = config.dir || "busybase_data";
  for (const k of Object.keys(globalHooks)) delete (globalHooks as any)[k];
  if (config.hooks) Object.assign(globalHooks, config.hooks);

  const db: Client = await openBackendClient({ ...config, dir });
  await initAuthTablesFor(db);

  const bus = new EventEmitter();
  bus.setMaxListeners(0);

  const broadcast: BroadcastFn = (table, eventType, newRow, oldRow) => {
    const p = { event: eventType, table, eventType, new: newRow ?? null, old: oldRow ?? null };
    bus.emit(`table:${table}`, p);
    bus.emit("*", p);
  };

  const sweepTimer = setInterval(() => { void sweepExpired(db); }, 5 * 60_000);
  sweepTimer.unref();
  const authCall = (action: string, req: Request, B: any) => handleAuth(db, action, req, B, null);

  let currentToken: string | null = null, currentSession: any = null;
  const authListeners: Array<(e: string, s: any) => void> = [];
  const emitAuth = (e: string, s: any) => authListeners.forEach(cb => cb(e, s));

  const NO_BODY_METHODS = new Set(["GET", "HEAD"]);
  const authedRequest = (method: string, body?: any) =>
    new Request("embedded://local/", {
      method,
      headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : {},
      body: body !== undefined && !NO_BODY_METHODS.has(method) ? JSON.stringify(body) : undefined,
    });

  const unwrap = async (res: Response) => res.json();

  const Q = (table: string, method?: string, body?: any) => {
    const q = { filters: [] as string[], order: "", limit: -1, offset: -1, select: "*", count: "", vec: "" };
    let _single = false, _maybe = false;

    const resolve = async () => {
      const P: Record<string, string> = {};
      for (const f of q.filters) {
        if (f.startsWith("or=")) { P.or = f.slice(3); continue; }
        const eq = f.indexOf("=");
        if (eq < 0) continue;
        P[f.slice(0, eq)] = f.slice(eq + 1);
      }
      if (q.select) P.select = q.select;
      if (q.order) P.order = q.order;
      if (q.limit >= 0) P.limit = String(q.limit);
      if (q.offset >= 0) P.offset = String(q.offset);
      if (q.count) P.count = q.count;
      if (q.vec) P.vec = q.vec;

      const req = authedRequest(method || "GET", method === "PATCH" || method === "PUT" ? body : undefined);
      const res = await handleRest(db, table, req, P, method === "PATCH" || method === "PUT" ? body : {}, broadcast, null);
      const json = await unwrap(res);
      if (json.error) return json;
      const data = json.data;
      if (_single) {
        if (!Array.isArray(data) || data.length !== 1) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: data[0], error: null };
      }
      if (_maybe) {
        if (Array.isArray(data) && data.length > 1) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: Array.isArray(data) ? (data[0] ?? null) : data, error: null };
      }
      return { data, error: null, ...(json.count !== undefined ? { count: json.count } : {}) };
    };

    const b: any = {
      select: (c = "*") => (q.select = c, b),
      eq: (c: string, v: any) => (q.filters.push(`eq.${c}=${v}`), b),
      neq: (c: string, v: any) => (q.filters.push(`neq.${c}=${v}`), b),
      gt: (c: string, v: any) => (q.filters.push(`gt.${c}=${v}`), b),
      gte: (c: string, v: any) => (q.filters.push(`gte.${c}=${v}`), b),
      lt: (c: string, v: any) => (q.filters.push(`lt.${c}=${v}`), b),
      lte: (c: string, v: any) => (q.filters.push(`lte.${c}=${v}`), b),
      like: (c: string, v: any) => (q.filters.push(`like.${c}=${v}`), b),
      ilike: (c: string, v: any) => (q.filters.push(`ilike.${c}=${v}`), b),
      is: (c: string, v: any) => (q.filters.push(`is.${c}=${v}`), b),
      in: (c: string, vs: any[]) => (q.filters.push(`in.${c}=${vs.map(v => { const s = String(v); return /[",()]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")}`), b),
      not: (c: string, op: string, v: any) => (q.filters.push(`not.${c}.${op}=${v}`), b),
      or: (cl: string) => (q.filters.push(`or=${cl}`), b),
      filter: (c: string, op: string, v: any) => (q.filters.push(`${op}.${c}=${v}`), b),
      order: (c: string, { ascending = true } = {}) => (q.order = `${c}.${ascending ? "asc" : "desc"}`, b),
      limit: (n: number) => (q.limit = n, b),
      offset: (n: number) => (q.offset = n, b),
      range: (from: number, to: number) => (q.offset = from, q.limit = to - from + 1, b),
      count: (t = "exact") => (q.count = t, b),
      vec: (embedding: number[], limit = 10) => (q.vec = JSON.stringify(embedding), q.limit = limit, b),
      single: () => (_single = true, b),
      maybeSingle: () => (_maybe = true, b),
      then: (res: any, rej: any) => resolve().then(res, rej),
    };
    return b;
  };

  const from = (table: string) => ({
    select: (cols = "*") => Q(table).select(cols),
    insert: async (data: any) => {
      const req = authedRequest("POST", data);
      const res = await handleRest(db, table, req, {}, data, broadcast, null);
      return unwrap(res);
    },
    upsert: async (data: any) => {
      const rows = (Array.isArray(data) ? data : [data]).map((r: any) => ({ ...r, id: r.id ?? crypto.randomUUID() }));
      const results = await Promise.all(rows.map(async (r: any) => {
        const existing = await selectRowsIn(db, table, "id = ?", [String(r.id)]);
        if (existing.length) {
          const req = authedRequest("PATCH", r);
          const res = await handleRest(db, table, req, { "eq.id": r.id }, r, broadcast, null);
          return unwrap(res);
        }
        return from(table).insert(r);
      }));
      const firstError = results.find((r: any) => r?.error)?.error ?? null;
      return { data: results.flatMap((r: any) => r?.data ?? []), error: firstError };
    },
    update: (data: any) => Q(table, "PATCH", data),
    delete: () => Q(table, "DELETE", null),
  });

  const b64 = (buf: ArrayBuffer) => Buffer.from(buf).toString("base64");
  const unb64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));

  const genKeypair = async () => {
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const [pub, priv] = await Promise.all([
      crypto.subtle.exportKey("raw", kp.publicKey),
      crypto.subtle.exportKey("pkcs8", kp.privateKey),
    ]);
    return { pubkey: b64(pub), privkey: b64(priv) };
  };

  const signNonce = async (privkeyB64: string, nonce: string) => {
    const key = await crypto.subtle.importKey("pkcs8", unb64(privkeyB64), { name: "Ed25519" }, false, ["sign"]);
    return b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(nonce)));
  };

  let heldPrivkey: string | null = null, heldPubkey: string | null = null;

  const keypair = {
    generate: genKeypair,
    signIn: async (privkeyB64?: string, pubkeyB64?: string): Promise<any> => {
      let privkey = privkeyB64 ?? heldPrivkey;
      let pubkey = pubkeyB64 ?? heldPubkey;
      if (privkeyB64 && !pubkeyB64 && heldPrivkey && heldPrivkey !== privkeyB64) {
        return { data: null, error: { message: "Pubkey missing for a different private key -- call keypair.restore(privkey, pubkey)" } };
      }
      if (!privkey) {
        const kp = await genKeypair();
        privkey = kp.privkey; pubkey = kp.pubkey;
      } else if (!pubkey) {
        return { data: null, error: { message: "Pubkey missing -- call keypair.signIn(privkey, pubkey) or keypair.restore(privkey, pubkey)" } };
      }
      heldPrivkey = privkey; heldPubkey = pubkey;

      const nonceReq = authedRequest("GET");
      const nonceRes = await authCall("keypair", nonceReq, {});
      const { data: nonceData, error: nonceError } = await unwrap(nonceRes!);
      if (nonceError) return { data: null, error: nonceError };
      let signature: string;
      try { signature = await signNonce(privkey, nonceData.nonce); }
      catch (e) { return { data: null, error: { message: e instanceof Error ? e.message : String(e) } }; }

      const req = authedRequest("POST", { pubkey, nonce: nonceData.nonce, signature });
      const res = await authCall("keypair", req, { pubkey, nonce: nonceData.nonce, signature });
      const json = await unwrap(res!);
      if (json.data?.session) { currentToken = json.data.session.access_token; currentSession = json.data.session; emitAuth("SIGNED_IN", currentSession); }
      return json;
    },
    restore: async (privkey: string, pubkey: string): Promise<any> => {
      heldPrivkey = privkey; heldPubkey = pubkey;
      return keypair.signIn(privkey, pubkey);
    },
    export: () => ({ privkey: heldPrivkey, pubkey: heldPubkey }),
    forget: () => { heldPrivkey = null; heldPubkey = null; },
  };

  const auth = {
    signUp: async ({ email, password, options }: any) => {
      const req = authedRequest("POST", { email, password, data: options?.data });
      const res = await authCall("signup", req, { email, password, data: options?.data });
      return unwrap(res!);
    },
    signInWithPassword: async ({ email, password }: any) => {
      const req = authedRequest("POST", { email, password });
      const res = await authCall("token", req, { email, password });
      const json = await unwrap(res!);
      if (json.data?.session) { currentToken = json.data.session.access_token; currentSession = json.data.session; emitAuth("SIGNED_IN", currentSession); }
      return json;
    },
    signIn: async () => keypair.signIn(),
    signOut: async () => {
      const req = authedRequest("POST");
      const res = await authCall("logout", req, {});
      currentToken = null; currentSession = null; emitAuth("SIGNED_OUT", null);
      return unwrap(res!);
    },
    getUser: async () => {
      const req = authedRequest("GET");
      const res = await authCall("user", req, {});
      return unwrap(res!);
    },
    getSession: () => Promise.resolve({ data: { session: currentSession }, error: null }),
    refreshSession: async (refreshToken?: string) => {
      const rt = refreshToken ?? currentSession?.refresh_token;
      if (!rt) return { data: null, error: { message: "No refresh token available" } };
      const req = authedRequest("POST", { refresh_token: rt });
      const res = await authCall("token", req, { refresh_token: rt });
      const json = await unwrap(res!);
      if (json.data?.session) { currentToken = json.data.session.access_token; currentSession = json.data.session; emitAuth("TOKEN_REFRESHED", currentSession); }
      return json;
    },
    updateUser: async (attrs: any) => {
      const req = authedRequest("PATCH", attrs);
      const res = await authCall("update", req, attrs);
      const json = await unwrap(res!);
      if (json.data?.user) { if (currentSession) currentSession = { ...currentSession, user: json.data.user }; emitAuth("USER_UPDATED", currentSession); }
      return json;
    },
    setSession: (s: any) => { currentToken = s.access_token; currentSession = s; return Promise.resolve({ data: { session: s }, error: null }); },
    resetPasswordForEmail: async (email: string) => {
      const req = authedRequest("POST", { email });
      const res = await authCall("recover", req, { email });
      return unwrap(res!);
    },
    onAuthStateChange: (cb: (e: string, s: any) => void) => {
      authListeners.push(cb);
      cb("INITIAL_SESSION", currentSession);
      return { data: { subscription: { unsubscribe: () => { const i = authListeners.indexOf(cb); if (i > -1) authListeners.splice(i, 1); } } } };
    },
    keypair,
  };

  const channels = new Map<string, any>();
  const channel = (name: string) => {
    const handlers: any[] = [];
    const ch: any = {
      on: (type: string, opts: any, cb: (p: any) => void) => { const listener = (p: any) => { if (opts.event === "*" || opts.event === p.eventType) cb(p); }; handlers.push({ ...opts, cb, listener }); return ch; },
      subscribe: (statusCb?: (s: string) => void) => { for (const h of handlers) bus.on(`table:${h.table}`, h.listener); statusCb?.("SUBSCRIBED"); channels.set(name, ch); return ch; },
      unsubscribe: () => { for (const h of handlers) bus.off(`table:${h.table}`, h.listener); channels.delete(name); },
    };
    return ch;
  };

  const close = async (): Promise<void> => {
    for (const ch of [...channels.values()]) ch.unsubscribe();
    clearInterval(sweepTimer);
    try { (db as any).close?.(); } catch {}
  };
  return { from, auth, channel, removeAllChannels: () => { for (const ch of channels.values()) ch.unsubscribe(); }, close, _bus: bus };
};
