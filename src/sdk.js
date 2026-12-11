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
        if (!Array.isArray(data) || data.length !== 1)
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: data[0], error: null };
      }
      if (_maybeSingle) {
        if (Array.isArray(data) && data.length > 1)
          return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: 406 } };
        return { data: Array.isArray(data) ? data[0] ?? null : data, error: null };
      }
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
      in: (col, vals) => (q.filters.push(`in.${col}=${vals.map((v) => {
        const s = String(v);
        return /[",()]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(",")}`), b),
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
export {
  BB as createClient,
  sdk_default as default
};
