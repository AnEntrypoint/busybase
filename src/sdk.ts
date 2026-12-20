import {
  makeTable, toQueryString, preferHeader, parseContentRangeTotal, listenerMatches,
  type QueryState, type RawResult, type ChangeFilter, type ChangePayload, type Row,
} from "./query.ts";
import type { AuthChangeEvent } from "./types.d.ts";

const b64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const genKeypair = async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const [pub, priv] = await Promise.all([
    crypto.subtle.exportKey("raw", kp.publicKey),
    crypto.subtle.exportKey("pkcs8", kp.privateKey),
  ]);
  return { pubkey: b64(pub as ArrayBuffer), privkey: b64(priv as ArrayBuffer) };
};

const sign = async (privkeyB64: string, message: string) => {
  const key = await crypto.subtle.importKey("pkcs8", unb64(privkeyB64), { name: "Ed25519" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(message)));
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const memoryStore = (): StorageLike => {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
};

const defaultStore = (): StorageLike => {
  try {
    const ls = (globalThis as any).localStorage as StorageLike | undefined;
    if (!ls) return memoryStore();
    ls.setItem("_bb_", "1"); ls.removeItem("_bb_");
    return ls;
  } catch { return memoryStore(); }
};

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  auth?: { persistSession?: boolean; autoRefreshToken?: boolean; storage?: StorageLike };
  global?: { headers?: Record<string, string>; fetch?: FetchLike };
}

const REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
const errorOf = (e: unknown) => ({ message: e instanceof Error ? e.message : String(e) });

