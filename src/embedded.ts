import type { Client } from "@libsql/client";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Hooks } from "./hooks.ts";
import { hooks as globalHooks } from "./hooks.ts";
import { openClient, initAuthTablesFor, selectRowsIn } from "./db.ts";
import { handleAuth, sweepExpired } from "./auth.ts";
import { handleRest, type BroadcastFn } from "./rest.ts";
import { changePayload } from "./realtime.ts";
import { makeTable, toParams, preferHeader, parseContentRangeTotal, listenerMatches, type QueryState, type RawResult, type Row, type ChangeFilter, type ChangePayload } from "./query.ts";
import type { AuthChangeEvent } from "./types.d.ts";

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
    const p = changePayload(table, eventType, newRow, oldRow);
    bus.emit(`table:${table}`, p);
    bus.emit("*", p);
  };

  const sweepTimer = setInterval(() => { void sweepExpired(db); }, 5 * 60_000);
  sweepTimer.unref();
  const authCall = (action: string, req: Request, B: any) => handleAuth(db, action, req, B, null);

  let currentToken: string | null = null, currentSession: any = null;
  const authListeners: Array<(e: AuthChangeEvent, s: any) => void> = [];
  const emitAuth = (e: AuthChangeEvent, s: any) => authListeners.forEach(cb => cb(e, s));

  const NO_BODY_METHODS = new Set(["GET", "HEAD"]);
  const authedRequest = (method: string, body?: any, headers: Record<string, string> = {}) =>
    new Request("embedded://local/", {
      method,
      headers: { ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}), ...headers },
      body: body !== undefined && !NO_BODY_METHODS.has(method) ? JSON.stringify(body) : undefined,
    });

  const unwrap = async (res: Response) => res.json();

  const exec = async (st: QueryState): Promise<RawResult> => {
    const P: Record<string, string> = {};
    for (const [k, v] of toParams(st)) {
      if (k in P) return { data: null, error: { message: `Duplicate query parameter: ${k}`, code: 400 }, status: 400 };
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

  const from = <T = Row>(table: string) => makeTable<T>(exec, table);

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
    signOut: async (opts: { scope?: "local" | "global" | "others" } = {}) => {
      const req = new Request(`embedded://local/${opts.scope ? `?scope=${encodeURIComponent(opts.scope)}` : ""}`, { method: "POST", headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : {} });
      const res = await authCall("logout", req, {});
      if (opts.scope !== "others") { currentToken = null; currentSession = null; emitAuth("SIGNED_OUT", null); }
      return unwrap(res!);
    },
    getUser: async (jwt?: string) => {
      const req = jwt ? new Request("embedded://local/", { headers: { Authorization: `Bearer ${jwt}` } }) : authedRequest("GET");
      const res = await authCall("user", req, {});
      return unwrap(res!);
    },
    getSession: () => Promise.resolve({ data: { session: currentSession }, error: null }),
    refreshSession: async (arg?: string | { refresh_token: string }) => {
      const rt = typeof arg === "string" ? arg : arg?.refresh_token ?? currentSession?.refresh_token;
      if (!rt) return { data: { user: null, session: null }, error: { message: "No refresh token available" } };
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
    verifyOtp: async ({ token, type = "recovery", password }: { token: string; type?: "recovery"; password: string }) => {
      const body = { token, type, password };
      const json = await unwrap((await authCall("verify", authedRequest("POST", body), body))!);
      if (json.data?.session) { currentToken = json.data.session.access_token; currentSession = json.data.session; emitAuth("PASSWORD_RECOVERY", currentSession); }
      return json;
    },
    onAuthStateChange: (cb: (e: AuthChangeEvent, s: any) => void) => {
      authListeners.push(cb);
      cb("INITIAL_SESSION", currentSession);
      return { data: { subscription: { unsubscribe: () => { const i = authListeners.indexOf(cb); if (i > -1) authListeners.splice(i, 1); } } } };
    },
    keypair,
  };

  const channels = new Map<string, any>();
  const channel = (name: string) => {
    const handlers: Array<ChangeFilter & { cb: (p: ChangePayload) => void; listener: (p: ChangePayload) => void }> = [];
    let subscribed = false;
    const ch: any = {
      topic: name,
      on: (type: string, opts: ChangeFilter, cb: (p: ChangePayload) => void) => {
        if (type !== "postgres_changes" || !opts?.table) return ch;
        const h: any = { event: opts.event ?? "*", table: opts.table, filter: opts.filter, cb };
        h.listener = (p: ChangePayload) => { if (listenerMatches(h, p)) { try { cb(p); } catch {} } };
        handlers.push(h);
        if (subscribed) bus.on(`table:${h.table}`, h.listener);
        return ch;
      },
      subscribe: (statusCb?: (s: string) => void) => {
        if (!subscribed) for (const h of handlers) bus.on(`table:${h.table}`, h.listener);
        subscribed = true;
        channels.set(name, ch);
        statusCb?.("SUBSCRIBED");
        return ch;
      },
      unsubscribe: () => {
        for (const h of handlers) bus.off(`table:${h.table}`, h.listener);
        subscribed = false;
        channels.delete(name);
        return Promise.resolve("ok");
      },
    };
    return ch;
  };
  const removeChannel = (ch: any) => ch?.unsubscribe?.() ?? Promise.resolve("ok");
  const removeAllChannels = () => Promise.all([...channels.values()].map(ch => ch.unsubscribe()));
  const getChannels = () => [...channels.values()];

  const close = async (): Promise<void> => {
    for (const ch of [...channels.values()]) ch.unsubscribe();
    clearInterval(sweepTimer);
    try { (db as any).close?.(); } catch {}
  };
  return { from, auth, channel, removeChannel, removeAllChannels, getChannels, close, _bus: bus };
};
