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
var toQueryString = (s) => toParams(s).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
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
export {
  BB as createClient,
  sdk_default as default
};