const BB = (url: string, key: string, options: ClientOptions = {}) => {
  let token: string | null = null;
  let session: any = null;
  const authListeners: Array<(event: AuthChangeEvent, session: any) => void> = [];
  const base = url.replace(/\/$/, "");
  const persist = options.auth?.persistSession !== false;
  const autoRefresh = options.auth?.autoRefreshToken !== false;
  const store: StorageLike = options.auth?.storage ?? (persist ? defaultStore() : memoryStore());
  const fetchImpl: FetchLike = options.global?.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const extraHeaders = options.global?.headers ?? {};

  const emit = (event: AuthChangeEvent, s: any) => authListeners.forEach(cb => { try { cb(event, s); } catch {} });
  const setSession_ = (s: any) => {
    session = s;
    token = s?.access_token ?? null;
    try {
      if (s) store.setItem("_bb_session", JSON.stringify(s));
      else store.removeItem("_bb_session");
    } catch {}
  };
  try {
    const raw = store.getItem("_bb_session");
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved?.access_token && (!saved.expires_at || saved.expires_at * 1000 > Date.now())) setSession_(saved);
      else store.removeItem("_bb_session");
    }
  } catch {}

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    apikey: key, Authorization: `Bearer ${token || key}`, "Content-Type": "application/json", ...extraHeaders, ...extra,
  });

  const req = async (path: string, opts: RequestInit = {}): Promise<any> => {
    let r: Response;
    try {
      r = await fetchImpl(`${base}/${path}`, { ...opts, headers: headers(opts.headers as Record<string, string>) });
    } catch (e) {
      return { data: null, error: errorOf(e) };
    }
    const text = await r.text().catch(() => "");
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch {}
    if (parsed && typeof parsed === "object") return parsed;
    if (!r.ok) return { data: null, error: { message: text || `Request failed (${r.status})`, code: r.status } };
    return { data: parsed, error: null };
  };

  let refreshing: Promise<any> | null = null;
  const refreshWith = (rt: string) =>
    req("auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: rt }) })
      .then((r: any) => { if (r.data?.session) { setSession_(r.data.session); emit("TOKEN_REFRESHED", session); } return r; });

  const maybeRefresh = async () => {
    if (!autoRefresh || !session?.refresh_token || !session.expires_at) return;
    if (session.expires_at * 1000 - Date.now() > REFRESH_MARGIN_MS) return;
    refreshing ??= refreshWith(session.refresh_token).finally(() => { refreshing = null; });
    await refreshing;
  };

  const exec = async (st: QueryState): Promise<RawResult> => {
    await maybeRefresh();
    const qs = toQueryString(st);
    const hasBody = st.body !== undefined && st.method !== "GET" && st.method !== "HEAD";
    let r: Response;
    try {
      r = await fetchImpl(`${base}/rest/v1/${encodeURIComponent(st.table)}${qs ? `?${qs}` : ""}`, {
        method: st.method,
        headers: headers(preferHeader(st)),
        body: hasBody ? JSON.stringify(st.body) : undefined,
        signal: st.signal,
      });
    } catch (e) {
      return { data: null, error: errorOf(e), status: 0 };
    }
    const count = parseContentRangeTotal(r.headers.get("Content-Range"));
    if (st.method === "HEAD" || r.status === 204) {
      return { data: null, error: r.ok ? null : { message: `Request failed (${r.status})`, code: r.status }, count, status: r.status };
    }
    const text = await r.text().catch(() => "");
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch {}
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && ("data" in parsed || "error" in parsed)) {
      return { data: parsed.data ?? null, error: parsed.error ?? null, count: parsed.count ?? count, status: r.status };
    }
    if (!r.ok) return { data: null, error: { message: text || `Request failed (${r.status})`, code: r.status }, count, status: r.status };
    return { data: parsed, error: null, count, status: r.status };
  };

  const keypair = {
    generate: genKeypair,
    signIn: async (privkeyB64?: string, pubkeyB64?: string): Promise<any> => {
      let privkey = privkeyB64 ?? store.getItem("_bb_privkey");
      let pubkey = pubkeyB64 ?? store.getItem("_bb_pubkey");
      if (privkeyB64 && !pubkeyB64 && store.getItem("_bb_privkey") && store.getItem("_bb_privkey") !== privkeyB64) {
        return { data: null, error: { message: "Pubkey missing for a different private key — call keypair.restore(privkey, pubkey)" } };
      }
      if (!privkey) {
        const kp = await genKeypair();
        privkey = kp.privkey;
        pubkey = kp.pubkey;
        store.setItem("_bb_privkey", privkey);
        store.setItem("_bb_pubkey", pubkey);
      } else if (!pubkey) {
        return { data: null, error: { message: "Pubkey missing — call keypair.restore(privkey, pubkey)" } };
      }
      const nonceRes = await req("auth/v1/keypair");
      if (nonceRes.error) return nonceRes;
      const nonce = nonceRes.data.nonce;
      let signature: string;
      try { signature = await sign(privkey, nonce); }
      catch (e) { return { data: null, error: errorOf(e) }; }
      const r = await req("auth/v1/keypair", { method: "POST", body: JSON.stringify({ pubkey, nonce, signature }) });
      if (r.data?.session) { setSession_(r.data.session); store.setItem("_bb_privkey", privkey); store.setItem("_bb_pubkey", pubkey!); emit("SIGNED_IN", session); }
      return r;
    },
    restore: async (privkey: string, pubkey: string): Promise<any> => {
      store.setItem("_bb_privkey", privkey);
      store.setItem("_bb_pubkey", pubkey);
      return keypair.signIn(privkey);
    },
    export: () => ({ privkey: store.getItem("_bb_privkey"), pubkey: store.getItem("_bb_pubkey") }),
    forget: () => { store.removeItem("_bb_privkey"); store.removeItem("_bb_pubkey"); },
  };

  const signedIn = (event: AuthChangeEvent) => (r: any) => { if (r.data?.session) { setSession_(r.data.session); emit(event, session); } return r; };

  const auth = {
    signIn: () => keypair.signIn(),
    signUp: ({ email, password, options }: { email: string; password: string; options?: { data?: Record<string, any> } }) =>
      req("auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password, data: options?.data }) }).then(signedIn("SIGNED_IN")),
    signInWithPassword: ({ email, password }: { email: string; password: string }) =>
      req("auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) }).then(signedIn("SIGNED_IN")),
    signOut: (opts: { scope?: "local" | "global" | "others" } = {}) =>
      req(`auth/v1/logout${opts.scope ? `?scope=${encodeURIComponent(opts.scope)}` : ""}`, { method: "POST" })
        .then((r: any) => { if (opts.scope !== "others") { setSession_(null); emit("SIGNED_OUT", null); } return r; }),
    getUser: async (jwt?: string) => {
      if (!jwt) await maybeRefresh();
      return req("auth/v1/user", jwt ? { headers: { Authorization: `Bearer ${jwt}` } } : {});
    },
    getSession: async () => {
      await maybeRefresh().catch(() => {});
      return { data: { session }, error: null };
    },
    refreshSession: (arg?: string | { refresh_token: string }) => {
      const rt = typeof arg === "string" ? arg : arg?.refresh_token ?? session?.refresh_token;
      if (!rt) return Promise.resolve({ data: { user: null, session: null }, error: { message: "No refresh token available" } });
      return refreshWith(rt);
    },
    updateUser: (attrs: { email?: string; password?: string; data?: Record<string, any> }) =>
      req("auth/v1/user", { method: "PUT", body: JSON.stringify(attrs) })
        .then((r: any) => { if (r.data?.user) { if (session) setSession_({ ...session, user: r.data.user }); emit("USER_UPDATED", session); } return r; }),
    setSession: (s: { access_token: string; refresh_token: string; [k: string]: any }) => {
      setSession_(s);
      emit("SIGNED_IN", s);
      return Promise.resolve({ data: { session: s }, error: null });
    },
    resetPasswordForEmail: (email: string) => req("auth/v1/recover", { method: "POST", body: JSON.stringify({ email }) }),
    verifyOtp: ({ token, type = "recovery", password }: { token: string; type?: "recovery"; password: string }) =>
      req("auth/v1/verify", { method: "POST", body: JSON.stringify({ token, type, password }) }).then(signedIn("PASSWORD_RECOVERY")),
    onAuthStateChange: (cb: (event: AuthChangeEvent, session: any) => void) => {
      authListeners.push(cb);
      try { cb("INITIAL_SESSION", session); } catch {}
      return { data: { subscription: { unsubscribe: () => { const i = authListeners.indexOf(cb); if (i > -1) authListeners.splice(i, 1); } } } };
    },
    keypair,
  };

  const channels = new Map<string, any>();

  const channel = (name: string) => {
    const handlers: Array<ChangeFilter & { cb: (payload: ChangePayload) => void }> = [];
    let ws: any = null;
    let manualClose = false;
    let reconnectTimer: any = null;
    let reconnectAttempt = 0;
    const wsUrl = base.replace(/^http/, "ws") + "/realtime/v1/websocket";

    const ch: any = {
      topic: name,
      on: (type: string, opts: ChangeFilter, cb: (payload: ChangePayload) => void) => {
        if (type === "postgres_changes" && opts?.table) handlers.push({ event: opts.event ?? "*", table: opts.table, filter: opts.filter, cb });
        return ch;
      },
      subscribe: (statusCb?: (status: string, err?: Error) => void) => {
        manualClose = false;
        const connectWs = () => {
          const target = token ? `${wsUrl}?token=${encodeURIComponent(token)}` : wsUrl;
          ws = new (globalThis as any).WebSocket(target);
          ws.onopen = () => {
            reconnectAttempt = 0;
            for (const t of new Set(handlers.map(h => h.table))) ws.send(JSON.stringify({ type: "subscribe", table: t }));
            statusCb?.("SUBSCRIBED");
          };
          ws.onmessage = (e: any) => {
            let msg: ChangePayload;
            try { msg = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()); } catch { return; }
            for (const h of handlers) if (listenerMatches(h, msg)) { try { h.cb(msg); } catch {} }
          };
          ws.onerror = () => statusCb?.("CHANNEL_ERROR");
          ws.onclose = () => {
            if (manualClose) { statusCb?.("CLOSED"); return; }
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
        try { ws?.close(); } catch {}
        channels.delete(name);
        return Promise.resolve("ok");
      },
    };
    return ch;
  };

  const removeChannel = (ch: any) => ch?.unsubscribe?.() ?? Promise.resolve("ok");
  const removeAllChannels = () => Promise.all([...channels.values()].map(ch => ch.unsubscribe()));
  const getChannels = () => [...channels.values()];

  const from = <T = Row>(table: string) => makeTable<T>(exec, table);

  return { from, auth, channel, removeChannel, removeAllChannels, getChannels };
};

export type BBClient = ReturnType<typeof BB>;
export { BB as createClient };
export default BB;
