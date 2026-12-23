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

// src/tabular.ts
var cellText = (v) => v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v), csvCell = (v) => {
  const s = cellText(v);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}, csvLine = (values) => values.map(csvCell).join(","), columnsOf = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r)))], toCsv = (rows, columns = columnsOf(rows)) => [csvLine(columns), ...rows.map((r) => csvLine(columns.map((c) => r[c])))].join(`
`), detectDelimiter = (text) => {
  const counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let quoted = false;
  for (const ch of text.replace(/^\uFEFF?\s*/, "")) {
    if (ch === '"')
      quoted = !quoted;
    else if (!quoted && ch === `
`)
      break;
    else if (!quoted && ch in counts)
      counts[ch]++;
  }
  return Object.entries(counts).reduce((best, c) => c[1] > best[1] ? c : best)[0];
}, columnNames = (header) => {
  const used = new Set;
  return header.map((raw, i) => {
    const trimmed = raw.trim();
    let name = /^[A-Za-z_]\w*$/.test(trimmed) ? /^id$/i.test(trimmed) ? "id" : trimmed : trimmed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\W+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
    if (!name)
      name = `column_${i + 1}`;
    if (/^\d/.test(name))
      name = `_${name}`;
    let unique = name;
    for (let n = 2;used.has(unique.toLowerCase()); n++)
      unique = `${name}_${n}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}, parseCsv = (text, delimiter = detectDelimiter(text)) => {
  const src = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", quoted = false, i = 0;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0] !== "")
      rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"')
        cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else
        quoted = false;
    } else if (ch === '"' && cell === "")
      quoted = true;
    else if (ch === delimiter)
      endCell();
    else if (ch === `
`)
      endRow();
    else if (ch !== "\r" || src[i + 1] !== `
`)
      cell += ch;
    i++;
  }
  if (quoted)
    throw new Error("Unclosed quote in CSV");
  if (cell !== "" || row.length)
    endRow();
  return rows;
}, NUMBER, isSafeNumber = (s) => NUMBER.test(s) && (!/^-?\d+$/.test(s) || Number.isSafeInteger(Number(s))), isJson = (s) => {
  if (!/^[[{]/.test(s))
    return false;
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
}, converterFor = (values, declared) => {
  const filled = values.filter((v) => v !== "");
  if (declared === "TEXT" || !filled.length)
    return (s) => s;
  if (filled.every(isSafeNumber))
    return Number;
  if (filled.every((v) => v === "true" || v === "false"))
    return (s) => s === "true";
  if (filled.every(isJson))
    return (s) => JSON.parse(s);
  return (s) => s;
}, csvToRows = (text, types = {}) => {
  const [header, ...body] = parseCsv(text);
  if (!header)
    return [];
  const columns = columnNames(header);
  const wrong = body.findIndex((r) => r.length !== columns.length);
  if (wrong >= 0)
    throw new Error(`Row ${wrong + 1} has ${body[wrong].length} cells, the header has ${columns.length}`);
  const convert = columns.map((c, i) => c === "id" ? (s) => s : converterFor(body.map((r) => r[i]), types[c]));
  return body.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] === "" ? null : convert[i](r[i])]).filter(([c, v]) => c !== "id" || v !== null)));
}, parseRows = (text, format, types) => {
  if (format === "csv")
    return csvToRows(text, types);
  const parsed = format === "ndjson" ? text.split(`
`).filter((l) => l.trim()).map((l, i) => {
    try {
      return JSON.parse(l);
    } catch {
      throw new Error(`Line ${i + 1} is not valid JSON`);
    }
  }) : JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [parsed];
  if (rows.some((r) => !r || typeof r !== "object" || Array.isArray(r)))
    throw new Error("Every row must be a JSON object");
  return rows;
}, formatOf = (path) => /\.(csv|tsv)$/i.test(path) ? "csv" : /\.(ndjson|jsonl)$/i.test(path) ? "ndjson" : /\.json$/i.test(path) ? "json" : null, toTable = (rows, columns = columnsOf(rows), maxWidth = 40) => {
  if (!columns.length)
    return "(no rows)";
  const clip = (s) => {
    const flat = s.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ");
    return Bun.stringWidth(flat) > maxWidth ? flat.slice(0, maxWidth - 1) + "\u2026" : flat;
  };
  const cells = rows.map((r) => columns.map((c) => clip(r[c] === null || r[c] === undefined ? "NULL" : cellText(r[c]))));
  const widths = columns.map((c, i) => Math.max(Bun.stringWidth(c), ...cells.map((r) => Bun.stringWidth(r[i]))));
  const numeric = columns.map((c) => rows.length > 0 && rows.every((r) => r[c] === null || typeof r[c] === "number"));
  const pad = (s, i) => {
    const gap = " ".repeat(Math.max(0, widths[i] - Bun.stringWidth(s)));
    return numeric[i] ? gap + s : s + gap;
  };
  const line = (r) => r.map(pad).join("  ").trimEnd();
  return [line(columns), widths.map((w) => "\u2500".repeat(w)).join("  "), ...cells.map(line)].join(`
`);
};
var init_tabular = __esm(() => {
  NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
});

// src/query.ts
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
var init_query = __esm(() => {
  init_tabular();
});

// src/sdk.ts
var b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0;i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}, unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), genKeypair = async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const [pub, priv] = await Promise.all([
    crypto.subtle.exportKey("raw", kp.publicKey),
    crypto.subtle.exportKey("pkcs8", kp.privateKey)
  ]);
  return { pubkey: b64(pub), privkey: b64(priv) };
}, sign = async (privkeyB64, message) => {
  const key = await crypto.subtle.importKey("pkcs8", unb64(privkeyB64), { name: "Ed25519" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(message)));
}, memoryStore = () => {
  const m = new Map;
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => {
    m.set(k, v);
  }, removeItem: (k) => {
    m.delete(k);
  } };
}, defaultStore = () => {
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
}, REFRESH_MARGIN_MS, errorOf = (e) => ({ message: e instanceof Error ? e.message : String(e) }), BB = (url, key, options = {}) => {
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
}, sdk_default;
var init_sdk = __esm(() => {
  init_query();
  REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;
  sdk_default = BB;
});

// package.json
var version = "1.0.0";
var init_package = () => {};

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
}, hooksFile, userHooks, hooksLoadError = null, hooks, fireHookOn = async (h, name, ...args) => {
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
      hooksLoadError = e;
      console.error(`[BusyBase] Could not load hooks file: ${hooksFile}
  ${e instanceof Error ? e.message : String(e)}`);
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
      if (ch === "\\" && i + 1 < s.length) {
        cur += s[++i];
      } else if (ch === '"' && s[i + 1] === '"') {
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
  for (let i = 0;i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === "\\" && i + 1 < s.length) {
      cur += ch + s[++i];
      continue;
    }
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
}, unquoteValue = (s) => s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? parseInList(s)[0] : s, RESERVED_PARAMS, FILTER_OPS, toFilterArgs = (p, columns) => {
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
    return condition(m[1], m[3], m[3] === "in" ? m[4] : unquoteValue(m[4]), !!m[2]);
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
  init_query();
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
}, toCsvResponse = async (res) => {
  const body = await readEnvelope(res);
  return new Response(toCsv(Array.isArray(body?.data) ? body.data : []), { status: res.status, headers: { ...passHeaders(res), "Content-Type": "text/csv; charset=utf-8" } });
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
  init_tabular();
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

// src/sample-data.ts
var DAY = 86400000, PEOPLE, ITEMS, ARTICLES, sampleTables = (now = Date.now()) => {
  const at = (days, hour = 9) => new Date(Math.floor(now / DAY) * DAY - days * DAY + hour * 3600000).toISOString();
  const customers = PEOPLE.map(([name, company, city, plan], i) => ({
    id: `customer-${i + 1}`,
    name,
    email: `${name.split(" ")[0].toLowerCase()}@example.com`,
    company,
    city,
    plan,
    active: i % 5 !== 3,
    tags: i % 3 === 0 ? ["wholesale"] : i % 3 === 1 ? ["newsletter", "retail"] : [],
    created_at: at(90 - i * 7)
  }));
  const orders = Array.from({ length: 36 }, (_, i) => {
    const [item, price] = ITEMS[i * 5 % ITEMS.length], quantity = 1 + i * 7 % 4;
    return {
      id: `order-${1001 + i}`,
      customer_id: `customer-${1 + i * 7 % PEOPLE.length}`,
      item,
      quantity,
      total: Math.round(price * quantity * 100) / 100,
      status: ["paid", "shipped", "delivered", "refunded"][i % 11 === 0 ? 3 : i % 3],
      paid: i % 11 !== 5,
      created_at: at(36 - i, 8 + i % 9)
    };
  });
  const articles = ARTICLES.map(([title, body, vector], i) => ({ id: `article-${i + 1}`, title, body, vector, published: i !== 4 }));
  return [{ name: "customers", rows: customers }, { name: "orders", rows: orders }, { name: "articles", rows: articles }];
};
var init_sample_data = __esm(() => {
  PEOPLE = [
    ["Amara Osei", "Kestrel Coffee", "Accra", "pro"],
    ["Bruno Lindqvist", "Northlight Studio", "Malm\xF6", "free"],
    ["Chidi Nwosu", "Harbour Bikes", "Lagos", "team"],
    ["Dalia Haddad", "Fern & Folk", "Amman", "pro"],
    ["Emeka Sato", "Tidewater Books", "Osaka", "free"],
    ["Freya Novak", "Marrow Bakery", "Prague", "team"],
    ["Gael Moreau", "Pine Street Audio", "Lyon", "pro"],
    ["Hana Petrov", "Cobalt Ceramics", "Sofia", "free"],
    ["Imran Costa", "Salt Road Travel", "Porto", "pro"],
    ["Jaya Fischer", "Quiet Garden", "Leipzig", "free"],
    ["Kofi Andersen", "Bright Loom", "Aarhus", "team"],
    ["Lena Okafor", "Paper Lantern", "Abuja", "free"]
  ];
  ITEMS = [["Starter kit", 29], ["Desk lamp", 64.5], ["Notebook, pack of 3", 18.75], ["Ceramic mug", 22], ["Tote bag", 15.9], ["Wall calendar", 24]];
  ARTICLES = [
    ["Getting an order to its door", "How parcels move from the shelf to the customer.", [0.9, 0.1, 0.05]],
    ["Choosing a delivery partner", "What to ask before signing with a courier.", [0.85, 0.2, 0.1]],
    ["Writing a clear refund policy", "Short wording that customers understand.", [0.2, 0.9, 0.1]],
    ["Handling a late refund", "What to say, and when to pay.", [0.25, 0.85, 0.2]],
    ["Photographing small products", "Good light, a plain background and patience.", [0.05, 0.15, 0.95]]
  ];
});

// src/typegen.ts
var tsType = (declared) => {
  const t = declared.toUpperCase();
  if (t === "JSON")
    return "Json";
  if (t.startsWith("BOOL"))
    return "boolean";
  if (/INT|REAL|FLOA|DOUB|NUM|DEC/.test(t))
    return "number";
  if (t.includes("BLOB"))
    return "unknown";
  return "string";
}, key = (name) => /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name), fields = (t, optional) => t.columns.map((c) => {
  const base = tsType(c.type);
  const type = c.name === "id" ? base : `${base} | null`;
  return `          ${key(c.name)}${optional ? "?" : ""}: ${type}`;
}).join(`
`), tableBlock = (t) => `      ${key(t.name)}: {
        Row: {
${fields(t, false)}
        }
        Insert: {
${fields(t, true)}
        }
        Update: {
${fields(t, true)}
        }
        Relationships: []
      }`, generateTypes = (tables) => `export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
${tables.length ? tables.map(tableBlock).join(`
`) : "      [_ in never]: never"}
    }
    Views: { [_ in never]: never }
    Functions: { [_ in never]: never }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"]
export type TablesInsert<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Update"]
`;

// src/sql-console.ts
import { open, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join as join2 } from "path";
var MAX_SQL_ROWS = 1000, splitSql = (sql) => {
  const out = [];
  let start = 0, i = 0, code = "";
  const push = (end) => {
    if (code.trim())
      out.push(sql.slice(start, end).trim());
    code = "";
  };
  while (i < sql.length) {
    const two = sql.slice(i, i + 2), ch = sql[i];
    if (two === "--") {
      const nl = sql.indexOf(`
`, i);
      i = nl < 0 ? sql.length : nl;
      continue;
    }
    if (two === "/*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      code += " ";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      const close = ch === "[" ? "]" : ch;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] !== close) {
          j++;
          continue;
        }
        if (close !== "]" && sql[j + 1] === close) {
          j += 2;
          continue;
        }
        break;
      }
      i = j + 1;
      code += "?";
      continue;
    }
    if (ch === ";") {
      const inTrigger = /^\s*create\s+(temp\s+|temporary\s+)?trigger\b/i.test(code) && !/\bend\s*$/i.test(code);
      if (!inTrigger) {
        push(i);
        i++;
        start = i;
        continue;
      }
    }
    code += ch;
    i++;
  }
  push(sql.length);
  return out;
}, stripLeading = (s) => s.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, ""), refusal = (statement) => {
  const s = stripLeading(statement);
  const word = /^[A-Za-z]+/.exec(s)?.[0].toUpperCase() ?? "";
  if (word === "ATTACH" || word === "DETACH")
    return `${word} is not available in the SQL console`;
  if (word === "VACUUM")
    return "VACUUM is not available in the SQL console; use a backup instead";
  if (["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE"].includes(word))
    return `${word} is not needed: all statements of one run already share a transaction`;
  if (/^pragma\s+(?:\w+\.)?query_only\b/i.test(s))
    return "query_only is managed by the SQL console";
  return null;
}, plain = (v) => typeof v === "bigint" ? v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString() : v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? `<${v.byteLength} bytes>` : v, runSql = async (sql, write) => {
  const statements = splitSql(sql);
  if (!statements.length)
    return "Nothing to run";
  for (const s of statements) {
    const no = refusal(s);
    if (no)
      return no;
  }
  const client = openClient(DIR);
  try {
    await client.execute("PRAGMA busy_timeout=5000");
    if (!write)
      await client.execute("PRAGMA query_only=ON");
    const t0 = performance.now();
    const results = await client.batch(statements, write ? "write" : "deferred");
    const ms = Math.round((performance.now() - t0) * 100) / 100;
    const last = results.findLast((r) => r.columns.length) ?? results[results.length - 1];
    return {
      columns: last.columns,
      rows: last.rows.slice(0, MAX_SQL_ROWS).map((r) => last.columns.map((_, i) => plain(r[i]))),
      rowCount: last.rows.length,
      truncated: last.rows.length > MAX_SQL_ROWS,
      rowsAffected: results.reduce((n, r) => n + r.rowsAffected, 0),
      statements: statements.length,
      ms
    };
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).replace(/^(?:SQLITE_\w+: )+/, "");
    return /readonly database/i.test(message) ? "This run is read-only. Allow writes to change data." : message;
  } finally {
    client.close();
  }
}, backupResponse = async (headers) => {
  const dir = await mkdtemp(join2(tmpdir(), "busybase-backup-"));
  const path = join2(dir, "db.sqlite");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const client = openClient(DIR);
    try {
      await client.execute({ sql: "VACUUM INTO ?", args: [path] });
    } finally {
      client.close();
    }
    const file = await open(path, "r");
    const { size } = await file.stat();
    const finish = async () => {
      await file.close().catch(() => {});
      await cleanup();
    };
    const body = new ReadableStream({
      async pull(controller) {
        const { bytesRead, buffer } = await file.read(new Uint8Array(1 << 18), 0, 1 << 18);
        if (!bytesRead) {
          await finish();
          controller.close();
          return;
        }
        controller.enqueue(buffer.subarray(0, bytesRead));
      },
      cancel: finish
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    return new Response(body, { headers: { ...headers, "Content-Type": "application/vnd.sqlite3", "X-Backup-Size": String(size), "Content-Disposition": `attachment; filename="busybase-${stamp}.sqlite"` } });
  } catch (e) {
    await cleanup();
    throw e;
  }
};
var init_sql_console = __esm(() => {
  init_db();
});

// src/studio-api.ts
var COLUMN_TYPES, SAMPLE, columnType = (t) => {
  const u = typeof t === "string" ? t.trim().toUpperCase() : "";
  return COLUMN_TYPES.includes(u) ? u : null;
}, columnIndexesIn = async (client, table) => {
  const r = await client.execute({
    sql: `SELECT il.name AS name, il."unique" AS uniq, ii.name AS col, (SELECT COUNT(*) FROM pragma_index_info(il.name)) AS size
          FROM pragma_index_list(?) il JOIN pragma_index_info(il.name) ii WHERE ii.seqno = 0 AND ii.name IS NOT NULL`,
    args: [table]
  });
  return r.rows.map((i) => ({ name: String(i.name), column: String(i.col), unique: !!Number(i.uniq), size: Number(i.size) }));
}, tableSchemaIn = async (client, name) => {
  const [cols, count, indexes] = await Promise.all([getColumnsIn(client, name), countRowsIn(client, name, "", []), columnIndexesIn(client, name)]);
  const indexed = new Set(indexes.map((i) => i.column));
  return { name, count, columns: [...cols].map(([column, type]) => ({ name: column, type: type || "TEXT", indexed: indexed.has(column) })) };
}, schemaIn = async (client) => {
  const names = (await tableNamesIn(client)).filter(validId);
  return Promise.all(names.map((n) => tableSchemaIn(client, n)));
}, sampleFor = (columns) => Object.fromEntries(columns.map((c) => [c.name, SAMPLE[c.type]])), parseColumns = (raw) => {
  if (raw === undefined)
    return [];
  if (!Array.isArray(raw))
    return "columns must be an array";
  const out = [];
  for (const c of raw) {
    const name = typeof c?.name === "string" ? c.name.trim() : "";
    const type = columnType(c?.type ?? "TEXT");
    if (!validId(name))
      return `Invalid column name: ${name || "(empty)"}`;
    if (!type)
      return `Invalid type for ${name}: use ${COLUMN_TYPES.join(", ")}`;
    if (out.some((o) => o.name === name))
      return `Duplicate column: ${name}`;
    out.push({ name, type });
  }
  return out;
}, freeName = async (client, raw) => {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!validId(name))
    return err(`Invalid table name: ${name || "(empty)"}`, 400);
  const taken = (await tableNamesIn(client)).some((t) => t.toLowerCase() === name.toLowerCase());
  return taken ? err(`Table ${name} already exists`, 409) : name;
}, handleColumn = async (client, req, table, column, body) => {
  if (!validId(table))
    return err(`Invalid table name: ${table}`, 400);
  if (!await tableExistsIn(client, table))
    return err(`Table ${table} not found`, 404);
  const cols = await getColumnsIn(client, table);
  if (!cols.has(column))
    return err(`Column ${column} not found in ${table}`, 404);
  const indexes = (await columnIndexesIn(client, table)).filter((i) => i.column === column);
  if (req.method === "PATCH" && typeof body?.indexed === "boolean") {
    if (body.indexed && !indexes.length)
      await client.execute(`CREATE INDEX ${qid(`ix_${table}_${column}_${crypto.randomUUID().slice(0, 8)}`)} ON ${qid(table)} (${qid(column)})`);
    if (!body.indexed) {
      if (indexes.some((i) => i.unique || i.size > 1))
        return err(`${column} is part of a unique or multi-column index, which can only be removed with SQL`, 409);
      if (indexes.length)
        await client.batch(indexes.map((i) => `DROP INDEX "${i.name.replace(/"/g, '""')}"`), "write");
    }
    return ok(await tableSchemaIn(client, table));
  }
  if (column === "id")
    return err("The id column cannot be renamed or deleted", 400);
  if (req.method === "PATCH") {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!validId(name))
      return err(`Invalid column name: ${name || "(empty)"}`, 400);
    if ([...cols.keys()].some((c) => c !== column && c.toLowerCase() === name.toLowerCase()))
      return err(`Column ${name} already exists`, 409);
    await client.execute(`ALTER TABLE ${qid(table)} RENAME COLUMN ${qid(column)} TO ${qid(name)}`);
    return ok(await tableSchemaIn(client, table));
  }
  if (req.method === "DELETE") {
    if (indexes.some((i) => i.unique || i.size > 1))
      return err(`${column} is part of a unique or multi-column index. Remove that index with SQL first.`, 409);
    await client.batch([...indexes.map((i) => `DROP INDEX "${i.name.replace(/"/g, '""')}"`), `ALTER TABLE ${qid(table)} DROP COLUMN ${qid(column)}`], "write");
    return ok(await tableSchemaIn(client, table));
  }
  return err("Method not allowed", 405);
}, updateUser = async (client, id, body) => {
  const found = (await client.execute({ sql: "SELECT * FROM _users WHERE id = ?", args: [id] })).rows[0];
  if (!found)
    return err("User not found", 404);
  const set = {};
  if (body?.email !== undefined) {
    const bad = emailError(body.email);
    if (bad)
      return err(bad, 400);
    if (!found.email && !body.password)
      return err("Give an anonymous user a password together with the email", 400);
    set.email = body.email.trim().toLowerCase();
  }
  if (body?.password !== undefined) {
    const bad = passwordError(body.password) ?? (!found.email && !set.email ? "An anonymous user has no email to sign in with" : null);
    if (bad)
      return err(bad, 400);
    set.pw = await Bun.password.hash(body.password);
  }
  if (body?.data !== undefined) {
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data))
      return err("data must be an object", 400);
    set.meta = JSON.stringify(body.data);
  }
  if (body?.role !== undefined) {
    if (typeof body.role !== "string" || !/^[\w-]{1,64}$/.test(body.role))
      return err("role must be 1 to 64 letters, digits, _ or -", 400);
    set.role = body.role;
  }
  if (!Object.keys(set).length)
    return err("Nothing to update: send email, password, data or role", 400);
  set.updated = new Date().toISOString();
  try {
    await client.batch([
      { sql: `UPDATE _users SET ${Object.keys(set).map((k) => `${qid(k)} = ?`).join(", ")} WHERE id = ?`, args: [...Object.values(set), id] },
      ...set.pw ? [{ sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] }, { sql: "DELETE FROM _reset_tokens WHERE uid = ?", args: [id] }] : []
    ], "write");
  } catch (e) {
    if (isUniqueViolation(e))
      return err("Email already in use", 409);
    throw e;
  }
  return ok(clean([{ ...found, ...set }])[0]);
}, handleStudioApi = async (client, req, pathname, body) => {
  if (pathname === "/studio/api/schema" && req.method === "GET")
    return ok(await schemaIn(client));
  if (pathname === "/studio/api/types" && req.method === "GET")
    return new Response(generateTypes(await schemaIn(client)), { headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
  if (pathname === "/studio/api/backup" && req.method === "GET")
    return backupResponse(cors);
  if (pathname === "/studio/api/sql" && req.method === "POST") {
    if (typeof body?.sql !== "string")
      return err("sql must be a string", 400);
    const result = await runSql(body.sql, body.write === true);
    return typeof result === "string" ? err(result, 400) : ok(result);
  }
  if (pathname === "/studio/api/tables" && req.method === "POST") {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!validId(name))
      return err(`Invalid table name: ${name || "(empty)"}`, 400);
    const columns = parseColumns(body?.columns);
    if (typeof columns === "string")
      return err(columns, 400);
    if (await tableExistsIn(client, name))
      return err(`Table ${name} already exists`, 409);
    const withId = columns.some((c) => c.name === "id") ? columns : [{ name: "id", type: "TEXT" }, ...columns];
    await ensureTableIn(client, name, sampleFor(withId));
    return ok(await tableSchemaIn(client, name), 201);
  }
  if (pathname === "/studio/api/sample" && req.method === "POST") {
    const samples = sampleTables();
    for (const t of samples)
      if (await tableExistsIn(client, t.name))
        return err(`Table ${t.name} already exists, so the sample data was not added`, 409);
    for (const t of samples) {
      const cols = await ensureTableIn(client, t.name, sampleRow(t.rows));
      await insertRowsIn(client, t.name, t.rows, cols);
    }
    return ok({ tables: samples.map((t) => ({ name: t.name, count: t.rows.length })) }, 201);
  }
  const column = pathname.match(/^\/studio\/api\/tables\/([^/]+)\/columns\/([^/]+)$/);
  if (column)
    return handleColumn(client, req, decodeURIComponent(column[1]), decodeURIComponent(column[2]), body);
  const copyOf = pathname.match(/^\/studio\/api\/tables\/([^/]+)\/(duplicate|truncate)$/);
  if (copyOf && req.method === "POST") {
    const name = decodeURIComponent(copyOf[1]);
    if (!validId(name))
      return err(`Invalid table name: ${name}`, 400);
    if (!await tableExistsIn(client, name))
      return err(`Table ${name} not found`, 404);
    if (copyOf[2] === "truncate") {
      const r = await client.execute(`DELETE FROM ${qid(name)}`);
      return ok({ name, deleted: r.rowsAffected });
    }
    const target = await freeName(client, body?.name);
    if (target instanceof Response)
      return target;
    const cols = [...await getColumnsIn(client, name)];
    const list = cols.map(([c]) => qid(c)).join(", ");
    await client.batch([
      `CREATE TABLE ${qid(target)} (${cols.map(([c, type]) => `${qid(c)} ${type}`.trim()).join(", ")})`,
      ...cols.some(([c]) => c === "id") ? [`CREATE UNIQUE INDEX ${qid(`uq_${target}_id`)} ON ${qid(target)} ("id")`] : [],
      ...body?.rows === false ? [] : [`INSERT INTO ${qid(target)} (${list}) SELECT ${list} FROM ${qid(name)}`]
    ], "write");
    return ok(await tableSchemaIn(client, target), 201);
  }
  const table = pathname.match(/^\/studio\/api\/tables\/([^/]+)(\/columns)?$/);
  if (table) {
    const name = decodeURIComponent(table[1]);
    if (!validId(name))
      return err(`Invalid table name: ${name}`, 400);
    if (!await tableExistsIn(client, name))
      return err(`Table ${name} not found`, 404);
    if (!table[2] && req.method === "GET")
      return ok(await tableSchemaIn(client, name));
    if (!table[2] && req.method === "DELETE") {
      await client.execute(`DROP TABLE ${qid(name)}`);
      return ok({ name });
    }
    if (!table[2] && req.method === "PATCH") {
      const target = await freeName(client, body?.name);
      if (target instanceof Response)
        return target;
      const ownIndex = `uq_${name}_id`;
      const indexed = (await columnIndexesIn(client, name)).some((i) => i.name === ownIndex);
      await client.batch([
        `ALTER TABLE ${qid(name)} RENAME TO ${qid(target)}`,
        ...indexed ? [`DROP INDEX ${qid(ownIndex)}`, `CREATE UNIQUE INDEX ${qid(`uq_${target}_id`)} ON ${qid(target)} ("id")`] : []
      ], "write");
      return ok(await tableSchemaIn(client, target));
    }
    if (table[2] && req.method === "POST") {
      const columns = parseColumns([body]);
      if (typeof columns === "string")
        return err(columns, 400);
      const existing = await getColumnsIn(client, name);
      if (existing.has(columns[0].name))
        return err(`Column ${columns[0].name} already exists`, 409);
      await ensureColsIn(client, name, sampleFor(columns));
      return ok(await tableSchemaIn(client, name), 201);
    }
    return err("Method not allowed", 405);
  }
  const signout = pathname.match(/^\/studio\/api\/users\/([^/]+)\/signout$/);
  if (signout && req.method === "POST") {
    const id = decodeURIComponent(signout[1]);
    const r = await client.execute({ sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] });
    return ok({ id, sessions: r.rowsAffected });
  }
  const user = pathname.match(/^\/studio\/api\/users\/([^/]+)$/);
  if (user && req.method === "PATCH")
    return updateUser(client, decodeURIComponent(user[1]), body);
  if (user && req.method === "DELETE") {
    const id = decodeURIComponent(user[1]);
    const r = await client.execute({ sql: "DELETE FROM _users WHERE id = ?", args: [id] });
    if (!r.rowsAffected)
      return err("User not found", 404);
    await client.batch([
      { sql: "DELETE FROM _sessions WHERE uid = ?", args: [id] },
      { sql: "DELETE FROM _reset_tokens WHERE uid = ?", args: [id] }
    ], "write").catch(() => {});
    return ok({ id });
  }
  return null;
};
var init_studio_api = __esm(async () => {
  init_db();
  init_sample_data();
  init_sql_console();
  await init_auth();
  COLUMN_TYPES = ["TEXT", "INTEGER", "REAL", "BOOLEAN", "JSON"];
  SAMPLE = { TEXT: "", INTEGER: 0, REAL: 0.5, BOOLEAN: false, JSON: {} };
});

// src/gui.html
var gui_default = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<meta name="color-scheme" content="light dark"/>
<title>BusyBase</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23171717'/%3E%3Cg fill='none' stroke='%23fafafa' stroke-width='2.2' stroke-linecap='round'%3E%3Cellipse cx='16' cy='10' rx='7' ry='2.6'/%3E%3Cpath d='M9 10v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V10M9 16c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6'/%3E%3C/g%3E%3C/svg%3E"/>
<script>
(function () {
  try {
    var t = JSON.parse(localStorage.getItem("bb.theme") || '"system"');
    var d = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    var root = document.documentElement;
    if (d) root.classList.add("dark");
    root.style.colorScheme = d ? "dark" : "light";
    if (JSON.parse(localStorage.getItem("bb.density") || '"comfortable"') === "compact") root.classList.add("compact");
  } catch (e) {}
})();
</script>
<style>
:root{
  --radius:.625rem;
  --background:oklch(1 0 0);--foreground:oklch(.145 0 0);
  --card:oklch(1 0 0);--card-foreground:oklch(.145 0 0);
  --popover:oklch(1 0 0);--popover-foreground:oklch(.145 0 0);
  --primary:oklch(.205 0 0);--primary-foreground:oklch(.985 0 0);
  --secondary:oklch(.97 0 0);--secondary-foreground:oklch(.205 0 0);
  --muted:oklch(.97 0 0);--muted-foreground:oklch(.556 0 0);
  --accent:oklch(.97 0 0);--accent-foreground:oklch(.205 0 0);
  --destructive:oklch(.577 .245 27.325);
  --success:oklch(.596 .145 163.2);
  --warning:oklch(.666 .179 58.3);
  --info:oklch(.546 .245 262.9);
  --border:oklch(.922 0 0);--input:oklch(.922 0 0);--ring:oklch(.708 0 0);
  --sidebar:oklch(.985 0 0);--sidebar-foreground:oklch(.145 0 0);--sidebar-accent:oklch(.97 0 0);--sidebar-border:oklch(.922 0 0);
  --shadow-xs:0 1px 2px 0 rgb(0 0 0/.05);
  --shadow-lg:0 10px 15px -3px rgb(0 0 0/.1),0 4px 6px -4px rgb(0 0 0/.1);
  --font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif;
  --mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;
}
.dark{
  --background:oklch(.145 0 0);--foreground:oklch(.985 0 0);
  --card:oklch(.205 0 0);--card-foreground:oklch(.985 0 0);
  --popover:oklch(.205 0 0);--popover-foreground:oklch(.985 0 0);
  --primary:oklch(.922 0 0);--primary-foreground:oklch(.205 0 0);
  --secondary:oklch(.269 0 0);--secondary-foreground:oklch(.985 0 0);
  --muted:oklch(.269 0 0);--muted-foreground:oklch(.708 0 0);
  --accent:oklch(.269 0 0);--accent-foreground:oklch(.985 0 0);
  --destructive:oklch(.704 .191 22.216);
  --success:oklch(.765 .177 163.2);
  --warning:oklch(.828 .189 84.4);
  --info:oklch(.707 .165 254.6);
  --border:oklch(1 0 0/10%);--input:oklch(1 0 0/15%);--ring:oklch(.556 0 0);
  --sidebar:oklch(.205 0 0);--sidebar-foreground:oklch(.985 0 0);--sidebar-accent:oklch(.269 0 0);--sidebar-border:oklch(1 0 0/10%);
  --shadow-lg:0 10px 15px -3px rgb(0 0 0/.4),0 4px 6px -4px rgb(0 0 0/.4);
}
*,*::before,*::after{box-sizing:border-box;border:0 solid var(--border)}
html,body{height:100%}
body{margin:0;background:var(--sidebar);color:var(--foreground);font:14px/1.5 var(--font);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
h1,h2,h3,p{margin:0}
a{color:inherit}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer;background:none}
::selection{background:color-mix(in srgb,var(--info) 25%,transparent)}
.mono,code,pre,kbd{font-family:var(--mono)}
.icon{width:1rem;height:1rem;flex-shrink:0;display:block}
.icon.sm{width:.875rem;height:.875rem}
.icon.lg{width:1.25rem;height:1.25rem}
.muted{color:var(--muted-foreground)}
.nums{font-variant-numeric:tabular-nums}
.truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.row{display:flex;align-items:center;gap:.5rem;min-width:0}
.row.wrap{flex-wrap:wrap}
.grow{flex:1;min-width:0}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
.focus-ring:focus-visible,.btn:focus-visible,.input:focus-visible,.select:focus-visible,.textarea:focus-visible,.checkbox:focus-visible,.switch:focus-visible,.tab:focus-visible,.toggle-group button:focus-visible,.sb-item:focus-visible,.menu-item:focus-visible,.link-cell:focus-visible,.th-btn:focus-visible,.chip button:focus-visible{outline:none;border-color:var(--ring);box-shadow:0 0 0 3px color-mix(in srgb,var(--ring) 50%,transparent)}

.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;white-space:nowrap;border-radius:calc(var(--radius) - 2px);font-size:.875rem;font-weight:500;height:2.25rem;padding:0 1rem;border:1px solid transparent;background:var(--primary);color:var(--primary-foreground);transition:background-color .15s,color .15s,box-shadow .15s,border-color .15s;user-select:none;text-decoration:none;flex-shrink:0;box-shadow:var(--shadow-xs)}
.btn:hover{background:color-mix(in srgb,var(--primary) 90%,transparent)}
.btn:disabled,.btn[aria-disabled=true]{opacity:.5;pointer-events:none}
.btn.outline{background:var(--background);color:var(--foreground);border-color:var(--border)}
.dark .btn.outline{background:color-mix(in srgb,var(--input) 30%,transparent);border-color:var(--input)}
.btn.outline:hover,.btn.ghost:hover{background:var(--accent);color:var(--accent-foreground)}
.dark .btn.outline:hover{background:color-mix(in srgb,var(--input) 50%,transparent)}
.btn.secondary{background:var(--secondary);color:var(--secondary-foreground)}
.btn.secondary:hover{background:color-mix(in srgb,var(--secondary) 80%,var(--foreground) 4%)}
.btn.ghost{background:transparent;color:inherit;box-shadow:none}
.dark .btn.ghost:hover{background:color-mix(in srgb,var(--accent) 50%,transparent)}
.btn.destructive{background:var(--destructive);color:#fff}
.btn.destructive:hover{background:color-mix(in srgb,var(--destructive) 90%,transparent)}
.dark .btn.destructive{background:color-mix(in srgb,var(--destructive) 60%,transparent)}
.btn.link{background:none;box-shadow:none;padding:0;height:auto;color:var(--foreground);text-decoration:underline;text-underline-offset:4px}
.btn.sm{height:2rem;padding:0 .75rem;gap:.375rem}
.btn.xs{height:1.75rem;padding:0 .5rem;gap:.25rem;font-size:.8125rem}
.btn.sq{width:2.25rem;padding:0}
.btn.sq.sm{width:2rem}
.btn.sq.xs{width:1.75rem}
.btn .kbd{margin-left:.25rem}
.btn-group{display:inline-flex}
.btn-group .btn{border-radius:0}
.btn-group .btn:first-child{border-top-left-radius:calc(var(--radius) - 2px);border-bottom-left-radius:calc(var(--radius) - 2px)}
.btn-group .btn:last-child{border-top-right-radius:calc(var(--radius) - 2px);border-bottom-right-radius:calc(var(--radius) - 2px)}
.btn-group .btn+.btn{margin-left:-1px}

.input,.select,.textarea{display:flex;width:100%;min-width:0;height:2.25rem;border:1px solid var(--input);border-radius:calc(var(--radius) - 2px);background:transparent;padding:.25rem .75rem;font-size:.875rem;box-shadow:var(--shadow-xs);outline:none;transition:box-shadow .15s,border-color .15s}
.dark .input,.dark .select,.dark .textarea{background:color-mix(in srgb,var(--input) 30%,transparent)}
.input::placeholder,.textarea::placeholder{color:var(--muted-foreground)}
.input:disabled,.select:disabled,.textarea:disabled{opacity:.5;cursor:not-allowed}
.input.sm,.select.sm{height:2rem}
.input.mono,.textarea.mono{font-family:var(--mono);font-size:.8125rem}
.textarea{height:auto;min-height:4.5rem;padding:.5rem .75rem;resize:vertical;line-height:1.5}
.select{appearance:none;-webkit-appearance:none;padding-right:2rem;cursor:pointer;background:transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right .6rem center/1rem;width:auto}
.select option{background:var(--popover);color:var(--popover-foreground)}
.input[aria-invalid=true],.textarea[aria-invalid=true]{border-color:var(--destructive);box-shadow:0 0 0 3px color-mix(in srgb,var(--destructive) 20%,transparent)}
.input-wrap{position:relative;display:flex;align-items:center;min-width:0}
.input-wrap>.icon{position:absolute;left:.7rem;color:var(--muted-foreground);pointer-events:none}
.input-wrap>.input{padding-left:2.1rem}
.input-wrap>.kbd,.input-wrap>.input-end{position:absolute;right:.45rem}
.input-wrap>.input.has-end{padding-right:2.4rem}

.checkbox,.switch{vertical-align:middle}
.checkbox{appearance:none;-webkit-appearance:none;width:1rem;height:1rem;border:1px solid var(--input);border-radius:4px;display:inline-grid;place-content:center;margin:0;cursor:pointer;background:transparent;box-shadow:var(--shadow-xs);flex-shrink:0;transition:background .1s,border-color .1s}
.dark .checkbox{background:color-mix(in srgb,var(--input) 30%,transparent)}
.checkbox:checked,.checkbox:indeterminate{background:var(--primary);border-color:var(--primary)}
.checkbox:checked::after{content:"";width:.5rem;height:.28rem;border:2px solid var(--primary-foreground);border-top:0;border-right:0;transform:translate(0,-1px) rotate(-45deg)}
.checkbox:indeterminate::after{content:"";width:.5rem;height:2px;border-radius:1px;background:var(--primary-foreground)}
.switch{appearance:none;-webkit-appearance:none;width:2rem;height:1.15rem;border-radius:999px;background:var(--input);position:relative;cursor:pointer;transition:background .15s;flex-shrink:0;margin:0;border:1px solid transparent;box-shadow:var(--shadow-xs)}
.dark .switch{background:color-mix(in srgb,var(--input) 80%,transparent)}
.switch::after{content:"";position:absolute;top:50%;left:1px;width:.85rem;height:.85rem;border-radius:50%;background:var(--background);transform:translateY(-50%);transition:left .15s}
.dark .switch::after{background:var(--foreground)}
.switch:checked{background:var(--primary)}
.switch:checked::after{left:calc(100% - .85rem - 1px)}
.dark .switch:checked::after{background:var(--primary-foreground)}

.badge{display:inline-flex;align-items:center;justify-content:center;gap:.25rem;border:1px solid transparent;border-radius:calc(var(--radius) - 4px);padding:0 .5rem;height:1.375rem;font-size:.75rem;font-weight:500;white-space:nowrap;background:var(--primary);color:var(--primary-foreground);flex-shrink:0}
.badge .icon{width:.75rem;height:.75rem}
.badge.outline{background:transparent;color:var(--foreground);border-color:var(--border)}
.badge.muted{background:transparent;color:var(--muted-foreground);border-color:var(--border);padding:0 .375rem}
.badge.secondary{background:var(--secondary);color:var(--secondary-foreground)}
.badge.pill{border-radius:999px;min-width:1.25rem;height:1.25rem;padding:0 .35rem}
.badge.success{background:color-mix(in srgb,var(--success) 12%,transparent);color:var(--success);border-color:color-mix(in srgb,var(--success) 28%,transparent)}
.badge.danger{background:color-mix(in srgb,var(--destructive) 10%,transparent);color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 28%,transparent)}
.badge.warning{background:color-mix(in srgb,var(--warning) 14%,transparent);color:var(--warning);border-color:color-mix(in srgb,var(--warning) 30%,transparent)}
.badge.info{background:color-mix(in srgb,var(--info) 10%,transparent);color:var(--info);border-color:color-mix(in srgb,var(--info) 28%,transparent)}
.kbd{display:inline-flex;align-items:center;justify-content:center;gap:.125rem;height:1.25rem;min-width:1.25rem;padding:0 .3rem;border-radius:.25rem;background:var(--muted);color:var(--muted-foreground);font:500 .6875rem/1 var(--mono);pointer-events:none;user-select:none;border:1px solid var(--border)}
.dot{width:.5rem;height:.5rem;border-radius:50%;background:var(--muted-foreground);flex-shrink:0;display:inline-block}
.dot.ok{background:var(--success);box-shadow:0 0 0 3px color-mix(in srgb,var(--success) 20%,transparent)}
.dot.warn{background:var(--warning)}
.dot.bad{background:var(--destructive);box-shadow:0 0 0 3px color-mix(in srgb,var(--destructive) 20%,transparent)}
.dot.pulse{animation:pulse 2s ease-in-out infinite}

.card{background:var(--card);color:var(--card-foreground);border:1px solid var(--border);border-radius:calc(var(--radius) + 4px);box-shadow:var(--shadow-xs);display:flex;flex-direction:column;gap:1.5rem;padding:1.5rem 0;min-width:0}
.card.tight{gap:1rem;padding:1.25rem 0}
.card-header{display:grid;grid-template-columns:1fr auto;gap:.375rem;padding:0 1.5rem;align-items:start}
.card.tight .card-header,.card.tight .card-content,.card.tight .card-footer{padding-left:1.25rem;padding-right:1.25rem}
.card-title{font-weight:600;line-height:1.25;grid-column:1}
.card-desc{color:var(--muted-foreground);font-size:.875rem;grid-column:1}
.card-action{grid-column:2;grid-row:1/span 2;align-self:start;justify-self:end}
.card-content{padding:0 1.5rem;min-width:0}
.card-footer{display:flex;flex-direction:column;align-items:flex-start;gap:.375rem;padding:0 1.5rem;font-size:.875rem}
.stat-card{background:linear-gradient(to top,color-mix(in srgb,var(--primary) 5%,var(--card)),var(--card))}
.dark .stat-card{background:var(--card)}
.stat-value{font-size:1.875rem;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.02em;line-height:1.15;grid-column:1}
.stat-foot{display:flex;align-items:center;gap:.5rem;font-weight:500}
.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}
.cards.slim .card{gap:0;padding:1rem 0}
.cards.slim .card-header,.cards.slim .card-footer{padding-left:1rem;padding-right:1rem}
.cards.slim .card-footer .stat-foot{display:none}
.cards.slim .stat-value{font-size:1.375rem}
.cards.slim .card-footer{font-size:.8125rem;padding-top:.25rem}
.grid-search{width:min(17rem,100%)}
.start{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}
.start-card{display:grid;gap:.375rem;justify-items:start;align-content:start;text-align:left;padding:1.25rem;border:1px solid var(--border);border-radius:var(--radius);background:var(--background);transition:background .15s,border-color .15s}
.start-card:hover{background:var(--muted);border-color:var(--ring)}
.start-card:disabled{opacity:.6;pointer-events:none}
.start-card b{font-weight:600;margin-top:.375rem}
.start-card span{color:var(--muted-foreground);font-size:.875rem;line-height:1.45}
.cell-rel{display:flex;align-items:center;gap:.25rem;min-width:0}
.cell-go{display:grid;place-items:center;width:1.375rem;height:1.375rem;flex-shrink:0;border-radius:.25rem;color:var(--muted-foreground)}
.cell-go:hover{background:var(--accent);color:var(--foreground)}
.tbl th.drop-on{box-shadow:inset 3px 0 0 var(--info)}
.sql-wrap{position:relative}
.sql-ed{position:relative;border:1px solid var(--input);border-radius:calc(var(--radius) - 2px);box-shadow:var(--shadow-xs);max-height:26rem;overflow:auto}
.dark .sql-ed{background:color-mix(in srgb,var(--input) 30%,transparent)}
.sql-ed:focus-within{border-color:var(--ring);box-shadow:0 0 0 3px color-mix(in srgb,var(--ring) 40%,transparent)}
.sql-ed pre,.sql-ed textarea{margin:0;padding:.75rem;border:0;font:400 .8125rem/1.6 var(--mono);letter-spacing:0;tab-size:2;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal}
.sql-ed pre{min-height:10rem;pointer-events:none}
.sql-ed textarea{position:absolute;inset:0;width:100%;height:100%;resize:none;overflow:hidden;outline:none;background:transparent;color:transparent;caret-color:var(--foreground)}
.sql-ed textarea::placeholder{color:var(--muted-foreground)}
.sql-ed textarea::selection{background:color-mix(in srgb,var(--info) 30%,transparent)}
.sq-k{color:var(--info);font-weight:500}
.sq-c{color:var(--muted-foreground);font-style:italic}
.sug{position:absolute;z-index:10;min-width:13rem;max-width:20rem;padding:.25rem;background:var(--popover);border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);box-shadow:var(--shadow-lg)}
.sug button{display:flex;align-items:center;gap:.5rem;width:100%;padding:.25rem .5rem;border-radius:.25rem;font-size:.8125rem;line-height:1.4;text-align:left}
.sug button span:first-child{font-family:var(--mono)}
.sug button[aria-selected=true]{background:var(--accent)}
.sug button span:last-child{margin-left:auto;font-size:.75rem;color:var(--muted-foreground)}
.api-form{display:flex;gap:.5rem;align-items:center}
.cards-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr));gap:1rem}

.tabs{display:inline-flex;align-items:center;height:2.25rem;padding:3px;border-radius:var(--radius);background:var(--muted);color:var(--muted-foreground);max-width:100%;overflow-x:auto;scrollbar-width:none}
.tab{display:inline-flex;align-items:center;justify-content:center;gap:.375rem;height:100%;padding:0 .75rem;border-radius:calc(var(--radius) - 2px);border:1px solid transparent;font-size:.875rem;font-weight:500;color:inherit;white-space:nowrap;transition:color .15s,box-shadow .15s}
.tab:hover{color:var(--foreground)}
.tab[aria-selected=true]{background:var(--background);color:var(--foreground);box-shadow:var(--shadow-xs)}
.dark .tab[aria-selected=true]{background:color-mix(in srgb,var(--input) 30%,transparent);border-color:var(--input)}
.tab .badge{height:1.125rem;min-width:1.125rem;padding:0 .3rem;border-radius:999px;background:color-mix(in srgb,var(--muted-foreground) 30%,transparent);color:var(--foreground);border:0}
.toggle-group{display:inline-flex;border-radius:calc(var(--radius) - 2px);box-shadow:var(--shadow-xs)}
.toggle-group button{height:2.25rem;padding:0 1rem;border:1px solid var(--input);font-size:.875rem;font-weight:500;white-space:nowrap;display:inline-flex;align-items:center;gap:.375rem;transition:background .15s}
.toggle-group.sm button{height:2rem;padding:0 .75rem;font-size:.8125rem}
.toggle-group button+button{border-left:0}
.toggle-group button:first-child{border-radius:calc(var(--radius) - 2px) 0 0 calc(var(--radius) - 2px)}
.toggle-group button:last-child{border-radius:0 calc(var(--radius) - 2px) calc(var(--radius) - 2px) 0}
.toggle-group button:hover{background:var(--muted)}
.toggle-group button[aria-pressed=true]{background:var(--accent);color:var(--accent-foreground)}
.btn.ghost[aria-pressed=true]{background:var(--secondary);color:var(--foreground);box-shadow:inset 0 0 0 1px var(--border)}
.dark .toggle-group button[aria-pressed=true]{background:var(--accent)}

.app{display:flex;height:100vh;height:100dvh;overflow:hidden}
.sidebar{width:16rem;flex-shrink:0;display:flex;flex-direction:column;gap:.5rem;padding:.5rem;color:var(--sidebar-foreground);background:var(--sidebar);transition:margin-left .2s ease-in-out;min-height:0}
.app.collapsed .sidebar{margin-left:-16rem}
.sb-brand{display:flex;align-items:center;gap:.5rem;padding:.375rem .5rem;min-width:0;text-decoration:none;border-radius:calc(var(--radius) - 2px)}
.sb-brand:hover{background:var(--sidebar-accent)}
.logo{width:2rem;height:2rem;border-radius:.5rem;background:var(--primary);color:var(--primary-foreground);display:grid;place-items:center;flex-shrink:0}
.sb-brand-text{display:grid;line-height:1.2;min-width:0}
.sb-brand-text b{font-weight:600;font-size:.9375rem}
.sb-brand-text span{font-size:.75rem;color:var(--muted-foreground)}
.sb-quick{display:flex;gap:.5rem;padding:0 .5rem}
.sb-quick .btn:first-child{flex:1;justify-content:flex-start}
.sb-scroll{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:.75rem;padding:.25rem 0;scrollbar-width:thin}
.sb-group{display:flex;flex-direction:column;gap:2px;padding:0 .5rem}
.sb-label{display:flex;align-items:center;justify-content:space-between;height:2rem;padding:0 .5rem;font-size:.75rem;font-weight:500;color:color-mix(in srgb,var(--sidebar-foreground) 70%,transparent)}
.sb-label .btn{margin-right:-.375rem;color:var(--muted-foreground)}
.sb-item{display:flex;align-items:center;gap:.5rem;height:2rem;padding:0 .5rem;border-radius:calc(var(--radius) - 2px);font-size:.875rem;color:inherit;text-decoration:none;border:0;width:100%;text-align:left;min-width:0;transition:background .1s}
.sb-item:hover{background:var(--sidebar-accent)}
.sb-item[aria-current=page]{background:var(--sidebar-accent);font-weight:500}
.sb-item .icon{color:color-mix(in srgb,var(--sidebar-foreground) 80%,transparent)}
.sb-item .sb-count{margin-left:auto;font-size:.75rem;color:var(--muted-foreground);font-variant-numeric:tabular-nums;font-weight:400}
.sb-item .badge{margin-left:auto}
.sb-note{margin:0 .5rem;padding:.625rem .75rem;border:1px dashed var(--border);border-radius:calc(var(--radius) - 2px);font-size:.75rem;color:var(--muted-foreground);line-height:1.45}
.sb-footer{display:flex;flex-direction:column;gap:2px;padding:0 .5rem}
.nav-user{display:flex;align-items:center;gap:.5rem;width:100%;padding:.375rem .5rem;border-radius:calc(var(--radius) - 2px);text-align:left;min-width:0;margin-top:.25rem}
.nav-user:hover{background:var(--sidebar-accent)}
.nav-user .who{display:grid;line-height:1.25;min-width:0;flex:1}
.nav-user .who b{font-size:.875rem;font-weight:500}
.nav-user .who span{font-size:.75rem;color:var(--muted-foreground)}
.avatar{width:2rem;height:2rem;border-radius:.5rem;display:grid;place-items:center;font-size:.75rem;font-weight:600;flex-shrink:0;--h:250;background:oklch(.93 .035 var(--h));color:oklch(.42 .09 var(--h))}
.dark .avatar{background:oklch(.32 .05 var(--h));color:oklch(.9 .05 var(--h))}
.avatar.sm{width:1.75rem;height:1.75rem;font-size:.6875rem}
.avatar.plain{background:var(--muted);color:var(--muted-foreground)}

.main{flex:1;min-width:0;display:flex;flex-direction:column;background:var(--background);margin:.5rem .5rem .5rem 0;border-radius:.75rem;box-shadow:var(--shadow-xs),0 0 0 1px var(--sidebar-border);overflow:hidden;transition:margin .2s ease-in-out}
.app.collapsed .main{margin-left:.5rem}
.header{height:3.25rem;flex-shrink:0;display:flex;align-items:center;gap:.5rem;padding:0 1rem 0 .75rem;border-bottom:1px solid var(--border)}
.vsep{width:1px;height:1rem;background:var(--border);margin:0 .25rem;flex-shrink:0}
.crumbs{display:flex;align-items:center;gap:.375rem;font-size:.875rem;min-width:0}
.crumbs a{color:var(--muted-foreground);text-decoration:none;white-space:nowrap}
.crumbs a:hover{color:var(--foreground)}
.crumbs .icon{color:var(--muted-foreground)}
.crumbs b{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.header-right{margin-left:auto;display:flex;align-items:center;gap:.25rem}
.search-btn{width:15rem;justify-content:flex-start;color:var(--muted-foreground);font-weight:400}
.search-btn .kbd{margin-left:auto}
.banner{display:flex;align-items:center;gap:.5rem;padding:.5rem 1rem;font-size:.8125rem;background:color-mix(in srgb,var(--destructive) 8%,var(--background));color:var(--destructive);border-bottom:1px solid color-mix(in srgb,var(--destructive) 25%,transparent)}
.content{flex:1;overflow:auto;padding:1.5rem;display:flex;flex-direction:column;gap:1.5rem;min-height:0;scrollbar-gutter:stable}
.content.fill{overflow:hidden;gap:1rem;padding-bottom:1rem}
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.page-head h1{font-size:1.5rem;font-weight:600;letter-spacing:-.025em;line-height:1.2}
.page-head p{margin-top:.25rem;color:var(--muted-foreground);font-size:.875rem}
.section-title{font-size:1rem;font-weight:600;letter-spacing:-.01em}

.table-wrap{position:relative;overflow:auto;border:1px solid var(--border);border-radius:var(--radius);background:var(--background);min-height:0}
.table-wrap.fill{flex:1}
.table-wrap:focus-visible{outline:none;border-color:var(--ring)}
table.tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:.875rem}
table.tbl.fixed{table-layout:fixed;width:max-content;min-width:100%}
.tbl th{position:sticky;top:0;z-index:2;background:var(--muted);height:2.5rem;padding:0 .75rem;text-align:left;font-weight:500;white-space:nowrap;border-bottom:1px solid var(--border);user-select:none}
.dark .tbl th{background:oklch(.22 0 0)}
.tbl td{height:2.75rem;padding:.25rem .75rem;border-bottom:1px solid var(--border);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:32rem;background:var(--background)}
.tbl.fixed td{max-width:none}
.tbl tbody tr:last-child td{border-bottom:0}
.tbl tbody tr:hover td{background:color-mix(in srgb,var(--muted) 55%,var(--background))}
.tbl tbody tr[data-selected] td{background:var(--muted)}
.tbl tbody tr.clickable{cursor:pointer}
.tbl td.num,.tbl th.num{text-align:right}
.tbl .w-check{width:2.75rem;padding:0 0 0 .875rem}
.tbl .w-act{width:3rem;padding:0 .375rem;text-align:right}
.tbl .sticky-l{position:sticky;left:0;z-index:1}
.tbl th.sticky-l{z-index:3}
.tbl .sticky-r{position:sticky;right:0;z-index:1}
.tbl th.sticky-r{z-index:3}
.tbl td.cell-focus{box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--foreground) 75%,transparent);background:color-mix(in srgb,var(--foreground) 3%,var(--background))}
.tbl td.editing{padding:0;box-shadow:inset 0 0 0 2px var(--info)}
.tbl tr.row-flash td{animation:flash 1.8s ease-out}
.tbl .empty-row td{height:auto;padding:0;white-space:normal}
.compact .tbl td{height:2rem;padding-top:.125rem;padding-bottom:.125rem}
.compact .tbl th{height:2.25rem}
.th-inner{display:flex;align-items:center;gap:.25rem;min-width:0;height:100%}
.th-btn{display:flex;align-items:center;gap:.375rem;min-width:0;flex:1;height:1.75rem;margin-left:-.375rem;padding:0 .375rem;border-radius:calc(var(--radius) - 4px);font-weight:500;text-align:left}
.th-btn:hover{background:color-mix(in srgb,var(--foreground) 6%,transparent)}
.th-btn .icon{color:var(--muted-foreground)}
.th-btn .sort{color:var(--foreground)}
.th-btn .ord{font-size:.625rem;color:var(--muted-foreground);margin-left:-.2rem}
.th-menu{opacity:0;transition:opacity .1s}
.tbl th:hover .th-menu,.th-menu[aria-expanded=true]{opacity:1}
.resizer{position:absolute;right:-3px;top:0;bottom:0;width:7px;cursor:col-resize;z-index:4;touch-action:none}
.resizer::after{content:"";position:absolute;left:3px;top:25%;bottom:25%;width:1px;background:var(--border)}
.resizer:hover::after,.resizer.active::after{background:var(--info);top:0;bottom:0;width:2px;left:2px}
.cell-input{width:100%;height:100%;min-height:2.5rem;border:0;outline:none;background:var(--background);padding:0 .75rem;font-size:.875rem}
.compact .cell-input{min-height:1.9rem}
.v-null{display:inline-flex;align-items:center;height:1.25rem;padding:0 .375rem;border-radius:.25rem;background:var(--muted);color:var(--muted-foreground);font:600 .625rem/1 var(--mono);letter-spacing:.04em}
.v-num{font-family:var(--mono);font-size:.8125rem;font-variant-numeric:tabular-nums}
.v-json{font-family:var(--mono);font-size:.8125rem;color:var(--muted-foreground)}
.v-id{font-family:var(--mono);font-size:.8125rem}
.v-empty{color:var(--muted-foreground);font-style:italic;font-size:.8125rem}
.link-cell{font-family:var(--mono);font-size:.8125rem;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:.25rem;text-align:left;padding:0 .125rem;margin:0 -.125rem;text-decoration:underline;text-decoration-color:transparent;text-underline-offset:3px;transition:text-decoration-color .1s}
.link-cell:hover{text-decoration-color:currentColor}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
.toolbar .row{flex-wrap:wrap}
.chips{display:flex;align-items:center;gap:.375rem;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;gap:.25rem;height:1.75rem;padding:0 .25rem 0 .625rem;border:1px dashed var(--border);border-radius:999px;font-size:.75rem;background:var(--background);white-space:nowrap}
.dark .chip{border-color:var(--input)}
.chip b{font-weight:600}
.chip .op{color:var(--muted-foreground)}
.chip button{display:grid;place-items:center;width:1.25rem;height:1.25rem;border-radius:999px;color:var(--muted-foreground)}
.chip button:hover{background:var(--muted);color:var(--foreground)}
.chip.solid{border-style:solid}
.selbar{display:flex;align-items:center;gap:.5rem;padding:.25rem .25rem .25rem .75rem;border:1px solid var(--border);border-radius:var(--radius);background:var(--muted);font-size:.875rem;animation:pop .12s ease-out}
.pager{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;font-size:.875rem;padding:0 .25rem}
.pager-r{display:flex;align-items:center;gap:1.5rem;flex-wrap:wrap}
.pager-r label{display:flex;align-items:center;gap:.5rem;font-weight:500}
.pager-page{font-weight:500;white-space:nowrap}
.live-pill{position:absolute;left:50%;top:3rem;transform:translateX(-50%);z-index:5;box-shadow:var(--shadow-lg);border-radius:999px}

.menu,.popover{position:fixed;z-index:60;background:var(--popover);color:var(--popover-foreground);border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);box-shadow:var(--shadow-lg);animation:pop .12s ease-out;top:-9999px;left:-9999px}
.menu{min-width:12rem;max-width:20rem;max-height:min(26rem,calc(100vh - 2rem));overflow:auto;padding:.25rem}
.popover{padding:1rem;width:min(34rem,calc(100vw - 1.5rem));max-height:calc(100vh - 2rem);overflow:auto}
.menu-item{display:flex;align-items:center;gap:.5rem;width:100%;padding:.375rem .5rem;border-radius:calc(var(--radius) - 4px);font-size:.875rem;border:0;text-align:left;white-space:nowrap;outline:none}
.menu-item:hover,.menu-item:focus{background:var(--accent);color:var(--accent-foreground)}
.menu-item:disabled{opacity:.5;pointer-events:none}
.menu-item .icon{color:var(--muted-foreground)}
.menu-item.danger{color:var(--destructive)}
.menu-item.danger .icon{color:var(--destructive)}
.menu-item.danger:hover,.menu-item.danger:focus{background:color-mix(in srgb,var(--destructive) 10%,transparent)}
.menu-item .slot{width:1rem;display:grid;place-items:center;flex-shrink:0}
.menu-item .kbd,.menu-item .end{margin-left:auto}
.menu-label{padding:.375rem .5rem;font-size:.75rem;font-weight:500;color:var(--muted-foreground)}
.menu-sep{height:1px;background:var(--border);margin:.25rem -.25rem}
.menu-head{display:flex;align-items:center;gap:.5rem;padding:.375rem .5rem;min-width:0}

.overlay{position:fixed;inset:0;z-index:50;background:rgb(0 0 0/.5);animation:fade .15s ease-out}
.overlay.soft{background:rgb(0 0 0/.3)}
.dialog{position:fixed;z-index:51;left:50%;top:50%;transform:translate(-50%,-50%);width:calc(100% - 2rem);max-width:32rem;max-height:calc(100vh - 2rem);overflow:auto;background:var(--background);border:1px solid var(--border);border-radius:var(--radius);padding:1.5rem;box-shadow:var(--shadow-lg);display:flex;flex-direction:column;gap:1rem;animation:zoom .15s ease-out}
.dialog.wide{max-width:44rem}
.dialog-head{display:grid;gap:.5rem;padding-right:1.5rem}
.dialog-title{font-size:1.125rem;font-weight:600;line-height:1.2;letter-spacing:-.01em}
.dialog-desc{color:var(--muted-foreground);font-size:.875rem}
.dialog-footer{display:flex;justify-content:flex-end;align-items:center;gap:.5rem;flex-wrap:wrap;margin-top:.25rem}
.dialog-footer .left{margin-right:auto}
.x-close{position:absolute;top:.875rem;right:.875rem;opacity:.7}
.x-close:hover{opacity:1}
.sheet{position:fixed;z-index:51;top:0;right:0;bottom:0;width:min(32rem,100vw);background:var(--background);border-left:1px solid var(--border);display:flex;flex-direction:column;box-shadow:var(--shadow-lg);animation:slide .22s cubic-bezier(.32,.72,0,1)}
.sheet-head{padding:1.25rem 1.5rem 1rem;display:grid;gap:.375rem;position:relative;border-bottom:1px solid var(--border)}
.sheet-body{flex:1;overflow:auto;padding:1.25rem 1.5rem;display:flex;flex-direction:column;gap:1.125rem}
.sheet-foot{padding:1rem 1.5rem;border-top:1px solid var(--border);display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}
.sheet-foot .grow{flex:1}
.cmdk{position:fixed;z-index:61;left:50%;top:14vh;transform:translateX(-50%);width:calc(100% - 2rem);max-width:36rem;background:var(--popover);border:1px solid var(--border);border-radius:calc(var(--radius) + 2px);box-shadow:var(--shadow-lg);overflow:hidden;animation:pop .12s ease-out;display:flex;flex-direction:column;max-height:min(30rem,76vh)}
.cmdk-input{display:flex;align-items:center;gap:.5rem;padding:0 .875rem;border-bottom:1px solid var(--border);height:3rem;color:var(--muted-foreground)}
.cmdk-input input{flex:1;height:100%;border:0;outline:none;background:none;font-size:.9375rem;color:var(--foreground)}
.cmdk-list{overflow:auto;padding:.375rem;flex:1}
.cmdk-group{padding:.375rem .5rem .25rem;font-size:.75rem;font-weight:500;color:var(--muted-foreground)}
.cmdk-item{display:flex;align-items:center;gap:.625rem;width:100%;padding:.5rem;border-radius:calc(var(--radius) - 4px);font-size:.875rem;text-align:left}
.cmdk-item .icon{color:var(--muted-foreground)}
.cmdk-item[aria-selected=true]{background:var(--accent);color:var(--accent-foreground)}
.cmdk-item .end{margin-left:auto;font-size:.75rem;color:var(--muted-foreground)}
.cmdk-foot{display:flex;align-items:center;gap:1rem;padding:.5rem .875rem;border-top:1px solid var(--border);font-size:.75rem;color:var(--muted-foreground)}
.cmdk-foot span{display:inline-flex;align-items:center;gap:.375rem}
.cmdk-empty{padding:2rem 1rem;text-align:center;color:var(--muted-foreground);font-size:.875rem}

.toaster{position:fixed;z-index:70;bottom:1rem;right:1rem;display:flex;flex-direction:column;gap:.5rem;width:min(23rem,calc(100vw - 2rem));pointer-events:none}
.toaster.raised{bottom:5.25rem}
.toast{pointer-events:auto;display:flex;align-items:flex-start;gap:.625rem;padding:.875rem 1rem;background:var(--popover);color:var(--popover-foreground);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-lg);font-size:.875rem;animation:toastIn .25s cubic-bezier(.21,1.02,.73,1)}
.toast>.icon{margin-top:.125rem}
.toast.success>.icon{color:var(--success)}
.toast.error>.icon{color:var(--destructive)}
.toast.info>.icon{color:var(--info)}
.toast .t-body{flex:1;min-width:0;display:grid;gap:.125rem}
.toast .t-title{font-weight:500;overflow-wrap:anywhere}
.toast .t-desc{color:var(--muted-foreground);font-size:.8125rem;overflow-wrap:anywhere}
.toast .t-x{opacity:.5;margin:-.25rem -.375rem 0 0}
.toast .t-x:hover{opacity:1}

.field{display:grid;gap:.5rem;min-width:0}
.label{font-size:.875rem;font-weight:500;display:flex;align-items:center;gap:.5rem;min-width:0}
.label .badge{font-weight:500}
.hint{font-size:.8125rem;color:var(--muted-foreground)}
.field-error{font-size:.8125rem;color:var(--destructive)}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
.kv{display:grid;grid-template-columns:minmax(7rem,auto) 1fr;gap:.5rem 1rem;font-size:.875rem;align-items:baseline}
.kv dt{color:var(--muted-foreground)}
.kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.alert{display:flex;gap:.75rem;padding:.75rem 1rem;border:1px solid var(--border);border-radius:var(--radius);font-size:.875rem;background:var(--card);align-items:flex-start}
.alert>.icon{margin-top:.15rem}
.alert b{display:block;font-weight:500}
.alert .alert-desc{color:var(--muted-foreground)}
.alert.error{color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 30%,transparent)}
.alert.error .alert-desc{color:color-mix(in srgb,var(--destructive) 85%,var(--foreground))}
.alert.warn>.icon{color:var(--warning)}
.empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:.75rem;padding:3rem 1.5rem;color:var(--muted-foreground);font-size:.875rem}
.empty-icon{width:3rem;height:3rem;border-radius:var(--radius);background:var(--muted);display:grid;place-items:center;color:var(--foreground);margin-bottom:.25rem}
.empty h3{color:var(--foreground);font-size:1rem;font-weight:600}
.empty p{max-width:26rem}
.skeleton{background:var(--accent);border-radius:calc(var(--radius) - 4px);animation:pulse 1.6s ease-in-out infinite;height:.875rem}
.code{position:relative;background:var(--muted);border:1px solid var(--border);border-radius:var(--radius);font-size:.8125rem;line-height:1.65;min-width:0}
.dark .code{background:oklch(.18 0 0)}
.code pre{margin:0;padding:.875rem 1rem;overflow:auto;white-space:pre;max-height:28rem}
.code.wrap pre{white-space:pre-wrap;word-break:break-word}
.code .copy{position:absolute;top:.375rem;right:.375rem;background:var(--background);opacity:0;transition:opacity .15s}
.code:hover .copy,.code .copy:focus-visible{opacity:1}
.j-k{color:oklch(.5 .17 255)}.j-s{color:oklch(.5 .13 150)}.j-n{color:oklch(.58 .17 45)}.j-b{color:oklch(.52 .2 300)}.j-null{color:var(--muted-foreground)}
.dark .j-k{color:oklch(.78 .11 250)}.dark .j-s{color:oklch(.8 .13 150)}.dark .j-n{color:oklch(.8 .13 60)}.dark .j-b{color:oklch(.78 .14 300)}
.chart{position:relative;height:250px;margin-top:.25rem}
.chart svg{width:100%;height:100%;display:block;overflow:visible}
.chart-x{display:flex;justify-content:space-between;font-size:.75rem;color:var(--muted-foreground);margin-top:.5rem;padding:0 .125rem}
.chart-tip{position:absolute;top:.5rem;pointer-events:none;background:var(--background);border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);padding:.5rem .625rem;font-size:.75rem;box-shadow:var(--shadow-lg);min-width:9rem;display:grid;gap:.25rem;z-index:2}
.chart-tip .r{display:flex;align-items:center;gap:.5rem}
.chart-tip .r b{margin-left:auto;font-family:var(--mono);font-weight:500}
.chart-tip .sw{width:.625rem;height:.625rem;border-radius:2px}
.chart-empty{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted-foreground);font-size:.875rem;pointer-events:none}
.legend{display:flex;align-items:center;gap:1rem;font-size:.75rem;color:var(--muted-foreground)}
.legend span{display:inline-flex;align-items:center;gap:.375rem}
.bars{display:grid;gap:.875rem}
.bar-row{display:grid;grid-template-columns:1fr auto;gap:.375rem .75rem;align-items:center;font-size:.875rem;border-radius:calc(var(--radius) - 4px);padding:.125rem .25rem;margin:0 -.25rem;text-align:left;width:calc(100% + .5rem)}
.bar-row:hover{background:var(--muted)}
.bar-row .n{font-family:var(--mono);font-size:.8125rem;color:var(--muted-foreground)}
.bar{grid-column:1/-1;height:.5rem;border-radius:999px;background:var(--muted);overflow:hidden}
.bar>i{display:block;height:100%;background:var(--primary);border-radius:inherit;transition:width .4s ease}
.feed{display:grid;gap:.125rem}
.feed-item{display:flex;align-items:center;gap:.625rem;font-size:.8125rem;padding:.375rem .25rem;border-radius:calc(var(--radius) - 4px);min-width:0}
.feed-item .t{margin-left:auto;color:var(--muted-foreground);white-space:nowrap;font-size:.75rem}
.ev-badge{min-width:4.25rem}
.drop{border:2px dashed var(--border);border-radius:var(--radius);padding:2rem 1rem;text-align:center;color:var(--muted-foreground);display:grid;gap:.5rem;justify-items:center;cursor:pointer;transition:border-color .15s,background .15s;font-size:.875rem}
.drop:hover,.drop.over{border-color:var(--ring);background:var(--muted)}
.progress{height:.5rem;background:var(--muted);border-radius:999px;overflow:hidden}
.progress>i{display:block;height:100%;background:var(--primary);transition:width .2s}
.spark{display:flex;align-items:flex-end;gap:2px;height:2.5rem}
.spark i{flex:1;background:color-mix(in srgb,var(--primary) 70%,transparent);border-radius:2px 2px 0 0;min-height:2px}
.diff{display:grid;grid-template-columns:auto 1fr;gap:.25rem .75rem;font:.8125rem/1.5 var(--mono)}
.diff .k{color:var(--muted-foreground)}
.diff del{color:var(--destructive);text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--destructive) 50%,transparent)}
.diff ins{color:var(--success);text-decoration:none}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1rem;align-items:start}
.list-row{display:flex;align-items:center;gap:.75rem;padding:.5rem .75rem;font-size:.875rem;border-bottom:1px solid var(--border);min-width:0}
.list-row:last-child{border-bottom:0}
.list-row.clickable{cursor:pointer}
.list-row.clickable:hover{background:var(--muted)}
.method{font:600 .6875rem/1 var(--mono);letter-spacing:.02em;min-width:3.5rem;justify-content:center}
.status-2{color:var(--success)}.status-3{color:var(--info)}.status-4{color:var(--warning)}.status-5,.status-0{color:var(--destructive)}
.shortcuts{display:grid;gap:.25rem}
.shortcuts .row{justify-content:space-between;padding:.375rem 0;border-bottom:1px solid var(--border);font-size:.875rem}
.shortcuts .row:last-child{border-bottom:0}
.keys{display:inline-flex;gap:.25rem;align-items:center}
.mobile-only{display:none}

@keyframes pop{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes zoom{from{opacity:0;transform:translate(-50%,-50%) scale(.96)}to{opacity:1;transform:translate(-50%,-50%)}}
@keyframes slide{from{transform:translateX(100%)}to{transform:none}}
@keyframes toastIn{from{opacity:0;transform:translateY(.75rem) scale(.98)}to{opacity:1;transform:none}}
@keyframes pulse{50%{opacity:.5}}
@keyframes flash{0%,20%{background:color-mix(in srgb,var(--success) 18%,var(--background))}100%{background:var(--background)}}
@keyframes spin{to{transform:rotate(360deg)}}
.spin{animation:spin 1s linear infinite}

@media (max-width:1180px){.cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:1440px){.hide-md{display:none!important}}
@media (pointer:coarse){
  .btn.sm{min-height:2.375rem}.btn.sq.sm{width:2.375rem}.btn.xs{min-height:2rem}.btn.sq.xs{width:2rem}
  .sb-item,.menu-item{min-height:2.5rem}
  .th-menu{opacity:1}
}
@media (max-width:1023px){.split{grid-template-columns:minmax(0,1fr)}.search-btn{width:auto}.search-btn .lbl{display:none}}
@media (max-width:767px){
  .sidebar{position:fixed;z-index:56;top:0;bottom:0;left:0;margin-left:-17rem!important;box-shadow:var(--shadow-lg);transition:margin-left .25s cubic-bezier(.32,.72,0,1)}
  .app.mobile-open .sidebar{margin-left:0!important}
  .main,.app.collapsed .main{margin:0;border-radius:0;box-shadow:none}
  .content{padding:1rem;gap:1rem}
  .hide-sm{display:none!important}
  .mobile-only{display:revert}
  .grid-2,.start{grid-template-columns:1fr}
  .cards{gap:.625rem}
  .cards .card,.cards.slim .card{padding:.75rem 0;gap:.25rem}
  .cards .card-header,.cards .card-footer,.cards.slim .card-header,.cards.slim .card-footer{padding-left:.875rem;padding-right:.875rem}
  .cards .card-action,.cards .card-footer .stat-foot{display:none}
  .cards .card-footer{font-size:.75rem}
  .grid-search{flex:1 1 9rem;width:auto}
  .api-form{flex-wrap:wrap}
  .api-form .input{order:3;flex:1 0 100%}
  .api-form .btn{margin-left:auto}
  .stat-value{font-size:1.5rem}
  .header{padding:0 .5rem}
}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
</style>
</head>
<body>
<div id="app"></div>
<noscript><p style="padding:2rem">BusyBase GUI needs JavaScript.</p></noscript>
<script type="module">
const SVGNS = "http://www.w3.org/2000/svg";
const flat = (a, out = []) => {
  for (const k of a) {
    if (Array.isArray(k)) flat(k, out);
    else if (k !== null && k !== undefined && k !== false && k !== true && k !== "") out.push(k);
  }
  return out;
};
const h = (tag, props, ...kids) => ({ tag, props: props || {}, kids: flat(kids) });
const SKIP = new Set(["key", "ref", "onmount", "html"]);
const setProp = (el, k, v, svg) => {
  if (SKIP.has(k)) return;
  if (k.startsWith("on")) {
    const ev = k.slice(2);
    el.__on ??= {};
    if (!(ev in el.__on)) el.addEventListener(ev, e => el.__on[ev]?.(e));
    el.__on[ev] = v;
    return;
  }
  if (k === "value") { const s = v ?? ""; if (el.value !== s) el.value = s; return; }
  if (k === "checked" || k === "indeterminate" || k === "disabled" && !svg) { if (el[k] !== !!v) el[k] = !!v; return; }
  if (k === "class" && !svg) { const s = v || ""; if (el.className !== s) el.className = s; return; }
  if (v === null || v === undefined || v === false) el.removeAttribute(k);
  else el.setAttribute(k, v === true ? "" : String(v));
};
const create = (v, svg) => {
  if (typeof v !== "object") return document.createTextNode(String(v));
  const isSvg = svg || v.tag === "svg";
  const el = isSvg ? document.createElementNS(SVGNS, v.tag) : document.createElement(v.tag);
  el.__key = v.props.key;
  if (v.props.html != null) el.innerHTML = v.props.html;
  else for (const k of v.kids) el.appendChild(create(k, isSvg && v.tag !== "foreignObject"));
  for (const k in v.props) setProp(el, k, v.props[k], isSvg);
  el.__p = v.props;
  v.props.ref?.(el);
  if (v.props.onmount) queueMicrotask(() => v.props.onmount(el));
  return el;
};
const patch = (node, v, svg) => {
  if (typeof v !== "object") {
    if (node.nodeType === 3) { const s = String(v); if (node.data !== s) node.data = s; return node; }
    return create(v, svg);
  }
  const isSvg = svg || v.tag === "svg";
  if (node.nodeType !== 1 || node.localName !== v.tag || node.__key !== v.props.key) return create(v, svg);
  const old = node.__p || {};
  if (v.props.html != null) { if (old.html !== v.props.html) node.innerHTML = v.props.html; }
  else patchKids(node, v.kids, isSvg && v.tag !== "foreignObject");
  for (const k in old) {
    if (k in v.props || SKIP.has(k)) continue;
    if (k.startsWith("on")) { if (node.__on) node.__on[k.slice(2)] = undefined; }
    else if (k === "class" && !isSvg) node.className = "";
    else if (k === "checked" || k === "disabled" || k === "indeterminate") node[k] = false;
    else node.removeAttribute(k);
  }
  for (const k in v.props) if (old[k] !== v.props[k] || k === "value" || k === "checked") setProp(node, k, v.props[k], isSvg);
  node.__p = v.props;
  v.props.ref?.(node);
  return node;
};
const patchKids = (parent, kids, svg) => {
  const old = [...parent.childNodes];
  const keyed = new Map();
  for (const n of old) if (n.__key != null) keyed.set(n.__key, n);
  let oi = 0;
  kids.forEach((v, i) => {
    const key = typeof v === "object" ? v.props.key : undefined;
    let node = null;
    if (key != null) { node = keyed.get(key) || null; if (node) keyed.delete(key); }
    else {
      while (oi < old.length && old[oi].__key != null) oi++;
      node = old[oi] || null;
      oi++;
    }
    node = node ? patch(node, v, svg) : create(v, svg);
    const at = parent.childNodes[i];
    if (at !== node) parent.insertBefore(node, at || null);
  });
  while (parent.childNodes.length > kids.length) parent.removeChild(parent.lastChild);
};
let queued = false;
const render = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); });
};

const ICONS = {
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  table: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  code: '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  settings: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "circle-plus": '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  "panel-right": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  "chevron-left": '<path d="m15 18-6-6 6-6"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-up": '<path d="m18 15-6-6-6 6"/>',
  "chevrons-left": '<path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/>',
  "chevrons-right": '<path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/>',
  "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  "arrow-down": '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  "arrow-up-down": '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  columns: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/>',
  filter: '<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  github: '<path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  "log-out": '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  "log-in": '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  keyboard: '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  "circle-x": '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  "trending-up": '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  "trending-down": '<polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/>',
  "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/>',
  hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" x2="15" y1="20" y2="20"/><line x1="12" x2="12" y1="4" y2="20"/>',
  toggle: '<rect width="20" height="12" x="2" y="6" rx="6" ry="6"/><circle cx="16" cy="12" r="2"/>',
  decimal: '<path d="M10 18h10"/><path d="m17 21 3-3-3-3"/><path d="M3 11h.01"/><rect x="15" y="3" width="5" height="8" rx="2.5"/><rect x="6" y="3" width="5" height="8" rx="2.5"/>',
  command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
};
const icon = (name, cls) => h("svg", { class: "icon" + (cls ? " " + cls : ""), viewBox: "0 0 24 24", fill: name === "play" || name === "github" ? "currentColor" : "none", stroke: name === "github" ? "none" : "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", html: ICONS[name] || "" });

const LS = {
  get(k, d) { try { const v = localStorage.getItem("bb." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("bb." + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem("bb." + k); } catch {} },
};
const enc = encodeURIComponent;
const NF = new Intl.NumberFormat();
const num = n => n == null || Number.isNaN(n) ? "\u2014" : NF.format(n);
const compact = n => n == null ? "\u2014" : new Intl.NumberFormat(undefined, { notation: n >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
const clsx = (...a) => a.filter(Boolean).join(" ");
const plural = (n, w, p = w + "s") => \`\${num(n)} \${n === 1 ? w : p}\`;
const isIdent = s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
const INTERNAL = new Set(["_users", "_sessions", "_nonces", "_reset_tokens"]);
const userTable = s => isIdent(s) && !INTERNAL.has(s.toLowerCase()) && !/^sqlite_/i.test(s);
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? "\u2318" : "Ctrl";
const ORIGIN = location.origin;
const toDate = v => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const ago = v => {
  const d = toDate(v);
  if (!d) return "\u2014";
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return \`\${Math.round(s / 60)}m ago\`;
  if (s < 86400) return \`\${Math.round(s / 3600)}h ago\`;
  if (s < 86400 * 30) return \`\${Math.round(s / 86400)}d ago\`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
const stamp = v => toDate(v)?.toLocaleString() ?? "";
const clock = d => d.toLocaleTimeString([], { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
const hueOf = s => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x % 360; };
const initials = s => { const t = String(s || "").replace(/@.*/, "").split(/[._\\-\\s]+/).filter(Boolean); return ((t[0]?.[0] || "?") + (t[1]?.[0] || "")).toUpperCase(); };
const shortId = id => { const s = String(id ?? ""); return s.length > 13 ? s.slice(0, 8) + "\u2026" + s.slice(-4) : s; };
const tryJSON = t => { try { return { ok: true, value: JSON.parse(t) }; } catch (e) { return { ok: false, error: e.message }; } };
const pretty = v => JSON.stringify(v, null, 2);
const sameValue = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const typing = el => !!el?.closest?.("input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]");
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const stampName = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return \`\${d.getFullYear()}\${p(d.getMonth() + 1)}\${p(d.getDate())}-\${p(d.getHours())}\${p(d.getMinutes())}\`; };

const S = {
  route: { page: "overview", qp: new URLSearchParams() },
  theme: LS.get("theme", "system"),
  density: LS.get("density", "comfortable"),
  sidebar: LS.get("sidebar", true),
  mobileNav: false,
  schema: [],
  schemaState: "loading",
  schemaError: "",
  extraTables: LS.get("tables", []),
  tableFilter: "",
  recent: LS.get("recent", []),
  users: null,
  usersState: "idle",
  usersError: "",
  userQuery: "",
  userSort: { col: "created", dir: "desc" },
  userPage: 0,
  config: null,
  session: null,
  health: "ok",
  rt: { state: "closed", events: [], paused: false, missed: 0, total: 0, stamps: [], filterTable: "", types: { INSERT: true, UPDATE: true, DELETE: true }, open: new Set(), q: "" },
  grids: {},
  logs: [],
  logQuery: "",
  logErrors: false,
  logOpen: null,
  api: { method: "GET", path: "/rest/v1/", body: "", headers: [{ k: "", v: "" }], res: null, busy: false, tab: "body", resTab: "body", history: LS.get("apiHistory", []) },
  sql: { text: LS.get("sqlText", ""), write: false, res: null, error: null, busy: false, history: LS.get("sqlHistory", []), saved: LS.get("sqlSaved", []), sug: null },
  menu: null,
  popover: null,
  dialog: null,
  sheet: null,
  palette: null,
  toasts: [],
  studioToken: LS.get("studioToken", ""),
  pageSize: LS.get("pageSize", 50),
  liveDefault: LS.get("live", true),
  chartRange: LS.get("chartRange", 30),
  chartHover: null,
  overviewTab: "sdk",
};

let toastSeq = 0;
const undoStack = [];
const toast = (title, o = {}) => {
  const t = { id: ++toastSeq, title, desc: o.desc, kind: o.kind || "info", action: o.action };
  S.toasts = [...S.toasts.slice(-3), t];
  t.timer = setTimeout(() => dismiss(t.id), o.duration || (o.action ? 8000 : 4000));
  if (o.action?.label === "Undo") { undoStack.push(t); if (undoStack.length > 20) undoStack.shift(); }
  render();
  return t.id;
};
const runToastAction = t => {
  const i = undoStack.indexOf(t);
  if (i >= 0) undoStack.splice(i, 1);
  dismiss(t.id);
  t.action.run();
};
const undoLast = () => {
  const t = undoStack.at(-1);
  if (!t) { toast("Nothing to undo", { duration: 1800 }); return; }
  runToastAction(t);
  toast("Undone", { desc: t.title, duration: 2500 });
};
toast.error = (title, desc) => toast(title, { kind: "error", desc, duration: 7000 });
toast.ok = (title, o = {}) => toast(title, { ...o, kind: "success" });
const dismiss = id => { if (!S.toasts.some(t => t.id === id)) return; S.toasts = S.toasts.filter(t => t.id !== id); render(); };

const copy = async (text, what = "Copied to clipboard") => {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea");
    t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    try { document.execCommand("copy"); } catch {}
    t.remove();
  }
  toast.ok(what);
};
const download = (name, text, type = "text/plain") => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
};

const SECRET = /^(access_token|refresh_token|password|pw|privkey|token|signature)$/i;
const redact = v => Array.isArray(v) ? v.map(redact)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) && typeof x === "string" ? "\u2022\u2022\u2022\u2022\u2022\u2022" : redact(x)]))
  : v;
let logSeq = 0;
const logReq = e => {
  S.logs.unshift({ id: ++logSeq, at: new Date(), ...e, req: redact(e.req), res: redact(e.res) });
  if (S.logs.length > 300) S.logs.length = 300;
  if (S.route.page === "logs" || S.route.page === "overview") render();
};
const withStudio = path => S.studioToken && path.startsWith("/studio/") ? path + (path.includes("?") ? "&" : "?") + "token=" + enc(S.studioToken) : path;
const authHeaders = () => ({ apikey: "local", ...(S.session?.access_token ? { Authorization: "Bearer " + S.session.access_token } : {}) });
const api = async (path, o = {}) => {
  const method = o.method || "GET";
  const headers = { ...authHeaders(), ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(o.headers || {}) };
  const t0 = performance.now();
  let status = 0, json = null, error = null;
  try {
    const r = await fetch(withStudio(path), { method, headers, body: o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body) });
    status = r.status;
    const text = await r.text();
    const parsed = text ? tryJSON(text) : { ok: true, value: null };
    json = parsed.ok ? parsed.value : { data: null, error: { message: text.slice(0, 300) || \`HTTP \${r.status}\` } };
    if (!r.ok && !json?.error) error = { message: json?.message || json?.msg || \`HTTP \${r.status}\` };
    if (S.health !== "ok") { S.health = "ok"; render(); }
  } catch (e) {
    error = { message: "Can't reach the server \u2014 " + e.message };
    if (S.health !== "down") { S.health = "down"; render(); }
  }
  const res = { data: json && "data" in json ? json.data : json, error: error || json?.error || null, count: json?.count, status, ms: Math.round(performance.now() - t0) };
  if (!o.quiet) logReq({ method, path, status, ms: res.ms, req: o.body, res: json ?? res.error });
  if (status === 401 && S.session && path.startsWith("/rest/") && /token|session|jwt|auth/i.test(res.error?.message || "")) {
    setSession(null);
    toast.error("Session expired", "You were signed out; requests now use the anon key.");
  }
  return res;
};

const SESSION_KEY = "_bb_gui_session";
const setSession = s => {
  S.session = s;
  try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch {}
  rtConnect();
  render();
};
const sessionOf = r => r.data?.session || (r.data?.access_token ? r.data : null);
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hasKeypair = () => { try { return !!(localStorage.getItem("_bb_privkey") && localStorage.getItem("_bb_pubkey")); } catch { return false; } };
const keypairSignIn = async () => {
  const pubkey = localStorage.getItem("_bb_pubkey"), privkey = localStorage.getItem("_bb_privkey");
  if (!pubkey || !privkey) return { error: "No saved keypair" };
  const nr = await api("/auth/v1/keypair");
  const nonce = nr.data?.nonce;
  if (!nonce) return { error: nr.error?.message || "Could not get a nonce" };
  try {
    const key = await crypto.subtle.importKey("pkcs8", unb64(privkey), { name: "Ed25519" }, false, ["sign"]);
    const signature = b64(await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(nonce)));
    const r = await api("/auth/v1/keypair", { method: "POST", body: { pubkey, nonce, signature } });
    const s = sessionOf(r);
    if (!s) return { error: r.error?.message || "Keypair sign-in failed" };
    setSession(s);
    return { ok: true };
  } catch (e) { return { error: "This browser can't use Ed25519 keys: " + e.message }; }
};
const anonymousSignIn = async () => {
  if (hasKeypair()) return keypairSignIn();
  try {
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const [pub, priv] = await Promise.all([crypto.subtle.exportKey("raw", kp.publicKey), crypto.subtle.exportKey("pkcs8", kp.privateKey)]);
    localStorage.setItem("_bb_pubkey", b64(pub));
    localStorage.setItem("_bb_privkey", b64(priv));
  } catch (e) { return { error: "This browser can't create Ed25519 keys: " + e.message }; }
  return keypairSignIn();
};
const emailSignIn = async (email, password) => {
  const r = await api("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
  const s = sessionOf(r);
  if (!s) return { error: r.error?.message || "Sign-in failed" };
  setSession(s);
  return { ok: true };
};
const signOut = async (scope = "local") => {
  if (S.session) await api(\`/auth/v1/logout\${scope === "local" ? "" : "?scope=" + scope}\`, { method: "POST" });
  setSession(null);
  toast(scope === "global" ? "Signed out on every device" : "Signed out");
};
const restoreSession = async () => {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch {}
  if (saved?.access_token) {
    S.session = saved;
    const u = await api("/auth/v1/user", { quiet: true });
    const user = u.data?.user || (u.data?.id ? u.data : null);
    if (user) { S.session = { ...saved, user }; return maybeRefresh(); }
    if (saved.refresh_token) {
      const r = await api("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: saved.refresh_token }, quiet: true });
      const s = sessionOf(r);
      if (s) { S.session = s; try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch {} return; }
    }
    S.session = null;
    try { localStorage.removeItem(SESSION_KEY); } catch {}
  }
};
const maybeRefresh = async () => {
  const s = S.session;
  if (!s?.refresh_token || !s.expires_at) return;
  if (s.expires_at * 1000 - Date.now() > 24 * 3600 * 1000) return;
  const r = await api("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh_token }, quiet: true });
  const next = sessionOf(r);
  if (next) { S.session = next; try { localStorage.setItem(SESSION_KEY, JSON.stringify(next)); } catch {} }
};

const tableList = () => S.schemaState === "ok" ? S.schema.map(t => t.name) : S.extraTables;
const tableInfo = name => S.schema.find(t => t.name === name);
const studioOk = () => S.schemaState === "ok";
const loadSchema = async () => {
  const r = await api("/studio/api/schema", { quiet: S.schemaState === "ok" });
  if (r.status === 401) { S.schemaState = "locked"; S.schemaError = r.error?.message || ""; }
  else if (r.error) { S.schemaState = "error"; S.schemaError = r.error.message; }
  else { S.schemaState = "ok"; S.schemaError = ""; S.schema = (r.data || []).slice().sort((a, b) => a.name.localeCompare(b.name)); }
  rtSync();
  render();
};
const scheduleSchema = debounce(loadSchema, 900);
const loadUsers = async () => {
  if (S.usersState === "loading") return;
  S.usersState = "loading";
  render();
  const r = await api("/studio/api/users");
  if (r.status === 401) { S.usersState = "locked"; S.usersError = ""; }
  else if (r.error) { S.usersState = "error"; S.usersError = r.error.message; }
  else { S.usersState = "ok"; S.users = r.data || []; }
  render();
};
const loadConfig = async () => {
  const r = await api("/studio/config");
  S.config = r.error ? { error: r.status === 401 ? "locked" : r.error.message } : r.data;
  render();
};

const TYPES = ["TEXT", "INTEGER", "REAL", "BOOLEAN", "JSON"];
const TYPE_ICON = { TEXT: "type", INTEGER: "hash", REAL: "decimal", BOOLEAN: "toggle", JSON: "braces" };
const TYPE_LABEL = { TEXT: "text", INTEGER: "integer", REAL: "real", BOOLEAN: "boolean", JSON: "json" };
const normType = t => {
  const u = String(t || "").toUpperCase();
  if (u === "BOOLEAN" || u === "BOOL") return "BOOLEAN";
  if (u === "JSON") return "JSON";
  if (u.includes("INT")) return "INTEGER";
  if (/REAL|FLOA|DOUB|NUM|DEC/.test(u)) return "REAL";
  return "TEXT";
};
const inferType = v => typeof v === "boolean" ? "BOOLEAN" : typeof v === "number" ? (Number.isInteger(v) ? "INTEGER" : "REAL") : v && typeof v === "object" ? "JSON" : "TEXT";
const columnsOf = name => {
  const info = tableInfo(name), g = S.grids[name];
  const cols = info ? info.columns.map(c => ({ name: c.name, type: normType(c.type), indexed: !!c.indexed })) : [];
  const seen = new Set(cols.map(c => c.name));
  for (const r of g?.rows || []) for (const k of Object.keys(r)) {
    if (seen.has(k)) continue;
    seen.add(k);
    const sample = g.rows.find(x => x[k] != null)?.[k];
    cols.push({ name: k, type: inferType(sample) });
  }
  const id = cols.findIndex(c => c.name === "id");
  if (id > 0) cols.unshift(cols.splice(id, 1)[0]);
  return cols;
};
const defaultWidth = c => Math.max(c.name === "id" ? (innerWidth < 768 ? 170 : 270) : c.type === "BOOLEAN" ? 120 : c.type === "INTEGER" || c.type === "REAL" ? 130 : c.type === "JSON" ? 260 : 220, Math.min(320, c.name.length * 8 + 96));
const fitWidth = (g, c, max = 340) => {
  const mono = c.name === "id" || c.type !== "TEXT";
  const longest = g.rows.slice(0, 60).reduce((n, r) => {
    const v = r[c.name];
    return Math.max(n, v == null ? 4 : typeof v === "object" ? jsonPreview(v).length : String(v).length);
  }, 0);
  const room = relatedTable(c.name) ? 54 : 30;
  return Math.ceil(Math.min(max, Math.max(88, c.name.length * 8 + 104, longest * (mono ? 8 : 7.6) + room)));
};
const widthOf = (g, c) => g.widths[c.name] || g.auto[c.name] || defaultWidth(c);
const singular = t => t.toLowerCase().replace(/ies$/, "y").replace(/(ss|sh|ch|x|z)es$/, "$1").replace(/([^s])s$/, "$1");
const relatedTable = col => {
  const base = /^(\\w+)_id$/i.exec(col)?.[1].toLowerCase();
  return base ? S.schema.find(t => (t.name.toLowerCase() === base || singular(t.name) === base) && t.columns.some(c => c.name === "id"))?.name : undefined;
};
const referencing = name => S.schema.flatMap(t => t.columns.filter(c => /_id$/i.test(c.name) && relatedTable(c.name) === name).map(c => ({ table: t.name, col: c.name })));
const filteredHash = (table, col, v) => \`\${tableHash(table)}?\${new URLSearchParams({ f: \`\${col}.eq.\${v}\` })}\`;
const scrollInto = (el, box, pad = {}) => {
  if (!el?.isConnected || !box) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  const top = b.top + (pad.top || 0), bottom = b.bottom - (pad.bottom || 0), left = b.left + (pad.left || 0), right = b.right - (pad.right || 0);
  if (r.top < top) box.scrollTop -= top - r.top;
  else if (r.bottom > bottom) box.scrollTop += r.bottom - bottom;
  if (r.left < left) box.scrollLeft -= left - r.left;
  else if (r.right > right) box.scrollLeft += Math.min(r.right - right, r.left - left);
};

const RT = { ws: null, subs: new Set(), retry: 0, timer: null };
const rtConnect = () => {
  clearTimeout(RT.timer);
  const prev = RT.ws;
  RT.ws = null;
  try { prev?.close(); } catch {}
  const url = \`\${location.protocol === "https:" ? "wss" : "ws"}://\${location.host}/realtime/v1/websocket\${S.session?.access_token ? "?token=" + enc(S.session.access_token) : ""}\`;
  let ws;
  try { ws = new WebSocket(url); } catch { S.rt.state = "closed"; return; }
  RT.ws = ws;
  RT.subs = new Set();
  S.rt.state = "connecting";
  ws.onopen = () => { if (RT.ws !== ws) return; S.rt.state = "open"; RT.retry = 0; rtSync(); render(); };
  ws.onmessage = e => {
    if (RT.ws !== ws) return;
    const m = tryJSON(e.data);
    if (m.ok && m.value?.table && m.value?.eventType) onChange(m.value);
  };
  ws.onclose = () => {
    if (RT.ws !== ws) return;
    S.rt.state = "closed";
    render();
    RT.timer = setTimeout(rtConnect, Math.min(30000, 1000 * 2 ** RT.retry++));
  };
  render();
};
const rtSync = () => {
  const ws = RT.ws;
  if (!ws || ws.readyState !== 1) return;
  for (const t of tableList()) if (!RT.subs.has(t)) { ws.send(JSON.stringify({ type: "subscribe", table: t })); RT.subs.add(t); }
};
let evSeq = 0;
const onChange = m => {
  const at = toDate(m.commit_timestamp) || new Date();
  const ev = { id: ++evSeq, at, type: m.eventType, table: m.table, new: m.new ?? m.record ?? null, old: m.old ?? m.old_record ?? null };
  S.rt.total++;
  S.rt.stamps.push(Date.now());
  if (S.rt.paused) S.rt.missed++;
  else { S.rt.events.unshift(ev); if (S.rt.events.length > 500) S.rt.events.length = 500; }
  const g = S.grids[m.table];
  if (g?.loaded) {
    const id = ev.new?.id ?? ev.old?.id;
    if (ev.type !== "DELETE" && id != null) flashRow(g, id);
    if (g.live) g.reloadSoon();
    else { g.pending++; }
  }
  scheduleSchema();
  render();
};

const PAGES = [
  { id: "overview", label: "Overview", icon: "dashboard", hash: "#/" },
  { id: "users", label: "Users", icon: "users", hash: "#/users" },
  { id: "realtime", label: "Realtime", icon: "radio", hash: "#/realtime" },
  { id: "sql", label: "SQL Editor", icon: "terminal", hash: "#/sql" },
  { id: "api", label: "API Explorer", icon: "code", hash: "#/api" },
  { id: "logs", label: "Request Log", icon: "list", hash: "#/logs" },
  { id: "settings", label: "Settings", icon: "settings", hash: "#/settings" },
];
const go = hash => { if (location.hash === hash) applyRoute(); else location.hash = hash; };
const tableHash = name => "#/tables/" + enc(name);
const parseRoute = () => {
  const raw = location.hash.replace(/^#/, "") || "/";
  const qi = raw.indexOf("?");
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const qp = new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : "");
  let parts;
  try { parts = path.split("/").filter(Boolean).map(decodeURIComponent); } catch { parts = []; }
  if (parts[0] === "tables" && parts[1]) return { page: "table", table: parts[1], qp };
  const page = PAGES.find(p => p.id === parts[0])?.id || "overview";
  return { page, qp };
};
const applyRoute = () => {
  const r = parseRoute();
  S.route = r;
  S.mobileNav = false;
  S.menu = null;
  S.popover = null;
  if (r.page === "table") {
    const g = grid(r.table);
    const sig = r.qp.toString();
    if (!g.loaded || sig !== g.sig) { applyQuery(g, r.qp); g.sig = sig; loadGrid(g); }
    else loadGrid(g, { silent: true });
    if (!studioOk() && !S.extraTables.includes(r.table) && userTable(r.table)) { S.extraTables = [...S.extraTables, r.table]; LS.set("tables", S.extraTables); rtSync(); }
  }
  if (r.page === "users" && S.usersState !== "loading") loadUsers();
  if (r.page === "settings") loadConfig();
  if (r.page === "table") { S.recent = [r.table, ...S.recent.filter(t => t !== r.table)].slice(0, 8); LS.set("recent", S.recent); }
  const label = r.page === "table" ? r.table : PAGES.find(p => p.id === r.page)?.label;
  document.title = \`\${label} \xB7 BusyBase\`;
  render();
};

const OPS = [
  { op: "eq", label: "equals", sym: "=" },
  { op: "neq", label: "not equal", sym: "\u2260" },
  { op: "gt", label: "greater than", sym: ">" },
  { op: "gte", label: "greater or equal", sym: "\u2265" },
  { op: "lt", label: "less than", sym: "<" },
  { op: "lte", label: "less or equal", sym: "\u2264" },
  { op: "contains", label: "contains", sym: "contains" },
  { op: "starts", label: "starts with", sym: "starts with" },
  { op: "like", label: "like (* wildcard)", sym: "like" },
  { op: "in", label: "is one of", sym: "in" },
  { op: "is", label: "is", sym: "is" },
];
const opInfo = op => OPS.find(o => o.op === op) || OPS[0];
const quoteVal = s => /[,()"\\\\]|^\\s|\\s$|^$/.test(s) ? \`"\${s.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"')}"\` : s;
const splitList = s => String(s).split(",").map(x => x.trim()).filter(x => x.length);
const condOf = f => {
  if (f.op === "in") return \`\${f.col}.in.(\${splitList(f.val).map(quoteVal).join(",")})\`;
  if (f.op === "is") return \`\${f.col}.is.\${["null", "true", "false"].includes(f.val) ? f.val : "null"}\`;
  if (f.op === "contains") return \`\${f.col}.ilike.\${quoteVal("*" + f.val + "*")}\`;
  if (f.op === "starts") return \`\${f.col}.ilike.\${quoteVal(f.val + "*")}\`;
  if (f.op === "like") return \`\${f.col}.like.\${quoteVal(f.val.replace(/%/g, "*"))}\`;
  return \`\${f.col}.\${f.op}.\${quoteVal(f.val)}\`;
};
const activeFilters = g => g.filters.filter(f => f.col && f.op && (f.op === "is" || String(f.val ?? "").length));
const searchCols = g => columnsOf(g.name).filter(c => c.type === "TEXT").slice(0, 16).map(c => c.name);
const gridParams = (g, extra = {}) => {
  const p = new URLSearchParams();
  const conds = activeFilters(g).map(condOf);
  if (conds.length) p.set("and", \`(\${conds.join(",")})\`);
  const q = g.q.trim();
  const sc = q ? searchCols(g) : [];
  if (sc.length) p.set("or", \`(\${sc.map(c => \`\${c}.ilike.\${quoteVal("*" + q + "*")}\`).join(",")})\`);
  if (g.order.length) p.set("order", g.order.map(o => \`\${o.col}.\${o.dir}\`).join(","));
  if (g.vec) p.set("vec", JSON.stringify(g.vec.v));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null) p.set(k, String(v));
  return p;
};
const readable = p => [...p].map(([k, v]) => \`\${k}=\${v}\`).join("&");

const grid = name => S.grids[name] ??= makeGrid(name);
const makeGrid = name => {
  const g = {
    name, rows: [], total: null, page: 0, size: S.pageSize, order: [], filters: [], q: "",
    loading: false, loaded: false, error: "", selected: new Set(), lastSel: null,
    hidden: new Set(LS.get("hidden." + name, [])), widths: LS.get("widths." + name, {}), auto: {}, colOrder: LS.get("order." + name, []), views: LS.get("views." + name, []), vec: null,
    edit: null, focus: null, focusMoved: false, tab: "rows", flash: new Set(), live: S.liveDefault, pending: 0, req: 0, sig: null, el: null,
  };
  g.reloadSoon = debounce(() => loadGrid(g, { silent: true }), 250);
  return g;
};
const applyQuery = (g, qp) => {
  g.page = Math.max(0, (parseInt(qp.get("page") || "1", 10) || 1) - 1);
  const size = parseInt(qp.get("size") || "", 10);
  g.size = [10, 25, 50, 100, 250, 500, 1000].includes(size) ? size : S.pageSize;
  g.order = (qp.get("order") || "").split(",").filter(Boolean).map(t => { const [col, dir] = t.split("."); return { col, dir: dir === "desc" ? "desc" : "asc" }; }).filter(o => isIdent(o.col));
  g.q = qp.get("q") || "";
  g.filters = qp.getAll("f").map(s => { const a = s.indexOf("."), b = s.indexOf(".", a + 1); return a > 0 && b > a ? { col: s.slice(0, a), op: s.slice(a + 1, b), val: s.slice(b + 1) } : null; }).filter(f => f && isIdent(f.col) && OPS.some(o => o.op === f.op));
  g.tab = ["rows", "columns", "code"].includes(qp.get("tab")) ? qp.get("tab") : "rows";
  g.vec = null;
};
const queryOf = g => {
  const p = new URLSearchParams();
  if (g.tab !== "rows") p.set("tab", g.tab);
  if (g.page) p.set("page", String(g.page + 1));
  if (g.size !== S.pageSize) p.set("size", String(g.size));
  if (g.order.length) p.set("order", g.order.map(o => \`\${o.col}.\${o.dir}\`).join(","));
  if (g.q) p.set("q", g.q);
  for (const f of activeFilters(g)) p.append("f", \`\${f.col}.\${f.op}.\${f.val ?? ""}\`);
  return p;
};
const syncHash = g => {
  const s = queryOf(g).toString();
  g.sig = s;
  const hash = tableHash(g.name) + (s ? "?" + s : "");
  if (location.hash !== hash) history.replaceState(null, "", hash);
};
const refreshGrid = (g, o = {}) => { syncHash(g); return loadGrid(g, o); };

const loadGrid = async (g, o = {}) => {
  const id = ++g.req;
  if (!o.silent) { g.loading = true; render(); }
  g.error = "";
  const p = gridParams(g, g.vec ? { limit: g.size } : { limit: g.size, offset: g.page * g.size, count: "exact" });
  const r = await api(\`/rest/v1/\${enc(g.name)}?\${p}\`, { quiet: !!o.silent });
  if (id !== g.req) return;
  g.loading = false;
  g.loaded = true;
  g.pending = 0;
  if (r.error) { g.error = r.error.message || "Failed to load rows"; g.rows = []; g.total = 0; render(); return; }
  g.rows = Array.isArray(r.data) ? r.data : [];
  g.total = !g.vec && typeof r.count === "number" ? r.count : g.rows.length;
  if (g.rows.length) for (const c of columnsOf(g.name)) g.auto[c.name] ??= fitWidth(g, c);
  if (!g.rows.length && g.page > 0 && g.total > 0) { g.page = Math.max(0, Math.ceil(g.total / g.size) - 1); syncHash(g); return loadGrid(g, o); }
  if (g.focus && g.focus.r >= g.rows.length) g.focus = g.rows.length ? { r: g.rows.length - 1, c: g.focus.c } : null;
  if (studioOk() && !tableInfo(g.name) && g.total > 0) scheduleSchema();
  render();
};
const missingTable = g => g.loaded && !g.error && !g.total && studioOk() && !tableInfo(g.name);
const rid = row => row?.id == null ? null : String(row.id);
const flashRow = (g, id) => {
  const k = String(id);
  g.flash.add(k);
  setTimeout(() => { g.flash.delete(k); render(); }, 1900);
};
const orderCols = (g, cols) => {
  const at = c => { const i = g.colOrder.indexOf(c.name); return i < 0 ? 1e6 : i; };
  return g.colOrder.length ? cols.map((c, i) => [at(c), i, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]) : cols;
};
const visibleCols = g => {
  const cols = orderCols(g, columnsOf(g.name)).filter(c => !g.hidden.has(c.name)), at = cols.findIndex(c => c.name === "_distance");
  return at > 1 ? [cols[0], cols[at], ...cols.filter((_, i) => i && i !== at)] : cols;
};
const placeCol = (g, name, before) => {
  const names = orderCols(g, columnsOf(g.name)).map(c => c.name).filter(n => n !== name);
  const i = before === null ? names.length : names.indexOf(before);
  names.splice(i < 0 ? names.length : i, 0, name);
  g.colOrder = names;
  g.focus = null;
  LS.set("order." + g.name, names);
  render();
};
const moveCol = (g, name, dir) => {
  const vis = visibleCols(g).map(c => c.name), i = vis.indexOf(name);
  placeCol(g, name, dir < 0 ? vis[i - 1] : vis[i + 2] ?? null);
};
const setHidden = (g, name, hidden) => { hidden ? g.hidden.add(name) : g.hidden.delete(name); LS.set("hidden." + g.name, [...g.hidden]); render(); };
const addFilter = (g, f) => { g.filters = [...g.filters.filter(x => !(x.col === f.col && x.op === f.op && x.val === f.val)), f]; g.page = 0; refreshGrid(g); };
const findSimilar = (g, row) => { g.vec = { v: row.vector, label: String(row.title ?? row.name ?? shortId(row.id)) }; g.page = 0; g.order = []; g.focus = null; loadGrid(g); };
const isVector = v => Array.isArray(v) && v.length > 0 && v.every(n => typeof n === "number");
const pages = g => Math.max(1, Math.ceil((g.total || 0) / g.size));
const setPage = (g, p) => { const n = Math.min(Math.max(0, p), pages(g) - 1); if (n === g.page) return; g.page = n; g.focus = null; refreshGrid(g); };
const toggleSort = (g, col, multi) => {
  const i = g.order.findIndex(o => o.col === col);
  const cur = g.order[i];
  const next = !cur ? { col, dir: "asc" } : cur.dir === "asc" ? { col, dir: "desc" } : null;
  if (multi) { if (i >= 0) g.order.splice(i, 1, ...(next ? [next] : [])); else g.order.push(next); }
  else g.order = next ? [next] : [];
  g.page = 0;
  refreshGrid(g);
};
const setSort = (g, col, dir) => { g.order = dir ? [{ col, dir }] : g.order.filter(o => o.col !== col); g.page = 0; refreshGrid(g); };
const searchNow = debounce(g => { g.page = 0; refreshGrid(g); }, 300);

const cellText = v => v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
const parseInput = (raw, type, original) => {
  const s = String(raw ?? "");
  const t = s.trim();
  switch (type) {
    case "INTEGER": if (t === "") return { ok: true, value: null }; return /^[-+]?\\d+$/.test(t) ? { ok: true, value: Number(t) } : { ok: false, error: "Expected a whole number" };
    case "REAL": { if (t === "") return { ok: true, value: null }; const n = Number(t); return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: "Expected a number" }; }
    case "BOOLEAN": { const l = t.toLowerCase(); if (l === "") return { ok: true, value: null }; if (["true", "t", "1", "yes", "y", "on"].includes(l)) return { ok: true, value: true }; if (["false", "f", "0", "no", "n", "off"].includes(l)) return { ok: true, value: false }; return { ok: false, error: "Expected true or false" }; }
    case "JSON": { if (t === "") return { ok: true, value: null }; const j = tryJSON(t); return j.ok ? { ok: true, value: j.value } : { ok: false, error: "Invalid JSON \u2014 " + j.error }; }
    default:
      if (original !== undefined && original !== null && typeof original !== "string") {
        if (t === "") return { ok: true, value: null };
        const j = tryJSON(t);
        return { ok: true, value: j.ok ? j.value : s };
      }
      return { ok: true, value: s };
  }
};
const coerceImported = (v, type) => {
  if (v === "") return null;
  const r = parseInput(v, type);
  return r.ok ? r.value : v;
};

const rowUrl = (g, id) => \`/rest/v1/\${enc(g.name)}?id=eq.\${enc(String(id))}\`;
const patchRow = async (g, id, changes, o = {}) => {
  const r = await api(rowUrl(g, id), { method: "PATCH", body: changes });
  if (r.error) { toast.error(o.failTitle || "Update failed", r.error.message); return null; }
  const saved = Array.isArray(r.data) ? r.data[0] : null;
  const row = g.rows.find(x => rid(x) === String(id));
  if (row && saved) Object.assign(row, saved);
  flashRow(g, id);
  render();
  return saved || true;
};
const startEdit = (g, row, col) => {
  if (row.id == null) { toast.error("This row has no id", "Rows can only be edited by id."); return; }
  if (col.name === "_distance") return;
  if (col.type === "JSON" || (typeof row[col.name] === "string" && (row[col.name].length > 120 || row[col.name].includes("\\n")))) { openRowSheet(g, row, col.name); return; }
  if (col.type === "BOOLEAN") { toggleBool(g, row, col); return; }
  g.edit = { rid: rid(row), col: col.name, text: cellText(row[col.name]), type: col.type, caretEnd: true };
  render();
};
const setNull = async (g, row, col) => {
  const before = row[col.name];
  if (row.id == null || col.name === "id" || col.name === "_distance" || before == null) return;
  if (await patchRow(g, row.id, { [col.name]: null })) toast.ok(\`\${col.name} set to NULL\`, { action: { label: "Undo", run: () => patchRow(g, row.id, { [col.name]: before }) } });
};
const pasteCells = async (g, text) => {
  const cells = parseDelimited(text.replace(/\\r?\\n$/, ""), "\\t"), cols = visibleCols(g), f = g.focus;
  const work = [];
  for (let i = 0; i < cells.length && g.rows[f.r + i]; i++) {
    const row = g.rows[f.r + i], set = {}, before = {};
    if (row.id == null) continue;
    for (let j = 0; j < cells[i].length && cols[f.c + j]; j++) {
      const col = cols[f.c + j];
      if (col.name === "id" || col.name === "_distance") continue;
      const parsed = parseInput(cells[i][j], col.type, row[col.name]);
      if (!parsed.ok) { toast.error(\`Nothing pasted: \u201C\${cells[i][j].slice(0, 40)}\u201D doesn't fit \${col.name}\`, parsed.error); return; }
      if (!sameValue(parsed.value, row[col.name])) { set[col.name] = parsed.value; before[col.name] = row[col.name] ?? null; }
    }
    if (Object.keys(set).length) work.push({ id: row.id, set, before });
  }
  if (!work.length) { toast("Nothing changed", { duration: 1800 }); return; }
  const done = [];
  for (const w of work) { if (!(await patchRow(g, w.id, w.set))) break; done.push(w); }
  const n = done.reduce((a, w) => a + Object.keys(w.set).length, 0);
  if (n) toast.ok(\`Pasted \${plural(n, "cell")}\`, { action: { label: "Undo", run: async () => { for (const w of done) await patchRow(g, w.id, w.before); } } });
};
const toggleBool = async (g, row, col) => {
  const before = row[col.name];
  const value = before === true ? false : true;
  row[col.name] = value;
  render();
  const ok = await patchRow(g, row.id, { [col.name]: value });
  if (!ok) { row[col.name] = before; render(); return; }
  toast.ok(\`\${col.name} set to \${value}\`, { action: { label: "Undo", run: () => patchRow(g, row.id, { [col.name]: before }) } });
};
const commitEdit = async (g, move) => {
  const e = g.edit;
  if (!e) return;
  const row = g.rows.find(x => rid(x) === e.rid);
  g.edit = null;
  if (!row) { render(); return; }
  const parsed = parseInput(e.text, e.type, row[e.col]);
  if (!parsed.ok) { toast.error(\`Couldn't save \${e.col}\`, parsed.error); g.edit = e; render(); return; }
  if (move) moveFocus(g, move);
  if (sameValue(parsed.value, row[e.col])) { render(); focusGrid(g); return; }
  const before = row[e.col];
  row[e.col] = parsed.value;
  render();
  focusGrid(g);
  const ok = await patchRow(g, row.id, { [e.col]: parsed.value });
  if (!ok) { row[e.col] = before; render(); return; }
  toast.ok(\`Updated \${e.col}\`, { action: { label: "Undo", run: () => patchRow(g, row.id, { [e.col]: before }) } });
};
const cancelEdit = g => { g.edit = null; render(); focusGrid(g); };
const focusGrid = g => requestAnimationFrame(() => g.el?.focus({ preventScroll: true }));
const moveFocus = (g, [dr, dc]) => {
  const C = visibleCols(g).length, R = g.rows.length;
  if (!R || !C) return;
  const f = g.focus || { r: 0, c: 0 };
  g.focus = { r: Math.min(R - 1, Math.max(0, f.r + dr)), c: Math.min(C - 1, Math.max(0, f.c + dc)) };
  g.focusMoved = true;
};
const gridKey = (e, g) => {
  if (g.edit || e.target !== g.el) return;
  const cols = visibleCols(g);
  const k = e.key;
  const mod = e.metaKey || e.ctrlKey;
  const moves = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (moves[k] && !mod && !e.altKey) { e.preventDefault(); moveFocus(g, moves[k]); render(); return; }
  if (mod && k.toLowerCase() === "a" && g.rows.length) { e.preventDefault(); selectPage(g, true); return; }
  if ((k === "Delete" || k === "Backspace") && g.selected.size) { e.preventDefault(); confirmDelete(g, selectedRows(g)); return; }
  if (!g.focus) { if (k === "Enter" && g.rows.length) { g.focus = { r: 0, c: 0 }; render(); } return; }
  const row = g.rows[g.focus.r], col = cols[g.focus.c];
  if (!row || !col) return;
  if (k === "Home") { e.preventDefault(); g.focus = { r: mod ? 0 : g.focus.r, c: 0 }; g.focusMoved = true; render(); }
  else if (k === "End") { e.preventDefault(); g.focus = { r: mod ? g.rows.length - 1 : g.focus.r, c: cols.length - 1 }; g.focusMoved = true; render(); }
  else if (k === "Enter" || k === "F2") { e.preventDefault(); if (e.shiftKey) openRowSheet(g, row); else startEdit(g, row, col); }
  else if (k === " ") { e.preventDefault(); toggleSelect(g, row, g.focus.r, e.shiftKey); }
  else if (k === "Escape") { g.focus = null; render(); }
  else if ((k === "Delete" || k === "Backspace") && row.id != null) { e.preventDefault(); mod ? confirmDelete(g, [row]) : setNull(g, row, col); }
  else if (mod && k.toLowerCase() === "c" && !String(getSelection()).length) { e.preventDefault(); copy(cellText(row[col.name]), \`Copied \${col.name}\`); }
  else if (!mod && !e.altKey && k.length === 1 && col.type !== "BOOLEAN" && col.type !== "JSON" && col.name !== "_distance" && row.id != null) {
    e.preventDefault();
    g.edit = { rid: rid(row), col: col.name, text: k, type: col.type, caretEnd: true };
    render();
  }
};
const editKey = (e, g) => {
  if (e.key === "Enter") { e.preventDefault(); commitEdit(g, e.shiftKey ? [-1, 0] : [1, 0]); }
  else if (e.key === "Tab") { e.preventDefault(); commitEdit(g, e.shiftKey ? [0, -1] : [0, 1]); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEdit(g); }
};
const toggleSelect = (g, row, index, range) => {
  const k = rid(row);
  if (k == null) return;
  const on = !g.selected.has(k);
  if (range && g.lastSel != null) {
    const [a, b] = [Math.min(g.lastSel, index), Math.max(g.lastSel, index)];
    for (let i = a; i <= b; i++) { const x = rid(g.rows[i]); if (x != null) on ? g.selected.add(x) : g.selected.delete(x); }
  } else on ? g.selected.add(k) : g.selected.delete(k);
  g.lastSel = index;
  render();
};
const selectPage = (g, on) => {
  for (const r of g.rows) { const k = rid(r); if (k != null) on ? g.selected.add(k) : g.selected.delete(k); }
  render();
};

const selectedRows = g => [...g.selected].map(id => g.rows.find(r => rid(r) === id) || { id });
const confirmDelete = (g, rows) => {
  const ids = rows.map(r => r.id).filter(x => x != null);
  if (!ids.length) return;
  openDialog({
    kind: "confirm", danger: true,
    title: ids.length === 1 ? "Delete this row?" : \`Delete \${num(ids.length)} rows?\`,
    desc: ids.length === 1 ? \`Row \${shortId(ids[0])} will be removed from \${g.name}. You can undo right after.\` : \`These rows will be removed from \${g.name}. You can undo right after.\`,
    confirm: "Delete", run: () => deleteIds(g, ids),
  });
};
const deleteIds = async (g, ids) => {
  const deleted = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100).map(String);
    const r = await api(\`/rest/v1/\${enc(g.name)}?id=in.(\${enc(chunk.map(quoteVal).join(","))})\`, { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (r.error) { toast.error("Delete failed", r.error.message); break; }
    deleted.push(...(Array.isArray(r.data) ? r.data : []));
  }
  for (const id of ids) g.selected.delete(String(id));
  if (S.sheet?.table === g.name && ids.map(String).includes(rid(S.sheet.row))) S.sheet = null;
  if (deleted.length) toast.ok(\`Deleted \${plural(deleted.length, "row")}\`, { action: { label: "Undo", run: () => restoreRows(g, deleted) } });
  await loadGrid(g, { silent: true });
  scheduleSchema();
};
const restoreRows = async (g, rows) => {
  const r = await api(\`/rest/v1/\${enc(g.name)}\`, { method: "POST", body: rows });
  if (r.error) { toast.error("Undo failed", r.error.message); return; }
  rows.forEach(x => x.id != null && flashRow(g, x.id));
  toast.ok(\`Restored \${plural(rows.length, "row")}\`);
  await loadGrid(g, { silent: true });
  scheduleSchema();
};
const duplicateRow = async (g, row) => {
  const { id, _distance, ...rest } = row;
  const r = await api(\`/rest/v1/\${enc(g.name)}\`, { method: "POST", body: rest });
  if (r.error) { toast.error("Duplicate failed", r.error.message); return; }
  const created = Array.isArray(r.data) ? r.data[0] : null;
  if (created?.id != null) flashRow(g, created.id);
  toast.ok("Row duplicated", created?.id != null ? { action: { label: "Open", run: () => openRowSheet(g, created) } } : {});
  await loadGrid(g, { silent: true });
  scheduleSchema();
};

const csvCell = v => { const s = cellText(v); return /[",\\n\\r]/.test(s) || /^\\s|\\s$/.test(s) ? \`"\${s.replace(/"/g, '""')}"\` : s; };
const toCSV = (rows, cols) => [cols.map(csvCell).join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\\r\\n");
const parseDelimited = (text, delimiter) => {
  const rows = [];
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"' && cur === "") q = true;
    else if (ch === delimiter) { row.push(cur); cur = ""; }
    else if (ch === "\\n" || ch === "\\r") { if (ch === "\\r" && text[i + 1] === "\\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
};
const detectDelimiter = text => {
  const n = { ",": 0, ";": 0, "\\t": 0, "|": 0 };
  let quoted = false;
  for (const ch of text.trimStart()) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "\\n") break;
    else if (!quoted && ch in n) n[ch]++;
  }
  return Object.entries(n).reduce((best, x) => x[1] > best[1] ? x : best)[0];
};
const columnNames = header => {
  const used = new Set();
  return header.map((raw, i) => {
    const t = raw.trim();
    let name = isIdent(t) ? (/^id$/i.test(t) ? "id" : t) : t.normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").replace(/\\W+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
    if (!name) name = \`column_\${i + 1}\`;
    if (/^\\d/.test(name)) name = "_" + name;
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = \`\${name}_\${n}\`;
    used.add(out.toLowerCase());
    return out;
  });
};
const alignNames = (names, types) => names.map(n => Object.keys(types).find(k => k.toLowerCase() === n.toLowerCase()) ?? n);
const parseCSV = (text, types = {}) => {
  const src = text.replace(/^\\uFEFF/, "");
  const [head, ...body] = parseDelimited(src, detectDelimiter(src)).filter(r => r.some(c => c !== ""));
  if (!head) return { cols: [], rows: [], renamed: [] };
  const cols = alignNames(columnNames(head), types);
  const convert = cols.map((c, i) => {
    if (c === "id") return v => v;
    if (types[c]) return v => coerceImported(v, types[c]);
    const filled = body.map(r => r[i] ?? "").filter(v => v !== "");
    const safe = v => /^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?$/.test(v) && (!/^-?\\d+$/.test(v) || Number.isSafeInteger(Number(v)));
    if (!filled.length) return v => v;
    if (filled.every(safe)) return Number;
    if (filled.every(v => v === "true" || v === "false")) return v => v === "true";
    if (filled.every(v => /^[[{]/.test(v) && tryJSON(v).ok)) return v => tryJSON(v).value;
    return v => v;
  });
  const rows = body.map(r => Object.fromEntries(cols.map((c, i) => [c, (r[i] ?? "") === "" ? null : convert[i](r[i])]).filter(([c, v]) => c !== "id" || v !== null)));
  return { cols, rows, renamed: head.map((c, i) => [c.trim(), cols[i]]).filter(([a, b]) => a !== b) };
};
const fetchAll = async (g, onProgress) => {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await api(\`/rest/v1/\${enc(g.name)}?\${gridParams(g, { limit: 1000, offset })}\`, { quiet: offset > 0 });
    if (r.error) throw new Error(r.error.message);
    const rows = Array.isArray(r.data) ? r.data : [];
    out.push(...rows);
    onProgress?.(out.length);
    if (rows.length < 1000) return out;
  }
};
const exportRows = async (g, scope, format) => {
  let rows;
  try {
    if (scope === "page") rows = g.rows;
    else if (scope === "selected") rows = g.rows.filter(r => g.selected.has(rid(r)));
    else {
      const t = toast(\`Exporting \${g.name}\u2026\`, { duration: 60000 });
      rows = await fetchAll(g);
      dismiss(t);
    }
  } catch (e) { toast.error("Export failed", e.message); return; }
  if (scope === "selected" && rows.length < g.selected.size) {
    const missing = g.selected.size - rows.length;
    const extra = await api(\`/rest/v1/\${enc(g.name)}?id=in.(\${enc([...g.selected].map(quoteVal).join(","))})&limit=10000\`);
    if (!extra.error && Array.isArray(extra.data)) rows = extra.data;
    else toast.error(\`\${missing} selected rows are on other pages and were skipped\`);
  }
  const cols = [...new Set([...columnsOf(g.name).map(c => c.name), ...rows.flatMap(r => Object.keys(r))])];
  const name = \`\${g.name}-\${stampName()}.\${format}\`;
  if (format === "csv") download(name, toCSV(rows, cols), "text/csv");
  else download(name, JSON.stringify(rows, null, 2), "application/json");
  toast.ok(\`Exported \${plural(rows.length, "row")}\`, { desc: name });
};

const sdkChain = (g, client) => {
  const parts = [\`\${client}.from(\${JSON.stringify(g.name)})\`, \`.select("*", { count: "exact" })\`];
  for (const f of activeFilters(g)) {
    const v = f.val;
    const lit = x => { const n = Number(x); return x !== "" && Number.isFinite(n) && String(n) === x ? x : JSON.stringify(x); };
    if (["eq", "neq", "gt", "gte", "lt", "lte"].includes(f.op)) parts.push(\`.\${f.op}(\${JSON.stringify(f.col)}, \${lit(v)})\`);
    else if (f.op === "contains") parts.push(\`.ilike(\${JSON.stringify(f.col)}, \${JSON.stringify("%" + v + "%")})\`);
    else if (f.op === "starts") parts.push(\`.ilike(\${JSON.stringify(f.col)}, \${JSON.stringify(v + "%")})\`);
    else if (f.op === "like") parts.push(\`.like(\${JSON.stringify(f.col)}, \${JSON.stringify(v.replace(/\\*/g, "%"))})\`);
    else if (f.op === "in") parts.push(\`.in(\${JSON.stringify(f.col)}, [\${splitList(v).map(lit).join(", ")}])\`);
    else if (f.op === "is") parts.push(\`.is(\${JSON.stringify(f.col)}, \${["true", "false"].includes(v) ? v : "null"})\`);
  }
  if (g.vec) { parts.push(\`.vec(\${JSON.stringify(g.vec.v)}, \${g.size})\`); return parts.join("\\n  "); }
  const q = g.q.trim();
  const sc = q ? searchCols(g) : [];
  if (sc.length) parts.push(\`.or(\${JSON.stringify(sc.map(c => \`\${c}.ilike.*\${q}*\`).join(","))})\`);
  for (const o of g.order) parts.push(\`.order(\${JSON.stringify(o.col)}, { ascending: \${o.dir === "asc"} })\`);
  parts.push(\`.range(\${g.page * g.size}, \${g.page * g.size + g.size - 1})\`);
  return parts.join("\\n  ");
};
const gridSql = g => {
  const str = v => \`'\${String(v).replace(/'/g, "''")}'\`;
  const lit = (col, v) => { const t = colType(g, col); return t === "BOOLEAN" ? (v === "true" ? "1" : "0") : isNum({ type: t }) && v !== "" && Number.isFinite(Number(v)) ? String(Number(v)) : str(v); };
  const SYM = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  const where = activeFilters(g).map(f => {
    const c = sqlName(f.col);
    if (SYM[f.op]) return \`\${c} \${SYM[f.op]} \${lit(f.col, f.val)}\`;
    if (f.op === "in") return \`\${c} in (\${splitList(f.val).map(v => lit(f.col, v)).join(", ")})\`;
    if (f.op === "is") return f.val === "true" ? \`\${c} = 1\` : f.val === "false" ? \`\${c} = 0\` : \`\${c} is null\`;
    return \`\${c} like \${str(f.op === "contains" ? \`%\${f.val}%\` : f.op === "starts" ? \`\${f.val}%\` : f.val.replace(/\\*/g, "%"))}\`;
  });
  const q = g.q.trim();
  if (q && searchCols(g).length) where.push(\`(\${searchCols(g).map(c => \`\${sqlName(c)} like \${str(\`%\${q}%\`)}\`).join(" or ")})\`);
  return [\`select *\`, \`from \${sqlName(g.name)}\`, where.length ? \`where \${where.join("\\n  and ")}\` : null, g.order.length ? \`order by \${g.order.map(o => sqlName(o.col) + (o.dir === "desc" ? " desc" : "")).join(", ")}\` : null, \`limit \${g.size}\`].filter(Boolean).join("\\n");
};
const shq = s => \`'\${String(s).replace(/'/g, \`'\\\\''\`)}'\`;
const codeFor = (g, kind) => {
  const qs = readable(gridParams(g, { limit: g.size, offset: g.page * g.size || undefined }));
  const url = \`\${ORIGIN}/rest/v1/\${g.name}\${qs ? "?" + qs : ""}\`;
  if (kind === "curl") return \`curl \${shq(url)} \\\\\\n  -H 'apikey: local' \\\\\\n  -H 'Prefer: count=exact'\`;
  if (kind === "url") return \`GET /rest/v1/\${g.name}\${qs ? "?" + qs : ""}\`;
  if (kind === "supabase") return \`import { createClient } from "@supabase/supabase-js";\\n\\nconst supabase = createClient(\${JSON.stringify(ORIGIN)}, "local");\\n\\nconst { data, count, error } = await \${sdkChain(g, "supabase")};\`;
  return \`import BB from "busybase";\\n\\nconst bb = BB(\${JSON.stringify(ORIGIN)}, "local");\\n\\nconst { data, count, error } = await \${sdkChain(g, "bb")};\`;
};

const Btn = (o, ...kids) => h("button", {
  type: "button", key: o.key, id: o.id,
  class: clsx("btn", o.v, o.size, o.sq && "sq", o.class),
  onclick: o.onclick, disabled: o.disabled, title: o.title, "aria-label": o.label, "aria-expanded": o.expanded == null ? null : String(!!o.expanded),
  "aria-pressed": o.pressed == null ? null : String(!!o.pressed), "data-submit": o.submit ? "" : null, ...(o.attrs || {}),
}, ...kids);
const Kbd = (...keys) => h("span", { class: "keys" }, keys.map(k => h("kbd", { class: "kbd" }, k)));
const Badge = (v, ...kids) => h("span", { class: "badge " + (v || "") }, ...kids);
const Card = o => h("section", { class: clsx("card", o.class), key: o.key },
  (o.title || o.desc || o.action) ? h("div", { class: "card-header" },
    o.title ? h("h2", { class: "card-title" }, o.title) : null,
    o.desc ? h("p", { class: "card-desc" }, o.desc) : null,
    o.action ? h("div", { class: "card-action" }, o.action) : null) : null,
  o.body != null ? h("div", { class: "card-content" }, o.body) : null,
  o.footer ? h("div", { class: "card-footer" }, o.footer) : null);
const Tabs = (items, value, onselect, label) => h("div", { class: "tabs", role: "tablist", "aria-label": label },
  items.map(t => h("button", { key: t.id, type: "button", class: "tab", role: "tab", "aria-selected": String(t.id === value), onclick: () => onselect(t.id) },
    t.icon ? icon(t.icon) : null, t.label, t.count != null ? h("span", { class: "badge" }, compact(t.count)) : null)));
const Toggle = (items, value, onselect, o = {}) => h("div", { class: clsx("toggle-group", o.size), role: "group", "aria-label": o.label },
  items.map(t => h("button", { key: t.id, type: "button", "aria-pressed": String(Array.isArray(value) ? value.includes(t.id) : t.id === value), onclick: () => onselect(t.id), title: t.title },
    t.icon ? icon(t.icon) : null, t.label)));
const Select = (value, options, onchange, o = {}) => h("select", { class: clsx("select", o.size, o.class), value: String(value ?? ""), onchange: e => onchange(e.target.value), "aria-label": o.label, style: o.style, disabled: o.disabled },
  options.map(op => typeof op === "object" ? h("option", { value: String(op.value) }, op.label) : h("option", { value: String(op) }, String(op))));
const Empty = o => h("div", { class: "empty", key: o.key },
  h("div", { class: "empty-icon" }, icon(o.icon || "database", "lg")),
  h("h3", null, o.title), o.desc ? h("p", null, o.desc) : null,
  o.actions ? h("div", { class: "row wrap", style: "justify-content:center;margin-top:.25rem" }, o.actions) : null);
const Alert = (kind, title, desc, action) => h("div", { class: "alert " + kind, role: kind === "error" ? "alert" : null },
  icon(kind === "error" ? "circle-x" : kind === "warn" ? "alert" : "info"),
  h("div", { class: "grow" }, h("b", null, title), desc ? h("div", { class: "alert-desc" }, desc) : null), action || null);
const hl = text => {
  if (text.length > 150000) return text;
  const out = [];
  const re = /("(?:\\\\.|[^"\\\\])*")(\\s*:)?|\\b(true|false)\\b|\\bnull\\b|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) { out.push(h("span", { class: m[2] ? "j-k" : "j-s" }, m[1])); if (m[2]) out.push(m[2]); }
    else if (m[3]) out.push(h("span", { class: "j-b" }, m[0]));
    else if (m[0] === "null") out.push(h("span", { class: "j-null" }, "null"));
    else out.push(h("span", { class: "j-n" }, m[0]));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};
const Code = (text, o = {}) => h("div", { class: clsx("code", o.wrap && "wrap"), key: o.key },
  h("pre", { style: o.max ? \`max-height:\${o.max}\` : null }, h("code", null, o.json ? hl(text) : text)),
  Btn({ v: "outline", size: "xs", sq: true, class: "copy", label: "Copy", title: "Copy", onclick: () => copy(text) }, icon("copy")));
const avatar = (seed, email, cls) => h("span", { class: clsx("avatar", cls), style: \`--h:\${hueOf(seed)}\`, "aria-hidden": "true" }, email ? initials(email) : icon("user", "sm"));
const evBadge = t => Badge(clsx("ev-badge", t === "INSERT" ? "success" : t === "UPDATE" ? "info" : "danger"), t);
const statusClass = s => "status-" + String(s || 0)[0];
const isNum = c => c.type === "INTEGER" || c.type === "REAL";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jsonPreview = v => {
  if (Array.isArray(v) && v.length > 6 && v.every(x => typeof x === "number")) return \`[\${v.slice(0, 3).map(n => +n.toFixed(4)).join(", ")}, \u2026 \${v.length} numbers]\`;
  const s = JSON.stringify(v);
  return s.length > 200 ? s.slice(0, 200) + "\u2026" : s;
};
const titleFor = v => {
  if (v == null) return null;
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d/.test(s) && toDate(s)) return \`\${stamp(s)} (\${ago(s)})\`;
  return s.length > 28 ? s.slice(0, 1500) : null;
};
const valueView = v => {
  if (v === null || v === undefined) return h("span", { class: "v-null" }, "NULL");
  if (typeof v === "boolean") return Badge(v ? "success" : "muted", icon(v ? "check" : "x"), String(v));
  if (typeof v === "number") return h("span", { class: "v-num" }, String(v));
  if (typeof v === "object") return h("span", { class: "v-json" }, jsonPreview(v));
  if (v === "") return h("span", { class: "v-empty" }, "empty");
  if (UUID.test(v)) return h("span", { class: "v-id" }, v);
  return v.length > 300 ? v.slice(0, 300) + "\u2026" : v;
};

const isDark = () => document.documentElement.classList.contains("dark");
const applyTheme = () => {
  const d = S.theme === "dark" || (S.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", d);
  document.documentElement.style.colorScheme = d ? "dark" : "light";
};
const setTheme = t => { S.theme = t; LS.set("theme", t); applyTheme(); render(); };
const setDensity = d => { S.density = d; LS.set("density", d); document.documentElement.classList.toggle("compact", d === "compact"); render(); };
const toggleSidebar = () => {
  if (innerWidth < 768) S.mobileNav = !S.mobileNav;
  else { S.sidebar = !S.sidebar; LS.set("sidebar", S.sidebar); }
  render();
};
const refreshPage = () => {
  const p = S.route.page;
  if (p === "table") loadGrid(grid(S.route.table));
  if (p === "users" || p === "overview") loadUsers();
  if (p === "settings") loadConfig();
  loadSchema();
  toast("Refreshed", { duration: 1500 });
};
const themeItems = () => [
  { heading: true, label: "Theme" },
  { label: "Light", icon: "sun", checked: S.theme === "light", run: () => setTheme("light") },
  { label: "Dark", icon: "moon", checked: S.theme === "dark", run: () => setTheme("dark") },
  { label: "System", icon: "monitor", checked: S.theme === "system", run: () => setTheme("system") },
];
const userMenuItems = () => {
  const u = S.session?.user;
  return [
    { head: [avatar(u?.email || u?.id, u?.email, "sm"), h("div", { style: "display:grid;min-width:0;line-height:1.3" }, h("b", { class: "truncate", style: "font-size:.875rem;font-weight:500" }, u?.email || "Anonymous user"), h("span", { class: "mono muted truncate", style: "font-size:.6875rem" }, u?.id || ""))] },
    { sep: true },
    { label: "Copy access token", icon: "key", run: () => copy(S.session.access_token, "Access token copied") },
    { label: "Copy user id", icon: "copy", run: () => copy(u?.id || "", "User id copied") },
    hasKeypair() ? { label: "Export keypair", icon: "download", run: exportKeypair } : null,
    { label: "Switch user\u2026", icon: "users", run: () => openDialog({ kind: "session", tab: "email" }) },
    { sep: true },
    { label: "Sign out", icon: "log-out", run: () => signOut() },
    { label: "Sign out everywhere", icon: "log-out", danger: true, run: () => signOut("global") },
  ];
};
const exportKeypair = () => {
  const privkey = localStorage.getItem("_bb_privkey"), pubkey = localStorage.getItem("_bb_pubkey");
  if (!privkey) { toast.error("No keypair saved in this browser"); return; }
  download(\`busybase-keypair-\${stampName()}.json\`, JSON.stringify({ pubkey, privkey }, null, 2), "application/json");
  toast.ok("Keypair downloaded", { desc: "Anyone with this file can sign in as this user." });
};

const Sidebar = () => {
  const r = S.route;
  const tables = tableList();
  const ft = S.tableFilter.trim().toLowerCase();
  const shown = ft ? tables.filter(t => t.toLowerCase().includes(ft)) : tables;
  const errors = S.logs.filter(l => l.status === 0 || l.status >= 400).length;
  const navItem = p => h("a", { key: p.id, class: "sb-item", href: p.hash, "aria-current": r.page === p.id ? "page" : null },
    icon(p.icon), h("span", { class: "truncate" }, p.label),
    p.id === "realtime" ? h("span", { class: clsx("dot", S.rt.state === "open" ? "ok" : S.rt.state === "connecting" ? "warn" : "bad"), style: "margin-left:auto", title: \`Realtime \${S.rt.state}\` }) : null,
    p.id === "logs" && errors ? Badge("danger pill", errors) : null);
  return h("aside", { class: "sidebar", key: "sb", "aria-label": "Sidebar" },
    h("a", { class: "sb-brand", href: "#/" },
      h("span", { class: "logo" }, icon("database")),
      h("span", { class: "sb-brand-text" }, h("b", null, "BusyBase"), h("span", { class: "truncate" }, location.host))),
    h("div", { class: "sb-quick" },
      Btn({ size: "sm", onclick: openCreateTable, title: "Create a table" }, icon("circle-plus"), "New table"),
      Btn({ v: "outline", size: "sm", sq: true, onclick: openImportNew, label: "Import a file as a new table", title: "Import a CSV or JSON file as a new table" }, icon("upload"))),
    h("div", { class: "sb-scroll" },
      h("nav", { class: "sb-group", "aria-label": "Main" }, PAGES.filter(p => p.id !== "settings").map(navItem)),
      h("div", { class: "sb-group" },
        h("div", { class: "sb-label" }, h("span", null, "Tables"), Btn({ v: "ghost", size: "xs", sq: true, onclick: openCreateTable, label: "New table", title: "New table" }, icon("plus"))),
        tables.length > 7 ? h("div", { class: "input-wrap", style: "margin-bottom:.25rem" }, icon("search"),
          h("input", { class: "input sm", placeholder: "Filter tables\u2026", value: S.tableFilter, "aria-label": "Filter tables", oninput: e => { S.tableFilter = e.target.value; render(); } })) : null,
        S.schemaState === "loading" ? [1, 2, 3].map(i => h("div", { class: "sb-item", key: "sk" + i }, h("div", { class: "skeleton", style: \`width:\${40 + i * 15}%\` })))
          : shown.map(t => h("a", { key: "t:" + t, class: "sb-item", href: tableHash(t), title: t, oncontextmenu: e => { if (e.shiftKey) return; e.preventDefault(); openMenu(e, () => tableMenu(grid(t), tableInfo(t)), { point: { x: e.clientX, y: e.clientY } }); }, "aria-current": r.page === "table" && r.table === t ? "page" : null },
            icon("table"), h("span", { class: "truncate" }, t), tableInfo(t) ? h("span", { class: "sb-count" }, compact(tableInfo(t).count)) : null)),
        ft && !shown.length ? h("div", { class: "sb-note" }, "No tables match \u201C", S.tableFilter, "\u201D.") : null,
        S.schemaState === "ok" && !tables.length ? h("div", { class: "sb-note" }, "No tables yet. Create one here, or insert a row through the REST API and it appears automatically.") : null,
        S.schemaState === "locked" ? h("div", { class: "sb-note" }, "Studio API is locked. ", h("a", { href: "#/settings" }, "Add your studio token"), " to list tables, or open one by name with ", MOD, " K.") : null,
        S.schemaState === "error" ? h("div", { class: "sb-note" }, "Couldn't list tables: ", S.schemaError) : null)),
    h("div", { class: "sb-footer" },
      navItem(PAGES.find(p => p.id === "settings")),
      h("a", { class: "sb-item", href: "/docs", target: "_blank", rel: "noopener" }, icon("book"), "Docs", icon("external", "sm muted")),
      NavUser()));
};
const NavUser = () => {
  if (!S.session) return h("button", { type: "button", class: "nav-user", onclick: () => openDialog({ kind: "session", tab: "email" }), title: "Sign in as a user to test hooks and row-level rules" },
    h("span", { class: "avatar plain" }, icon("user")),
    h("span", { class: "who" }, h("b", null, "Not signed in"), h("span", { class: "truncate" }, "Using the anon key")),
    icon("log-in", "muted"));
  const u = S.session.user;
  return h("button", { type: "button", class: "nav-user", "aria-haspopup": "menu", onclick: e => openMenu(e, userMenuItems, { side: "top" }) },
    avatar(u?.email || u?.id, u?.email),
    h("span", { class: "who" }, h("b", { class: "truncate" }, u?.email || "Anonymous"), h("span", { class: "truncate mono", style: "font-size:.6875rem" }, shortId(u?.id))),
    icon("more", "muted"));
};
const StatusBadge = () => {
  const down = S.health === "down";
  const st = down ? ["bad", "Offline", "Can't reach the server"] : S.rt.state === "open" ? ["ok", "Live", "Connected; realtime is streaming"] : S.rt.state === "connecting" ? ["warn", "Connecting", "Connecting to realtime\u2026"] : ["warn", "Realtime off", "Realtime disconnected \u2014 retrying"];
  return h("span", { class: "badge outline hide-sm", title: st[2], style: "height:1.75rem;gap:.4rem;font-weight:500" }, h("span", { class: clsx("dot", st[0], st[0] === "ok" && "pulse") }), st[1]);
};
const Header = () => {
  const r = S.route;
  const page = PAGES.find(p => p.id === r.page);
  return h("header", { class: "header", key: "hdr" },
    Btn({ v: "ghost", size: "sm", sq: true, onclick: toggleSidebar, label: "Toggle sidebar", title: \`Toggle sidebar  \${MOD} B\` }, icon("panel")),
    h("div", { class: "vsep" }),
    h("nav", { class: "crumbs", "aria-label": "Breadcrumb" },
      r.page === "table"
        ? [h("a", { href: "#/", class: "hide-sm" }, "Tables"), icon("chevron-right", "sm hide-sm"), h("b", null, r.table)]
        : h("b", null, page?.label || "Overview")),
    h("div", { class: "header-right" },
      Btn({ v: "outline", size: "sm", class: "search-btn", onclick: openPalette, label: "Search and commands" }, icon("search"), h("span", { class: "lbl" }, "Search\u2026"), h("span", { class: "hide-sm", style: "margin-left:auto" }, Kbd(MOD, "K"))),
      StatusBadge(),
      Btn({ v: "ghost", size: "sm", sq: true, onclick: e => openMenu(e, themeItems, { align: "end" }), label: "Theme", title: "Theme" }, icon(isDark() ? "moon" : "sun")),
      h("a", { class: "btn ghost sm sq hide-sm", href: "https://github.com/AnEntrypoint/busybase", target: "_blank", rel: "noopener", "aria-label": "BusyBase on GitHub", title: "GitHub" }, icon("github"))));
};
const LockedCard = what => Card({ key: "locked", body: Empty({ icon: "lock", title: "Studio API is locked", desc: \`\${what} needs studio access. Set your studio token in Settings, or open the GUI from the server's own machine.\`, actions: [h("a", { class: "btn sm", href: "#/settings" }, icon("settings"), "Open settings")] }) });

const Stat = o => h("div", { class: "card stat-card", key: o.key },
  h("div", { class: "card-header" },
    h("div", { class: "card-desc" }, o.label),
    h("div", { class: "stat-value" }, o.value),
    o.badge ? h("div", { class: "card-action" }, o.badge) : null),
  h("div", { class: "card-footer" },
    h("div", { class: "stat-foot" }, o.title, o.icon ? icon(o.icon) : null),
    h("div", { class: "muted" }, o.desc)));
const loadSample = async () => {
  if (S.sampling) return;
  S.sampling = true; render();
  const r = await api("/studio/api/sample", { method: "POST" });
  S.sampling = false;
  if (r.error) { toast.error("Couldn't add the sample data", r.error.message); render(); return; }
  toast.ok("Sample tables added", { desc: r.data.tables.map(t => \`\${t.name} (\${t.count})\`).join(", ") });
  await loadSchema();
};
const GettingStarted = () => Card({
  key: "start", title: "Set up your first table", desc: "Tables can also create themselves: insert a row under a new name and the columns follow from its values.",
  body: h("div", { class: "start" },
    [["plus", "Create a table", "Name it, pick columns, or begin with todos, posts or embeddings.", openCreateTable],
      ["upload", "Import a file", "Turn a CSV, JSON or NDJSON file into a typed table.", openImportNew],
      ["sparkles", "Load sample data", "Customers, orders and articles with vectors, to try every feature on.", loadSample]]
      .map(([ic, title, desc, run]) => h("button", { type: "button", class: "start-card", key: title, disabled: run === loadSample && S.sampling, onclick: run },
        icon(run === loadSample && S.sampling ? "loader" : ic, run === loadSample && S.sampling ? "spin" : ""), h("b", null, title), h("span", null, desc)))),
});
const trend = (n, label) => Badge("outline", icon(n > 0 ? "trending-up" : "activity"), n > 0 ? \`+\${num(n)}\` : label || "0");
const Overview = () => {
  const tables = S.schema;
  const rows = tables.reduce((a, t) => a + (t.count || 0), 0);
  const largest = tables.reduce((a, t) => !a || t.count > a.count ? t : a, null);
  const users = S.users || [];
  const now = Date.now();
  const week = users.filter(u => { const d = toDate(u.created); return d && now - d < 7 * 864e5; }).length;
  const email = users.filter(u => u.email).length;
  const locked = S.schemaState === "locked";
  const subscribed = RT.subs.size;
  const fresh = S.schemaState === "ok" && !tables.length;
  return h("div", { class: "content", key: "p-overview" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "Overview"), h("p", null, "Tables, users and live activity for ", h("span", { class: "mono" }, location.host), ".")),
      h("div", { class: "row" },
        h("a", { class: "btn outline sm", href: "#/api" }, icon("code"), "API Explorer"),
        Btn({ size: "sm", onclick: openCreateTable }, icon("plus"), "New table"))),
    locked ? Alert("warn", "Studio API is locked", ["Counts and users need the studio token. ", h("a", { href: "#/settings" }, "Add it in Settings"), "."]) : null,
    fresh ? GettingStarted() : null,
    fresh && !users.length ? null : h("div", { class: "cards", key: "stats" },
      Stat({ key: "s1", label: "Tables", value: locked ? "\u2014" : num(tables.length), badge: Badge("outline", icon("columns"), \`\${num(tables.reduce((a, t) => a + t.columns.length, 0))} columns\`), title: largest ? \`Largest is \${largest.name}\` : "No tables yet", icon: largest ? "table" : null, desc: largest ? \`\${plural(largest.count, "row")}\` : "Create one to get started" }),
      Stat({ key: "s2", label: "Total rows", value: locked ? "\u2014" : num(rows), badge: trend(S.rt.events.filter(e => e.type === "INSERT").length, "live"), title: \`Across \${plural(tables.length, "table")}\`, icon: "database", desc: "Counts update as rows change" }),
      Stat({ key: "s3", label: "Users", value: S.usersState === "ok" ? num(users.length) : "\u2014", badge: trend(week, "No new"), title: week ? \`\${plural(week, "new sign-up")} this week\` : "No sign-ups this week", icon: week ? "trending-up" : null, desc: S.usersState === "ok" ? \`\${num(email)} email \xB7 \${num(users.length - email)} anonymous\` : "Studio token needed" }),
      Stat({ key: "s4", label: "Realtime events", value: num(S.rt.total), badge: Badge("outline", h("span", { class: clsx("dot", S.rt.state === "open" ? "ok" : "warn") }), S.rt.state === "open" ? "Live" : "Offline"), title: \`Subscribed to \${plural(subscribed, "table")}\`, icon: "radio", desc: "Since this page was opened" })),
    fresh && !users.length ? null : SignupChart(),
    fresh ? null : h("div", { class: "cards-2", key: "lists" }, RowsCard(), ActivityCard()),
    ConnectCard());
};
const monoSegs = pts => {
  const n = pts.length;
  if (n < 2) return [];
  const dx = [], m = [], t = new Array(n);
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  const segs = [];
  for (let i = 0; i < n - 1; i++) {
    const k = dx[i] / 3;
    segs.push({ a: pts[i], c1: [pts[i][0] + k, pts[i][1] + t[i] * k], c2: [pts[i + 1][0] - k, pts[i + 1][1] - t[i + 1] * k], b: pts[i + 1] });
  }
  return segs;
};
const P = p => \`\${p[0].toFixed(2)},\${p[1].toFixed(2)}\`;
const curve = segs => segs.map(s => \`C\${P(s.c1)} \${P(s.c2)} \${P(s.b)}\`).join("");
const curveBack = segs => segs.slice().reverse().map(s => \`C\${P(s.c2)} \${P(s.c1)} \${P(s.a)}\`).join("");
const daySeries = days => {
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
  const out = Array.from({ length: days }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return { date: d, email: 0, anon: 0 }; });
  for (const u of S.users || []) {
    const d = toDate(u.created);
    if (!d) continue;
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const i = Math.round((day - start) / 864e5);
    if (i >= 0 && i < days) out[i][u.email ? "email" : "anon"]++;
  }
  return out;
};
const SignupChart = () => {
  const days = S.chartRange;
  const data = daySeries(days);
  const W = 1000, H = 250, pad = 6;
  const max = Math.max(1, ...data.map(d => d.email + d.anon));
  const x = i => data.length === 1 ? W / 2 : (i / (data.length - 1)) * W;
  const y = v => H - pad - (v / (max * 1.2)) * (H - pad * 2);
  const lower = monoSegs(data.map((d, i) => [x(i), y(d.email)]));
  const upper = monoSegs(data.map((d, i) => [x(i), y(d.email + d.anon)]));
  const base = \`L\${W},\${H} L0,\${H} Z\`;
  const total = data.reduce((a, d) => a + d.email + d.anon, 0);
  const hov = S.chartHover != null && S.chartHover < data.length ? S.chartHover : null;
  const ticks = data.length <= 8 ? data.map((_, i) => i) : Array.from({ length: 7 }, (_, k) => Math.round(k * (data.length - 1) / 6));
  const fmtDay = d => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const ranges = [{ id: 90, label: "Last 3 months" }, { id: 30, label: "Last 30 days" }, { id: 7, label: "Last 7 days" }];
  const setRange = v => { S.chartRange = +v; LS.set("chartRange", S.chartRange); S.chartHover = null; render(); };
  const locked = S.usersState === "locked";
  return Card({
    key: "chart",
    title: "Sign-ups",
    desc: [h("span", { class: "hide-sm" }, \`\${num(total)} in the \${ranges.find(r => r.id === days)?.label.toLowerCase() || "period"}\`), h("span", { class: "mobile-only" }, \`\${num(total)} in \${days} days\`)],
    action: [h("span", { class: "hide-sm" }, Toggle(ranges, days, setRange, { size: "sm", label: "Range" })), h("span", { class: "mobile-only" }, Select(days, ranges.map(r => ({ value: r.id, label: r.label })), setRange, { size: "sm", label: "Range" }))],
    body: [
      h("div", { class: "legend", key: "lg" }, h("span", null, h("i", { class: "chart-tip-sw", style: "width:.625rem;height:.625rem;border-radius:2px;background:var(--primary);display:inline-block" }), "Email"), h("span", null, h("i", { style: "width:.625rem;height:.625rem;border-radius:2px;background:color-mix(in srgb,var(--primary) 45%,transparent);display:inline-block" }), "Anonymous")),
      h("div", { class: "chart", key: "ch", onmousemove: e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left) / r.width) * (data.length - 1)); if (i !== S.chartHover) { S.chartHover = Math.max(0, Math.min(data.length - 1, i)); render(); } }, onmouseleave: () => { S.chartHover = null; render(); } },
        h("svg", { viewBox: \`0 0 \${W} \${H}\`, preserveAspectRatio: "none", role: "img", "aria-label": \`Sign-ups per day, \${num(total)} total\` },
          h("defs", null,
            h("linearGradient", { id: "gEmail", x1: "0", y1: "0", x2: "0", y2: "1" }, h("stop", { offset: "5%", style: "stop-color:var(--primary);stop-opacity:.85" }), h("stop", { offset: "95%", style: "stop-color:var(--primary);stop-opacity:.08" })),
            h("linearGradient", { id: "gAnon", x1: "0", y1: "0", x2: "0", y2: "1" }, h("stop", { offset: "5%", style: "stop-color:var(--primary);stop-opacity:.4" }), h("stop", { offset: "95%", style: "stop-color:var(--primary);stop-opacity:.04" }))),
          [0.25, 0.5, 0.75].map(f => h("line", { key: "g" + f, x1: 0, x2: W, y1: H * f, y2: H * f, style: "stroke:var(--border)", "stroke-dasharray": "4 4", "vector-effect": "non-scaling-stroke" })),
          lower.length ? h("path", { d: \`M\${P(lower[0].a)}\${curve(upper)}L\${P(lower[lower.length - 1].b)}\${curveBack(lower)}Z\`, style: "fill:url(#gAnon)" }) : null,
          lower.length ? h("path", { d: \`M\${P(lower[0].a)}\${curve(lower)}\${base}\`, style: "fill:url(#gEmail)" }) : null,
          upper.length ? h("path", { d: \`M\${P(upper[0].a)}\${curve(upper)}\`, style: "fill:none;stroke:color-mix(in srgb,var(--primary) 55%,transparent);stroke-width:1.5", "vector-effect": "non-scaling-stroke" }) : null,
          lower.length ? h("path", { d: \`M\${P(lower[0].a)}\${curve(lower)}\`, style: "fill:none;stroke:var(--primary);stroke-width:1.5", "vector-effect": "non-scaling-stroke" }) : null,
          hov != null ? h("line", { x1: x(hov), x2: x(hov), y1: 0, y2: H, style: "stroke:var(--muted-foreground)", "stroke-dasharray": "3 3", "vector-effect": "non-scaling-stroke" }) : null),
        hov != null ? h("div", { class: "chart-tip", style: \`left:clamp(0px, calc(\${(x(hov) / W) * 100}% - 4.5rem), calc(100% - 9rem))\` },
          h("b", null, data[hov].date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })),
          h("div", { class: "r" }, h("span", { class: "sw", style: "background:var(--primary)" }), "Email", h("b", null, data[hov].email)),
          h("div", { class: "r" }, h("span", { class: "sw", style: "background:color-mix(in srgb,var(--primary) 45%,transparent)" }), "Anonymous", h("b", null, data[hov].anon))) : null,
        !total ? h("div", { class: "chart-empty" }, locked ? "Studio token required to read users" : S.usersState === "ok" ? "No sign-ups in this period" : "Loading\u2026") : null),
      h("div", { class: "chart-x", key: "x" }, ticks.map(i => h("span", { key: "x" + i }, fmtDay(data[i].date))))],
  });
};
const RowsCard = () => {
  const list = S.schema.slice().sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...list.map(t => t.count));
  return Card({
    key: "rows", title: "Rows by table", desc: S.schemaState === "ok" ? \`\${plural(list.length, "table")}, largest first\` : "Waiting for the studio API",
    action: list.length > 6 ? Btn({ v: "ghost", size: "sm", onclick: openPalette }, "All tables", icon("arrow-right")) : null,
    body: S.schemaState === "locked" ? h("p", { class: "muted" }, "Locked \u2014 add your studio token in Settings.")
      : !list.length ? Empty({ icon: "table", title: "No tables yet", desc: "Create a table, or POST a row to /rest/v1/<name> and it is created for you.", actions: [Btn({ size: "sm", onclick: openCreateTable }, icon("plus"), "New table")] })
      : h("div", { class: "bars" }, list.slice(0, 6).map(t => h("button", { type: "button", class: "bar-row", key: t.name, onclick: () => go(tableHash(t.name)) },
        h("span", { class: "row" }, icon("table", "sm muted"), h("span", { class: "truncate" }, t.name)),
        h("span", { class: "n" }, num(t.count)),
        h("span", { class: "bar" }, h("i", { style: \`width:\${Math.max(t.count ? 2 : 0, (t.count / max) * 100)}%\` }))))),
  });
};
const ActivityCard = () => {
  const evs = S.rt.events.slice(0, 7);
  return Card({
    key: "act", title: "Live activity", desc: "Changes streamed over realtime",
    action: h("a", { class: "btn ghost sm", href: "#/realtime" }, "Inspector", icon("arrow-right")),
    body: !evs.length ? Empty({ icon: "radio", title: "Waiting for changes", desc: "Insert, update or delete a row anywhere and it shows up here instantly." })
      : h("div", { class: "feed" }, evs.map(ev => h("div", { class: "feed-item", key: "f" + ev.id },
        evBadge(ev.type), h("a", { href: tableHash(ev.table), class: "mono truncate", style: "font-size:.8125rem" }, ev.table),
        h("span", { class: "mono muted truncate" }, shortId(ev.new?.id ?? ev.old?.id ?? "")),
        h("span", { class: "t", title: ev.at.toLocaleString() }, ago(ev.at))))),
  });
};
const ConnectCard = () => {
  const t = S.schema[0]?.name || "todos";
  const snippets = {
    sdk: \`import BB from "busybase";\\n\\nconst bb = BB(\${JSON.stringify(ORIGIN)}, "local");\\n\\nconst { data, error } = await bb.from(\${JSON.stringify(t)}).select("*").limit(10);\\n\\nbb.channel("changes")\\n  .on("postgres_changes", { event: "*", table: \${JSON.stringify(t)} }, payload => console.log(payload))\\n  .subscribe();\`,
    supabase: \`import { createClient } from "@supabase/supabase-js";\\n\\nconst supabase = createClient(\${JSON.stringify(ORIGIN)}, "local");\\n\\nconst { data, error } = await supabase.from(\${JSON.stringify(t)}).select("*").limit(10);\`,
    curl: \`curl \${shq(\`\${ORIGIN}/rest/v1/\${t}?limit=10\`)} \\\\\\n  -H 'apikey: local'\\n\\ncurl -X POST \${shq(\`\${ORIGIN}/rest/v1/\${t}\`)} \\\\\\n  -H 'apikey: local' -H 'Content-Type: application/json' \\\\\\n  -d '{"title":"Hello"}'\`,
    embedded: \`import { createEmbedded } from "busybase/embedded";\\n\\nconst db = await createEmbedded({ dir: "./data" });\\n\\nconst { data } = await db.from(\${JSON.stringify(t)}).select("*");\`,
  };
  return Card({
    key: "connect", title: "Connect", desc: "Same API, four ways in. The anon key is any string.",
    action: h("span", { class: "hide-sm" }, Tabs([{ id: "sdk", label: "BusyBase SDK" }, { id: "supabase", label: "supabase-js" }, { id: "curl", label: "cURL" }, { id: "embedded", label: "Embedded" }], S.overviewTab, v => { S.overviewTab = v; render(); }, "Client")),
    body: [h("div", { class: "mobile-only", style: "margin-bottom:.75rem", key: "sel" }, Select(S.overviewTab, [{ value: "sdk", label: "BusyBase SDK" }, { value: "supabase", label: "supabase-js" }, { value: "curl", label: "cURL" }, { value: "embedded", label: "Embedded" }], v => { S.overviewTab = v; render(); })), Code(snippets[S.overviewTab], { key: "code" })],
  });
};

const TablePage = () => {
  const g = grid(S.route.table);
  const cols = columnsOf(g.name);
  const info = tableInfo(g.name);
  return h("div", {
    class: "content fill", key: "p-table:" + g.name,
    ondragover: e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); },
    ondrop: e => { const f = e.dataTransfer?.files?.[0]; if (f) { e.preventDefault(); openImport(g, f); } },
  },
    h("div", { class: "toolbar", key: "head" },
      h("div", { class: "row", style: "gap:.75rem" },
        h("h1", { class: "section-title truncate", style: "font-size:1.25rem" }, g.name),
        g.total != null ? Badge("muted", plural(g.total, "row")) : null,
        missingTable(g) ? Badge("warning", "not created yet") : null),
      h("div", { class: "row" },
        Tabs([{ id: "rows", label: "Rows", icon: "table" }, { id: "columns", label: "Columns", icon: "columns", count: cols.length }, { id: "code", label: "API", icon: "code" }], g.tab, t => { g.tab = t; syncHash(g); render(); }, "Table view"),
        Btn({ v: "ghost", size: "sm", sq: true, label: "Table actions", title: "Table actions", onclick: e => openMenu(e, () => tableMenu(g, info), { align: "end" }) }, icon("dots")))),
    g.tab === "rows" ? RowsView(g, cols) : g.tab === "columns" ? ColumnsView(g, cols) : CodeView(g));
};
const saveViews = g => LS.set("views." + g.name, g.views);
const viewsMenu = g => () => {
  const q = queryOf(g); q.delete("page"); q.delete("tab");
  const now = q.toString(), active = g.views.find(v => v.q === now);
  return [
    { heading: true, label: "Saved views" },
    ...g.views.map(v => ({ label: v.name, checked: v === active, keep: false, run: () => { location.hash = tableHash(g.name) + (v.q ? "?" + v.q : ""); } })),
    { sep: true },
    active ? { label: \`Delete \u201C\${active.name}\u201D\`, icon: "trash", danger: true, run: () => { const old = g.views; g.views = g.views.filter(v => v !== active); saveViews(g); toast.ok(\`View \u201C\${active.name}\u201D deleted\`, { action: { label: "Undo", run: () => { g.views = old; saveViews(g); render(); } } }); } }
      : { label: "Save current view\u2026", icon: "plus", disabled: !now, run: () => openDialog({ kind: "prompt", title: "Save this view", desc: "Keeps the current search, filters, sort and page size under a name, in this browser.", label: "Name", value: "", confirm: "Save view", validate: v => g.views.some(x => x.name === v) ? "A view with this name exists." : null, run: v => { g.views = [...g.views, { name: v, q: now }]; saveViews(g); toast.ok(\`View \u201C\${v}\u201D saved\`); } }) },
    !now && !active ? { heading: true, label: "Filter, search or sort first, then save" } : null,
  ];
};
const forgetGrid = (name, to) => {
  for (const k of ["hidden.", "widths.", "order.", "views."]) { const v = LS.get(k + name, null); if (to && v !== null) LS.set(k + to, v); LS.del(k + name); }
  delete S.grids[name];
  S.extraTables = S.extraTables.filter(t => t !== name); LS.set("tables", S.extraTables);
  S.recent = S.recent.filter(t => t !== name); LS.set("recent", S.recent);
};
const renameTable = name => openDialog({
  kind: "prompt", mustChange: true, mono: true, title: \`Rename \${name}\`, desc: "Apps that use the old name stop finding the table. Asking for the old name returns no rows, not an error.", label: "New name", value: name, confirm: "Rename", validate: tableNameError,
  run: async v => {
    const r = await api(\`/studio/api/tables/\${enc(name)}\`, { method: "PATCH", body: { name: v } });
    if (r.error) return r.error.message;
    forgetGrid(name, v);
    await loadSchema();
    toast.ok(\`\${name} is now \${v}\`);
    if (S.route.page === "table" && S.route.table === name) go(tableHash(v));
  },
});
const duplicateTable = name => openDialog({
  kind: "prompt", mono: true, title: \`Duplicate \${name}\`, label: "Name of the copy", value: \`\${name}_copy\`, confirm: "Duplicate", validate: tableNameError, check: { label: "Copy the rows too", value: true },
  run: async (v, rows) => {
    const r = await api(\`/studio/api/tables/\${enc(name)}/duplicate\`, { method: "POST", body: { name: v, rows } });
    if (r.error) return r.error.message;
    await loadSchema();
    toast.ok(\`\${v} created\`, { desc: plural(r.data.count, "row") });
    go(tableHash(v));
  },
});
const emptyTable = (name, info) => openDialog({
  kind: "confirm", danger: true, typed: name, title: \`Delete every row in \${name}?\`, desc: \`The table and its columns stay; all \${plural(info?.count ?? 0, "row")} go. It can't be undone, and hooks and realtime don't see it.\`, confirm: "Delete all rows",
  run: async () => {
    const r = await api(\`/studio/api/tables/\${enc(name)}/truncate\`, { method: "POST" });
    if (r.error) throw new Error(r.error.message);
    toast.ok(\`Deleted \${plural(r.data.deleted, "row")} from \${name}\`);
    if (S.grids[name]) { S.grids[name].selected.clear(); loadGrid(S.grids[name], { silent: true }); }
    loadSchema();
  },
});
const dropColState = (g, name) => {
  g.filters = g.filters.filter(f => f.col !== name);
  g.order = g.order.filter(o => o.col !== name);
  g.hidden.delete(name); LS.set("hidden." + g.name, [...g.hidden]);
  g.focus = null;
};
const renameColumn = (g, c) => openDialog({
  kind: "prompt", mustChange: true, mono: true, title: \`Rename column \${c.name}\`, desc: "Code that writes the old name afterwards creates a new column with that name.", label: "New name", value: c.name, confirm: "Rename",
  validate: v => !isIdent(v) ? "Use letters, digits and underscores; start with a letter or underscore." : columnsOf(g.name).some(x => x.name !== c.name && x.name.toLowerCase() === v.toLowerCase()) ? "A column with this name exists." : null,
  run: async v => {
    const r = await api(\`/studio/api/tables/\${enc(g.name)}/columns/\${enc(c.name)}\`, { method: "PATCH", body: { name: v } });
    if (r.error) return r.error.message;
    dropColState(g, c.name);
    g.colOrder = g.colOrder.map(n => n === c.name ? v : n); LS.set("order." + g.name, g.colOrder);
    g.rows = [];
    toast.ok(\`\${c.name} is now \${v}\`);
    await Promise.all([loadSchema(), refreshGrid(g)]);
  },
});
const deleteColumn = (g, c) => openDialog({
  kind: "confirm", danger: true, title: \`Delete column \${c.name}?\`, desc: \`Its value is removed from all \${plural(g.total ?? tableInfo(g.name)?.count ?? 0, "row")} of \${g.name}. It can't be undone.\`, confirm: "Delete column",
  run: async () => {
    const r = await api(\`/studio/api/tables/\${enc(g.name)}/columns/\${enc(c.name)}\`, { method: "DELETE" });
    if (r.error) throw new Error(r.error.message);
    dropColState(g, c.name);
    g.rows = [];
    toast.ok(\`Column \${c.name} deleted\`);
    await Promise.all([loadSchema(), refreshGrid(g)]);
  },
});
const setIndexed = async (g, c, indexed) => {
  const r = await api(\`/studio/api/tables/\${enc(g.name)}/columns/\${enc(c.name)}\`, { method: "PATCH", body: { indexed } });
  if (r.error) toast.error(indexed ? "Couldn't add the index" : "Couldn't remove the index", r.error.message);
  else toast.ok(indexed ? \`\${c.name} is indexed\` : \`Index on \${c.name} removed\`);
  await loadSchema();
};
const openInSql = g => { S.sql.text = gridSql(g); LS.set("sqlText", S.sql.text); S.sql.res = null; S.sql.error = null; go("#/sql"); };
const tableMenu = (g, info) => [
  { label: "Refresh", icon: "refresh", kbd: "R", run: () => loadGrid(g) },
  { label: "Add row", icon: "plus", kbd: "N", run: () => openInsertSheet(g) },
  { label: "Add column\u2026", icon: "columns", disabled: !studioOk(), run: () => openDialog({ kind: "addColumn", table: g.name, name: "", type: "TEXT" }) },
  { label: "Import CSV or JSON\u2026", icon: "upload", run: () => openImport(g) },
  { label: "Export all as CSV", icon: "download", run: () => exportRows(g, "all", "csv") },
  { label: "Open in SQL Editor", icon: "terminal", disabled: !studioOk(), run: () => openInSql(g) },
  { sep: true },
  { label: "Copy table name", icon: "copy", run: () => copy(g.name) },
  { label: "Copy REST URL", icon: "copy", run: () => copy(\`\${ORIGIN}/rest/v1/\${g.name}\`) },
  { sep: true },
  { label: "Rename\u2026", icon: "pencil", disabled: !studioOk() || !info, run: () => renameTable(g.name) },
  { label: "Duplicate\u2026", icon: "layers", disabled: !studioOk() || !info, run: () => duplicateTable(g.name) },
  { label: "Delete all rows\u2026", icon: "trash", danger: true, disabled: !studioOk() || !info?.count, run: () => emptyTable(g.name, info) },
  { label: "Delete table\u2026", icon: "trash", danger: true, disabled: !studioOk() || !info, run: () => openDialog({ kind: "confirm", danger: true, typed: g.name, title: \`Delete table \${g.name}?\`, desc: \`This drops the table and all \${plural(info?.count ?? 0, "row")} in it. It can't be undone.\`, confirm: "Delete table", run: () => dropTable(g.name) }) },
];
const dropTable = async name => {
  const r = await api(\`/studio/api/tables/\${enc(name)}\`, { method: "DELETE" });
  if (r.error) { toast.error("Couldn't delete table", r.error.message); return; }
  forgetGrid(name);
  toast.ok(\`Table \${name} deleted\`);
  await loadSchema();
  if (S.route.page === "table" && S.route.table === name) go("#/");
};
const columnMenu = (g, cols) => () => [
  { heading: true, label: "Toggle columns" },
  ...columnsOf(g.name).map(c => ({ label: c.name, checked: !g.hidden.has(c.name), run: () => { g.hidden.has(c.name) ? g.hidden.delete(c.name) : g.hidden.add(c.name); LS.set("hidden." + g.name, [...g.hidden]); } })),
  { sep: true },
  { label: "Show all columns", icon: "eye", disabled: !g.hidden.size, run: () => { g.hidden.clear(); LS.set("hidden." + g.name, []); } },
  { label: "Reset order and widths", icon: "undo", disabled: !Object.keys(g.widths).length && !g.colOrder.length, run: () => { g.widths = {}; g.colOrder = []; LS.del("widths." + g.name); LS.del("order." + g.name); } },
];
const exportMenu = g => () => [
  { heading: true, label: g.selected.size ? \`\${num(g.selected.size)} selected\` : "Current page" },
  ...(g.selected.size ? [{ label: "Selected rows as CSV", icon: "file", run: () => exportRows(g, "selected", "csv") }, { label: "Selected rows as JSON", icon: "braces", run: () => exportRows(g, "selected", "json") }] : [{ label: "This page as CSV", icon: "file", run: () => exportRows(g, "page", "csv") }, { label: "This page as JSON", icon: "braces", run: () => exportRows(g, "page", "json") }]),
  { sep: true },
  { heading: true, label: \`All \${g.total != null ? num(g.total) + " " : ""}matching rows\` },
  { label: "All as CSV", icon: "file", run: () => exportRows(g, "all", "csv") },
  { label: "All as JSON", icon: "braces", run: () => exportRows(g, "all", "json") },
];
const headMenu = (g, c) => () => {
  const o = g.order.find(x => x.col === c.name);
  return [
    { heading: true, label: \`\${c.name} \xB7 \${TYPE_LABEL[c.type]}\` },
    { label: "Sort ascending", icon: "arrow-up", checked: o?.dir === "asc" ? true : undefined, run: () => setSort(g, c.name, "asc") },
    { label: "Sort descending", icon: "arrow-down", checked: o?.dir === "desc" ? true : undefined, run: () => setSort(g, c.name, "desc") },
    o ? { label: "Clear sort", icon: "x", run: () => setSort(g, c.name, null) } : null,
    { sep: true },
    { label: "Filter by this column\u2026", icon: "filter", run: () => openFilters(null, g, c.name) },
    { label: "Hide column", icon: "eye-off", run: () => setHidden(g, c.name, true) },
    { label: "Move left", icon: "arrow-left", disabled: visibleCols(g)[0]?.name === c.name, run: () => moveCol(g, c.name, -1) },
    { label: "Move right", icon: "arrow-right", disabled: visibleCols(g).at(-1)?.name === c.name, run: () => moveCol(g, c.name, 1) },
    { label: "Fit width to content", icon: "arrow-up-down", run: () => { g.widths[c.name] = fitWidth(g, c, 640); LS.set("widths." + g.name, g.widths); } },
    { label: "Copy column name", icon: "copy", run: () => copy(c.name) },
    ...(studioOk() && tableInfo(g.name) && c.name !== "id" && c.name !== "_distance" ? [{ sep: true },
      { label: "Rename column\u2026", icon: "pencil", run: () => renameColumn(g, c) },
      { label: "Delete column\u2026", icon: "trash", danger: true, run: () => deleteColumn(g, c) }] : []),
  ];
};
const rowMenu = (g, row) => () => [
  { label: "Open", icon: "panel-right", kbd: "\u21E7\u21B5", run: () => openRowSheet(g, row) },
  { label: "Duplicate", icon: "copy", run: () => duplicateRow(g, row) },
  { label: "Copy as JSON", icon: "braces", run: () => copy(pretty(row), "Row copied as JSON") },
  row.id != null ? { label: "Copy id", icon: "hash", run: () => copy(String(row.id), "Id copied") } : null,
  { sep: true },
  { label: "Delete row", icon: "trash", danger: true, kbd: \`\${MOD} Del\`, disabled: row.id == null, run: () => confirmDelete(g, [row]) },
];
const cellMenu = (g, row, c) => () => {
  const v = row[c.name], editable = row.id != null && c.name !== "id" && c.name !== "_distance", rel = v != null && relatedTable(c.name);
  const short = v == null ? "NULL" : cellText(v).length > 24 ? cellText(v).slice(0, 24) + "\u2026" : cellText(v);
  const filterable = c.type !== "JSON" && c.name !== "_distance" && v !== "";
  return [
    { label: "Copy value", icon: "copy", kbd: \`\${MOD} C\`, run: () => copy(cellText(v), \`Copied \${c.name}\`) },
    editable ? { label: c.type === "BOOLEAN" ? "Toggle" : "Edit", icon: "pencil", kbd: "\u21B5", run: () => startEdit(g, row, c) } : null,
    editable && v != null ? { label: "Set to NULL", icon: "x", kbd: "Del", run: () => setNull(g, row, c) } : null,
    filterable ? { sep: true } : null,
    filterable ? { label: \`Show only \${short}\`, icon: "filter", run: () => addFilter(g, v == null ? { col: c.name, op: "is", val: "null" } : { col: c.name, op: "eq", val: String(v) }) } : null,
    filterable && v != null ? { label: \`Hide \${short}\`, icon: "eye-off", run: () => addFilter(g, { col: c.name, op: "neq", val: String(v) }) } : null,
    rel ? { label: \`Open in \${rel}\`, icon: "arrow-right", run: () => go(filteredHash(rel, "id", v)) } : null,
    isVector(row.vector) ? { label: "Find similar rows", icon: "sparkles", run: () => findSimilar(g, row) } : null,
    { sep: true },
    ...rowMenu(g, row)(),
  ];
};
const LiveToggle = g => Btn({
  v: "outline", size: "sm", pressed: g.live,
  title: g.live ? "Live: rows refresh as they change. Click to pause." : "Paused: changes are counted but not applied. Click to go live.",
  onclick: () => { g.live = !g.live; S.liveDefault = g.live; LS.set("live", g.live); if (g.live && g.pending) loadGrid(g, { silent: true }); render(); },
}, h("span", { class: clsx("dot", g.live && S.rt.state === "open" ? "ok pulse" : g.live ? "warn" : "") }), h("span", { class: "hide-sm" }, g.live ? "Live" : "Paused"));
const RowsView = (g, cols) => {
  const vis = visibleCols(g);
  const filters = activeFilters(g);
  const sc = searchCols(g);
  return [
    h("div", { class: "toolbar", key: "tb" },
      h("div", { class: "row" },
        h("div", { class: "input-wrap grid-search" }, icon("search"),
          h("input", { class: "input sm has-end", "data-search": "", type: "search", placeholder: sc.length ? \`Search \${sc.length === 1 ? sc[0] : "text columns"}\u2026\` : "No text columns", disabled: !sc.length && !g.q, value: g.q, "aria-label": "Search rows",
            oninput: e => { g.q = e.target.value; searchNow(g); render(); },
            onkeydown: e => { if (e.key === "Escape" && g.q) { e.stopPropagation(); g.q = ""; g.page = 0; refreshGrid(g); } else if (e.key === "Enter") { g.page = 0; refreshGrid(g); } } }),
          g.q ? h("button", { type: "button", class: "btn ghost xs sq input-end", "aria-label": "Clear search", onclick: () => { g.q = ""; g.page = 0; refreshGrid(g); } }, icon("x")) : h("span", { class: "input-end hide-sm" }, Kbd("/"))),
        Btn({ v: "outline", size: "sm", attrs: { "data-filter-btn": "" }, onclick: e => openFilters(e, g), expanded: S.popover?.kind === "filters", title: "Filter  F" }, icon("filter"), "Filter", filters.length ? Badge("secondary pill", filters.length) : null),
        Btn({ v: "outline", size: "sm", onclick: e => openMenu(e, columnMenu(g, cols)), title: "Show or hide columns" }, icon("columns"), h("span", { class: "hide-sm" }, "Columns"), g.hidden.size ? Badge("secondary pill", \`\${vis.length}/\${cols.length}\`) : null, icon("chevron-down", "sm muted hide-sm")),
        Btn({ v: "outline", size: "sm", onclick: e => openMenu(e, viewsMenu(g)), title: "Saved filters and sorts" }, icon("bookmark"), h("span", { class: "hide-sm" }, "Views"), g.views.length ? Badge("secondary pill", g.views.length) : null)),
      h("div", { class: "row" },
        LiveToggle(g),
        Btn({ v: "outline", size: "sm", sq: true, class: "hide-sm", label: "Refresh", title: "Refresh  R", onclick: () => loadGrid(g) }, icon("refresh", g.loading && g.loaded ? "spin" : "")),
        Btn({ v: "outline", size: "sm", class: "hide-sm", onclick: e => openMenu(e, exportMenu(g), { align: "end" }), title: "Export rows" }, icon("download"), h("span", { class: "hide-md" }, "Export")),
        Btn({ v: "outline", size: "sm", class: "hide-sm", onclick: () => openImport(g), title: "Import CSV or JSON (or drop a file here)" }, icon("upload"), h("span", { class: "hide-md" }, "Import")),
        Btn({ size: "sm", onclick: () => openInsertSheet(g), title: "Add row  N" }, icon("plus"), "Add row"))),
    g.selected.size ? h("div", { class: "selbar", key: "selbar" },
      h("b", { style: "font-weight:500" }, \`\${num(g.selected.size)} selected\`),
      h("span", { class: "muted hide-sm", style: "font-size:.8125rem" }, "Shift-click to select a range"),
      h("div", { class: "grow" }),
      Btn({ v: "outline", size: "xs", onclick: e => openMenu(e, exportMenu(g), { align: "end" }) }, icon("download"), "Export"),
      Btn({ v: "destructive", size: "xs", onclick: () => confirmDelete(g, selectedRows(g)) }, icon("trash"), "Delete"),
      Btn({ v: "ghost", size: "xs", sq: true, label: "Clear selection", onclick: () => { g.selected.clear(); render(); } }, icon("x")))
      : (filters.length || g.order.length || g.vec) ? h("div", { class: "chips", key: "chips" },
        g.vec ? h("span", { class: "chip solid", key: "vec" }, icon("sparkles", "sm"), \`Most similar to \${g.vec.label}\`, h("button", { type: "button", "aria-label": "Stop showing similar rows", onclick: () => { g.vec = null; loadGrid(g); } }, icon("x", "sm"))) : null,
        filters.map((f, i) => h("span", { class: "chip", key: "f" + i },
          h("button", { type: "button", style: "all:unset;cursor:pointer", onclick: e => openFilters(e, g) }, h("b", { class: "mono" }, f.col), " ", h("span", { class: "op" }, opInfo(f.op).sym), " ", f.op === "is" ? f.val || "null" : h("span", { class: "mono" }, f.val)),
          h("button", { type: "button", "aria-label": "Remove filter", onclick: () => { g.filters = g.filters.filter(x => x !== f); g.page = 0; refreshGrid(g); } }, icon("x", "sm")))),
        g.order.map((o, i) => h("span", { class: "chip solid", key: "o" + i },
          icon(o.dir === "asc" ? "arrow-up" : "arrow-down", "sm"), h("span", { class: "mono" }, o.col),
          h("button", { type: "button", "aria-label": "Remove sort", onclick: () => { g.order = g.order.filter(x => x !== o); refreshGrid(g); } }, icon("x", "sm")))),
        Btn({ v: "ghost", size: "xs", onclick: () => { g.filters = []; g.order = []; g.q = ""; g.vec = null; g.page = 0; refreshGrid(g); } }, "Reset view")) : null,
    h("div", { key: "gridbox", style: "position:relative;flex:1;min-height:0;display:flex;flex-direction:column" },
      g.pending && !g.live ? h("div", { class: "live-pill", key: "pill" }, Btn({ size: "sm", onclick: () => loadGrid(g), class: "pill-btn" }, icon("refresh"), \`\${plural(g.pending, "new change")} \xB7 Refresh\`)) : null,
      Grid(g, vis, cols)),
    Pager(g),
  ];
};
const Grid = (g, cols, allCols) => {
  const widths = cols.map(c => widthOf(g, c));
  const total = 44 + 48 + widths.reduce((a, b) => a + b, 0);
  const pageIds = g.rows.map(rid).filter(x => x != null);
  const selOnPage = pageIds.filter(x => g.selected.has(x)).length;
  const first = g.loading && !g.loaded;
  const empty = !first && !g.error && !g.rows.length;
  const filtered = activeFilters(g).length || g.q.trim();
  return h("div", { class: "table-wrap fill", key: "grid", tabindex: "0", role: "grid", "aria-label": \`\${g.name} rows\`, "aria-busy": g.loading ? "true" : "false", "aria-rowcount": g.total ?? -1, ref: el => { g.el = el; }, onkeydown: e => gridKey(e, g), style: g.loading && g.loaded ? "opacity:.65;transition:opacity .2s" : null },
    h("table", { class: "tbl fixed", key: "t", style: \`width:\${total}px\` },
      h("colgroup", null, h("col", { style: "width:44px" }), widths.map((w, i) => h("col", { key: cols[i].name, style: \`width:\${w}px\` })), h("col", { style: "width:48px" })),
      h("thead", null, h("tr", null,
        h("th", { class: "w-check sticky-l" }, h("input", { type: "checkbox", class: "checkbox", "aria-label": "Select all rows on this page", checked: pageIds.length > 0 && selOnPage === pageIds.length, indeterminate: selOnPage > 0 && selOnPage < pageIds.length, disabled: !pageIds.length, onclick: e => selectPage(g, e.target.checked) })),
        cols.map(c => HeadCell(g, c)),
        h("th", { class: "w-act sticky-r" }, h("span", { class: "sr-only" }, "Actions")))),
      h("tbody", null,
        first ? Array.from({ length: 10 }, (_, i) => h("tr", { key: "sk" + i },
          h("td", { class: "w-check sticky-l" }, h("div", { class: "skeleton", style: "width:1rem;height:1rem" })),
          cols.map((c, ci) => h("td", { key: c.name }, h("div", { class: "skeleton", style: \`width:\${35 + ((i * 37 + ci * 23) % 55)}%\` }))),
          h("td", { class: "w-act sticky-r" })))
          : g.rows.map((row, ri) => Row(g, row, ri, cols)))),
    g.error ? h("div", { style: "padding:1rem", key: "err" }, Alert("error", "Couldn't load rows", g.error, Btn({ v: "outline", size: "sm", onclick: () => loadGrid(g) }, icon("refresh"), "Retry"))) : null,
    empty ? (filtered
      ? Empty({ key: "e1", icon: "filter", title: "No rows match", desc: "Nothing matches the current search and filters.", actions: [Btn({ v: "outline", size: "sm", onclick: () => { g.filters = []; g.q = ""; g.page = 0; refreshGrid(g); } }, "Clear filters")] })
      : Empty({ key: "e2", icon: "table", title: missingTable(g) ? "This table doesn't exist yet" : "No rows yet", desc: missingTable(g) ? "It is created, with columns typed from your values, when you insert the first row." : "Add a row, import a CSV or JSON file, or drop one anywhere on this page.", actions: [Btn({ size: "sm", onclick: () => openInsertSheet(g) }, icon("plus"), "Add row"), Btn({ v: "outline", size: "sm", onclick: () => openImport(g) }, icon("upload"), "Import")] })) : null);
};
const HeadCell = (g, c) => {
  const oi = g.order.findIndex(o => o.col === c.name);
  const o = g.order[oi];
  return h("th", { key: c.name, class: g.dropOn === c.name && g.dragCol !== c.name ? "drop-on" : null, "aria-sort": o ? (o.dir === "asc" ? "ascending" : "descending") : "none", title: \`\${c.name} \xB7 \${TYPE_LABEL[c.type]}: click to sort, Shift-click to add, drag to move\`,
    oncontextmenu: e => { if (e.shiftKey) return; e.preventDefault(); openMenu(e, headMenu(g, c), { point: { x: e.clientX, y: e.clientY } }); },
    ondragover: e => { if (!g.dragCol) return; e.preventDefault(); if (g.dropOn !== c.name) { g.dropOn = c.name; render(); } },
    ondrop: e => { if (!g.dragCol) return; e.preventDefault(); e.stopPropagation(); if (g.dragCol !== c.name) placeCol(g, g.dragCol, c.name); g.dragCol = g.dropOn = null; render(); } },
    h("div", { class: "th-inner" },
      h("button", { type: "button", class: "th-btn", draggable: "true", ondragstart: e => { g.dragCol = c.name; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.name); }, ondragend: () => { g.dragCol = g.dropOn = null; render(); }, onclick: e => toggleSort(g, c.name, e.shiftKey) },
        icon(TYPE_ICON[c.type], "sm"), h("span", { class: "truncate" }, c.name),
        o ? icon(o.dir === "asc" ? "arrow-up" : "arrow-down", "sm sort") : null,
        o && g.order.length > 1 ? h("span", { class: "ord" }, oi + 1) : null),
      h("button", { type: "button", class: "btn ghost xs sq th-menu", "aria-label": \`\${c.name} column options\`, onclick: e => openMenu(e, headMenu(g, c), { align: "end" }) }, icon("chevron-down"))),
    h("div", { class: "resizer", title: "Drag to resize, double-click to fit", onpointerdown: e => startResize(e, g, c), ondblclick: () => { g.widths[c.name] = fitWidth(g, c, 640); LS.set("widths." + g.name, g.widths); render(); } }));
};
const startResize = (e, g, c) => {
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget, startX = e.clientX, start = widthOf(g, c);
  el.classList.add("active");
  el.setPointerCapture?.(e.pointerId);
  const move = ev => { g.widths[c.name] = Math.max(72, Math.round(start + ev.clientX - startX)); render(); };
  const up = () => { el.classList.remove("active"); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); LS.set("widths." + g.name, g.widths); };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
};
const Row = (g, row, ri, cols) => {
  const k = rid(row);
  const sel = k != null && g.selected.has(k);
  return h("tr", { key: k != null ? "r:" + k : "i" + ri, class: k != null && g.flash.has(k) ? "row-flash" : null, "data-selected": sel ? "" : null, "aria-selected": String(sel) },
    h("td", { class: "w-check sticky-l" }, h("input", { type: "checkbox", class: "checkbox", checked: sel, disabled: k == null, "aria-label": "Select row", onclick: e => { e.stopPropagation(); toggleSelect(g, row, ri, e.shiftKey); } })),
    cols.map((c, ci) => Cell(g, row, c, ri, ci)),
    h("td", { class: "w-act sticky-r" }, Btn({ v: "ghost", size: "xs", sq: true, label: "Row actions", onclick: e => openMenu(e, rowMenu(g, row), { align: "end" }) }, icon("more"))));
};
const Cell = (g, row, c, ri, ci) => {
  const k = rid(row);
  const v = row[c.name];
  if (g.edit && g.edit.rid === k && g.edit.col === c.name) {
    return h("td", { key: c.name, class: "editing" }, h("input", {
      class: clsx("cell-input", isNum(c) && "mono"), value: g.edit.text, "aria-label": \`Edit \${c.name}\`, spellcheck: "false",
      oninput: e => { if (g.edit) g.edit.text = e.target.value; }, onkeydown: e => editKey(e, g), onblur: () => commitEdit(g),
      onmount: el => { el.focus(); if (g.edit?.caretEnd) el.setSelectionRange(el.value.length, el.value.length); else el.select(); },
    }));
  }
  const focused = g.focus && g.focus.r === ri && g.focus.c === ci;
  const rel = v != null && typeof v !== "object" ? relatedTable(c.name) : null;
  return h("td", {
    oncontextmenu: e => { if (e.shiftKey) return; e.preventDefault(); g.focus = { r: ri, c: ci }; openMenu(e, cellMenu(g, row, c), { point: { x: e.clientX, y: e.clientY } }); },
    key: c.name, class: clsx(isNum(c) && "num", focused && "cell-focus"), title: titleFor(v),
    onclick: () => { g.focus = { r: ri, c: ci }; render(); g.el?.focus({ preventScroll: true }); },
    ondblclick: () => startEdit(g, row, c),
    ref: focused && g.focusMoved ? el => { if (!el.isConnected) return; g.focusMoved = false; scrollInto(el, g.el, { top: g.el?.querySelector("thead")?.offsetHeight || 40, left: 44, right: 48 }); } : null,
  }, c.name === "id" && v != null ? h("button", { type: "button", class: "link-cell", title: "Open row", onclick: e => { e.stopPropagation(); openRowSheet(g, row); } }, String(v))
    : rel ? h("span", { class: "cell-rel" }, h("span", { class: "truncate" }, valueView(v)), h("a", { class: "cell-go", href: filteredHash(rel, "id", v), tabindex: "-1", title: \`Open in \${rel}\`, "aria-label": \`Open \${v} in \${rel}\`, onclick: e => e.stopPropagation() }, icon("arrow-right", "sm")))
    : valueView(v));
};
const Pager = g => {
  const n = pages(g);
  const from = g.total ? g.page * g.size + 1 : 0;
  const to = Math.min(g.total || 0, g.page * g.size + g.rows.length);
  return h("div", { class: "pager", key: "pager" },
    h("div", { class: "muted hide-sm" }, g.selected.size ? \`\${num(g.selected.size)} of \${num(g.total)} row(s) selected.\` : g.total ? \`Showing \${num(from)}\u2013\${num(to)} of \${num(g.total)}\` : g.loaded ? "No rows" : ""),
    h("div", { class: "pager-r" },
      h("label", { class: "hide-sm" }, "Rows per page", Select(g.size, [10, 25, 50, 100, 250, 500, 1000], v => { g.size = +v; S.pageSize = g.size; LS.set("pageSize", g.size); g.page = 0; refreshGrid(g); }, { size: "sm", label: "Rows per page" })),
      h("div", { class: "pager-page" }, \`Page \${num(g.page + 1)} of \${num(n)}\`),
      h("div", { class: "row" },
        Btn({ v: "outline", size: "sm", sq: true, class: "hide-sm", label: "First page", disabled: g.page === 0, onclick: () => setPage(g, 0) }, icon("chevrons-left")),
        Btn({ v: "outline", size: "sm", sq: true, label: "Previous page", title: "Previous page  [", disabled: g.page === 0, onclick: () => setPage(g, g.page - 1) }, icon("chevron-left")),
        Btn({ v: "outline", size: "sm", sq: true, label: "Next page", title: "Next page  ]", disabled: g.page >= n - 1, onclick: () => setPage(g, g.page + 1) }, icon("chevron-right")),
        Btn({ v: "outline", size: "sm", sq: true, class: "hide-sm", label: "Last page", disabled: g.page >= n - 1, onclick: () => setPage(g, n - 1) }, icon("chevrons-right")))));
};
const ColumnsView = (g, cols) => {
  const d = g.newCol ??= { name: "", type: "TEXT", busy: false };
  const sample = name => g.rows.find(r => r[name] != null)?.[name];
  return h("div", { class: "content", key: "cols", style: "padding:0;overflow:auto" },
    h("div", { class: "table-wrap", key: "ct" },
      h("table", { class: "tbl" },
        h("thead", null, h("tr", null, h("th", null, "Column"), h("th", null, "Type"), h("th", { class: "hide-sm" }, "Example value"), h("th", { style: "width:6rem", title: "An index makes filtering and sorting by this column fast, and writes slightly slower" }, "Indexed"), h("th", { style: "width:6rem" }, "In grid"), h("th", { class: "w-act" }, h("span", { class: "sr-only" }, "Actions")))),
        h("tbody", null, cols.map(c => h("tr", { key: c.name },
          h("td", null, h("div", { class: "row" }, icon(TYPE_ICON[c.type], "sm muted"), h("span", { class: "mono" }, c.name), c.name === "id" ? Badge("secondary", "primary key") : null)),
          h("td", null, Badge("outline", TYPE_LABEL[c.type])),
          h("td", { class: "hide-sm", title: titleFor(sample(c.name)) }, valueView(sample(c.name))),
          h("td", null, h("input", { type: "checkbox", class: "switch", checked: !!c.indexed, disabled: !studioOk() || !tableInfo(g.name) || c.name === "id" || c.type === "JSON", "aria-label": \`Index \${c.name}\`, onchange: e => setIndexed(g, c, e.target.checked) })),
          h("td", null, h("input", { type: "checkbox", class: "switch", checked: !g.hidden.has(c.name), "aria-label": \`Show \${c.name} in grid\`, onchange: () => setHidden(g, c.name, !g.hidden.has(c.name)) })),
          h("td", { class: "w-act" }, c.name === "id" || !studioOk() || !tableInfo(g.name) ? null : Btn({ v: "ghost", size: "xs", sq: true, label: \`\${c.name} actions\`, onclick: e => openMenu(e, () => [
            { label: "Rename\u2026", icon: "pencil", run: () => renameColumn(g, c) },
            { label: "Copy name", icon: "copy", run: () => copy(c.name) },
            { sep: true },
            { label: "Delete\u2026", icon: "trash", danger: true, run: () => deleteColumn(g, c) }], { align: "end" }) }, icon("more")))))),
        !cols.length ? h("tbody", null, h("tr", { class: "empty-row" }, h("td", { colspan: 6 }, Empty({ icon: "columns", title: "No columns yet", desc: "Columns are created from the first row you insert, or add them below." })))) : null)),
    studioOk() ? Card({
      key: "add", class: "tight", title: "Add a column", desc: "Existing rows get NULL. A column's type decides how values are stored and filtered.",
      body: h("form", { class: "row wrap", onsubmit: e => { e.preventDefault(); addColumn(g, d); } },
        h("input", { class: "input sm mono", style: "width:14rem", placeholder: "column_name", value: d.name, "aria-label": "Column name", oninput: e => { d.name = e.target.value; render(); } }),
        Select(d.type, TYPES.map(t => ({ value: t, label: TYPE_LABEL[t] })), v => { d.type = v; render(); }, { size: "sm", label: "Column type" }),
        Btn({ size: "sm", disabled: !isIdent(d.name) || d.busy, onclick: () => addColumn(g, d) }, icon("plus"), "Add column"),
        d.name && !isIdent(d.name) ? h("span", { class: "field-error" }, "Letters, digits and underscores; can't start with a digit.") : null),
    }) : Alert("warn", "Adding columns needs the studio API", "Insert a row with the new field instead \u2014 BusyBase adds the column automatically."),
    h("p", { class: "hint", key: "note" }, "BusyBase types each column from the first non-null value written to it. Booleans are stored as 1/0 and JSON as text, and both read back typed."));
};
const addColumn = async (g, d) => {
  if (!isIdent(d.name) || d.busy) return;
  d.busy = true; render();
  const r = await api(\`/studio/api/tables/\${enc(g.name)}/columns\`, { method: "POST", body: { name: d.name, type: d.type } });
  d.busy = false;
  if (r.error) { toast.error("Couldn't add column", r.error.message); render(); return; }
  toast.ok(\`Column \${d.name} added\`);
  g.newCol = { name: "", type: "TEXT", busy: false };
  await loadSchema();
};
const CodeView = g => {
  const kind = g.codeKind ||= "sdk";
  const realtime = kind === "supabase"
    ? \`supabase\\n  .channel("\${g.name}-changes")\\n  .on("postgres_changes", { event: "*", schema: "public", table: \${JSON.stringify(g.name)} }, payload => console.log(payload))\\n  .subscribe();\`
    : \`bb\\n  .channel("\${g.name}-changes")\\n  .on("postgres_changes", { event: "*", table: \${JSON.stringify(g.name)} }, payload => console.log(payload))\\n  .subscribe();\`;
  return h("div", { class: "content", key: "code", style: "padding:0" },
    Card({
      key: "q", title: "Query this view", desc: "Reproduces the current search, filters, sort and page.",
      action: Toggle([{ id: "sdk", label: "SDK" }, { id: "supabase", label: "supabase-js" }, { id: "curl", label: "cURL" }, { id: "url", label: "HTTP" }], kind, v => { g.codeKind = v; render(); }, { size: "sm", label: "Language" }),
      body: Code(codeFor(g, kind)),
    }),
    kind === "sdk" || kind === "supabase" ? Card({ key: "rt", title: "Subscribe to changes", desc: \`Get every insert, update and delete on \${g.name} as it happens.\`, body: Code(realtime) }) : null,
    Card({ key: "rest", title: "REST endpoints", body: Code([\`GET    /rest/v1/\${g.name}?select=*&limit=50\`, \`POST   /rest/v1/\${g.name}          { ... } or [{ ... }]\`, \`PATCH  /rest/v1/\${g.name}?id=eq.<id> { ... }\`, \`DELETE /rest/v1/\${g.name}?id=eq.<id>\`, \`\`, \`Filters: col=eq.v  neq gt gte lt lte like ilike is in.(a,b)\`, \`         or=(a.eq.1,b.gt.2)  and=(...)  order=col.desc  count=exact\`].join("\\n")) }));
};

const UsersPage = () => {
  if (S.usersState === "locked") return h("div", { class: "content", key: "p-users" }, h("div", { class: "page-head" }, h("div", null, h("h1", null, "Users"))), LockedCard("Listing users"));
  const all = S.users || [];
  const q = S.userQuery.trim().toLowerCase();
  const list = all.filter(u => !q || String(u.email || "anonymous").toLowerCase().includes(q) || String(u.id).toLowerCase().includes(q));
  const { col, dir } = S.userSort;
  const key = u => col === "email" ? String(u.email || "~") : toDate(u[col])?.getTime() || 0;
  list.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) * (dir === "asc" ? 1 : -1));
  const size = 25, pagesN = Math.max(1, Math.ceil(list.length / size));
  if (S.userPage >= pagesN) S.userPage = pagesN - 1;
  const page = list.slice(S.userPage * size, S.userPage * size + size);
  const now = Date.now();
  const week = all.filter(u => { const d = toDate(u.created); return d && now - d < 7 * 864e5; }).length;
  const active = all.filter(u => { const d = toDate(u.last_sign_in); return d && now - d < 7 * 864e5; }).length;
  const email = all.filter(u => u.email).length;
  const sortBtn = (c, label) => h("button", { type: "button", class: "th-btn", onclick: () => { S.userSort = { col: c, dir: S.userSort.col === c && S.userSort.dir === "desc" ? "asc" : "desc" }; render(); } }, label, S.userSort.col === c ? icon(S.userSort.dir === "asc" ? "arrow-up" : "arrow-down", "sm sort") : null);
  const me = S.session?.user?.id;
  return h("div", { class: "content", key: "p-users" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "Users"), h("p", null, "Everyone who can sign in \u2014 email accounts and anonymous keypairs.")),
      h("div", { class: "row" },
        Btn({ v: "outline", size: "sm", onclick: () => openDialog({ kind: "session", tab: "email" }) }, icon("log-in"), S.session ? "Switch user" : "Sign in as\u2026"),
        Btn({ size: "sm", onclick: () => openDialog({ kind: "addUser", email: "", password: "", meta: "" }) }, icon("plus"), "Add user"))),
    h("div", { class: "cards slim" },
      Stat({ key: "u1", label: "Total users", value: num(all.length), badge: trend(week, "No new"), title: \`\${plural(week, "sign-up")} this week\`, icon: week ? "trending-up" : null, desc: "Email and anonymous" }),
      Stat({ key: "u2", label: "Email accounts", value: num(email), badge: Badge("outline", all.length ? \`\${Math.round((email / all.length) * 100)}%\` : "0%"), title: "Password sign-in", desc: "Signed up with an email address" }),
      Stat({ key: "u3", label: "Anonymous", value: num(all.length - email), badge: Badge("outline", icon("key"), "keypair"), title: "Ed25519 keypairs", desc: "No email; the key is the identity" }),
      Stat({ key: "u4", label: "Active this week", value: num(active), badge: Badge("outline", icon("activity"), "7d"), title: "Signed in recently", desc: "Last sign-in within 7 days" })),
    h("div", { class: "toolbar" },
      h("div", { class: "input-wrap", style: "width:min(20rem,100%)" }, icon("search"), h("input", { class: "input sm", type: "search", "data-search": "", placeholder: "Search by email or id\u2026", value: S.userQuery, "aria-label": "Search users", oninput: e => { S.userQuery = e.target.value; S.userPage = 0; render(); } })),
      h("div", { class: "row" }, h("span", { class: "muted", style: "font-size:.875rem" }, q ? \`\${num(list.length)} of \${num(all.length)}\` : plural(all.length, "user")), Btn({ v: "outline", size: "sm", sq: true, label: "Refresh", title: "Refresh  R", onclick: loadUsers }, icon("refresh", S.usersState === "loading" ? "spin" : "")))),
    S.usersState === "error" ? Alert("error", "Couldn't load users", S.usersError, Btn({ v: "outline", size: "sm", onclick: loadUsers }, "Retry")) : null,
    h("div", { class: "table-wrap", key: "ut" },
      h("table", { class: "tbl" },
        h("thead", null, h("tr", null, h("th", null, sortBtn("email", "User")), h("th", { class: "hide-sm" }, "Provider"), h("th", null, sortBtn("created", "Created")), h("th", { class: "hide-sm" }, sortBtn("last_sign_in", "Last sign-in")), h("th", { class: "hide-sm" }, "Id"), h("th", { class: "w-act" }))),
        h("tbody", null,
          S.usersState === "loading" && !S.users ? Array.from({ length: 5 }, (_, i) => h("tr", { key: "sk" + i }, Array.from({ length: 6 }, (_, j) => h("td", { key: j }, h("div", { class: "skeleton", style: \`width:\${30 + ((i + j) * 17) % 50}%\` })))))
            : page.map(u => h("tr", { key: u.id, class: "clickable", onclick: () => openUserSheet(u) },
              h("td", null, h("div", { class: "row" }, avatar(u.email || u.id, u.email, "sm"), h("span", { class: clsx("truncate", !u.email && "muted") }, u.email || "Anonymous"), u.id === me ? Badge("info", "you") : null)),
              h("td", { class: "hide-sm" }, u.email ? Badge("outline", "Email") : Badge("secondary", icon("key"), "Keypair")),
              h("td", { title: stamp(u.created) }, ago(u.created)),
              h("td", { class: "hide-sm", title: stamp(u.last_sign_in) }, ago(u.last_sign_in)),
              h("td", { class: "hide-sm" }, h("span", { class: "v-id muted" }, shortId(u.id))),
              h("td", { class: "w-act" }, Btn({ v: "ghost", size: "xs", sq: true, label: "User actions", onclick: e => { e.stopPropagation(); openMenu(e, userRowMenu(u), { align: "end" }); } }, icon("more"))))))),
      S.usersState === "ok" && !list.length ? Empty({ key: "ue", icon: "users", title: q ? "No users match" : "No users yet", desc: q ? "Try a different email or id." : "Users appear here when they sign up by email or sign in with a keypair.", actions: q ? null : [Btn({ size: "sm", onclick: () => openDialog({ kind: "addUser", email: "", password: "", meta: "" }) }, icon("plus"), "Add user")] }) : null),
    pagesN > 1 ? h("div", { class: "pager", key: "up" }, h("span", { class: "muted" }, \`Page \${S.userPage + 1} of \${pagesN}\`), h("div", { class: "row" },
      Btn({ v: "outline", size: "sm", sq: true, label: "Previous page", disabled: S.userPage === 0, onclick: () => { S.userPage--; render(); } }, icon("chevron-left")),
      Btn({ v: "outline", size: "sm", sq: true, label: "Next page", disabled: S.userPage >= pagesN - 1, onclick: () => { S.userPage++; render(); } }, icon("chevron-right")))) : null);
};
const userRowMenu = u => () => [
  { label: "View details", icon: "panel-right", run: () => openUserSheet(u) },
  { label: "Edit\u2026", icon: "pencil", run: () => openEditUser(u) },
  u.email ? { label: "Set password\u2026", icon: "lock", run: () => openSetPassword(u) } : null,
  { label: "Sign out everywhere", icon: "log-out", run: () => signOutUser(u) },
  { sep: true },
  { label: "Copy id", icon: "copy", run: () => copy(u.id, "User id copied") },
  u.email ? { label: "Copy email", icon: "copy", run: () => copy(u.email, "Email copied") } : null,
  { sep: true },
  { label: "Delete user\u2026", icon: "trash", danger: true, run: () => confirmDeleteUser(u) },
];
const patchUser = async (u, body) => {
  const r = await api(\`/studio/api/users/\${enc(u.id)}\`, { method: "PATCH", body });
  if (r.error) return r.error.message;
  if (S.sheet?.kind === "user" && S.sheet.user.id === u.id) S.sheet.user = r.data;
  await loadUsers();
};
const openEditUser = u => openDialog({ kind: "editUser", user: u, email: u.email || "", role: u.role || "authenticated", meta: pretty((typeof u.meta === "string" ? tryJSON(u.meta).value : u.meta) ?? {}) });
const openSetPassword = u => openDialog({
  kind: "prompt", secret: true, title: "Set a new password", desc: \`For \${u.email}. Everywhere they are signed in is signed out.\`, label: "New password", value: "", confirm: "Set password",
  validate: v => v.length < 6 ? "At least 6 characters" : null,
  run: async v => { const bad = await patchUser(u, { password: v }); if (bad) return bad; toast.ok("Password changed", { desc: u.email }); },
});
const signOutUser = async u => {
  const r = await api(\`/studio/api/users/\${enc(u.id)}/signout\`, { method: "POST" });
  if (r.error) { toast.error("Couldn't sign the user out", r.error.message); return; }
  toast.ok(r.data.sessions ? \`Ended \${plural(r.data.sessions, "session")}\` : "No open sessions", { desc: u.email || shortId(u.id) });
  if (S.session?.user?.id === u.id) setSession(null);
};
const confirmDeleteUser = u => openDialog({
  kind: "confirm", danger: true, title: "Delete this user?",
  desc: \`\${u.email || "This anonymous user"} is removed and every session they have is revoked. Rows they own in your tables are kept.\`,
  confirm: "Delete user",
  run: async () => {
    const r = await api(\`/studio/api/users/\${enc(u.id)}\`, { method: "DELETE" });
    if (r.error) { toast.error("Couldn't delete user", r.error.message); return; }
    if (S.session?.user?.id === u.id) setSession(null);
    if (S.sheet?.kind === "user" && S.sheet.user.id === u.id) S.sheet = null;
    toast.ok("User deleted", { desc: u.email || u.id });
    await loadUsers();
  },
});
const openUserSheet = u => { S.lastFocus = document.activeElement; S.sheet = { kind: "user", user: u }; S.menu = null; render(); };

const RealtimePage = () => {
  const rt = S.rt;
  const now = Date.now();
  rt.stamps = rt.stamps.filter(t => now - t < 60000);
  const buckets = Array.from({ length: 30 }, (_, i) => rt.stamps.filter(t => { const age = now - t; return age >= (29 - i) * 2000 && age < (30 - i) * 2000; }).length);
  const bmax = Math.max(1, ...buckets);
  const q = rt.q.trim().toLowerCase();
  const evs = rt.events.filter(e => (!rt.filterTable || e.table === rt.filterTable) && rt.types[e.type] && (!q || JSON.stringify([e.new, e.old]).toLowerCase().includes(q)));
  const stateLabel = { open: "Connected", connecting: "Connecting\u2026", closed: "Disconnected" }[rt.state];
  return h("div", { class: "content", key: "p-realtime" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "Realtime"), h("p", null, "Every insert, update and delete, as it happens. Subscribed with your current session, so hooks apply.")),
      h("div", { class: "row" },
        Btn({ v: "outline", size: "sm", onclick: () => { rt.paused = !rt.paused; if (!rt.paused) rt.missed = 0; render(); } }, icon(rt.paused ? "play" : "pause"), rt.paused ? "Resume" : "Pause"),
        Btn({ v: "outline", size: "sm", disabled: !rt.events.length, onclick: () => { rt.events = []; rt.open.clear(); render(); } }, icon("trash"), "Clear"))),
    h("div", { class: "cards" },
      Stat({ key: "r1", label: "Connection", value: stateLabel, badge: Badge("outline", h("span", { class: clsx("dot", rt.state === "open" ? "ok pulse" : rt.state === "connecting" ? "warn" : "bad") }), rt.state === "open" ? "Live" : "Offline"), title: \`Subscribed to \${plural(RT.subs.size, "table")}\`, desc: rt.state === "open" ? "Reconnects automatically" : h("button", { type: "button", class: "btn link", onclick: () => { RT.retry = 0; rtConnect(); } }, "Reconnect now") }),
      Stat({ key: "r2", label: "Events this session", value: num(rt.total), badge: rt.paused ? Badge("warning", \`\${num(rt.missed)} while paused\`) : null, title: \`\${num(rt.events.length)} kept in the log\`, desc: "Newest 500 are kept" }),
      h("div", { class: "card stat-card", key: "r3" },
        h("div", { class: "card-header" }, h("div", { class: "card-desc" }, "Last minute"), h("div", { class: "stat-value" }, num(rt.stamps.length)), h("div", { class: "card-action" }, Badge("outline", icon("activity"), "events"))),
        h("div", { class: "card-content" }, h("div", { class: "spark", "aria-hidden": "true" }, buckets.map((b, i) => h("i", { key: i, style: \`height:\${(b / bmax) * 100}%;opacity:\${b ? 1 : .25}\` })))))),
    h("div", { class: "toolbar" },
      h("div", { class: "row" },
        Select(rt.filterTable, [{ value: "", label: "All tables" }, ...tableList().map(t => ({ value: t, label: t }))], v => { rt.filterTable = v; render(); }, { size: "sm", label: "Table" }),
        Toggle(["INSERT", "UPDATE", "DELETE"].map(t => ({ id: t, label: t[0] + t.slice(1).toLowerCase() })), Object.keys(rt.types).filter(t => rt.types[t]), t => { rt.types[t] = !rt.types[t]; render(); }, { size: "sm", label: "Event types" })),
      h("div", { class: "input-wrap", style: "width:min(18rem,100%)" }, icon("search"), h("input", { class: "input sm", type: "search", "data-search": "", placeholder: "Search payloads\u2026", value: rt.q, "aria-label": "Search events", oninput: e => { rt.q = e.target.value; render(); } }))),
    h("div", { class: "table-wrap", key: "evs" },
      !evs.length ? Empty({ icon: "radio", title: rt.events.length ? "No events match" : "Listening for changes", desc: rt.events.length ? "Change the table, type or search filters." : rt.state === "open" ? \`Subscribed to \${plural(RT.subs.size, "table")}. Change a row in the table editor or through the API and it lands here.\` : "Waiting for the realtime connection\u2026" })
        : evs.slice(0, 200).map(ev => EventRow(ev))));
};
const changedKeys = ev => ev.type !== "UPDATE" || !ev.new ? [] : Object.keys({ ...ev.old, ...ev.new }).filter(k => !sameValue(ev.old?.[k], ev.new?.[k]));
const EventRow = ev => {
  const open = S.rt.open.has(ev.id);
  const id = ev.new?.id ?? ev.old?.id;
  const ck = changedKeys(ev);
  const summary = ev.type === "UPDATE" ? (ck.length ? \`changed \${ck.join(", ")}\` : "no visible changes") : ev.type === "INSERT" ? Object.entries(ev.new || {}).filter(([k]) => k !== "id").slice(0, 3).map(([k, v]) => \`\${k}: \${v == null ? "NULL" : cellText(v).slice(0, 24)}\`).join("  \xB7  ") : "row removed";
  const toggle = () => { open ? S.rt.open.delete(ev.id) : S.rt.open.add(ev.id); render(); };
  return h("div", { key: "ev" + ev.id },
    h("div", { class: "list-row clickable", role: "button", tabindex: "0", "aria-expanded": String(open), onclick: toggle, onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } } },
      h("span", { class: "mono muted hide-sm", style: "font-size:.75rem;flex-shrink:0" }, clock(ev.at)),
      evBadge(ev.type),
      h("a", { href: tableHash(ev.table), class: "mono", style: "font-size:.8125rem;flex-shrink:0", onclick: e => e.stopPropagation() }, ev.table),
      id != null ? h("span", { class: "v-id muted hide-sm", style: "flex-shrink:0" }, shortId(id)) : null,
      h("span", { class: "truncate muted grow", style: "font-size:.8125rem" }, summary),
      icon(open ? "chevron-up" : "chevron-down", "muted")),
    open ? h("div", { style: "padding:.75rem 1rem 1rem;border-bottom:1px solid var(--border);display:grid;gap:.75rem;background:color-mix(in srgb,var(--muted) 40%,transparent)" },
      ck.length ? h("div", { class: "diff" }, ck.map(k => [h("span", { class: "k", key: "k" + k }, k), h("span", { key: "v" + k }, h("del", null, cellText(ev.old?.[k]) || "\u2205"), "  \u2192  ", h("ins", null, cellText(ev.new?.[k]) || "\u2205"))])) : null,
      h("div", { class: "split" },
        ev.new ? h("div", { class: "field" }, h("span", { class: "label" }, "new"), Code(pretty(ev.new), { json: true, max: "16rem" })) : null,
        ev.old ? h("div", { class: "field" }, h("span", { class: "label" }, "old"), Code(pretty(ev.old), { json: true, max: "16rem" })) : null)) : null);
};

const API_EXAMPLES = () => {
  const t = S.route.page === "table" ? S.route.table : tableList()[0] || "todos";
  return [
    { label: "List rows", m: "GET", p: \`/rest/v1/\${t}?limit=10\` },
    { label: "Filter and sort", m: "GET", p: \`/rest/v1/\${t}?id=neq.x&order=id.desc&limit=5&count=exact\` },
    { label: "Insert a row", m: "POST", p: \`/rest/v1/\${t}\`, b: { title: "Hello", done: false } },
    { label: "Upsert by id", m: "POST", p: \`/rest/v1/\${t}\`, b: [{ id: "row-1", title: "Upserted" }], hd: [{ k: "Prefer", v: "resolution=merge-duplicates" }] },
    { label: "Update by id", m: "PATCH", p: \`/rest/v1/\${t}?id=eq.row-1\`, b: { title: "Updated" } },
    { label: "Delete by id", m: "DELETE", p: \`/rest/v1/\${t}?id=eq.row-1\`, hd: [{ k: "Prefer", v: "return=representation" }] },
    { label: "Vector search", m: "GET", p: \`/rest/v1/\${t}?vec=[0.1,0.2,0.3]&limit=5\` },
    { label: "Sign up", m: "POST", p: "/auth/v1/signup", b: { email: "user@example.com", password: "secret123" } },
    { label: "Sign in", m: "POST", p: "/auth/v1/token?grant_type=password", b: { email: "user@example.com", password: "secret123" } },
    { label: "Current user", m: "GET", p: "/auth/v1/user" },
    { label: "Health check", m: "GET", p: "/healthz" },
  ];
};
const loadExample = ex => {
  const a = S.api;
  a.method = ex.m; a.path = ex.p; a.body = ex.b ? pretty(ex.b) : ""; a.headers = [...(ex.hd || []), { k: "", v: "" }]; a.res = null;
  a.tab = ex.b ? "body" : a.tab;
  render();
};
const sendApi = async () => {
  const a = S.api;
  if (a.busy) return;
  let path = a.path.trim();
  if (!path) { toast.error("Enter a path, like /rest/v1/todos"); return; }
  if (!path.startsWith("/")) path = "/" + path;
  const headers = { ...authHeaders() };
  for (const { k, v } of a.headers) if (k.trim()) headers[k.trim()] = v;
  let body;
  if (a.body.trim() && !["GET", "HEAD"].includes(a.method)) {
    body = a.body;
    if (!Object.keys(headers).some(k => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
  }
  a.busy = true;
  render();
  const t0 = performance.now();
  try {
    const r = await fetch(withStudio(path), { method: a.method, headers, body });
    const text = await r.text();
    const parsed = tryJSON(text);
    a.res = { status: r.status, statusText: r.statusText, ms: Math.round(performance.now() - t0), size: new Blob([text]).size, headers: [...r.headers], text, json: parsed.ok ? parsed.value : undefined };
    logReq({ method: a.method, path, status: r.status, ms: a.res.ms, req: body ? tryJSON(body).value ?? body : undefined, res: parsed.ok ? parsed.value : text.slice(0, 2000) });
  } catch (e) {
    a.res = { status: 0, error: e.message, ms: Math.round(performance.now() - t0), headers: [], text: "" };
  }
  a.busy = false;
  a.history = [{ m: a.method, p: path, b: a.body, hd: a.headers.filter(x => x.k.trim()), s: a.res.status, at: Date.now() }, ...a.history.filter(x => !(x.m === a.method && x.p === path && x.b === a.body))].slice(0, 25);
  LS.set("apiHistory", a.history);
  render();
};
const curlOf = a => {
  const parts = [\`curl -X \${a.method} \${shq(ORIGIN + (a.path.startsWith("/") ? a.path : "/" + a.path))}\`, \`-H 'apikey: local'\`];
  if (S.session) parts.push(\`-H 'Authorization: Bearer <access-token>'\`);
  for (const { k, v } of a.headers) if (k.trim()) parts.push(\`-H \${shq(\`\${k.trim()}: \${v}\`)}\`);
  if (a.body.trim() && !["GET", "HEAD"].includes(a.method)) parts.push(\`-H 'Content-Type: application/json'\`, \`-d \${shq(a.body.trim())}\`);
  return parts.join(" \\\\\\n  ");
};
const fetchOf = a => \`const res = await fetch(\${JSON.stringify(ORIGIN + a.path)}, {\\n  method: \${JSON.stringify(a.method)},\\n  headers: \${JSON.stringify({ apikey: "local", ...(a.body.trim() ? { "Content-Type": "application/json" } : {}), ...Object.fromEntries(a.headers.filter(x => x.k.trim()).map(x => [x.k.trim(), x.v])) }, null, 2).replace(/\\n/g, "\\n  ")},\${a.body.trim() && !["GET", "HEAD"].includes(a.method) ? \`\\n  body: JSON.stringify(\${a.body.trim().replace(/\\n/g, "\\n  ")}),\` : ""}\\n});\\nconst json = await res.json();\`;
const ApiPage = () => {
  const a = S.api;
  if (a.path === "/rest/v1/" && tableList().length && !a.touched) a.path = \`/rest/v1/\${tableList()[0]}?limit=10\`;
  const bodyCheck = a.body.trim() ? tryJSON(a.body) : null;
  const res = a.res;
  const hdrCount = a.headers.filter(x => x.k.trim()).length;
  const paths = [...tableList().map(t => \`/rest/v1/\${t}\`), "/auth/v1/user", "/auth/v1/signup", "/auth/v1/token?grant_type=password", "/auth/v1/logout", "/healthz"];
  return h("div", { class: "content", key: "p-api" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "API Explorer"), h("p", null, S.session ? ["Requests are sent as ", h("b", null, S.session.user?.email || "your anonymous user"), "."] : "Requests use the anon key. Sign in as a user to test hooks and access rules.")),
      Btn({ v: "outline", size: "sm", onclick: e => openMenu(e, () => [{ heading: true, label: "Examples" }, ...API_EXAMPLES().map(ex => ({ label: ex.label, end: ex.m, run: () => loadExample(ex) }))], { align: "end" }) }, icon("sparkles"), "Examples", icon("chevron-down", "sm"))),
    h("div", { class: "split" },
      Card({
        key: "req", class: "tight", title: "Request",
        action: h("div", { class: "row" }, Btn({ v: "ghost", size: "xs", onclick: () => copy(curlOf(a), "cURL command copied") }, icon("copy"), "cURL"), Btn({ v: "ghost", size: "xs", onclick: () => copy(fetchOf(a), "fetch() snippet copied") }, icon("copy"), "fetch")),
        body: h("div", { style: "display:grid;gap:.75rem" },
          h("form", { class: "api-form", onsubmit: e => { e.preventDefault(); sendApi(); } },
            Select(a.method, ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD"], v => { a.method = v; render(); }, { label: "Method", style: "width:6.5rem;flex-shrink:0", class: "mono" }),
            h("input", { class: "input mono grow", list: "api-paths", value: a.path, placeholder: "/rest/v1/todos?limit=10", "aria-label": "Path", spellcheck: "false", oninput: e => { a.path = e.target.value; a.touched = true; } }),
            h("datalist", { id: "api-paths" }, paths.map(p => h("option", { key: p, value: p }))),
            Btn({ submit: true, disabled: a.busy, onclick: sendApi, title: \`Send  \${MOD} \u21B5\` }, a.busy ? icon("loader", "spin") : icon("send"), "Send")),
          Tabs([{ id: "body", label: "Body" }, { id: "headers", label: "Headers", count: hdrCount || null }], a.tab, t => { a.tab = t; render(); }, "Request parts"),
          a.tab === "body" ? h("div", { class: "field" },
            h("textarea", { class: "textarea mono", rows: 10, spellcheck: "false", placeholder: ["GET", "HEAD"].includes(a.method) ? "GET requests have no body" : '{\\n  "title": "Hello"\\n}', disabled: ["GET", "HEAD"].includes(a.method), value: a.body, "aria-invalid": bodyCheck && !bodyCheck.ok ? "true" : null, "aria-label": "Request body", oninput: e => { a.body = e.target.value; render(); } }),
            h("div", { class: "row" },
              h("span", { class: clsx("hint grow", bodyCheck && !bodyCheck.ok && "field-error") }, !bodyCheck ? "JSON body" : bodyCheck.ok ? "Valid JSON" : bodyCheck.error),
              Btn({ v: "ghost", size: "xs", disabled: !bodyCheck?.ok, onclick: () => { a.body = pretty(bodyCheck.value); render(); } }, "Format")))
            : h("div", { style: "display:grid;gap:.5rem" },
              a.headers.map((hd, i) => h("div", { class: "row", key: "h" + i },
                h("input", { class: "input sm mono", placeholder: "Header", value: hd.k, "aria-label": "Header name", oninput: e => { hd.k = e.target.value; if (i === a.headers.length - 1 && hd.k) { a.headers.push({ k: "", v: "" }); render(); } } }),
                h("input", { class: "input sm mono", placeholder: "Value", value: hd.v, "aria-label": "Header value", oninput: e => { hd.v = e.target.value; } }),
                Btn({ v: "ghost", size: "sm", sq: true, label: "Remove header", disabled: a.headers.length === 1, onclick: () => { a.headers.splice(i, 1); render(); } }, icon("x")))),
              h("div", { class: "row wrap" }, h("span", { class: "hint" }, "Quick add:"), ["Prefer: return=representation", "Prefer: count=exact", "Prefer: return=minimal", "Accept: application/vnd.pgrst.object+json"].map(s => Btn({ key: s, v: "outline", size: "xs", onclick: () => { const [k, ...v] = s.split(": "); a.headers = [...a.headers.filter(x => x.k.trim()), { k, v: v.join(": ") }, { k: "", v: "" }]; render(); } }, s))),
              h("p", { class: "hint" }, "apikey", S.session ? " and Authorization are" : " is", " added automatically."))),
      }),
      Card({
        key: "res", class: "tight", title: "Response",
        action: res ? h("div", { class: "row" },
          Badge(clsx("outline mono", statusClass(res.status)), res.status ? \`\${res.status} \${res.statusText || ""}\`.trim() : "Failed"),
          h("span", { class: "muted mono", style: "font-size:.75rem" }, \`\${res.ms} ms\`),
          res.size != null ? h("span", { class: "muted mono hide-sm", style: "font-size:.75rem" }, res.size > 1024 ? \`\${(res.size / 1024).toFixed(1)} KB\` : \`\${res.size} B\`) : null) : null,
        body: !res ? Empty({ icon: "send", title: "No response yet", desc: \`Pick an example or write a request, then press Send (\${MOD} \u21B5).\` })
          : res.error ? Alert("error", "Request failed", res.error)
          : h("div", { style: "display:grid;gap:.75rem" },
            Tabs([{ id: "body", label: "Body" }, { id: "headers", label: "Headers", count: res.headers.length }], a.resTab, t => { a.resTab = t; render(); }, "Response parts"),
            a.resTab === "body"
              ? (res.text ? Code(res.json !== undefined ? pretty(res.json) : res.text, { json: res.json !== undefined, max: "32rem" }) : h("p", { class: "muted" }, "Empty body"))
              : h("dl", { class: "kv" }, res.headers.map(([k, v]) => [h("dt", { class: "mono", key: "k" + k }, k), h("dd", { class: "mono", key: "v" + k }, v)]))),
      })),
    a.history.length ? Card({
      key: "hist", class: "tight", title: "History", desc: "Your last requests, kept in this browser.",
      action: Btn({ v: "ghost", size: "sm", onclick: () => { a.history = []; LS.set("apiHistory", []); render(); } }, "Clear"),
      body: h("div", { class: "table-wrap" }, a.history.map((x, i) => h("div", { key: "hi" + i, class: "list-row clickable", role: "button", tabindex: "0", onclick: () => loadExample({ m: x.m, p: x.p, b: x.b ? tryJSON(x.b).value ?? undefined : undefined, hd: x.hd }), onkeydown: e => { if (e.key === "Enter") loadExample({ m: x.m, p: x.p, b: x.b ? tryJSON(x.b).value : undefined, hd: x.hd }); } },
        Badge("outline method", x.m), h("span", { class: "mono truncate grow", style: "font-size:.8125rem" }, x.p),
        h("span", { class: clsx("mono", statusClass(x.s)), style: "font-size:.75rem" }, x.s || "ERR"),
        h("span", { class: "muted hide-sm", style: "font-size:.75rem;width:5rem;text-align:right" }, ago(x.at))))),
    }) : null);
};

const sqlSelection = () => {
  const el = document.querySelector("#sql-input");
  const part = el && el.selectionStart !== el.selectionEnd ? el.value.slice(el.selectionStart, el.selectionEnd) : "";
  return part.trim() ? part : S.sql.text;
};
const runSql = async (text = sqlSelection(), write = S.sql.write) => {
  const q = S.sql;
  if (q.busy || !text.trim()) return;
  q.busy = true; q.error = null; render();
  const r = await api("/studio/api/sql", { method: "POST", body: { sql: text, write } });
  q.busy = false;
  q.last = text;
  q.error = r.error ? { message: r.error.message, readonly: !write && /read-only/i.test(r.error.message) } : null;
  q.res = r.error ? null : r.data;
  if (!r.error && !/^explain query plan /.test(text)) {
    q.history = [{ q: text.trim(), at: Date.now() }, ...q.history.filter(x => x.q !== text.trim())].slice(0, 30);
    LS.set("sqlHistory", q.history);
    if (write) loadSchema();
  }
  render();
};
const setSql = text => { S.sql.text = text; LS.set("sqlText", text); render(); setTimeout(() => document.querySelector("#sql-input")?.focus(), 60); };
const sqlName = t => /^[A-Za-z_]\\w*$/.test(t) ? t : \`"\${t.replace(/"/g, '""')}"\`;
const sqlCsv = r => [r.columns, ...r.rows].map(row => row.map(csvCell).join(",")).join("\\n");
const sqlJson = r => pretty(r.rows.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))));
const sqlMarkdown = r => [r.columns, r.columns.map(() => "---"), ...r.rows].map(row => \`| \${row.map(v => (v === null ? "" : cellText(v)).replace(/\\|/g, "\\\\|").replace(/\\r?\\n/g, " ")).join(" | ")} |\`).join("\\n");
const SQL_WORDS = "select from where and or not in is null like between exists distinct as on join left inner cross group by having order limit offset asc desc union all except intersect with recursive case when then else end insert into values update set delete returning create table index unique view drop alter add column rename to primary key references default if replace conflict do nothing explain query plan pragma cast count sum avg min max coalesce ifnull round length lower upper substr replace strftime date datetime json_extract json_each group_concat vector_distance_cos vector32 text integer real boolean json".split(" ");
const SQL_KEYS = new Set(SQL_WORDS.slice(0, SQL_WORDS.indexOf("count")));
const SQL_TOKEN = /(--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$))|('(?:''|[^'])*'?)|("(?:""|[^"])*"?)|\\b(\\d+(?:\\.\\d+)?)\\b|([A-Za-z_]\\w*)/g;
const hlSql = text => {
  if (text.length > 50000) return [text];
  const out = [];
  let last = 0;
  for (const m of text.matchAll(SQL_TOKEN)) {
    const cls = m[1] ? "sq-c" : m[2] ? "j-s" : m[4] ? "j-n" : m[5] && text[m.index - 1] !== "." && SQL_KEYS.has(m[5].toLowerCase()) ? "sq-k" : null;
    if (!cls) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("span", { class: cls }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};
const sqlSuggest = (text, pos) => {
  for (const m of text.matchAll(SQL_TOKEN)) if ((m[1] || m[2]) && m.index < pos && pos <= m.index + m[0].length) return null;
  const before = text.slice(0, pos);
  const [, owner, word = ""] = /(?:([A-Za-z_]\\w*)\\.)?([A-Za-z_]\\w*)?$/.exec(before);
  if (!owner && !word) return null;
  const table = n => S.schema.find(t => t.name.toLowerCase() === n.toLowerCase());
  const used = [...text.matchAll(/\\b(?:from|join|update|into)\\s+"?([A-Za-z_]\\w*)"?(?:\\s+(?:as\\s+)?([A-Za-z_]\\w*))?/gi)].map(m => ({ t: table(m[1]), alias: m[2]?.toLowerCase() })).filter(u => u.t);
  const colsOf = t => t.columns.map(c => ({ label: c.name, kind: t.name }));
  const tables = S.schema.map(t => ({ label: t.name, kind: "table" }));
  let list;
  if (owner) { const t = table(owner) || used.find(u => u.alias === owner.toLowerCase())?.t; list = t ? colsOf(t) : []; }
  else if (/\\b(?:from|join|into|update|table)\\s+$/i.test(before.slice(0, before.length - word.length))) list = tables;
  else list = [...used.flatMap(u => colsOf(u.t)), ...tables, ...SQL_WORDS.map(w => ({ label: w, kind: "" })), ...(used.length ? [] : S.schema.flatMap(colsOf))];
  const w = word.toLowerCase(), seen = new Set();
  const items = list.filter(x => { const l = x.label.toLowerCase(); if (!l.startsWith(w) || seen.has(l)) return false; seen.add(l); return true; }).slice(0, 8);
  if (!items.length || items.some(x => x.label.toLowerCase() === w)) return null;
  return { items, i: 0, from: pos - word.length, to: pos, moved: false };
};
const caretRect = (pre, pos) => {
  const walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(), at = 0; n; at += n.length, n = walk.nextNode()) {
    if (pos > at + n.length) continue;
    const range = document.createRange();
    range.setStart(n, Math.max(0, pos - at)); range.collapse(true);
    return range.getClientRects()[0] || range.getBoundingClientRect();
  }
  return null;
};
const suggestSql = el => {
  S.sql.sug = null;
  const sug = el.selectionStart === el.selectionEnd ? sqlSuggest(el.value, el.selectionStart) : null;
  render();
  if (!sug) return;
  requestAnimationFrame(() => {
    const wrap = el.closest(".sql-wrap"), r = wrap && caretRect(wrap.querySelector("pre"), sug.from);
    if (!r || document.activeElement !== el) return;
    const b = wrap.getBoundingClientRect();
    sug.x = Math.max(0, Math.min(r.left - b.left - 8, b.width - 210));
    sug.y = r.bottom - b.top + 4;
    S.sql.sug = sug;
    render();
  });
};
const acceptSug = item => {
  const el = document.querySelector("#sql-input"), sug = S.sql.sug;
  S.sql.sug = null;
  el.focus();
  el.setSelectionRange(sug.from, sug.to);
  document.execCommand("insertText", false, SQL_WORDS.includes(item.label) ? item.label : sqlName(item.label));
  S.sql.sug = null;
  render();
};
const toggleComment = el => {
  const from = el.value.lastIndexOf("\\n", el.selectionStart - 1) + 1;
  const nl = el.value.indexOf("\\n", el.selectionEnd), to = nl < 0 ? el.value.length : nl;
  const lines = el.value.slice(from, to).split("\\n"), off = lines.every(l => /^\\s*--/.test(l) || !l.trim());
  const next = lines.map(l => off ? l.replace(/^(\\s*)-- ?/, "$1") : l.trim() ? "-- " + l : l).join("\\n");
  el.setSelectionRange(from, to);
  document.execCommand("insertText", false, next);
  el.setSelectionRange(from, from + next.length);
};
const sqlKey = e => {
  const q = S.sql, sug = q.sug, mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === "/") { e.preventDefault(); toggleComment(e.target); return; }
  if (mod && e.key === " ") { e.preventDefault(); suggestSql(e.target); return; }
  if (!sug || mod) { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) q.sug = null; return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sug.i = (sug.i + (e.key === "ArrowDown" ? 1 : -1) + sug.items.length) % sug.items.length; sug.moved = true; render(); }
  else if (e.key === "Tab" && !e.shiftKey || e.key === "Enter" && sug.moved) { e.preventDefault(); e.stopPropagation(); acceptSug(sug.items[sug.i]); }
  else if (e.key === "Escape") { e.stopPropagation(); q.sug = null; render(); }
  else if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) { q.sug = null; render(); }
};
const SqlInput = (q, placeholder) => h("div", { class: "sql-wrap", key: "ed" },
  h("div", { class: "sql-ed" },
    h("pre", { "aria-hidden": "true" }, hlSql(q.text), "\\n"),
    h("textarea", { id: "sql-input", spellcheck: "false", autocapitalize: "off", autocomplete: "off", placeholder, value: q.text, "aria-label": "SQL", "aria-autocomplete": "list", "aria-controls": q.sug ? "sql-sug" : null, "aria-activedescendant": q.sug ? "sql-sug-" + q.sug.i : null,
      oninput: e => { q.text = e.target.value; LS.set("sqlText", q.text); suggestSql(e.target); }, onkeydown: sqlKey, onblur: () => { q.sug = null; render(); }, onmousedown: () => { q.sug = null; } })),
  q.sug ? h("div", { class: "sug", id: "sql-sug", role: "listbox", "aria-label": "Suggestions", style: \`left:\${q.sug.x}px;top:\${q.sug.y}px\` },
    q.sug.items.map((x, i) => h("button", { type: "button", key: x.label, id: "sql-sug-" + i, role: "option", tabindex: "-1", "aria-selected": String(i === q.sug.i), onmousedown: e => { e.preventDefault(); acceptSug(x); } }, h("span", { class: "truncate" }, x.label), h("span", null, i === q.sug.i ? "Tab" : x.kind)))) : null);
const sqlExamples = () => {
  const t = S.schema.slice().sort((a, b) => b.count - a.count)[0];
  if (!t) return [["SQLite version", "select sqlite_version() as version"]];
  const n = sqlName(t.name), group = t.columns.find(c => c.name !== "id" && /status|plan|type|kind|category|role|country|city/i.test(c.name)) || t.columns.find(c => normType(c.type) === "BOOLEAN");
  const date = t.columns.find(c => /_at$|date/i.test(c.name));
  return [
    ["Newest rows", \`select *\\nfrom \${n}\\norder by \${date ? sqlName(date.name) : "rowid"} desc\\nlimit 20\`],
    group ? [\`Count by \${group.name}\`, \`select \${sqlName(group.name)}, count(*) as rows\\nfrom \${n}\\ngroup by \${sqlName(group.name)}\\norder by rows desc\`] : null,
    date ? ["Rows per day", \`select date(\${sqlName(date.name)}) as day, count(*) as rows\\nfrom \${n}\\ngroup by day\\norder by day desc\\nlimit 30\`] : null,
    ["Sign-ups per day", "select date(created) as day, count(*) as users\\nfrom _users\\ngroup by day\\norder by day desc\\nlimit 30"],
  ].filter(Boolean);
};
const saveQuery = () => {
  const q = S.sql, text = q.text.trim();
  openDialog({ kind: "prompt", title: "Save this query", desc: "Kept in this browser.", label: "Name", value: "", confirm: "Save query", validate: v => q.saved.some(x => x.name === v) ? "A query with this name exists." : null,
    run: v => { q.saved = [...q.saved, { name: v, q: text }]; LS.set("sqlSaved", q.saved); toast.ok(\`Query \u201C\${v}\u201D saved\`); } });
};
const savedMenu = () => {
  const q = S.sql, active = q.saved.find(x => x.q === q.text.trim());
  return [
    { heading: true, label: q.saved.length ? "Saved queries" : "No saved queries yet" },
    ...q.saved.map(x => ({ label: x.name, checked: x === active, run: () => setSql(x.q) })),
    { sep: true },
    active ? { label: \`Delete \u201C\${active.name}\u201D\`, icon: "trash", danger: true, run: () => { const old = q.saved; q.saved = q.saved.filter(x => x !== active); LS.set("sqlSaved", q.saved); toast.ok(\`Query \u201C\${active.name}\u201D deleted\`, { action: { label: "Undo", run: () => { q.saved = old; LS.set("sqlSaved", old); render(); } } }); } }
      : { label: "Save current query\u2026", icon: "plus", disabled: !q.text.trim(), run: saveQuery },
  ];
};
const SqlPage = () => {
  const q = S.sql, r = q.res;
  const locked = S.schemaState === "locked";
  const tables = tableList();
  return h("div", { class: "content", key: "p-sql" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "SQL Editor"), h("p", null, "Runs directly on the database as admin. Hooks and realtime do not see these changes.")),
      h("div", { class: "row" }, Btn({ v: "outline", size: "sm", disabled: locked, onclick: e => openMenu(e, savedMenu, { align: "end" }) }, icon("bookmark"), "Saved", icon("chevron-down", "sm")),
      Btn({ v: "outline", size: "sm", disabled: !tables.length, onclick: e => openMenu(e, () => [{ heading: true, label: "Start from a table" }, ...tables.map(t => ({ label: t, icon: "table", run: () => setSql(\`select * from \${sqlName(t)} limit 100\`) }))], { align: "end" }) }, icon("table"), "Tables", icon("chevron-down", "sm")))),
    locked ? LockedCard("Running SQL") : Card({
      key: "sql-in", class: "tight",
      body: h("div", { style: "display:grid;gap:.75rem" },
        SqlInput(q, \`select * from \${tables[0] ? sqlName(tables[0]) : "todos"} limit 100\`),
        !q.text.trim() ? h("div", { class: "row wrap", key: "ex", style: "gap:.375rem" }, h("span", { class: "hint" }, "Try:"), sqlExamples().map(([label, sql]) => Btn({ key: label, v: "outline", size: "xs", onclick: () => setSql(sql) }, label))) : null,
        h("div", { class: "row wrap" },
          h("label", { class: "row grow", style: "font-size:.875rem;cursor:pointer" },
            h("input", { type: "checkbox", class: "checkbox", checked: q.write, onchange: e => { q.write = e.target.checked; render(); } }), "Allow writes",
            h("span", { class: "hint hide-sm" }, q.write ? "Statements can change and delete data" : "Read-only. Select part of the text to run just that part")),
          Btn({ v: "outline", disabled: q.busy || !q.text.trim(), onclick: () => runSql(\`explain query plan \${sqlSelection()}\`, false), title: "Show how SQLite would run this, for example whether it uses an index" }, "Explain"),
          Btn({ submit: true, disabled: q.busy || !q.text.trim(), onclick: () => runSql(), title: \`Run  \${MOD} \u21B5\` }, q.busy ? icon("loader", "spin") : icon("play"), "Run"))),
    }),
    q.error ? Alert("error", q.error.readonly ? "This statement changes data" : "The query failed", q.error.message,
      q.error.readonly ? Btn({ v: "outline", size: "sm", title: "Allows writes for this run only", onclick: () => runSql(q.last, true) }, "Allow writes and run") : null) : null,
    r ? Card({
      key: "sql-out", class: "tight", title: r.columns.length ? plural(r.rowCount, "row") : "Done",
      desc: [r.rowsAffected ? \`\${plural(r.rowsAffected, "row")} changed\` : null, r.truncated ? \`showing the first \${num(r.rows.length)}\` : null, \`\${r.ms} ms\`].filter(Boolean).join(" \xB7 "),
      action: r.rows.length ? h("div", { class: "row" },
        Btn({ v: "ghost", size: "xs", onclick: e => openMenu(e, () => [["CSV", sqlCsv], ["JSON", sqlJson], ["Markdown table", sqlMarkdown]].map(([n, f]) => ({ label: \`Copy as \${n}\`, icon: "copy", run: () => copy(f(r), \`Result copied as \${n}\`) })), { align: "end" }) }, icon("copy"), "Copy", icon("chevron-down", "sm")),
        Btn({ v: "ghost", size: "xs", onclick: e => openMenu(e, () => [["CSV", "csv", "text/csv", sqlCsv], ["JSON", "json", "application/json", sqlJson]].map(([n, ext, type, f]) => ({ label: \`Download \${n}\`, icon: "download", run: () => download(\`busybase-query-\${stampName()}.\${ext}\`, f(r), type) })), { align: "end" }) }, icon("download"), "Download", icon("chevron-down", "sm"))) : null,
      body: r.rows.length ? h("div", { class: "table-wrap", style: "max-height:32rem", tabindex: "0", "aria-label": "Query result" },
        h("table", { class: "tbl" },
          h("thead", null, h("tr", null, r.columns.map((c, i) => h("th", { key: i, scope: "col", class: typeof r.rows.find(row => row[i] !== null)?.[i] === "number" ? "num" : null }, c)))),
          h("tbody", null, r.rows.map((row, i) => h("tr", { key: i }, row.map((v, j) => h("td", { key: j, class: clsx("mono", typeof v === "number" && "num"), title: v === null ? null : cellText(v).slice(0, 500) }, v === null ? h("span", { class: "muted" }, "NULL") : cellText(v).slice(0, 300)))))))) 
        : h("p", { class: "muted" }, r.columns.length ? "The query returned no rows." : \`\${plural(r.statements, "statement")} ran.\`),
    }) : null,
    q.history.length && !locked ? Card({
      key: "sql-hist", class: "tight", title: "History", desc: "Queries that ran, kept in this browser.",
      action: Btn({ v: "ghost", size: "sm", onclick: () => { q.history = []; LS.set("sqlHistory", []); render(); } }, "Clear"),
      body: h("div", { class: "table-wrap", style: "max-height:16rem" }, q.history.map((x, i) => h("div", { key: "sh" + i, class: "list-row clickable", role: "button", tabindex: "0", onclick: () => setSql(x.q), onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); setSql(x.q); } } },
        h("span", { class: "mono truncate grow", style: "font-size:.8125rem" }, x.q.replace(/\\s+/g, " ")),
        h("span", { class: "muted hide-sm", style: "font-size:.75rem" }, ago(x.at))))),
    }) : null);
};
const fetchTypes = async () => {
  try {
    const r = await fetch(withStudio("/studio/api/types"));
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message || \`HTTP \${r.status}\`);
    return await r.text();
  } catch (e) { toast.error("Could not generate types", e.message); return null; }
};
const copyTypes = async () => { const t = await fetchTypes(); if (t) copy(t, "TypeScript types copied"); };
const downloadBackup = () => {
  if (S.schemaState === "locked") { toast.error("Studio API is locked", "Add your studio token in Settings first."); return; }
  const a = document.createElement("a");
  a.href = withStudio("/studio/api/backup");
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast.ok("Backup started", { desc: "The file holds password hashes, so keep it private." });
};

const LogsPage = () => {
  const q = S.logQuery.trim().toLowerCase();
  const list = S.logs.filter(l => (!S.logErrors || l.status === 0 || l.status >= 400) && (!q || \`\${l.method} \${l.path} \${l.status}\`.toLowerCase().includes(q)));
  return h("div", { class: "content", key: "p-logs" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", null, "Request Log"), h("p", null, "Every request this GUI made, newest first. Tokens and passwords are redacted.")),
      h("div", { class: "row" },
        Btn({ v: "outline", size: "sm", disabled: !S.logs.length, onclick: () => download(\`busybase-requests-\${stampName()}.json\`, JSON.stringify(S.logs, null, 2), "application/json") }, icon("download"), "Export"),
        Btn({ v: "outline", size: "sm", disabled: !S.logs.length, onclick: () => { S.logs = []; S.logOpen = null; render(); } }, icon("trash"), "Clear"))),
    h("div", { class: "toolbar" },
      h("div", { class: "input-wrap", style: "width:min(20rem,100%)" }, icon("search"), h("input", { class: "input sm", type: "search", "data-search": "", placeholder: "Filter by method, path or status\u2026", value: S.logQuery, "aria-label": "Filter requests", oninput: e => { S.logQuery = e.target.value; render(); } })),
      h("label", { class: "row", style: "font-size:.875rem" }, h("input", { type: "checkbox", class: "switch", checked: S.logErrors, onchange: e => { S.logErrors = e.target.checked; render(); } }), "Errors only")),
    h("div", { class: "table-wrap", key: "lt" },
      h("table", { class: "tbl" },
        h("thead", null, h("tr", null, h("th", { style: "width:7rem" }, "Time"), h("th", { style: "width:6rem" }, "Method"), h("th", null, "Path"), h("th", { style: "width:5rem" }, "Status"), h("th", { class: "num", style: "width:6rem" }, "Duration"))),
        h("tbody", null, list.slice(0, 300).map(l => [
          h("tr", { key: "l" + l.id, class: "clickable", "aria-expanded": String(S.logOpen === l.id), onclick: () => { S.logOpen = S.logOpen === l.id ? null : l.id; render(); } },
            h("td", { class: "mono muted", style: "font-size:.75rem" }, clock(l.at)),
            h("td", null, Badge("outline method", l.method)),
            h("td", { class: "mono", style: "font-size:.8125rem", title: l.path }, l.path),
            h("td", { class: clsx("mono", statusClass(l.status)), style: "font-size:.8125rem" }, l.status || "ERR"),
            h("td", { class: "num mono muted", style: "font-size:.75rem" }, \`\${l.ms} ms\`)),
          S.logOpen === l.id ? h("tr", { key: "d" + l.id, class: "empty-row" }, h("td", { colspan: 5 }, h("div", { class: "split", style: "padding:1rem" },
            h("div", { class: "field" }, h("span", { class: "label" }, "Request body"), l.req === undefined ? h("span", { class: "muted" }, "None") : Code(typeof l.req === "string" ? l.req : pretty(l.req), { json: true, max: "18rem" })),
            h("div", { class: "field" }, h("span", { class: "label" }, "Response"), Code(typeof l.res === "string" ? l.res : pretty(l.res), { json: true, max: "18rem" }))))) : null,
        ]))),
      !list.length ? Empty({ key: "le", icon: "list", title: S.logs.length ? "No requests match" : "No requests yet", desc: S.logs.length ? "Change the filter or turn off Errors only." : "Requests appear here as you use the GUI." }) : null));
};

const SettingsPage = () => {
  const c = S.config;
  const tokenDraft = S.tokenDraft ??= S.studioToken;
  const studioState = { ok: ["ok", "Unlocked"], locked: ["bad", "Locked"], error: ["bad", "Error"], loading: ["warn", "Checking\u2026"] }[S.schemaState] || ["warn", "Unknown"];
  return h("div", { class: "content", key: "p-settings" },
    h("div", { class: "page-head" }, h("div", null, h("h1", null, "Settings"), h("p", null, "Preferences are saved in this browser."))),
    h("div", { style: "display:grid;gap:1rem;max-width:48rem;width:100%" },
      Card({
        key: "look", title: "Appearance",
        body: h("div", { style: "display:grid;gap:1.25rem" },
          h("div", { class: "row wrap", style: "justify-content:space-between" }, h("div", null, h("div", { class: "label" }, "Theme"), h("div", { class: "hint" }, "System follows your OS setting.")),
            Toggle([{ id: "light", label: "Light", icon: "sun" }, { id: "dark", label: "Dark", icon: "moon" }, { id: "system", label: "System", icon: "monitor" }], S.theme, setTheme, { size: "sm", label: "Theme" })),
          h("div", { class: "row wrap", style: "justify-content:space-between" }, h("div", null, h("div", { class: "label" }, "Density"), h("div", { class: "hint" }, "Compact fits more rows on screen.")),
            Toggle([{ id: "comfortable", label: "Comfortable" }, { id: "compact", label: "Compact" }], S.density, setDensity, { size: "sm", label: "Density" }))),
      }),
      Card({
        key: "grid", title: "Table editor",
        body: h("div", { style: "display:grid;gap:1.25rem" },
          h("div", { class: "row wrap", style: "justify-content:space-between" }, h("div", null, h("div", { class: "label" }, "Rows per page"), h("div", { class: "hint" }, "Default page size for every table.")),
            Select(S.pageSize, [10, 25, 50, 100, 250, 500, 1000], v => { S.pageSize = +v; LS.set("pageSize", S.pageSize); render(); }, { size: "sm", label: "Rows per page" })),
          h("div", { class: "row wrap", style: "justify-content:space-between" }, h("div", null, h("div", { class: "label" }, "Live updates"), h("div", { class: "hint" }, "Refresh rows automatically when realtime reports a change.")),
            h("input", { type: "checkbox", class: "switch", checked: S.liveDefault, "aria-label": "Live updates", onchange: e => { S.liveDefault = e.target.checked; LS.set("live", S.liveDefault); for (const g of Object.values(S.grids)) g.live = S.liveDefault; render(); } }))),
      }),
      Card({
        key: "studio", title: "Studio access",
        desc: "Listing tables and users, creating tables and deleting users go through the studio API. Without BUSYBASE_STUDIO_TOKEN it only answers on localhost.",
        action: Badge("outline", h("span", { class: clsx("dot", studioState[0]) }), studioState[1]),
        body: h("form", { class: "row wrap", onsubmit: e => { e.preventDefault(); saveToken(); } },
          h("div", { class: "input-wrap grow", style: "min-width:14rem" }, icon("key"),
            h("input", { class: "input mono has-end", type: S.showToken ? "text" : "password", placeholder: "Studio token", value: tokenDraft, autocomplete: "off", "aria-label": "Studio token", oninput: e => { S.tokenDraft = e.target.value; } }),
            h("button", { type: "button", class: "btn ghost xs sq input-end", "aria-label": S.showToken ? "Hide token" : "Show token", onclick: () => { S.showToken = !S.showToken; render(); } }, icon(S.showToken ? "eye-off" : "eye"))),
          Btn({ size: "sm", onclick: saveToken }, "Save"),
          S.studioToken ? Btn({ v: "ghost", size: "sm", onclick: () => { S.tokenDraft = ""; saveToken(); } }, "Clear") : null),
      }),
      Card({
        key: "server", title: "Server", action: Btn({ v: "ghost", size: "sm", onclick: loadConfig }, icon("refresh"), "Reload"),
        body: h("dl", { class: "kv" },
          h("dt", null, "URL"), h("dd", { class: "row" }, h("span", { class: "mono" }, ORIGIN), Btn({ v: "ghost", size: "xs", sq: true, label: "Copy URL", onclick: () => copy(ORIGIN) }, icon("copy"))),
          h("dt", null, "Status"), h("dd", { class: "row" }, h("span", { class: clsx("dot", S.health === "ok" ? "ok" : "bad") }), S.health === "ok" ? "Reachable" : "Unreachable"),
          h("dt", null, "Realtime"), h("dd", null, \`\${S.rt.state} \xB7 \${plural(RT.subs.size, "subscription")}\`),
          ...(c && !c.error ? Object.entries(c).flatMap(([k, v]) => [h("dt", { class: "mono", key: "k" + k }, k), h("dd", { class: "mono", key: "v" + k }, String(v))]) : [h("dt", null, "Config"), h("dd", { class: "muted" }, c?.error === "locked" ? "Locked \u2014 needs the studio token" : c?.error || "Loading\u2026")])),
      }),
      Card({
        key: "keys", title: "Keyboard shortcuts", desc: "Press ? anywhere to see them.",
        action: Btn({ v: "outline", size: "sm", onclick: () => openDialog({ kind: "shortcuts" }) }, icon("keyboard"), "Show shortcuts"),
      }),
      Card({
        key: "data", title: "Database", desc: "Generate TypeScript types from your tables, or save a consistent copy of the whole database while it runs.",
        action: h("div", { class: "row wrap" },
          Btn({ v: "outline", size: "sm", onclick: copyTypes }, icon("braces"), "Copy types"),
          Btn({ v: "outline", size: "sm", onclick: downloadBackup }, icon("download"), "Backup")),
      }),
      Card({
        key: "reset", title: "Reset", desc: "Clears theme, column widths, hidden columns, history and other GUI preferences in this browser. Your session and keypair are kept.",
        action: Btn({ v: "outline", size: "sm", onclick: () => openDialog({ kind: "confirm", danger: true, title: "Reset GUI preferences?", desc: "The page reloads with default settings.", confirm: "Reset", run: () => { Object.keys(localStorage).filter(k => k.startsWith("bb.")).forEach(k => localStorage.removeItem(k)); location.reload(); } }) }, "Reset preferences"),
      })));
};
const saveToken = () => {
  S.studioToken = (S.tokenDraft ?? "").trim();
  S.studioToken ? LS.set("studioToken", S.studioToken) : LS.del("studioToken");
  toast.ok(S.studioToken ? "Studio token saved" : "Studio token cleared");
  S.schemaState = "loading";
  loadSchema(); loadUsers(); loadConfig();
};

const place = (el, o) => {
  if (!el || !el.isConnected) return;
  const a = o.point ? { left: o.point.x, right: o.point.x, top: o.point.y - 4, bottom: o.point.y - 4 } : o.anchor?.isConnected ? o.anchor.getBoundingClientRect() : null;
  const r = a || { left: innerWidth / 2 - el.offsetWidth / 2, right: innerWidth / 2 + el.offsetWidth / 2, top: innerHeight * 0.2, bottom: innerHeight * 0.2 };
  const w = el.offsetWidth, ht = el.offsetHeight, m = 8;
  let left = o.align === "end" ? r.right - w : r.left;
  left = Math.max(m, Math.min(left, innerWidth - w - m));
  let top = o.side === "top" ? r.top - ht - 4 : r.bottom + 4;
  if (o.side !== "top" && top + ht > innerHeight - m && r.top - ht - 4 >= m) top = r.top - ht - 4;
  if (o.side === "top" && top < m) top = r.bottom + 4;
  top = Math.max(m, Math.min(top, innerHeight - ht - m));
  el.style.left = \`\${Math.round(left)}px\`;
  el.style.top = \`\${Math.round(top)}px\`;
};
const FOCUSABLE = 'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])';
const focusables = el => [...el.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
const refocus = el => requestAnimationFrame(() => {
  if (!el?.isConnected) return;
  const top = topLayer();
  if (!top || top.contains(el)) el.focus({ preventScroll: true });
});

const openMenu = (e, items, o = {}) => {
  e?.stopPropagation?.();
  const anchor = e?.currentTarget instanceof Element ? e.currentTarget : null;
  if (S.menu && anchor && S.menu.anchor === anchor && !o.point) { closeMenu(); return; }
  S.menuAnchor = anchor;
  S.menu = { items, anchor, align: o.align || "start", side: o.side || "bottom", point: o.point, at: performance.now() };
  S.popover = null;
  render();
};
const closeMenu = (back = true) => {
  if (!S.menu) return;
  const a = S.menu.anchor;
  S.menu = null;
  render();
  if (back) refocus(a);
};
const keepOpen = it => it.keep ?? (it.checked !== undefined && !it.icon);
const runItem = it => {
  if (it.disabled) return;
  const keep = keepOpen(it);
  if (!keep) closeMenu(false);
  it.run?.();
  render();
  if (!keep && !S.dialog && !S.sheet && !S.popover && !S.palette) refocus(S.menuAnchor);
};
const menuKey = e => {
  const items = [...e.currentTarget.querySelectorAll(".menu-item:not(:disabled)")];
  const i = items.indexOf(document.activeElement);
  const to = n => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
  if (e.key === "ArrowDown") to(i + 1);
  else if (e.key === "ArrowUp") to(i < 0 ? items.length - 1 : i - 1);
  else if (e.key === "Home") to(0);
  else if (e.key === "End") to(items.length - 1);
  else if (e.key === "Tab") { e.preventDefault(); closeMenu(); }
  else if (e.key.length === 1 && /\\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
    const k = e.key.toLowerCase();
    const order = [...items.slice(i + 1), ...items.slice(0, i + 1)];
    const hit = order.find(x => x.textContent.trim().toLowerCase().startsWith(k));
    if (hit) { e.preventDefault(); hit.focus(); }
  }
};
const MenuView = () => {
  const m = S.menu;
  const items = (typeof m.items === "function" ? m.items() : m.items).filter(Boolean);
  return h("div", {
    class: "menu", key: "menu", role: "menu", "aria-orientation": "vertical",
    ref: el => place(el, m), onmount: el => { place(el, m); el.querySelector(".menu-item:not(:disabled)")?.focus({ preventScroll: true }); },
    onkeydown: menuKey,
  }, items.map((it, i) => it.sep ? h("div", { class: "menu-sep", key: "s" + i, role: "separator" })
    : it.heading ? h("div", { class: "menu-label", key: "h" + i }, it.label)
    : it.head ? h("div", { class: "menu-head", key: "hd" + i }, it.head)
    : h("button", {
      key: "i" + i + it.label, type: "button", class: clsx("menu-item", it.danger && "danger"), disabled: it.disabled,
      role: it.checked !== undefined ? "menuitemcheckbox" : "menuitem", "aria-checked": it.checked !== undefined ? String(!!it.checked) : null,
      onclick: () => runItem(it),
    },
      it.icon ? icon(it.icon) : it.checked !== undefined ? h("span", { class: "slot" }, it.checked ? icon("check") : null) : null,
      h("span", { class: "truncate" }, it.label),
      it.icon && it.checked ? h("span", { class: "end" }, icon("check")) : it.kbd ? h("span", { class: "end" }, Kbd(it.kbd)) : it.end ? h("span", { class: "end mono muted", style: "font-size:.6875rem" }, it.end) : null)));
};

const opsFor = type => type === "BOOLEAN" ? ["eq", "neq", "is"] : type === "INTEGER" || type === "REAL" ? ["eq", "neq", "gt", "gte", "lt", "lte", "in", "is"] : type === "JSON" ? ["eq", "neq", "contains", "like", "is"] : OPS.map(o => o.op);
const colType = (g, name) => columnsOf(g.name).find(c => c.name === name)?.type || "TEXT";
const blankFilter = (g, col) => { const t = colType(g, col); return { col, op: t === "TEXT" ? "contains" : "eq", val: t === "BOOLEAN" ? "true" : "" }; };
const openFilters = (e, g, col) => {
  e?.stopPropagation?.();
  const anchor = e?.currentTarget instanceof Element ? e.currentTarget : document.querySelector('.main [data-filter-btn]') || S.menuAnchor;
  if (S.popover?.kind === "filters" && e && S.popover.anchor === anchor) { S.popover = null; render(); return; }
  const cols = columnsOf(g.name);
  const draft = g.filters.map(f => ({ ...f }));
  if (col || !draft.length) draft.push(blankFilter(g, col || cols.find(c => c.type === "TEXT" && c.name !== "id")?.name || cols[0]?.name || "id"));
  S.popover = { kind: "filters", g, anchor, draft, align: "start" };
  S.menu = null;
  render();
};
const applyFilters = p => {
  const g = p.g;
  g.filters = p.draft.filter(f => f.col && (f.op === "is" || String(f.val ?? "").trim().length)).map(f => ({ ...f, val: f.op === "is" ? f.val : String(f.val) }));
  g.page = 0;
  S.popover = null;
  refreshGrid(g);
  refocus(p.anchor);
};
const PopoverView = () => {
  const p = S.popover;
  const g = p.g;
  const cols = columnsOf(g.name);
  return h("div", {
    class: "popover", key: "popover", role: "dialog", "aria-label": "Filters",
    ref: el => place(el, p), onmount: el => { place(el, p); const ins = el.querySelectorAll("input.input"); (ins[ins.length - 1] || el.querySelector("select"))?.focus(); },
  },
    h("div", { style: "display:grid;gap:.75rem" },
      h("div", { class: "row", style: "justify-content:space-between" }, h("b", { style: "font-weight:600" }, "Filters"), h("span", { class: "hint" }, "Rows must match every filter")),
      !p.draft.length ? h("p", { class: "hint" }, "No filters. Add one to narrow the rows.") : null,
      p.draft.map((f, i) => {
        const t = colType(g, f.col);
        const ops = opsFor(t);
        return h("div", { class: "row", key: "f" + i, style: "gap:.375rem" },
          Select(f.col, cols.map(c => ({ value: c.name, label: c.name })), v => { const nt = colType(g, v); f.col = v; if (!opsFor(nt).includes(f.op)) f.op = blankFilter(g, v).op; if (nt === "BOOLEAN" && !["true", "false", "null"].includes(f.val)) f.val = "true"; render(); }, { size: "sm", label: "Column", class: "mono", style: "width:9.5rem;flex-shrink:0" }),
          Select(f.op, ops.map(o => ({ value: o, label: opInfo(o).label })), v => { f.op = v; if (v === "is" && !["null", "true", "false"].includes(f.val)) f.val = "null"; render(); }, { size: "sm", label: "Operator", style: "width:9.5rem;flex-shrink:0" }),
          f.op === "is" ? Select(f.val || "null", ["null", "true", "false"], v => { f.val = v; render(); }, { size: "sm", label: "Value", class: "grow" })
            : t === "BOOLEAN" ? Select(f.val || "true", ["true", "false"], v => { f.val = v; render(); }, { size: "sm", label: "Value", class: "grow" })
            : h("input", { class: "input sm grow mono", style: "min-width:6rem", list: "fv" + i, value: f.val, placeholder: f.op === "in" ? "a, b, c" : f.op === "like" ? "a*b" : "value", "aria-label": "Value", inputmode: isNum({ type: t }) && f.op !== "in" ? "decimal" : null, oninput: e => { f.val = e.target.value; }, onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); applyFilters(p); } } }),
          f.op === "is" || t === "BOOLEAN" || t === "JSON" ? null : h("datalist", { id: "fv" + i }, [...new Set(g.rows.map(r => r[f.col]).filter(v => v != null && String(v).length < 60).map(String))].slice(0, 30).map(v => h("option", { key: v, value: v }))),
          Btn({ v: "ghost", size: "sm", sq: true, label: "Remove filter", onclick: () => { p.draft.splice(i, 1); render(); } }, icon("x")));
      }),
      h("div", { class: "row", style: "justify-content:space-between;padding-top:.25rem" },
        h("div", { class: "row" },
          Btn({ v: "outline", size: "sm", onclick: () => { p.draft.push(blankFilter(g, cols.find(c => c.name !== "id")?.name || cols[0]?.name || "id")); render(); } }, icon("plus"), "Add filter"),
          p.draft.length ? Btn({ v: "ghost", size: "sm", onclick: () => { p.draft = []; render(); } }, "Clear all") : null),
        Btn({ size: "sm", submit: true, onclick: () => applyFilters(p) }, "Apply"))));
};

const openDialog = d => {
  if (d.mustChange && d.initial === undefined) d.initial = d.value;
  if (!S.dialog) S.dialogReturn = document.activeElement;
  S.dialog = d;
  S.menu = null;
  S.popover = null;
  S.palette = null;
  render();
};
const closeDialog = () => {
  if (!S.dialog) return;
  S.dialog = null;
  render();
  refocus(S.dialogReturn);
};
const dialogHasInput = d => d.kind === "createTable" ? !!d.name.trim() || d.cols.some(c => c.name.trim())
  : d.kind === "addUser" ? !!(d.email.trim() || d.password || d.meta.trim())
  : d.kind === "editUser" ? d.touched
  : d.kind === "import" ? !!d.rows : false;
const leaveDialog = () => {
  const d = S.dialog;
  if (!d || d.busy) return;
  closeDialog();
  if (dialogHasInput(d)) toast("Closed without saving", { action: { label: "Reopen", run: () => openDialog(d) } });
};
const generatePassword = () => [...crypto.getRandomValues(new Uint8Array(18))].map(b => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_.!~+=@"[b % 64]).join("");
const PasswordInput = (d, key) => h("div", { class: "row", style: "gap:.375rem" },
  h("div", { class: "input-wrap grow" }, icon("lock"), h("input", { class: "input has-end", type: d.show ? "text" : "password", autocomplete: "new-password", "aria-label": "Password", value: d[key], oninput: e => { d[key] = e.target.value; render(); } }),
    h("button", { type: "button", class: "btn ghost xs sq input-end", "aria-label": d.show ? "Hide password" : "Show password", onclick: () => { d.show = !d.show; render(); } }, icon(d.show ? "eye-off" : "eye"))),
  Btn({ v: "outline", title: "Fill in a random password and copy it", onclick: () => { d[key] = generatePassword(); d.show = true; copy(d[key], "Password copied"); } }, "Generate"));
const PromptDialog = d => {
  const read = () => {
    const v = d.secret ? d.value : d.value.trim(), err = v && v !== d.initial ? d.validate?.(v) : null;
    return { v, err, can: v && v !== d.initial && !err && !d.busy };
  };
  const { err, can } = read();
  const submit = () => { const now = read(); if (now.can) busyRun(d, async () => { const bad = await d.run(now.v, d.check?.value); if (bad) { d.error = bad; return; } if (S.dialog === d) closeDialog(); }); };
  return dialogShell(d, { title: d.title, desc: d.desc },
    h("form", { style: "display:grid;gap:1rem", onsubmit: e => { e.preventDefault(); submit(); } },
      h("div", { class: "field" }, h("label", { class: "label", for: "prompt-in" }, d.label),
        d.secret ? PasswordInput(d, "value") : h("input", { id: "prompt-in", class: clsx("input", d.mono && "mono"), value: d.value, autocomplete: "off", spellcheck: "false", "aria-invalid": err ? "true" : null, onmount: el => el.select(), oninput: e => { d.value = e.target.value; render(); } }),
        err ? h("span", { class: "field-error" }, err) : null),
      d.check ? h("label", { class: "row", style: "font-size:.875rem" }, h("input", { type: "checkbox", class: "checkbox", checked: d.check.value, onchange: e => { d.check.value = e.target.checked; render(); } }), d.check.label) : null,
      d.error ? Alert("error", "That didn't work", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: submit }, d.busy ? icon("loader", "spin") : null, d.confirm))));
};
const EditUserDialog = d => {
  const meta = tryJSON(d.meta.trim() || "{}");
  const metaErr = !meta.ok ? "Invalid JSON" : !meta.value || typeof meta.value !== "object" || Array.isArray(meta.value) ? "Must be a JSON object" : null;
  const roleErr = /^[\\w-]{1,64}$/.test(d.role) ? null : "Letters, digits, _ and - only";
  const email = d.email.trim(), can = d.touched && !metaErr && !roleErr && (!d.user.email || /\\S+@\\S+/.test(email)) && !d.busy;
  const set = k => e => { d[k] = e.target.value; d.touched = true; render(); };
  const submit = () => busyRun(d, async () => {
    const bad = await patchUser(d.user, { ...(d.user.email && email !== d.user.email ? { email } : {}), role: d.role, data: meta.value });
    if (bad) { d.error = bad; return; }
    toast.ok("User saved", { desc: email || shortId(d.user.id) });
    closeDialog();
  });
  return dialogShell(d, { title: "Edit user", desc: "Changes apply to their next request. They stay signed in." },
    h("form", { style: "display:grid;gap:1rem", onsubmit: e => { e.preventDefault(); if (can) submit(); } },
      d.user.email ? h("label", { class: "field" }, h("span", { class: "label" }, "Email"), h("input", { class: "input", type: "email", autocomplete: "off", value: d.email, oninput: set("email") })) : null,
      h("label", { class: "field" }, h("span", { class: "label" }, "Role"), h("input", { class: "input mono", autocomplete: "off", spellcheck: "false", value: d.role, "aria-invalid": roleErr ? "true" : null, oninput: set("role") }), h("span", { class: roleErr ? "field-error" : "hint" }, roleErr || "Your hooks can read it as user.role")),
      h("label", { class: "field" }, h("span", { class: "label" }, "User metadata"), h("textarea", { class: "textarea mono", rows: 6, spellcheck: "false", value: d.meta, "aria-invalid": metaErr ? "true" : null, oninput: set("meta") }), metaErr ? h("span", { class: "field-error" }, metaErr) : null),
      d.error ? Alert("error", "Couldn't save the user", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: submit }, d.busy ? icon("loader", "spin") : null, "Save"))));
};
const dialogShell = (d, o, ...kids) => h("div", {
  class: clsx("dialog", o.wide && "wide"), key: "dialog:" + d.kind, role: o.alert ? "alertdialog" : "dialog", "aria-modal": "true", "aria-labelledby": "dlg-title",
  onmount: el => (el.querySelector("[data-autofocus]") || el.querySelector("input:not([type=checkbox]):not([type=file]),textarea") || el.querySelector(".dialog-footer .btn:last-child"))?.focus(),
},
  h("div", { class: "dialog-head" }, h("h2", { class: "dialog-title", id: "dlg-title" }, o.title), o.desc ? h("p", { class: "dialog-desc" }, o.desc) : null),
  Btn({ v: "ghost", size: "sm", sq: true, class: "x-close", label: "Close", onclick: closeDialog }, icon("x")),
  ...kids);
const busyRun = async (d, fn) => {
  if (d.busy) return;
  d.busy = true; d.error = "";
  render();
  try { await fn(); }
  catch (e) { d.error = e.message; }
  finally { d.busy = false; render(); }
};
const ConfirmDialog = d => {
  const ok = !d.typed || d.text === d.typed;
  return dialogShell(d, { title: d.title, desc: d.desc, alert: true },
    d.typed ? h("label", { class: "field" }, h("span", { class: "hint" }, "Type ", h("b", { class: "mono", style: "color:var(--foreground)" }, d.typed), " to confirm."),
      h("input", { class: "input mono", value: d.text || "", autocomplete: "off", spellcheck: "false", "aria-label": "Confirmation", oninput: e => { d.text = e.target.value; render(); } })) : null,
    d.error ? Alert("error", "Something went wrong", d.error) : null,
    h("div", { class: "dialog-footer" },
      h("button", { type: "button", class: "btn outline", "data-autofocus": d.typed ? null : "", onclick: closeDialog }, "Cancel"),
      Btn({ v: d.danger ? "destructive" : null, submit: true, disabled: !ok || d.busy, onclick: () => busyRun(d, async () => { await d.run(); if (S.dialog === d) closeDialog(); }) }, d.busy ? icon("loader", "spin") : null, d.confirm || "Confirm")));
};

const PRESETS = {
  Todos: [["title", "TEXT"], ["done", "BOOLEAN"], ["priority", "INTEGER"], ["due", "TEXT"]],
  Posts: [["title", "TEXT"], ["body", "TEXT"], ["published", "BOOLEAN"], ["tags", "JSON"], ["author_id", "TEXT"]],
  "Key-value": [["key", "TEXT"], ["value", "JSON"]],
  Embeddings: [["content", "TEXT"], ["vector", "JSON"], ["metadata", "JSON"]],
};
const openCreateTable = () => openDialog({ kind: "createTable", name: "", cols: [{ name: "", type: "TEXT" }], busy: false, error: "" });
const tableNameError = name => !name ? null : !isIdent(name) ? "Use letters, digits and underscores; start with a letter or underscore." : !userTable(name) ? "That name is reserved." : tableList().some(t => t.toLowerCase() === name.toLowerCase()) ? "A table with this name already exists." : null;
const createTable = d => busyRun(d, async () => {
  const name = d.name.trim();
  const cols = d.cols.filter(c => c.name.trim()).map(c => ({ name: c.name.trim(), type: c.type }));
  const r = await api("/studio/api/tables", { method: "POST", body: { name, columns: cols } });
  if (r.error) { d.error = r.error.message; return; }
  toast.ok(\`Table \${name} created\`, { desc: plural(cols.length + 1, "column") });
  closeDialog();
  await loadSchema();
  go(tableHash(name));
});
const CreateTableDialog = d => {
  const nameErr = tableNameError(d.name.trim());
  const names = d.cols.map(c => c.name.trim()).filter(Boolean);
  const colErr = i => { const n = d.cols[i].name.trim(); return !n ? null : !isIdent(n) ? "Invalid name" : n === "id" ? "id is added for you" : names.indexOf(n) !== names.lastIndexOf(n) ? "Duplicate" : null; };
  const anyColErr = d.cols.some((_, i) => colErr(i));
  const can = d.name.trim() && !nameErr && !anyColErr && !d.busy;
  if (!studioOk()) return dialogShell(d, { title: "New table", desc: "Creating tables up front needs the studio API." },
    h("label", { class: "field" }, h("span", { class: "label" }, "Name"), h("input", { class: "input mono", value: d.name, placeholder: "todos", "aria-invalid": nameErr ? "true" : null, oninput: e => { d.name = e.target.value; render(); } }), nameErr ? h("span", { class: "field-error" }, nameErr) : null),
    Alert("info", "No studio access", "You can still open the table now: it is created, with typed columns, when you insert its first row."),
    h("div", { class: "dialog-footer" },
      h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
      Btn({ submit: true, disabled: !d.name.trim() || !!nameErr, onclick: () => { const n = d.name.trim(); closeDialog(); go(tableHash(n)); } }, "Open table")));
  return dialogShell(d, { title: "New table", desc: "Pick a name and starting columns. More columns appear automatically when you insert rows with new fields.", wide: true },
    h("form", { style: "display:grid;gap:1.25rem", onsubmit: e => { e.preventDefault(); if (can) createTable(d); } },
      h("label", { class: "field" }, h("span", { class: "label" }, "Name"),
        h("input", { class: "input mono", value: d.name, placeholder: "todos", autocomplete: "off", spellcheck: "false", "aria-invalid": nameErr ? "true" : null, oninput: e => { d.name = e.target.value; render(); } }),
        nameErr ? h("span", { class: "field-error" }, nameErr) : h("span", { class: "hint" }, "Served at ", h("span", { class: "mono" }, \`/rest/v1/\${d.name.trim() || "name"}\`))),
      h("div", { class: "field" },
        h("div", { class: "row", style: "justify-content:space-between" }, h("span", { class: "label" }, "Columns"),
          h("div", { class: "row wrap", style: "gap:.25rem" }, h("span", { class: "hint hide-sm" }, "Start from:"), Object.keys(PRESETS).map(k => Btn({ key: k, v: "outline", size: "xs", onclick: () => { d.cols = PRESETS[k].map(([name, type]) => ({ name, type })); if (!d.name.trim()) d.name = k.toLowerCase().replace(/-/g, "_"); render(); } }, k)))),
        h("div", { class: "table-wrap", style: "padding:.5rem;display:grid;gap:.375rem" },
          h("div", { class: "row", key: "id", style: "gap:.375rem" },
            h("input", { class: "input sm mono grow", value: "id", disabled: true, "aria-label": "Column name" }),
            h("select", { class: "select sm", style: "width:8.5rem", disabled: true, "aria-label": "Column type" }, h("option", null, "text")),
            h("span", { style: "width:2rem;display:grid;place-items:center", title: "Primary key \u2014 a UUID is generated when you leave it empty" }, icon("key", "muted"))),
          d.cols.map((c, i) => h("div", { key: "c" + i, style: "display:grid;gap:.25rem" },
            h("div", { class: "row", style: "gap:.375rem" },
              h("input", { class: "input sm mono grow", value: c.name, placeholder: "column_name", spellcheck: "false", "aria-label": "Column name", "aria-invalid": colErr(i) ? "true" : null, oninput: e => { c.name = e.target.value; render(); }, onkeydown: e => { if (e.key === "Enter" && i === d.cols.length - 1 && c.name.trim()) { e.preventDefault(); d.cols.push({ name: "", type: "TEXT" }); render(); } } }),
              Select(c.type, TYPES.map(t => ({ value: t, label: TYPE_LABEL[t] })), v => { c.type = v; render(); }, { size: "sm", label: "Column type", style: "width:8.5rem" }),
              Btn({ v: "ghost", size: "sm", sq: true, label: "Remove column", onclick: () => { d.cols.splice(i, 1); render(); } }, icon("x"))),
            colErr(i) ? h("span", { class: "field-error" }, colErr(i)) : null)),
          h("div", null, Btn({ v: "ghost", size: "sm", onclick: () => { d.cols.push({ name: "", type: "TEXT" }); render(); } }, icon("plus"), "Add column"))),
        h("span", { class: "hint" }, "Booleans are stored as 1/0 and JSON as text; both read back typed.")),
      d.error ? Alert("error", "Couldn't create table", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: () => createTable(d) }, d.busy ? icon("loader", "spin") : null, "Create table"))));
};
const AddColumnDialog = d => {
  const exists = columnsOf(d.table).some(c => c.name === d.name.trim());
  const err = !d.name.trim() ? null : !isIdent(d.name.trim()) ? "Use letters, digits and underscores." : exists ? "That column already exists." : null;
  const submit = () => busyRun(d, async () => {
    const r = await api(\`/studio/api/tables/\${enc(d.table)}/columns\`, { method: "POST", body: { name: d.name.trim(), type: d.type } });
    if (r.error) { d.error = r.error.message; return; }
    toast.ok(\`Column \${d.name.trim()} added to \${d.table}\`);
    closeDialog();
    await loadSchema();
  });
  const can = d.name.trim() && !err && !d.busy;
  return dialogShell(d, { title: \`Add column to \${d.table}\`, desc: "Existing rows get NULL in the new column." },
    h("form", { style: "display:grid;gap:1rem", onsubmit: e => { e.preventDefault(); if (can) submit(); } },
      h("div", { class: "grid-2" },
        h("label", { class: "field" }, h("span", { class: "label" }, "Name"), h("input", { class: "input mono", value: d.name, placeholder: "column_name", spellcheck: "false", "aria-invalid": err ? "true" : null, oninput: e => { d.name = e.target.value; render(); } })),
        h("label", { class: "field" }, h("span", { class: "label" }, "Type"), Select(d.type, TYPES.map(t => ({ value: t, label: TYPE_LABEL[t] })), v => { d.type = v; render(); }, { label: "Type" }))),
      err ? h("span", { class: "field-error" }, err) : null,
      d.error ? Alert("error", "Couldn't add column", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: submit }, d.busy ? icon("loader", "spin") : null, "Add column"))));
};

const openImport = (g, file) => {
  const d = { kind: "import", g, name: "", mode: "insert", rows: null, cols: [], error: "", busy: false, done: 0 };
  openDialog(d);
  if (file) readImport(d, file);
};
const openImportNew = () => openImport(null);
const readImport = async (d, file) => {
  let text;
  try { text = await file.text(); } catch (e) { d.error = "Couldn't read the file: " + e.message; render(); return; }
  if (!d.g && !d.name.trim()) { const n = columnNames([file.name.replace(/\\.\\w+$/, "")])[0]; d.name = userTable(n) ? n : "imported"; }
  d.pasting = false;
  parseImport(d, text, file.name);
};
const parseImport = (d, text, fileName) => {
  d.fileName = fileName;
  d.error = "";
  d.rows = null;
  d.done = 0;
  d.renamed = [];
  render();
  const types = d.g ? Object.fromEntries(columnsOf(d.g.name).map(c => [c.name, c.type])) : {};
  let rows;
  const t = text.trim();
  if (!t) { if (fileName) d.error = "The file is empty."; render(); return; }
  if (/\\.(json|ndjson|jsonl)$/i.test(fileName || "") || t.startsWith("[") || t.startsWith("{")) {
    let j = tryJSON(t);
    if (!j.ok && t.startsWith("{") && t.includes("\\n")) {
      const lines = t.split(/\\r?\\n/).filter(l => l.trim()).map(tryJSON), at = lines.findIndex(l => !l.ok);
      j = at < 0 ? { ok: true, value: lines.map(l => l.value) } : { ok: false, error: \`line \${at + 1}: \${lines[at].error}\` };
    }
    if (!j.ok) { d.error = "Invalid JSON: " + j.error; render(); return; }
    const v = Array.isArray(j.value) ? j.value : Array.isArray(j.value?.data) ? j.value.data : [j.value];
    if (!v.every(x => x && typeof x === "object" && !Array.isArray(x))) { d.error = "Expected an array of objects."; render(); return; }
    const keys = [...new Set(v.flatMap(r => Object.keys(r)))];
    const names = Object.fromEntries(alignNames(columnNames(keys), types).map((n, i) => [keys[i], n]));
    d.renamed = Object.entries(names).filter(([a, b]) => a !== b);
    rows = v.map(r => Object.fromEntries(Object.entries(r).map(([k, x]) => [names[k], typeof x === "string" && types[names[k]] && types[names[k]] !== "TEXT" ? coerceImported(x, types[names[k]]) : x])));
  } else {
    const p = parseCSV(text, types);
    rows = p.rows;
    d.renamed = p.renamed;
  }
  if (!rows.length) { d.error = "No rows found. A CSV needs a header row and at least one row below it."; render(); return; }
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  d.rows = rows;
  d.cols = cols;
  d.newCols = cols.filter(c => !types[c]);
  d.hasId = cols.includes("id");
  if (!d.hasId) d.mode = "insert";
  render();
};
const runImport = d => busyRun(d, async () => {
  const g = d.g || grid(d.name.trim());
  d.done = 0;
  const prefer = d.mode === "upsert" ? "return=minimal,resolution=merge-duplicates" : "return=minimal";
  for (let i = 0; i < d.rows.length; i += 500) {
    const chunk = d.rows.slice(i, i + 500);
    const r = await api(\`/rest/v1/\${enc(g.name)}\`, { method: "POST", body: chunk, headers: { Prefer: prefer }, quiet: i > 0 });
    if (r.error) { d.error = \`Stopped after \${plural(d.done, "row")}: \${r.error.message}\`; if (d.done) { loadGrid(g, { silent: true }); scheduleSchema(); } return; }
    d.done += chunk.length;
    render();
  }
  toast.ok(\`Imported \${plural(d.done, "row")} into \${g.name}\`, { desc: d.fileName || "Pasted text" });
  closeDialog();
  if (!d.g) { await loadSchema(); go(tableHash(g.name)); return; }
  await loadGrid(g, { silent: true });
  await loadSchema();
});
const ImportDialog = d => {
  const nameErr = d.g ? null : tableNameError(d.name.trim());
  const pick = e => { const f = e.target.files?.[0]; if (f) readImport(d, f); };
  const drop = h("label", {
    class: clsx("drop", d.over && "over"), key: "drop",
    ondragover: e => { e.preventDefault(); if (!d.over) { d.over = true; render(); } },
    ondragleave: () => { d.over = false; render(); },
    ondrop: e => { e.preventDefault(); d.over = false; const f = e.dataTransfer?.files?.[0]; if (f) readImport(d, f); },
  },
    icon("upload", "lg"),
    h("b", { style: "color:var(--foreground);font-weight:500" }, d.fileName ? d.fileName : "Drop a CSV, JSON or NDJSON file, or click to browse"),
    h("span", null, d.fileName ? "Click to choose a different file" : "CSV needs a header row; commas, semicolons, tabs and | all work."),
    h("input", { type: "file", accept: ".csv,.tsv,.txt,.json,.ndjson,.jsonl,text/csv,application/json", class: "sr-only", onchange: pick }));
  const preview = d.rows ? d.rows.slice(0, 5) : [];
  const pc = d.cols.slice(0, 8);
  return dialogShell(d, { title: d.g ? \`Import into \${d.g.name}\` : "Import as a new table", desc: d.g ? "Rows are inserted in batches of 500. New fields become new columns." : "Column types come from the values. Numbers with leading zeros, such as postcodes, stay text.", wide: true },
    d.g ? null : h("label", { class: "field", key: "tn" }, h("span", { class: "label" }, "Table name"), h("input", { class: "input mono", value: d.name, placeholder: "customers", autocomplete: "off", spellcheck: "false", "aria-invalid": nameErr ? "true" : null, oninput: e => { d.name = e.target.value; render(); } }), nameErr ? h("span", { class: "field-error" }, nameErr) : null),
    d.pasting ? h("textarea", { class: "textarea mono", key: "paste", rows: 7, spellcheck: "false", "aria-label": "Rows to import", placeholder: "Paste cells from a spreadsheet, CSV or JSON", value: d.text || "", onmount: el => el.focus(), oninput: e => { d.text = e.target.value; parseImport(d, d.text, ""); } }) : drop,
    h("div", { key: "pt" }, Btn({ v: "link", size: "xs", onclick: () => { d.pasting = !d.pasting; d.rows = null; d.error = ""; d.fileName = ""; render(); } }, d.pasting ? "Choose a file instead" : "Paste text instead")),
    d.rows ? h("div", { style: "display:grid;gap:.75rem", key: "pv" },
      h("div", { class: "row wrap", style: "justify-content:space-between" },
        h("span", { class: "label" }, plural(d.rows.length, "row"), " \xB7 ", plural(d.cols.length, "column")),
        d.g && d.newCols.length ? Badge("info", \`\${d.newCols.length} new column\${d.newCols.length === 1 ? "" : "s"}\`) : null),
      d.renamed.length ? h("p", { class: "hint" }, "Renamed to valid column names: ", d.renamed.slice(0, 6).map(([a, b], i) => [i ? ", " : "", \`\${a || "(blank)"} \u2192 \`, h("span", { class: "mono" }, b)]), d.renamed.length > 6 ? \` and \${d.renamed.length - 6} more\` : "") : null,
      h("div", { class: "table-wrap", style: "max-height:14rem" },
        h("table", { class: "tbl" },
          h("thead", null, h("tr", null, pc.map(c => h("th", { key: c }, h("span", { class: "row", style: "gap:.25rem" }, c, d.g && d.newCols.includes(c) ? Badge("info", "new") : null))), d.cols.length > 8 ? h("th", null, \`+\${d.cols.length - 8}\`) : null)),
          h("tbody", null, preview.map((r, i) => h("tr", { key: i }, pc.map(c => h("td", { key: c, title: titleFor(r[c]) }, valueView(r[c]))), d.cols.length > 8 ? h("td", null) : null))))),
      h("div", { class: "row wrap", style: "justify-content:space-between" },
        !d.g ? null : Toggle([{ id: "insert", label: "Insert new rows" }, { id: "upsert", label: "Upsert by id", title: d.hasId ? "Rows whose id exists are updated" : "Needs an id column" }], d.mode, m => { if (m === "upsert" && !d.hasId) return; d.mode = m; render(); }, { size: "sm", label: "Import mode" }),
        h("span", { class: "hint" }, d.mode === "upsert" ? "Existing ids are updated, others inserted." : d.hasId && !d.g ? "Ids come from the file." : d.hasId ? "Rows with an existing id will fail." : "Each row gets a new UUID.")),
      d.busy || d.done ? h("div", { style: "display:grid;gap:.375rem" }, h("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(d.rows.length), "aria-valuenow": String(d.done) }, h("i", { style: \`width:\${(d.done / d.rows.length) * 100}%\` })), h("span", { class: "hint" }, \`\${num(d.done)} of \${num(d.rows.length)}\`)) : null) : null,
    d.error ? Alert("error", "Import problem", d.error) : null,
    h("div", { class: "dialog-footer" },
      h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
      Btn({ submit: true, disabled: !d.rows || d.busy || (!d.g && (!d.name.trim() || !!nameErr)), onclick: () => runImport(d) }, d.busy ? icon("loader", "spin") : icon("upload"), d.rows ? \`Import \${plural(d.rows.length, "row")}\` : "Import")));
};

const AddUserDialog = d => {
  const meta = d.meta.trim() ? tryJSON(d.meta) : { ok: true, value: undefined };
  const metaErr = !meta.ok ? "Invalid JSON" : meta.value !== undefined && (typeof meta.value !== "object" || Array.isArray(meta.value) || meta.value === null) ? "Must be a JSON object" : null;
  const can = /\\S+@\\S+\\.\\S+/.test(d.email) && d.password.length >= 6 && !metaErr && !d.busy;
  const submit = () => busyRun(d, async () => {
    const r = await fetch("/auth/v1/signup", { method: "POST", headers: { apikey: "local", "Content-Type": "application/json" }, body: JSON.stringify({ email: d.email.trim(), password: d.password, ...(meta.value ? { data: meta.value } : {}) }) });
    const j = tryJSON(await r.text()).value;
    logReq({ method: "POST", path: "/auth/v1/signup", status: r.status, ms: 0, req: { email: d.email.trim(), password: "x" }, res: j });
    if (!r.ok || j?.error) { d.error = j?.error?.message || j?.error || j?.msg || \`HTTP \${r.status}\`; return; }
    toast.ok("User created", { desc: d.email.trim() });
    closeDialog();
    await loadUsers();
  });
  return dialogShell(d, { title: "Add user", desc: "Creates an email account, exactly as a sign-up would. Your own session is unchanged." },
    h("form", { style: "display:grid;gap:1rem", onsubmit: e => { e.preventDefault(); if (can) submit(); } },
      h("label", { class: "field" }, h("span", { class: "label" }, "Email"), h("input", { class: "input", type: "email", autocomplete: "off", value: d.email, placeholder: "user@example.com", oninput: e => { d.email = e.target.value; render(); } })),
      h("div", { class: "field" }, h("span", { class: "label" }, "Password"),
        PasswordInput(d, "password"),
        d.password && d.password.length < 6 ? h("span", { class: "field-error" }, "At least 6 characters") : null),
      h("label", { class: "field" }, h("span", { class: "label" }, "User metadata ", h("span", { class: "muted", style: "font-weight:400" }, "optional")),
        h("textarea", { class: "textarea mono", rows: 3, value: d.meta, placeholder: '{ "name": "Ada" }', "aria-invalid": metaErr ? "true" : null, oninput: e => { d.meta = e.target.value; render(); } }),
        metaErr ? h("span", { class: "field-error" }, metaErr) : null),
      d.error ? Alert("error", "Couldn't create user", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: submit }, d.busy ? icon("loader", "spin") : null, "Create user"))));
};

const afterSignIn = () => {
  const u = S.session?.user;
  toast.ok("Signed in", { desc: u?.email || \`Anonymous \${shortId(u?.id)}\` });
  closeDialog();
  if (S.usersState !== "locked") loadUsers();
  if (S.route.page === "table") loadGrid(grid(S.route.table), { silent: true });
};
const SessionDialog = d => {
  const signup = d.mode === "signup";
  const can = d.email && d.password && !d.busy;
  const submitEmail = () => busyRun(d, async () => {
    if (signup) {
      const r = await api("/auth/v1/signup", { method: "POST", body: { email: d.email.trim(), password: d.password } });
      if (r.error) { d.error = r.error.message; return; }
      const s = sessionOf(r);
      if (s) { setSession(s); afterSignIn(); return; }
    }
    const res = await emailSignIn(d.email.trim(), d.password);
    if (res.error) { d.error = res.error; return; }
    afterSignIn();
  });
  const anon = () => busyRun(d, async () => { const res = await anonymousSignIn(); if (res.error) { d.error = res.error; return; } afterSignIn(); });
  const importKey = e => {
    const f = e.target.files?.[0];
    if (!f) return;
    busyRun(d, async () => {
      const j = tryJSON(await f.text());
      if (!j.ok || typeof j.value?.pubkey !== "string" || typeof j.value?.privkey !== "string") { d.error = "Expected a JSON file with pubkey and privkey."; return; }
      localStorage.setItem("_bb_pubkey", j.value.pubkey);
      localStorage.setItem("_bb_privkey", j.value.privkey);
      const res = await keypairSignIn();
      if (res.error) { d.error = res.error; return; }
      afterSignIn();
    });
  };
  const pub = (() => { try { return localStorage.getItem("_bb_pubkey"); } catch { return null; } })();
  return dialogShell(d, { title: S.session ? "Switch user" : "Sign in as a user", desc: "The GUI sends its requests as this user, so your hooks and access rules apply just as they would in your app." },
    Tabs([{ id: "email", label: "Email", icon: "user" }, { id: "anon", label: "Anonymous keypair", icon: "key" }], d.tab, t => { d.tab = t; d.error = ""; render(); }, "Sign-in method"),
    d.tab === "email" ? h("form", { key: "em", style: "display:grid;gap:1rem", onsubmit: e => { e.preventDefault(); if (can) submitEmail(); } },
      h("label", { class: "field" }, h("span", { class: "label" }, "Email"), h("input", { class: "input", type: "email", autocomplete: "username", value: d.email || "", placeholder: "you@example.com", oninput: e => { d.email = e.target.value; render(); } })),
      h("label", { class: "field" }, h("span", { class: "label" }, "Password"), h("input", { class: "input", type: "password", autocomplete: signup ? "new-password" : "current-password", value: d.password || "", oninput: e => { d.password = e.target.value; render(); } })),
      h("label", { class: "row", style: "font-size:.875rem" }, h("input", { type: "checkbox", class: "checkbox", checked: signup, onchange: e => { d.mode = e.target.checked ? "signup" : "signin"; render(); } }), "Create this account first"),
      d.error ? Alert("error", signup ? "Couldn't sign up" : "Couldn't sign in", d.error) : null,
      h("div", { class: "dialog-footer" },
        h("button", { type: "button", class: "btn outline", onclick: closeDialog }, "Cancel"),
        Btn({ submit: true, disabled: !can, onclick: submitEmail }, d.busy ? icon("loader", "spin") : icon("log-in"), signup ? "Sign up and sign in" : "Sign in")))
      : h("div", { key: "an", style: "display:grid;gap:1rem" },
        h("p", { class: "dialog-desc" }, "An Ed25519 keypair is created and kept in this browser. The public key is the identity; no email or password needed."),
        pub ? h("div", { class: "kv" }, h("dt", null, "Saved key"), h("dd", { class: "mono" }, shortId(pub))) : null,
        d.error ? Alert("error", "Couldn't sign in", d.error) : null,
        h("div", { class: "dialog-footer" },
          h("label", { class: "btn ghost sm left", title: "Import a keypair file" }, icon("upload"), "Import", h("input", { type: "file", accept: ".json,application/json", class: "sr-only", onchange: importKey })),
          pub ? Btn({ v: "ghost", size: "sm", onclick: exportKeypair }, icon("download"), "Export") : null,
          pub ? Btn({ v: "ghost", size: "sm", onclick: () => openDialog({ kind: "confirm", danger: true, title: "Forget this keypair?", desc: "Without an exported copy you can never sign in as this anonymous user again.", confirm: "Forget keypair", run: () => { localStorage.removeItem("_bb_pubkey"); localStorage.removeItem("_bb_privkey"); toast("Keypair removed from this browser"); } }) }, icon("trash"), "Forget") : null,
          Btn({ submit: true, disabled: d.busy, onclick: anon }, d.busy ? icon("loader", "spin") : icon("key"), pub ? "Sign in with saved key" : "Create keypair and sign in"))));
};

const SHORTCUTS = [
  ["General", [[[MOD, "K"], "Search tables, pages and actions"], [[MOD, "B"], "Toggle sidebar"], [["?"], "Show shortcuts"], [["/"], "Focus search"], [["Esc"], "Close the topmost panel"], [[MOD, "Z"], "Undo the last edit"], [[MOD, "\u21B5"], "Submit the open form, or send in API Explorer"]]],
  ["Go to", [[["G", "O"], "Overview"], [["G", "U"], "Users"], [["G", "R"], "Realtime"], [["G", "Q"], "SQL Editor"], [["G", "A"], "API Explorer"], [["G", "L"], "Request log"], [["G", "S"], "Settings"]]],
  ["Table editor", [[["N"], "Add row"], [["R"], "Refresh"], [["F"], "Filters"], [["["], "Previous page"], [["]"], "Next page"], [["\u2191", "\u2193", "\u2190", "\u2192"], "Move between cells"], [["\u21B5"], "Edit cell (or type to start)"], [["\u21E7", "\u21B5"], "Open the row"], [["Space"], "Select row (\u21E7 for a range)"], [[MOD, "A"], "Select the page"], [["Del"], "Set cell to NULL, or delete selected rows"], [[MOD, "Del"], "Delete row"], [[MOD, "C"], "Copy cell"], [[MOD, "V"], "Paste cells from a spreadsheet"]]],
  ["SQL Editor", [[["Tab"], "Take the suggestion"], [[MOD, "Space"], "Show suggestions"], [[MOD, "/"], "Comment or uncomment"], [[MOD, "\u21B5"], "Run"]]],
  ["While editing a cell", [[["\u21B5"], "Save and move down"], [["Tab"], "Save and move right"], [["Esc"], "Cancel"]]],
];
const ShortcutsDialog = d => dialogShell(d, { title: "Keyboard shortcuts", wide: true },
  h("div", { class: "grid-2", style: "align-items:start" }, SHORTCUTS.map(([group, list]) => h("div", { key: group, style: "display:grid;gap:.25rem" },
    h("div", { class: "menu-label", style: "padding-left:0" }, group),
    h("div", { class: "shortcuts" }, list.map(([keys, label]) => h("div", { class: "row", key: label }, h("span", null, label), Kbd(...keys))))))));
const DialogView = () => {
  const d = S.dialog;
  switch (d.kind) {
    case "confirm": return ConfirmDialog(d);
    case "prompt": return PromptDialog(d);
    case "editUser": return EditUserDialog(d);
    case "createTable": return CreateTableDialog(d);
    case "addColumn": return AddColumnDialog(d);
    case "import": return ImportDialog(d);
    case "addUser": return AddUserDialog(d);
    case "session": return SessionDialog(d);
    case "shortcuts": return ShortcutsDialog(d);
    default: return dialogShell(d, { title: "Unknown dialog" });
  }
};

const draftOf = (g, row) => columnsOf(g.name).map(c => {
  const v = row ? row[c.name] : undefined;
  const text = v == null ? "" : c.type === "JSON" || (v && typeof v === "object") ? pretty(v) : String(v);
  return { name: c.name, type: c.type, text, isNull: !!row && v == null, touched: false, multi: c.type === "TEXT" && (text.length > 60 || text.includes("\\n")), original: v };
});
const openRowSheet = (g, row, focusCol) => {
  if (!S.sheet) S.sheetReturn = document.activeElement;
  S.sheet = { kind: "row", mode: "edit", g, table: g.name, row, draft: draftOf(g, row), focusCol, view: "fields", extra: { name: "", type: "TEXT" } };
  S.menu = null;
  render();
};
const openInsertSheet = g => {
  if (!S.sheet) S.sheetReturn = document.activeElement;
  S.sheet = { kind: "row", mode: "insert", g, table: g.name, row: null, draft: draftOf(g, null), view: "fields", another: LS.get("addAnother", false), extra: { name: "", type: "TEXT" } };
  S.menu = null;
  render();
};
const closeSheet = () => {
  if (!S.sheet) return;
  S.sheet = null;
  render();
  refocus(S.sheetReturn);
};
const sheetDirty = s => {
  if (!s || s.kind !== "row" || s.busy) return false;
  if (s.mode === "insert") return s.draft.some(f => f.touched && (f.isNull || f.text.trim()));
  const { out, errors } = sheetChanges(s);
  return Object.keys(out).length + Object.keys(errors).length > 0;
};
const leaveSheet = () => {
  if (!sheetDirty(S.sheet)) { closeSheet(); return; }
  openDialog({ kind: "confirm", danger: true, title: "Discard your changes?", desc: S.sheet.mode === "insert" ? "This row hasn't been added yet." : "Your edits to this row haven't been saved.", confirm: "Discard", run: closeSheet });
};
const stepRow = (s, dir) => {
  const next = s.g.rows[s.g.rows.indexOf(s.row) + dir];
  if (!next || sheetDirty(s)) return;
  s.row = next; s.draft = draftOf(s.g, next);
  render();
};
const fieldValue = f => {
  if (f.isNull) return { ok: true, value: null };
  if (f.type === "TEXT" && typeof f.original !== "string" && f.original != null) return parseInput(f.text, "TEXT", f.original);
  return parseInput(f.text, f.type);
};
const sheetChanges = s => {
  const out = {}, errors = {};
  for (const f of s.draft) {
    if (s.mode === "edit" && f.name === "id") continue;
    if (s.mode === "insert" && !f.isNull && f.text.trim() === "" && !(f.type === "TEXT" && f.touched && f.name !== "id")) continue;
    const r = fieldValue(f);
    if (!r.ok) { errors[f.name] = r.error; continue; }
    if (s.mode === "edit" && sameValue(r.value, f.original)) continue;
    out[f.name] = r.value;
  }
  return { out, errors };
};
const saveSheet = async () => {
  const s = S.sheet;
  if (!s || s.busy) return;
  const g = s.g;
  const { out, errors } = sheetChanges(s);
  if (Object.keys(errors).length) { s.draft.forEach(f => { f.touched = true; }); toast.error("Fix the highlighted fields", Object.entries(errors).map(([k, v]) => \`\${k}: \${v}\`).join("; ")); render(); return; }
  if (s.mode === "edit" && !Object.keys(out).length) { toast("No changes to save"); closeSheet(); return; }
  s.busy = true;
  render();
  try {
    if (s.mode === "edit") {
      const known = new Set(tableInfo(g.name)?.columns.map(c => c.name) || []);
      const fresh = s.draft.filter(f => f.isNew && f.name in out && !known.has(f.name));
      if (fresh.length && !studioOk()) { toast.error("New fields need the studio API", "Add the column from the Columns tab, or insert a new row with that field."); return; }
      for (const f of fresh) {
        const r = await api(\`/studio/api/tables/\${enc(g.name)}/columns\`, { method: "POST", body: { name: f.name, type: f.type } });
        if (r.error) { toast.error(\`Couldn't add column \${f.name}\`, r.error.message); return; }
      }
      if (fresh.length) await loadSchema();
      const before = Object.fromEntries(Object.keys(out).map(k => [k, s.row[k] ?? null]));
      const saved = await patchRow(g, s.row.id, out);
      if (!saved) return;
      if (typeof saved === "object") Object.assign(s.row, saved);
      const id = s.row.id;
      toast.ok(\`Saved \${plural(Object.keys(out).length, "change")}\`, { action: { label: "Undo", run: () => patchRow(g, id, before) } });
      if (S.sheet === s) closeSheet();
    } else {
      const r = await api(\`/rest/v1/\${enc(g.name)}\`, { method: "POST", body: out });
      if (r.error) { toast.error("Couldn't add row", r.error.message); return; }
      const created = Array.isArray(r.data) ? r.data[0] : null;
      if (created?.id != null) flashRow(g, created.id);
      toast.ok("Row added", created ? { action: { label: "Open", run: () => openRowSheet(g, created) } } : {});
      loadGrid(g, { silent: true });
      scheduleSchema();
      if (s.another && S.sheet === s) { s.draft = draftOf(g, null); s.focusFirst = true; }
      else if (S.sheet === s) closeSheet();
    }
  } finally { s.busy = false; render(); }
};
const FieldFor = (s, f) => {
  const v = fieldValue(f);
  const err = f.touched && !v.ok ? v.error : null;
  const id = "fld-" + f.name;
  const set = text => { f.text = text; f.touched = true; render(); };
  const readOnly = s.mode === "edit" && f.name === "id";
  const autoFocus = s.focusCol ? s.focusCol === f.name : null;
  const mount = autoFocus ? el => { el.focus(); s.focusCol = null; } : null;
  let input;
  if (readOnly) input = h("div", { class: "row" }, h("input", { class: "input mono grow", id, value: f.text, readonly: true }), Btn({ v: "outline", sq: true, label: "Copy id", onclick: () => copy(f.text, "Id copied") }, icon("copy")));
  else if (f.type === "BOOLEAN") input = h("div", { class: "row" }, Toggle([{ id: "true", label: "true" }, { id: "false", label: "false" }], f.isNull ? null : f.text.toLowerCase(), t => { f.text = t; f.isNull = false; f.touched = true; render(); }, { size: "sm", label: f.name }), s.mode === "insert" && f.text ? Btn({ v: "ghost", size: "xs", onclick: () => set("") }, "Clear") : null);
  else if (f.type === "JSON" || f.multi) input = h("textarea", { class: clsx("textarea", f.type !== "TEXT" && "mono"), id, rows: f.type === "JSON" ? Math.min(14, Math.max(4, f.text.split("\\n").length + 1)) : 5, value: f.text, disabled: f.isNull, spellcheck: f.type === "TEXT" ? "true" : "false", "aria-invalid": err ? "true" : null, placeholder: f.type === "JSON" ? '{ "key": "value" }' : null, oninput: e => set(e.target.value), onmount: mount });
  else input = h("input", { class: clsx("input", f.type !== "TEXT" && "mono"), id, value: f.text, disabled: f.isNull, inputmode: f.type === "INTEGER" ? "numeric" : f.type === "REAL" ? "decimal" : null, "aria-invalid": err ? "true" : null, placeholder: s.mode === "insert" && f.name === "id" ? "Leave empty to generate a UUID" : f.isNull ? "NULL" : "", spellcheck: "false", oninput: e => { f.text = e.target.value; f.touched = true; if (f.type === "TEXT" && !f.multi && f.text.length > 60) f.multi = true; render(); }, onmount: mount });
  return h("div", { class: "field", key: "f:" + f.name },
    h("div", { class: "row", style: "justify-content:space-between" },
      h("label", { class: "label", for: id }, icon(TYPE_ICON[f.type], "sm muted"), h("span", { class: "mono truncate" }, f.name), Badge("outline", TYPE_LABEL[f.type]), f.isNew ? Badge("info", "new") : null),
      h("div", { class: "row", style: "gap:.25rem" },
        f.type === "JSON" && !f.isNull && v.ok && v.value != null ? Btn({ v: "ghost", size: "xs", onclick: () => set(pretty(v.value)) }, "Format") : null,
        f.type === "TEXT" && !readOnly && /(_at|_on|date|time)$/i.test(f.name) ? Btn({ v: "ghost", size: "xs", title: "Fill in the current time", onclick: () => { f.isNull = false; set(new Date().toISOString()); } }, "Now") : null,
        f.type === "TEXT" && !readOnly && !f.isNull ? Btn({ v: "ghost", size: "xs", sq: true, label: f.multi ? "Single line" : "Multi-line", title: f.multi ? "Single line" : "Multi-line", onclick: () => { f.multi = !f.multi; render(); } }, icon(f.multi ? "chevron-up" : "chevron-down")) : null,
        s.mode === "edit" && !readOnly ? Btn({ v: "ghost", size: "xs", pressed: f.isNull, title: "Set this field to NULL", onclick: () => { f.isNull = !f.isNull; f.touched = true; render(); } }, "NULL") : null)),
    input,
    err ? h("span", { class: "field-error" }, err) : s.mode === "edit" && f.touched && !readOnly && v.ok && !sameValue(v.value, f.original) ? h("span", { class: "hint", style: "color:var(--info)" }, "Changed") : null);
};
const addExtraField = s => {
  const n = s.extra.name.trim();
  if (!isIdent(n) || s.draft.some(f => f.name === n)) return;
  s.draft.push({ name: n, type: s.extra.type, text: s.extra.type === "BOOLEAN" ? "false" : "", isNull: false, touched: true, multi: false, isNew: true, original: undefined });
  s.extra = { name: "", type: "TEXT" };
  s.focusCol = n;
  render();
};
const RowSheet = s => {
  const g = s.g;
  const edit = s.mode === "edit";
  const { out } = sheetChanges(s);
  const changed = Object.keys(out).length;
  const xn = s.extra.name.trim();
  const xErr = xn && (!isIdent(xn) ? "Invalid name" : s.draft.some(f => f.name === xn) ? "Already a field" : null);
  return h("aside", {
    class: "sheet", key: "sheet:row", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title",
    onmount: el => { if (!s.focusCol) (el.querySelector(".sheet-body input:not([readonly]):not(:disabled),.sheet-body textarea:not(:disabled)") || el.querySelector(".sheet-body button"))?.focus(); },
    ref: el => { if (s.focusFirst) { s.focusFirst = false; requestAnimationFrame(() => el.querySelector(".sheet-body input:not([readonly]),.sheet-body textarea")?.focus()); } },
  },
    h("div", { class: "sheet-head" },
      h("h2", { class: "dialog-title", id: "sheet-title" }, edit ? "Edit row" : \`Add row to \${g.name}\`),
      h("p", { class: "dialog-desc" }, edit ? ["In ", h("span", { class: "mono" }, g.name), " \xB7 ", h("span", { class: "mono" }, shortId(s.row.id))] : "Empty fields are left out; the server fills in id and defaults."),
      edit ? h("div", { class: "row", style: "margin-top:.5rem;justify-content:space-between" }, Tabs([{ id: "fields", label: "Fields" }, { id: "json", label: "JSON" }], s.view, v => { s.view = v; render(); }, "Row view"),
        h("div", { class: "row", style: "gap:.25rem" }, [[-1, "chevron-up", "Previous row"], [1, "chevron-down", "Next row"]].map(([dir, ic, label]) => Btn({ key: label, v: "outline", size: "sm", sq: true, label, title: changed ? "Save or undo your changes first" : label, disabled: changed > 0 || !g.rows.includes(s.row) || !g.rows[g.rows.indexOf(s.row) + dir], onclick: () => stepRow(s, dir) }, icon(ic))))) : null,
      Btn({ v: "ghost", size: "sm", sq: true, class: "x-close", label: "Close", onclick: leaveSheet }, icon("x"))),
    h("form", { class: "sheet-body", onsubmit: e => { e.preventDefault(); saveSheet(); } },
      s.view === "json" && edit ? Code(pretty(s.row), { json: true, max: "none", key: "json" })
        : [
          s.draft.map(f => FieldFor(s, f)),
          edit && s.row.id != null && referencing(g.name).length ? h("div", { class: "field", key: "refs" }, h("span", { class: "label" }, "Related rows"),
            h("div", { class: "row wrap" }, referencing(g.name).map(r => h("a", { key: r.table + r.col, class: "btn outline sm", href: filteredHash(r.table, r.col, s.row.id), onclick: e => { if (changed) { e.preventDefault(); leaveSheet(); } else closeSheet(); } }, icon("table"), r.table, h("span", { class: "muted mono" }, r.col))))) : null,
          h("div", { class: "field", key: "extra", style: "border-top:1px dashed var(--border);padding-top:1rem" },
            h("span", { class: "label" }, "Add a field"),
            h("div", { class: "row" },
              h("input", { class: "input sm mono grow", placeholder: "field_name", value: s.extra.name, "aria-label": "New field name", "aria-invalid": xErr ? "true" : null, oninput: e => { s.extra.name = e.target.value; render(); }, onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); addExtraField(s); } } }),
              Select(s.extra.type, TYPES.map(t => ({ value: t, label: TYPE_LABEL[t] })), v => { s.extra.type = v; render(); }, { size: "sm", label: "New field type", style: "width:7.5rem" }),
              Btn({ v: "outline", size: "sm", disabled: !xn || !!xErr, onclick: () => addExtraField(s) }, icon("plus"), "Add")),
            h("span", { class: xErr ? "field-error" : "hint" }, xErr || (edit ? "Creates the column, then saves the value." : "New fields become new columns when the row is inserted."))),
        ]),
    h("div", { class: "sheet-foot" },
      edit ? Btn({ v: "outline", size: "sm", sq: true, label: "Delete row", title: "Delete row", onclick: () => confirmDelete(g, [s.row]) }, icon("trash")) : null,
      edit ? Btn({ v: "outline", size: "sm", sq: true, label: "Copy as JSON", title: "Copy as JSON", onclick: () => copy(pretty(s.row), "Row copied as JSON") }, icon("braces")) : null,
      !edit ? h("label", { class: "row", style: "font-size:.875rem" }, h("input", { type: "checkbox", class: "checkbox", checked: s.another, onchange: e => { s.another = e.target.checked; LS.set("addAnother", s.another); render(); } }), "Add another") : null,
      h("div", { class: "grow" }),
      h("button", { type: "button", class: "btn outline", onclick: leaveSheet }, "Cancel"),
      Btn({ submit: true, disabled: s.busy || (edit && !changed), title: \`Save  \${MOD} \u21B5\`, onclick: saveSheet }, s.busy ? icon("loader", "spin") : null, edit ? (changed ? \`Save \${plural(changed, "change")}\` : "Save") : "Add row")));
};
const UserSheet = s => {
  const u = s.user;
  const meta = typeof u.meta === "string" ? tryJSON(u.meta).value : u.meta;
  return h("aside", { class: "sheet", key: "sheet:user", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title", onmount: el => el.querySelector(".x-close")?.focus() },
    h("div", { class: "sheet-head" },
      h("div", { class: "row", style: "gap:.75rem" }, avatar(u.email || u.id, u.email, "lg"),
        h("div", { style: "display:grid;min-width:0" }, h("h2", { class: "dialog-title truncate", id: "sheet-title" }, u.email || "Anonymous user"), h("span", { class: "mono muted truncate", style: "font-size:.75rem" }, u.id))),
      Btn({ v: "ghost", size: "sm", sq: true, class: "x-close", label: "Close", onclick: closeSheet }, icon("x"))),
    h("div", { class: "sheet-body" },
      h("dl", { class: "kv" },
        h("dt", null, "Provider"), h("dd", null, u.email ? "Email and password" : "Ed25519 keypair"),
        h("dt", null, "Role"), h("dd", null, u.role || "authenticated"),
        h("dt", null, "Created"), h("dd", { title: stamp(u.created) }, stamp(u.created) || "\u2014"),
        h("dt", null, "Last sign-in"), h("dd", { title: stamp(u.last_sign_in) }, u.last_sign_in ? \`\${ago(u.last_sign_in)} \xB7 \${stamp(u.last_sign_in)}\` : "\u2014"),
        h("dt", null, "Updated"), h("dd", null, stamp(u.updated) || "\u2014")),
      h("div", { class: "field" }, h("span", { class: "label" }, "User metadata"), Code(pretty(meta ?? {}), { json: true })),
      h("div", { class: "field" }, h("span", { class: "label" }, "Raw record"), Code(pretty(u), { json: true, max: "20rem" }))),
    h("div", { class: "sheet-foot" },
      Btn({ size: "sm", onclick: () => openEditUser(u) }, icon("pencil"), "Edit"),
      u.email ? Btn({ v: "outline", size: "sm", onclick: () => openSetPassword(u) }, icon("lock"), "Set password") : null,
      Btn({ v: "outline", size: "sm", sq: true, label: "Copy id", title: "Copy id", onclick: () => copy(u.id, "User id copied") }, icon("copy")),
      Btn({ v: "outline", size: "sm", sq: true, label: "Sign out everywhere", title: "Sign out everywhere", onclick: () => signOutUser(u) }, icon("log-out")),
      h("div", { class: "grow" }),
      Btn({ v: "destructive", size: "sm", onclick: () => confirmDeleteUser(u) }, icon("trash"), "Delete")));
};
const SheetView = () => S.sheet.kind === "user" ? UserSheet(S.sheet) : RowSheet(S.sheet);

const openPalette = () => {
  if (S.palette) return;
  S.paletteReturn = document.activeElement;
  S.palette = { q: "", i: 0 };
  S.menu = null;
  S.popover = null;
  render();
};
const closePalette = () => { if (!S.palette) return; S.palette = null; render(); refocus(S.paletteReturn); };
const fuzzy = (text, q) => {
  if (!q) return 1;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 4;
  if (t.split(/[\\s_\\-/.]+/).some(w => w.startsWith(q))) return 3;
  if (t.includes(q)) return 2;
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
};
const paletteItems = q => {
  const g = S.route.page === "table" ? grid(S.route.table) : null;
  const groups = [
    ["Pages", PAGES.map(p => ({ label: p.label, icon: p.icon, run: () => go(p.hash), end: S.route.page === p.id ? "current" : null }))],
    ["Tables", [...tableList()].sort((a, b) => (S.recent.indexOf(a) >>> 0) - (S.recent.indexOf(b) >>> 0)).map(t => ({ label: t, icon: "table", run: () => go(tableHash(t)), end: tableInfo(t) ? plural(tableInfo(t).count, "row") : null, mono: true }))],
    ["Actions", [
      { label: "Create a new table", icon: "plus", run: openCreateTable },
      { label: "Import a file as a new table", icon: "upload", run: openImportNew },
      studioOk() && !["customers", "orders", "articles"].some(t => tableList().includes(t)) ? { label: "Load sample data", icon: "sparkles", run: loadSample } : null,
      undoStack.length ? { label: \`Undo: \${undoStack.at(-1).title}\`, icon: "undo", run: undoLast } : null,
      g ? { label: \`Add a row to \${g.name}\`, icon: "plus", run: () => openInsertSheet(g) } : null,
      g ? { label: \`Import into \${g.name}\`, icon: "upload", run: () => openImport(g) } : null,
      g ? { label: \`Export \${g.name} as CSV\`, icon: "download", run: () => exportRows(g, "all", "csv") } : null,
      { label: "Add a user", icon: "users", run: () => openDialog({ kind: "addUser", email: "", password: "", meta: "" }) },
      S.session ? { label: "Sign out", icon: "log-out", run: () => signOut() } : { label: "Sign in as a user", icon: "log-in", run: () => openDialog({ kind: "session", tab: "email" }) },
      { label: "Refresh data", icon: "refresh", run: refreshPage },
      { label: \`Switch to \${isDark() ? "light" : "dark"} theme\`, icon: isDark() ? "sun" : "moon", run: () => setTheme(isDark() ? "light" : "dark") },
      { label: "Use the system theme", icon: "monitor", run: () => setTheme("system") },
      { label: \`\${S.density === "compact" ? "Comfortable" : "Compact"} density\`, icon: "columns", run: () => setDensity(S.density === "compact" ? "comfortable" : "compact") },
      { label: "Toggle sidebar", icon: "panel", run: toggleSidebar },
      { label: "Copy TypeScript types", icon: "braces", run: copyTypes },
      { label: "Download a database backup", icon: "download", run: downloadBackup },
      { label: "Copy server URL", icon: "copy", run: () => copy(ORIGIN, "Server URL copied") },
    ].filter(Boolean)],
    ["Saved queries", S.sql.saved.map(x => ({ label: x.name, icon: "bookmark", run: () => { go("#/sql"); setSql(x.q); } }))],
    ["Help", [
      { label: "Keyboard shortcuts", icon: "keyboard", run: () => openDialog({ kind: "shortcuts" }) },
      { label: "Open the docs", icon: "book", run: () => open("/docs", "_blank", "noopener") },
    ]],
  ];
  const out = [];
  for (const [group, items] of groups) {
    const scored = items.map(it => ({ ...it, group, s: fuzzy(it.label, q) })).filter(it => it.s > 0);
    if (q) scored.sort((a, b) => b.s - a.s);
    out.push(...(q || group !== "Tables" ? scored : scored.slice(0, 8)));
  }
  const raw = S.palette.q.trim();
  if (raw && isIdent(raw) && userTable(raw) && !tableList().includes(raw)) out.push({ group: "Tables", label: \`Open table \u201C\${raw}\u201D\`, icon: "arrow-right", run: () => go(tableHash(raw)), end: "not listed" });
  return out;
};
const runPalette = it => { if (!it) return; closePalette(); it.run(); };
const PaletteView = () => {
  const p = S.palette;
  const items = paletteItems(p.q.trim().toLowerCase());
  if (p.i >= items.length) p.i = Math.max(0, items.length - 1);
  let lastGroup = null;
  return h("div", { class: "cmdk", key: "palette", role: "dialog", "aria-modal": "true", "aria-label": "Command palette" },
    h("div", { class: "cmdk-input" }, icon("search"),
      h("input", {
        value: p.q, placeholder: "Search tables, pages and actions\u2026", role: "combobox", "aria-expanded": "true", "aria-controls": "cmdk-list", "aria-activedescendant": items[p.i] ? "cmdk-" + p.i : null, spellcheck: "false", autocomplete: "off",
        onmount: el => el.focus(),
        oninput: e => { p.q = e.target.value; p.i = 0; render(); },
        onkeydown: e => {
          if (e.key === "ArrowDown") { e.preventDefault(); p.i = (p.i + 1) % Math.max(1, items.length); render(); }
          else if (e.key === "ArrowUp") { e.preventDefault(); p.i = (p.i - 1 + items.length) % Math.max(1, items.length); render(); }
          else if (e.key === "Enter") { e.preventDefault(); runPalette(items[p.i]); }
        },
      }), Kbd("esc")),
    h("div", { class: "cmdk-list", id: "cmdk-list", role: "listbox" },
      !items.length ? h("div", { class: "cmdk-empty" }, "No results for \u201C", p.q, "\u201D") : null,
      items.map((it, i) => {
        const head = it.group !== lastGroup ? h("div", { class: "cmdk-group", key: "g:" + it.group }, it.group) : null;
        lastGroup = it.group;
        return [head, h("button", {
          type: "button", class: "cmdk-item", key: \`\${it.group}:\${it.label}\`, id: "cmdk-" + i, role: "option", tabindex: "-1", "aria-selected": String(i === p.i),
          onclick: () => runPalette(it), onmousemove: () => { if (p.i !== i) { p.i = i; render(); } },
          ref: i === p.i ? el => scrollInto(el, el.parentElement, { top: 4, bottom: 4 }) : null,
        }, icon(it.icon), h("span", { class: clsx("truncate", it.mono && "mono") }, it.label), it.end ? h("span", { class: "end" }, it.end) : null)];
      })),
    h("div", { class: "cmdk-foot" }, h("span", null, Kbd("\u2191", "\u2193"), "navigate"), h("span", null, Kbd("\u21B5"), "open"), h("span", { class: "hide-sm" }, Kbd("?"), "all shortcuts")));
};

const Toaster = () => h("div", { class: clsx("toaster", S.sheet && "raised"), key: "toaster", role: "region", "aria-label": "Notifications", "aria-live": "polite" },
  S.toasts.map(t => h("div", { class: "toast " + t.kind, key: "t" + t.id, role: t.kind === "error" ? "alert" : "status", onmouseenter: () => clearTimeout(t.timer), onmouseleave: () => { t.timer = setTimeout(() => dismiss(t.id), 2500); } },
    icon(t.kind === "success" ? "circle-check" : t.kind === "error" ? "circle-x" : "info"),
    h("div", { class: "t-body" }, h("div", { class: "t-title" }, t.title), t.desc ? h("div", { class: "t-desc" }, t.desc) : null),
    t.action ? Btn({ v: "outline", size: "xs", onclick: () => runToastAction(t) }, t.action.label === "Undo" ? icon("undo") : null, t.action.label) : null,
    Btn({ v: "ghost", size: "xs", sq: true, class: "t-x", label: "Dismiss", onclick: () => dismiss(t.id) }, icon("x")))));

const Page = () => {
  switch (S.route.page) {
    case "table": return TablePage();
    case "users": return UsersPage();
    case "realtime": return RealtimePage();
    case "sql": return SqlPage();
    case "api": return ApiPage();
    case "logs": return LogsPage();
    case "settings": return SettingsPage();
    default: return Overview();
  }
};
const checkHealth = async () => {
  let ok = false;
  try { ok = (await fetch("/healthz", { cache: "no-store" })).ok; } catch {}
  const was = S.health;
  S.health = ok ? "ok" : "down";
  if (was !== S.health) {
    render();
    if (ok) { toast.ok("Back online"); loadSchema(); if (RT.ws?.readyState !== 1) { RT.retry = 0; rtConnect(); } if (S.route.page === "table") loadGrid(grid(S.route.table), { silent: true }); }
  }
  return ok;
};
const App = () => h("div", { class: clsx("app", !S.sidebar && "collapsed", S.mobileNav && "mobile-open"), key: "app" },
  Sidebar(),
  S.mobileNav ? h("div", { class: "overlay soft", key: "mob", onclick: () => { S.mobileNav = false; render(); } }) : null,
  h("main", { class: "main", key: "main", id: "main", "aria-hidden": S.dialog || S.sheet || S.palette ? "true" : null },
    Header(),
    S.health === "down" ? h("div", { class: "banner", key: "banner", role: "alert" }, icon("alert"), h("span", { class: "grow" }, "Can't reach the server at ", h("b", { class: "mono" }, location.host), ". Retrying every 15 seconds."), Btn({ v: "outline", size: "xs", onclick: checkHealth }, "Retry now")) : null,
    Page()),
  S.popover ? PopoverView() : null,
  S.sheet ? h("div", { class: "overlay soft", key: "sheet-ov", onclick: leaveSheet }) : null,
  S.sheet ? SheetView() : null,
  S.dialog ? h("div", { class: "overlay", key: "dialog-ov", onclick: leaveDialog }) : null,
  S.dialog ? DialogView() : null,
  S.palette ? h("div", { class: "overlay soft", key: "pal-ov", onclick: closePalette }) : null,
  S.palette ? PaletteView() : null,
  S.menu ? MenuView() : null,
  Toaster());
const draw = () => patchKids(document.getElementById("app"), [App()], false);

const topLayer = () => document.querySelector(".menu") || document.querySelector(".cmdk") || document.querySelector(".popover") || document.querySelector(".dialog") || document.querySelector(".sheet");
const closeTop = () => {
  if (S.menu) { closeMenu(); return true; }
  if (S.palette) { closePalette(); return true; }
  if (S.popover) { const a = S.popover.anchor; S.popover = null; render(); refocus(a); return true; }
  if (S.dialog) { leaveDialog(); return true; }
  if (S.sheet) { leaveSheet(); return true; }
  if (S.mobileNav) { S.mobileNav = false; render(); return true; }
  const g = S.route.page === "table" ? S.grids[S.route.table] : null;
  if (g?.selected.size) { g.selected.clear(); render(); return true; }
  return false;
};
const trapFocus = (e, el) => {
  const f = focusables(el);
  if (!f.length) { e.preventDefault(); return; }
  const first = f[0], last = f[f.length - 1];
  if (!el.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
};
let gAt = 0;
const GO = { q: "#/sql", o: "#/", u: "#/users", r: "#/realtime", a: "#/api", l: "#/logs", s: "#/settings" };
document.addEventListener("keydown", e => {
  const k = e.key;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey && k.toLowerCase() === "k") { e.preventDefault(); S.palette ? closePalette() : openPalette(); return; }
  if (mod && !e.altKey && k.toLowerCase() === "b" && !typing(e.target)) { e.preventDefault(); toggleSidebar(); return; }
  if (mod && k === "Enter") {
    const open = S.palette || S.popover || S.dialog || S.sheet;
    const top = open ? document.querySelector(".cmdk") || document.querySelector(".popover") || document.querySelector(".dialog") || document.querySelector(".sheet") : null;
    const btn = top?.querySelector("[data-submit]:not(:disabled)");
    if (btn) { e.preventDefault(); btn.click(); return; }
    if (!open && !S.menu && S.route.page === "api") { e.preventDefault(); sendApi(); return; }
    if (!open && !S.menu && S.route.page === "sql") { e.preventDefault(); runSql(); return; }
  }
  if (mod && !e.shiftKey && !e.altKey && k.toLowerCase() === "z" && !typing(e.target) && !S.dialog && !S.sheet) { e.preventDefault(); undoLast(); return; }
  if (k === "Escape") { if (closeTop()) e.preventDefault(); return; }
  if (k === "Tab") { const top = topLayer(); if (top && !top.classList.contains("menu")) trapFocus(e, top); return; }
  if (mod || e.altKey || e.defaultPrevented || typing(e.target) || S.menu || S.palette || S.popover || S.dialog || S.sheet) return;
  if (Date.now() - gAt < 1200 && GO[k.toLowerCase()]) { e.preventDefault(); gAt = 0; go(GO[k.toLowerCase()]); return; }
  if (k === "g") { gAt = Date.now(); return; }
  if (k === "?") { e.preventDefault(); openDialog({ kind: "shortcuts" }); return; }
  if (k === "/") { const el = document.querySelector(".main [data-search]:not(:disabled)"); if (el) { e.preventDefault(); el.focus(); el.select?.(); } return; }
  const g = S.route.page === "table" ? grid(S.route.table) : null;
  if (k === "r") { e.preventDefault(); refreshPage(); return; }
  if (!g || g.tab !== "rows") return;
  if (k === "n") { e.preventDefault(); openInsertSheet(g); }
  else if (k === "f") { e.preventDefault(); const b = document.querySelector(".main [data-filter-btn]"); openFilters(b ? { currentTarget: b } : null, g); }
  else if (k === "[") { e.preventDefault(); setPage(g, g.page - 1); }
  else if (k === "]") { e.preventDefault(); setPage(g, g.page + 1); }
});
document.addEventListener("paste", e => {
  const g = S.route.page === "table" ? S.grids[S.route.table] : null;
  if (!g?.focus || g.edit || document.activeElement !== g.el) return;
  const t = e.clipboardData?.getData("text/plain");
  if (t) { e.preventDefault(); pasteCells(g, t); }
});
document.addEventListener("pointerdown", e => {
  const t = e.target;
  if (S.menu && !t.closest?.(".menu") && !S.menu.anchor?.contains(t)) { S.menu = null; render(); }
  if (S.popover && !t.closest?.(".popover,.menu") && !S.popover.anchor?.contains(t)) { S.popover = null; render(); }
});
document.addEventListener("scroll", e => { if (S.menu && performance.now() - S.menu.at < 200) return; if (S.menu && !(e.target instanceof Element && e.target.closest(".menu"))) { S.menu = null; render(); } else if (S.popover) render(); }, true);
addEventListener("resize", () => { if (S.mobileNav && innerWidth >= 768) S.mobileNav = false; render(); });
addEventListener("hashchange", applyRoute);
addEventListener("beforeunload", e => { if (sheetDirty(S.sheet)) e.preventDefault(); });
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (S.theme === "system") { applyTheme(); render(); } });
document.addEventListener("visibilitychange", () => { if (document.hidden) return; checkHealth(); if (RT.ws?.readyState !== 1 && RT.ws?.readyState !== 0) { RT.retry = 0; rtConnect(); } });
setInterval(() => { if (!document.hidden) checkHealth(); }, 15000);
setInterval(() => { if (!document.hidden && ["overview", "realtime", "users"].includes(S.route.page) && !S.menu && !S.dialog) render(); }, 2000);
setInterval(maybeRefresh, 30 * 60 * 1000);

const adoptUrlToken = () => {
  const url = new URL(location.href), token = url.searchParams.get("token")?.trim();
  if (token === undefined) return;
  url.searchParams.delete("token");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  if (token) { S.studioToken = token; LS.set("studioToken", token); }
};

const boot = async () => {
  adoptUrlToken();
  applyTheme();
  document.documentElement.classList.toggle("compact", S.density === "compact");
  S.route = parseRoute();
  render();
  await restoreSession();
  rtConnect();
  applyRoute();
  await loadSchema();
  if (S.route.page !== "users") loadUsers();
};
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
  .doc-search { position: relative; margin-left: auto; width: min(320px, 40vw); }
  .doc-search + .topbar-actions { margin-left: 12px; }
  .doc-search input { width: 100%; height: 34px; padding: 0 34px 0 12px; font: 400 14px var(--font-sans); color: var(--text); background: var(--bg3); border: 1px solid var(--border); border-radius: var(--radius-sm); outline: none; }
  .doc-search input:focus { border-color: var(--accent); }
  .doc-search input::-webkit-search-cancel-button { display: none; }
  .doc-search kbd { position: absolute; right: 8px; top: 7px; font: 12px var(--font-mono); color: var(--muted); border: 1px solid var(--border); border-radius: 4px; padding: 0 6px; pointer-events: none; }
  .doc-results { position: absolute; top: 40px; right: 0; width: min(460px, calc(100vw - 24px)); max-height: 60vh; overflow: auto; background: var(--bg2); border: 1px solid var(--border); border-radius: var(--radius); padding: 6px; box-shadow: 0 16px 40px rgba(0,0,0,.35); }
  .doc-results a { display: block; padding: 8px 10px; border-radius: var(--radius-sm); color: var(--text); text-decoration: none; line-height: 1.4; }
  .doc-results a[aria-selected="true"] { background: var(--bg4); }
  .doc-results small { display: block; color: var(--muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .doc-results mark { background: none; color: var(--accent2); font-weight: 600; }
  .doc-results p { padding: 10px; margin: 0; color: var(--muted); }
  [data-theme="light"] .doc-results mark { color: var(--accent); }
  @media (max-width: 640px) { .doc-search kbd, .topbar-title, .topbar-sep, .topbar .topbar-link { display: none; } }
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
  <div class="doc-search" role="search">
    <input id="docSearch" type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="docResults">
    <kbd>/</kbd>
    <div id="docResults" class="doc-results" role="listbox" hidden></div>
  </div>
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
        <li><a href="#studio">Admin dashboard</a></li>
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
      <h2>Admin dashboard</h2>
      <p>BusyBase includes a self-contained admin dashboard (no CDN, works offline) served directly from the running server at <code>http://localhost:54321/</code>, <code>/gui</code> and the token-gated <code>/studio/</code>. Opening <code>/studio/?token=&lt;BUSYBASE_STUDIO_TOKEN&gt;</code> saves the token in the browser and removes it from the address bar.</p>

      <h3>Pages</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Page</th><th>Description</th></tr></thead>
          <tbody>
            <tr><td><strong>Overview</strong></td><td>Table and user counts, sign-ups chart, row counts per table, live change feed, client snippets. An empty database offers to create a table, import a file or load sample data</td></tr>
            <tr><td><strong>Table editor</strong></td><td>Search, filter builder, multi-column sort, pagination with exact counts, saved views, typed inline edits with undo (<code>Ctrl/\u2318 Z</code>), paste from spreadsheets, movable and fitted columns, right-click menus, links to related rows (<code>customer_id</code> opens <code>customers</code>), similar rows by vector, bulk delete, CSV/JSON/NDJSON import and export, live updates, code export. The Columns tab renames, deletes and indexes columns</td></tr>
            <tr><td><strong>Users</strong></td><td>Search, create, edit and delete users, set passwords, sign someone out everywhere</td></tr>
            <tr><td><strong>Realtime</strong></td><td>Live INSERT/UPDATE/DELETE inspector with before/after diffs</td></tr>
            <tr><td><strong>SQL Editor</strong></td><td>Run SQL, read-only until you allow writes; highlighting, completion of tables and columns, saved queries, query plans, history, CSV/JSON/Markdown results</td></tr>
            <tr><td><strong>API Explorer</strong></td><td>Send any REST/auth request, history, cURL/fetch export</td></tr>
            <tr><td><strong>Request Log</strong></td><td>Redacted log of the GUI's own requests</td></tr>
            <tr><td><strong>Settings</strong></td><td>Theme, density, page size, studio token, server config (no secrets)</td></tr>
          </tbody>
        </table>
      </div>

      <h3>Studio API routes</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Route</th><th>Response</th></tr></thead>
          <tbody>
            <tr><td><code>GET /studio</code></td><td>301 redirects to <code>/studio/</code> (query string kept)</td></tr>
            <tr><td><code>GET /studio/</code></td><td>Serves the admin dashboard</td></tr>
            <tr><td><code>POST /studio/api/sql</code></td><td><code>{ sql, write? }</code> \u2192 <code>{ columns, rows, rowCount, truncated, rowsAffected, statements, ms }</code>. Read-only unless <code>write</code> is true; one transaction; at most 1000 rows returned</td></tr>
            <tr><td><code>GET /studio/api/types</code></td><td>TypeScript types for every table</td></tr>
            <tr><td><code>GET /studio/api/backup</code></td><td>A consistent copy of the database file</td></tr>
            <tr><td><code>GET /studio/api/schema</code></td><td>Tables with row counts and typed columns</td></tr>
            <tr><td><code>POST /studio/api/tables</code>, <code>GET</code>/<code>DELETE /studio/api/tables/:name</code>, <code>POST /studio/api/tables/:name/columns</code>, <code>DELETE /studio/api/users/:id</code></td><td>Create/inspect/drop tables, add columns, delete users (and their sessions)</td></tr>
            <tr><td><code>PATCH /studio/api/tables/:name</code></td><td><code>{ name }</code> renames the table</td></tr>
            <tr><td><code>POST /studio/api/tables/:name/duplicate</code></td><td><code>{ name, rows? }</code> copies the table; <code>rows: false</code> copies only its columns</td></tr>
            <tr><td><code>POST /studio/api/tables/:name/truncate</code></td><td>Deletes every row and keeps the table</td></tr>
            <tr><td><code>PATCH</code>/<code>DELETE /studio/api/tables/:name/columns/:column</code></td><td><code>{ name }</code> renames, <code>{ indexed }</code> adds or removes an index; <code>DELETE</code> removes the column. <code>id</code> is protected</td></tr>
            <tr><td><code>PATCH /studio/api/users/:id</code></td><td><code>{ email?, password?, role?, data? }</code>. A new password ends the user's sessions; <code>data</code> replaces their metadata</td></tr>
            <tr><td><code>POST /studio/api/users/:id/signout</code></td><td>Ends every session of the user</td></tr>
            <tr><td><code>POST /studio/api/sample</code></td><td>Adds the sample tables; 409 if one of the names is taken</td></tr>
            <tr><td><code>GET /studio/config</code></td><td>Returns <code>{ BUSYBASE_DIR, BUSYBASE_PORT, BUSYBASE_CORS_ORIGIN }</code> (no secrets)</td></tr>
            <tr><td><code>GET /studio/api/tables</code></td><td>Returns <code>{ data: string[] }</code> of all table names</td></tr>
            <tr><td><code>GET /studio/api/users</code></td><td>Returns <code>{ data }</code> of all users with password hashes and public keys stripped</td></tr>
          </tbody>
        </table>
      </div>

      <div class="callout warning">
        <div class="callout-title">Security note</div>
        Studio is reachable from localhost without a token for zero-config local use. Requests from other websites, other origins, proxies and remote machines are rejected unless <code>BUSYBASE_STUDIO_TOKEN</code> is set and supplied, so set it (plus a reverse proxy or firewall) before exposing Studio beyond localhost.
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
            <tr><td><code>.csv()</code></td><td>Return the rows as one CSV string. Over HTTP, send <code>Accept: text/csv</code>.</td></tr>
            <tr><td><code>.throwOnError()</code></td><td>Throw instead of returning <code>error</code></td></tr>
            <tr><td><code>.abortSignal(signal)</code></td><td>Cancel the request with an <code>AbortController</code></td></tr>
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
      <p>Run <code>busybase help</code> for every command, or <code>busybase help &lt;command&gt;</code> for its options and examples. In a terminal, results print as a table; piped, they are JSON. Choose with <code>--json</code>, <code>--table</code> or <code>--csv</code>.</p>

      <h3>Server</h3>
<pre><code class="language-bash">busybase serve --port 8080 --dir ./data --log
busybase serve --hooks ./busybase.hooks.js --watch   # restart when the hooks file changes
busybase init                    # starter .env, hooks file and .gitignore entries
busybase status
busybase open                    # open the dashboard
busybase test                    # SDK self-test against a running server
busybase completion zsh          # Tab completion; also bash and fish</code></pre>

      <h3>Tables</h3>
<pre><code class="language-bash">busybase seed                    # sample customers, orders and articles
busybase create todos title done:boolean priority:integer
busybase tables
busybase schema todos
busybase rename todos tasks
busybase drop tasks              # asks first; --force skips the question</code></pre>

      <h3>Data</h3>
<pre><code class="language-bash">busybase query todos done=false 'priority&gt;=2' --order priority.desc --limit 10 --table
busybase insert todos '{"title":"Buy milk"}'     # or @rows.json, or - for stdin
busybase update todos '{"done":true}' id=42
busybase delete todos done=true
busybase vec articles '[0.9,0.1,0.0,0.0]' 5
busybase watch todos             # print changes as they happen
busybase sql 'select count(*) from todos'        # read-only unless --write
busybase sql                     # SQL shell with history and Tab completion</code></pre>
      <p>Filters: <code>col=v</code>, <code>col!=v</code>, <code>col&gt;v</code>, <code>col&gt;=v</code>, <code>col&lt;v</code>, <code>col&lt;=v</code>, <code>col~text</code> (contains), <code>col:null</code>, <code>col:!null</code>.</p>

      <h3>Import, export, backup</h3>
<p>CSV files may use commas, semicolons, tabs or <code>|</code>. Headers such as <code>First Name</code> become <code>first_name</code>, and values with leading zeros stay text.</p>
<pre><code class="language-bash">busybase import contacts contacts.csv --upsert   # CSV, JSON or NDJSON
busybase export todos --out todos.csv
busybase backup nightly.sqlite                   # consistent copy while the server runs
busybase restore nightly.sqlite --dir ./data     # stop the server first</code></pre>

      <h3>Types and auth</h3>
<pre><code class="language-bash">busybase types --out src/database.types.ts       # use with createClient&lt;Database&gt;()
busybase signup user@example.com                 # asks for the password
busybase signin user@example.com                 # later commands run as this user
busybase user
busybase signout

busybase users                                   # list everyone
busybase users add ada@example.com --role admin
busybase users update ada@example.com --password 'new secret'
busybase users signout ada@example.com           # end every session
busybase users delete ada@example.com</code></pre>
      <p>A remote server needs <code>--url</code>, and <code>--token</code> (or <code>BUSYBASE_STUDIO_TOKEN</code>) for the commands that use the admin API: <code>status</code>, <code>tables</code>, <code>schema</code>, <code>create</code>, <code>rename</code>, <code>drop</code>, <code>seed</code>, <code>users</code>, <code>sql</code>, <code>types</code> and <code>backup</code>.</p>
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
    window.hljs?.highlightElement(el);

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

// \u2500\u2500 Search \u2500\u2500
const searchIndex = [];
document.querySelectorAll('.doc-section').forEach(section => {
  let entry = null;
  const page = section.querySelector('h1,h2')?.textContent.trim() || section.id;
  section.querySelectorAll('h1,h2,h3,p,li,tr,pre').forEach(el => {
    if (/^H[123]$/.test(el.tagName)) {
      if (el.tagName === 'H3' && !el.id) el.id = section.id + '-' + el.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      entry = { page, title: el.textContent.trim(), id: el.tagName === 'H3' ? el.id : section.id, text: '' };
      searchIndex.push(entry);
    } else if (entry && !(el.tagName === 'P' && el.closest('li'))) entry.text += ' ' + el.textContent.replace(/\\s+/g, ' ').trim();
  });
});
const searchBox = document.getElementById('docSearch'), searchList = document.getElementById('docResults');
let searchAt = 0;
const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const markWords = (s, words) => {
  const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')).join('|') + ')', 'gi');
  return s.split(re).map((part, i) => i % 2 ? '<mark>' + escapeHtml(part) + '</mark>' : escapeHtml(part)).join('');
};
const closeSearch = () => { searchList.hidden = true; searchBox.setAttribute('aria-expanded', 'false'); };
const pickResult = i => {
  const links = searchList.querySelectorAll('a');
  if (!links.length) return;
  searchAt = (i + links.length) % links.length;
  links.forEach((l, n) => l.setAttribute('aria-selected', n === searchAt));
  links[searchAt].scrollIntoView({ block: 'nearest' });
};
const runSearch = () => {
  const words = searchBox.value.toLowerCase().split(/\\s+/).filter(Boolean);
  if (!words.length) return closeSearch();
  const hits = searchIndex.map(e => {
    const title = e.title.toLowerCase(), text = e.text.toLowerCase();
    let score = 0;
    for (const w of words) {
      const s = (title.startsWith(w) ? 12 : title.includes(w) ? 8 : 0) + (e.page.toLowerCase().includes(w) ? 2 : 0) + (text.includes(w) ? 1 : 0);
      if (!s) return null;
      score += s;
    }
    return { e, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 12);
  searchList.innerHTML = hits.length ? hits.map(({ e }) => {
    const at = Math.max(0, Math.min(...words.map(w => e.text.toLowerCase().indexOf(w)).filter(n => n >= 0), e.text.length) - 30);
    return '<a role="option" href="#' + e.id + '">' + (e.page !== e.title ? escapeHtml(e.page) + ' \u203A ' : '') + markWords(e.title, words) + '<small>' + markWords(e.text.slice(at, at + 110).trim(), words) + '</small></a>';
  }).join('') : '<p>Nothing found for \u201C' + escapeHtml(searchBox.value) + '\u201D.</p>';
  searchList.hidden = false;
  searchBox.setAttribute('aria-expanded', 'true');
  pickResult(0);
};
searchBox.addEventListener('input', runSearch);
searchBox.addEventListener('focus', runSearch);
searchBox.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pickResult(searchAt + (e.key === 'ArrowDown' ? 1 : -1)); }
  else if (e.key === 'Enter') { e.preventDefault(); searchList.querySelectorAll('a')[searchAt]?.click(); }
  else if (e.key === 'Escape') { closeSearch(); searchBox.blur(); }
});
searchList.addEventListener('click', e => { if (e.target.closest('a')) { closeSearch(); searchBox.blur(); } });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.doc-search')) closeSearch(); });
document.addEventListener('keydown', e => {
  if ((e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); searchBox.focus(); searchBox.select(); }
});
if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();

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
    <div class="card"><div class="card-icon">&#128295;</div><div class="card-title">Admin dashboard</div><div class="card-desc">Built-in, offline-ready dashboard \u2014 spreadsheet-style table editor, users, realtime inspector, API explorer, command palette.</div><span class="tag">/</span></div>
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

# 4. Open the admin dashboard
open http://localhost:54321/</pre>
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
      <tr><td>Built-in admin dashboard</td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td><td><span class="ok">&#10003;</span></td></tr>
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
var PORT, HOST, UNIX_SOCKET, STUDIO_TOKEN, TRUST_PROXY, parsedMaxBody, MAX_REQUEST_BODY_SIZE, db, assetText = (v) => v, isLoopback = (ip) => !!ip && (ip === "::1" || ip === "::ffff:127.0.0.1" || ip.startsWith("127.")), PROXY_HEADERS, isLocalHostname = (h) => h === "localhost" || h.endsWith(".localhost") || h === "[::1]" || /^127(\.\d{1,3}){3}$/.test(h), hostOf = (origin) => {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}, studioDenial = (req, url, ip) => {
  if (STUDIO_TOKEN) {
    const bearer = bearerToken(req);
    const qtoken = url.searchParams.get("token");
    const valid = !!bearer && timingSafeEqual(bearer, STUDIO_TOKEN) || !!qtoken && timingSafeEqual(qtoken, STUDIO_TOKEN);
    return valid ? null : "Studio access requires a valid token";
  }
  if (UNIX_SOCKET)
    return null;
  if (!isLoopback(ip) || !isLocalHostname(url.hostname) || PROXY_HEADERS.some((h) => req.headers.has(h)))
    return "Without BUSYBASE_STUDIO_TOKEN, Studio only answers on localhost. Set a token to use it remotely or behind a proxy.";
  const origin = req.headers.get("Origin");
  if (origin && hostOf(origin) !== url.host)
    return "Without BUSYBASE_STUDIO_TOKEN, Studio refuses requests from other websites. Set a token to call it from another origin.";
  return null;
}, clientIp = (req) => {
  if (TRUST_PROXY) {
    const forwarded = req.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || req.headers.get("X-Real-IP")?.trim();
    if (forwarded)
      return forwarded;
  }
  return server.requestIP(req)?.address || "unknown";
}, LOG_REQUESTS, handle = async (req) => {
  try {
    const url = new URL(req.url);
    const { pathname, searchParams } = url;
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
      if (req.method === "GET" && res.ok && /^\s*text\/csv/i.test(req.headers.get("Accept") ?? ""))
        return toCsvResponse(res);
      return wantsPostgrest(req) ? toPostgrest(req, res) : res;
    }
    if (pathname === "/studio" || pathname.startsWith("/studio/")) {
      const denial = studioDenial(req, url, server.requestIP(req)?.address);
      if (denial)
        return err(denial, 401);
    }
    if (pathname.startsWith("/studio/api/")) {
      const handled = await handleStudioApi(db, req, pathname, B);
      if (handled)
        return handled;
    }
    if (pathname === "/studio/config") {
      const data = {
        version,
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
      return new Response(assetText(gui_default), { headers: { "Content-Type": "text/html", ...cors } });
    }
    if (pathname.startsWith("/studio/"))
      return err("Not found", 404);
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
}, logged = async (req) => {
  const t0 = performance.now();
  const res = await handle(req);
  const { pathname } = new URL(req.url);
  console.log(`${new Date().toISOString().slice(11, 23)} ${req.method.padEnd(6)} ${res?.status ?? 101} ${pathname} ${(performance.now() - t0).toFixed(1)}ms`);
  return res;
}, listen = () => {
  try {
    return Bun.serve({
      ...UNIX_SOCKET ? { unix: UNIX_SOCKET } : { hostname: HOST, port: PORT },
      maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
      websocket: wsHandlers,
      fetch: LOG_REQUESTS ? logged : handle
    });
  } catch (e) {
    if (e?.code === "EADDRINUSE")
      console.error(`[BusyBase] ${UNIX_SOCKET ? `Socket ${UNIX_SOCKET}` : `Port ${PORT}`} is already in use. BusyBase may already be running; otherwise pick another with BUSYBASE_PORT (or "busybase serve --port ${PORT + 1}").`);
    else if (e?.code === "EACCES")
      console.error(`[BusyBase] No permission to listen on ${UNIX_SOCKET || `${HOST}:${PORT}`}. Ports below 1024 usually need extra privileges.`);
    else
      console.error(`[BusyBase] Could not start on ${UNIX_SOCKET || `${HOST}:${PORT}`}:`, e?.message ?? e);
    process.exit(1);
  }
}, server, hookNames, local, shuttingDown = false, shutdown = async (signal) => {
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
  init_package();
  init_db();
  init_compat();
  init_gui();
  init_docs();
  init_docs2();
  await __promiseAll([
    init_hooks(),
    init_realtime(),
    init_auth(),
    init_rest(),
    init_studio_api()
  ]);
  PORT = parseInt(process.env.BUSYBASE_PORT || "") || 54321;
  HOST = process.env.BUSYBASE_HOST || "127.0.0.1";
  UNIX_SOCKET = process.env.BUSYBASE_UNIX_SOCKET || null;
  STUDIO_TOKEN = process.env.BUSYBASE_STUDIO_TOKEN;
  TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.BUSYBASE_TRUST_PROXY || "");
  parsedMaxBody = parseInt(process.env.BUSYBASE_MAX_BODY_SIZE || "");
  MAX_REQUEST_BODY_SIZE = Number.isFinite(parsedMaxBody) && parsedMaxBody > 0 ? parsedMaxBody : 10 * 1024 * 1024;
  if (!process.env.BUSYBASE_CORS_ORIGIN && false) {}
  if (hooksLoadError) {
    console.error("[BusyBase] Not starting: the hooks file holds access rules, so running without it could expose data. Fix BUSYBASE_HOOKS or unset it.");
    process.exit(1);
  }
  db = getDb();
  await initAuthTables(db);
  setInterval(() => sweepExpired(), 5 * 60000).unref();
  setInterval(() => restRateLimiter.sweep(), 5 * 60000).unref();
  PROXY_HEADERS = ["Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP"];
  LOG_REQUESTS = /^(1|true|yes)$/i.test(process.env.BUSYBASE_LOG || "");
  server = listen();
  hookNames = Object.entries(hooks).filter(([, v]) => typeof v === "function").map(([k]) => k);
  local = `http://localhost:${PORT}`;
  console.log([
    `BusyBase ${version}`,
    ...UNIX_SOCKET ? [`  Socket     ${UNIX_SOCKET}`] : [
      `  Dashboard  ${local}/`,
      `  REST       ${local}/rest/v1`,
      ...HOST === "127.0.0.1" || HOST === "localhost" ? [] : [`  Listening  ${HOST}:${PORT}`]
    ],
    `  Data       ${process.env.BUSYBASE_DIR || "busybase_data"}/db.sqlite`,
    ...hookNames.length ? [`  Hooks      ${hookNames.join(", ")}`] : [],
    `  Admin API  ${STUDIO_TOKEN ? "token required" : UNIX_SOCKET ? "open on the socket" : "this machine only (set BUSYBASE_STUDIO_TOKEN for remote access)"}`
  ].join(`
`));
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
});

// src/selftest.ts
var selftest = async (BASE_URL, KEY) => {
  const db = sdk_default(BASE_URL, KEY, { auth: { persistSession: false } });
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
  const kp1 = await db.auth.keypair.signIn();
  check("keypair signIn returns {data,error}", kp1.data !== undefined && "error" in kp1, kp1);
  check("keypair user.id exists", !!kp1.data?.user?.id, kp1.data?.user);
  check("keypair session.access_token", !!kp1.data?.session?.access_token, kp1.data?.session);
  check("keypair session.refresh_token", !!kp1.data?.session?.refresh_token, kp1.data?.session);
  check("keypair session.expires_at is number", typeof kp1.data?.session?.expires_at === "number", kp1.data?.session);
  console.log(`
[auth.keypair \u2014 same key = same user]`);
  const exported = db.auth.keypair.export();
  const db2 = sdk_default(BASE_URL, "local");
  const kp2 = await db2.auth.keypair.restore(exported.privkey, exported.pubkey);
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
  const su = await db.auth.signUp({ email: rawEmail, password: "pass123" });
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
  const si = await db.auth.signInWithPassword({ email, password: "pass123" });
  check("returns {data,error}", si.data !== undefined && "error" in si, si);
  check("data.session.access_token", !!si.data?.session?.access_token, si.data);
  check("data.session.refresh_token", !!si.data?.session?.refresh_token, si.data?.session);
  check("data.session.expires_at is number", typeof si.data?.session?.expires_at === "number", si.data?.session);
  check("data.session.expires_in = 604800", si.data?.session?.expires_in === 604800, si.data?.session);
  check("data.user.email matches", si.data?.user?.email === email, si.data?.user);
  check("data.user.last_sign_in_at", !!si.data?.user?.last_sign_in_at, si.data?.user);
  console.log(`
[auth.signInWithPassword - bad creds]`);
  const bad = await db.auth.signInWithPassword({ email, password: "wrong" });
  check("error on bad creds", !!bad.error, bad);
  console.log(`
[auth.getUser]`);
  const gu = await db.auth.getUser();
  check("returns {data,error}", gu.data !== undefined && "error" in gu, gu);
  check("data.user.email matches", gu.data?.user?.email === email, gu.data);
  console.log(`
[auth.getSession]`);
  const gs = await db.auth.getSession();
  check("returns {data,error}", gs.data !== undefined && "error" in gs, gs);
  check("data.session.access_token", !!gs.data?.session?.access_token, gs.data);
  check("data.session.refresh_token", !!gs.data?.session?.refresh_token, gs.data?.session);
  console.log(`
[auth.updateUser]`);
  const uu = await db.auth.updateUser({ data: { name: "Alice" } });
  check("returns {data,error}", uu.data !== undefined && "error" in uu, uu);
  check("user_metadata updated", uu.data?.user?.user_metadata?.name === "Alice", uu.data?.user);
  console.log(`
[auth.onAuthStateChange]`);
  let fired = false;
  const { data: { subscription } } = db.auth.onAuthStateChange((event, sess) => {
    fired = true;
  });
  await Bun.sleep(10);
  check("INITIAL_SESSION fires", fired);
  subscription.unsubscribe();
  const tbl = `test_${Date.now()}`;
  console.log(`
[from.insert \u2014 table: ${tbl}]`);
  const ins1 = await db.from(tbl).insert({ name: "Alice", score: "10" });
  check("returns {data,error}", ins1.data !== undefined && "error" in ins1, ins1);
  check("data[0].name = Alice", ins1.data?.[0]?.name === "Alice", ins1.data);
  const ins2 = await db.from(tbl).insert([{ name: "Bob", score: "20" }, { name: "Carol", score: "30" }]);
  check("batch insert data.length=2", ins2.data?.length === 2, ins2.data);
  console.log(`
[from.select]`);
  const all = await db.from(tbl).select("*");
  check("returns {data,error}", all.data !== undefined && "error" in all, all);
  check("data.length=3", all.data?.length === 3, all.data);
  console.log(`
[filters]`);
  const feq = await db.from(tbl).select("*").eq("name", "Alice");
  check(".eq \u2014 1 row", feq.data?.length === 1, feq.data);
  const fneq = await db.from(tbl).select("*").neq("name", "Alice");
  check(".neq \u2014 2 rows", fneq.data?.length === 2, fneq.data);
  const fin = await db.from(tbl).select("*").in("name", ["Alice", "Bob"]);
  check(".in \u2014 2 rows", fin.data?.length === 2, fin.data);
  const flike = await db.from(tbl).select("*").like("name", "Ali%");
  check(".like \u2014 1 row", flike.data?.length === 1, flike.data);
  const for_ = await db.from(tbl).select("*").or("name.eq.Alice,name.eq.Bob");
  check(".or \u2014 2 rows", for_.data?.length === 2, for_.data);
  const fnot = await db.from(tbl).select("*").not("name", "eq", "Alice");
  check(".not \u2014 2 rows", fnot.data?.length === 2, fnot.data);
  console.log(`
[modifiers]`);
  const ord = await db.from(tbl).select("*").order("name", { ascending: true });
  check(".order asc \u2014 first=Alice", ord.data?.[0]?.name === "Alice", ord.data);
  const lim = await db.from(tbl).select("*").limit(2);
  check(".limit(2) \u2014 2 rows", lim.data?.length === 2, lim.data);
  const off = await db.from(tbl).select("*").order("name", { ascending: true }).offset(1).limit(1);
  check(".offset(1) \u2014 Bob", off.data?.[0]?.name === "Bob", off.data);
  const rng = await db.from(tbl).select("*").order("name", { ascending: true }).range(0, 1);
  check(".range(0,1) \u2014 2 rows", rng.data?.length === 2, rng.data);
  const cnt = await db.from(tbl).select("*").count("exact");
  check(".count \u2014 count=3", cnt.count === 3, cnt);
  const sng = await db.from(tbl).select("*").eq("name", "Alice").single();
  check(".single() \u2014 returns object", !Array.isArray(sng.data) && sng.data?.name === "Alice", sng.data);
  const ms = await db.from(tbl).select("*").eq("name", "Nobody").maybeSingle();
  check(".maybeSingle() \u2014 null if no rows", ms.data === null && !ms.error, ms);
  const sel = await db.from(tbl).select("name");
  check(".select(cols) \u2014 only name key", sel.data?.[0] && Object.keys(sel.data[0]).length === 1, sel.data?.[0]);
  console.log(`
[vector search]`);
  const vecTbl = `vec_${Date.now()}`;
  await db.from(vecTbl).insert([
    { label: "cats", vector: JSON.stringify([0.9, 0.1, 0, 0]) },
    { label: "dogs", vector: JSON.stringify([0.1, 0.9, 0, 0]) },
    { label: "no_vector" }
  ]);
  const vecRes = await db.from(vecTbl).select("*").vec([0.85, 0.15, 0, 0], 5);
  check(".vec \u2014 returns {data,error}", vecRes.data !== undefined && "error" in vecRes, vecRes);
  check(".vec \u2014 closest match is cats", vecRes.data?.[0]?.label === "cats", vecRes.data);
  check(".vec \u2014 includes _distance", typeof vecRes.data?.[0]?._distance === "number", vecRes.data?.[0]);
  check(".vec \u2014 excludes rows without a vector", vecRes.data?.every((r) => r.label !== "no_vector"), vecRes.data);
  check(".vec \u2014 sorted ascending by _distance", (vecRes.data?.length ?? 0) < 2 || vecRes.data[0]._distance <= vecRes.data[1]._distance, vecRes.data);
  const vecLimited = await db.from(vecTbl).select("*").vec([0.85, 0.15, 0, 0], 1);
  check(".vec \u2014 limit respected", vecLimited.data?.length === 1, vecLimited.data);
  console.log(`
[column validation]`);
  const badSelectNonEmpty = await db.from(tbl).select("bogus_col");
  check("select unknown column (non-empty result set) \u2014 400", !!badSelectNonEmpty.error, badSelectNonEmpty);
  const badOrderNonEmpty = await db.from(tbl).select("*").order("bogus_col");
  check("order unknown column (non-empty result set) \u2014 400", !!badOrderNonEmpty.error, badOrderNonEmpty);
  const badSelectEmpty = await db.from(tbl).select("bogus_col").eq("name", "NoSuchPersonAtAll");
  check("select unknown column (empty result set) \u2014 400", !!badSelectEmpty.error, badSelectEmpty);
  const badOrderEmpty = await db.from(tbl).select("*").eq("name", "NoSuchPersonAtAll").order("bogus_col");
  check("order unknown column (empty result set) \u2014 400", !!badOrderEmpty.error, badOrderEmpty);
  const goodSelectEmpty = await db.from(tbl).select("name").eq("name", "NoSuchPersonAtAll");
  check("select known column (empty result set) \u2014 ok", !goodSelectEmpty.error, goodSelectEmpty);
  console.log(`
[update + delete]`);
  const upd = await db.from(tbl).update({ score: "99" }).eq("name", "Alice");
  check(".update.eq \u2014 score=99", upd.data?.[0]?.score === "99", upd.data);
  const del = await db.from(tbl).delete().eq("name", "Carol");
  check(".delete.eq \u2014 ok", !del.error, del);
  const afterDel = await db.from(tbl).select("*");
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
  await db.auth.signOut();
  const afterOut = await db.auth.getUser();
  check("getUser after signOut = error", !!afterOut.error, afterOut);
  console.log(`
[auth.setSession]`);
  const ss = await db.auth.setSession({ access_token: "fake", refresh_token: "fake" });
  check("setSession returns {data,error}", ss.data !== undefined && "error" in ss, ss);
  const rpf = await db.auth.resetPasswordForEmail("anyone@example.com");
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
  await db.from(rtTbl).insert({ name: "rt_alice", score: "1" });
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
  await db.from(rtTbl).update({ score: "99" }).eq("name", "rt_alice");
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
  await db.from(rtTbl).delete().eq("name", "rt_alice");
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
  const kpReauth = await db.auth.keypair.signIn();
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
  await db.from(rtAuthTbl).insert({ name: "auth_probe" });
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
  const ch = db.channel("test-ch").on("postgres_changes", { event: "*", schema: "public", table: rtTbl2 }, (payload) => chEvents.push(payload)).subscribe();
  await Bun.sleep(200);
  await db.from(rtTbl2).insert({ label: "sdk_test" });
  await Bun.sleep(300);
  check("SDK channel INSERT event received", chEvents.some((e) => e.eventType === "INSERT" && e.new?.label === "sdk_test"), chEvents);
  ch.unsubscribe();
  console.log(`
${"=".repeat(40)}`);
  console.log(`${pass} passed, ${fail} failed`);
  return fail === 0;
};
var init_selftest = __esm(() => {
  init_sdk();
});

// src/cli.ts
init_sdk();
init_package();
init_tabular();
import { parseArgs } from "util";
import { chmodSync, existsSync, mkdirSync as mkdirSync2, readFileSync, renameSync, rmSync, watch as watchFile, writeFileSync } from "fs";
import { copyFile, open as open2 } from "fs/promises";
import { homedir } from "os";
import { dirname, join as join3, resolve } from "path";
import { createInterface } from "readline";
var OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  url: { type: "string" },
  key: { type: "string" },
  token: { type: "string" },
  table: { type: "boolean", short: "t" },
  csv: { type: "boolean" },
  json: { type: "boolean" },
  port: { type: "string", short: "p" },
  host: { type: "string" },
  dir: { type: "string", short: "d" },
  hooks: { type: "string" },
  log: { type: "boolean" },
  watch: { type: "boolean", short: "w" },
  open: { type: "boolean" },
  select: { type: "string", short: "s" },
  order: { type: "string", short: "o" },
  limit: { type: "string", short: "l" },
  offset: { type: "string" },
  count: { type: "boolean" },
  out: { type: "string" },
  format: { type: "string", short: "f" },
  upsert: { type: "boolean" },
  write: { type: "boolean" },
  force: { type: "boolean" },
  email: { type: "string" },
  password: { type: "string" },
  role: { type: "string" }
};
var color = process.stderr.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
var errorLine = (msg) => `${color ? "\x1B[31mError:\x1B[0m" : "Error:"} ${msg}`;
var die = (msg) => {
  console.error(errorLine(msg));
  process.exit(1);
};
var parsed = (() => {
  try {
    return parseArgs({ args: process.argv.slice(2), options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    return die(`${e instanceof Error ? e.message : String(e)}
Run "busybase help" to see every command and option.`);
  }
})();
var opt = parsed.values;
var [cmd, ...args] = parsed.positionals;
var BASE_URL = (opt.url || process.env.BUSYBASE_URL || `http://localhost:${process.env.BUSYBASE_PORT || 54321}`).replace(/\/+$/, "");
var KEY = opt.key || process.env.BUSYBASE_KEY || "local";
var STUDIO_TOKEN2 = opt.token || process.env.BUSYBASE_STUDIO_TOKEN;
var HOME = process.env.BUSYBASE_HOME || join3(homedir(), ".busybase");
var fileStore = () => {
  const path = join3(HOME, "sessions.json");
  const read = () => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return {};
    }
  };
  const write = (all) => {
    mkdirSync2(HOME, { recursive: true, mode: 448 });
    writeFileSync(path, JSON.stringify(all, null, 2), { mode: 384 });
    chmodSync(path, 384);
  };
  return {
    getItem: (k) => read()[BASE_URL]?.[k] ?? null,
    setItem: (k, v) => {
      const all = read();
      all[BASE_URL] = { ...all[BASE_URL], [k]: v };
      write(all);
    },
    removeItem: (k) => {
      const all = read();
      if (all[BASE_URL]?.[k] === undefined)
        return;
      delete all[BASE_URL][k];
      if (!Object.keys(all[BASE_URL]).length)
        delete all[BASE_URL];
      write(all);
    }
  };
};
var client = null;
var db2 = () => client ??= sdk_default(BASE_URL, KEY, { auth: { storage: fileStore() } });
var unreachable = (message) => /ECONNREFUSED|Unable to connect|fetch failed|ConnectionRefused/i.test(message);
var startHint = () => `No BusyBase server answered at ${BASE_URL}. Start one with "busybase serve", or point elsewhere with --url.`;
var asRows = (data) => {
  const list = Array.isArray(data) ? data : data === null || data === undefined ? [] : [data];
  return list.map((r) => r && typeof r === "object" ? r : { value: r });
};
var show = (rows, json, prefer = "json") => {
  if (opt.csv)
    console.log(toCsv(rows));
  else if (opt.json || !(opt.table || prefer === "table" && process.stdout.isTTY))
    console.log(JSON.stringify(json, null, 2));
  else
    console.log(toTable(rows));
};
var human = () => process.stdout.isTTY && !opt.json && !opt.csv;
var done = (r, hint) => {
  if (!r?.error)
    return show(asRows(r?.data), r, "table");
  if (human())
    console.error(errorLine(r.error.message));
  else
    console.log(JSON.stringify(r, null, 2));
  if (unreachable(r.error.message ?? ""))
    console.error(startHint());
  else if (hint)
    console.error(hint);
  process.exitCode = 1;
};
var studioTry = async (path, init = {}) => {
  const headers = { "Content-Type": "application/json", ...STUDIO_TOKEN2 ? { Authorization: `Bearer ${STUDIO_TOKEN2}` } : {} };
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers }).catch(() => {
    throw new Error(startHint());
  });
  if (res.ok)
    return res;
  const message = await res.json().then((b) => b?.error?.message, () => null) ?? `Request failed (${res.status})`;
  throw new Error(res.status === 401 ? `${message}
Pass the token with --token or BUSYBASE_STUDIO_TOKEN.` : message);
};
var studio = (path, init) => studioTry(path, init).catch((e) => die(path === "/studio/api/sql" && !opt.write && /read-only/.test(e.message) ? "This statement changes data. Run it again with --write to allow that." : e.message));
var studioData = async (path, init) => (await (await studio(path, init)).json()).data;
var post = (body, method = "POST") => ({ method, body: JSON.stringify(body) });
var tablePath = (table) => `/studio/api/tables/${encodeURIComponent(table)}`;
var plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
var ask = (question, hidden = false) => {
  if (!process.stdin.isTTY)
    return Promise.resolve("");
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden)
      rl._writeToOutput = (s) => {
        if (s.includes(question))
          process.stderr.write(question);
      };
    rl.on("SIGINT", () => {
      process.stderr.write(`
`);
      process.exit(130);
    });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden)
        process.stderr.write(`
`);
      resolve(answer);
    });
  });
};
var passwordFor = async (given, command) => given ?? opt.password ?? (await ask("Password: ", true) || usageError(command));
var confirm = async (what) => {
  if (opt.force)
    return;
  if (!process.stdin.isTTY)
    die(`${what} cannot be undone. Pass --force to go ahead.`);
  if (!/^y(es)?$/i.test((await ask(`${what} cannot be undone. Continue? [y/N] `)).trim()))
    die("Cancelled");
};
var usageError = (name) => die(`Usage: busybase ${COMMANDS[name].usage}`);
var parseJsonArg = (s, label) => {
  try {
    return JSON.parse(s);
  } catch (e) {
    return die(`Invalid JSON for ${label}: ${e instanceof Error ? e.message : String(e)}`);
  }
};
var readInput = async (source) => {
  if (source === "-")
    return Bun.stdin.text();
  if (!existsSync(source))
    return die(`File not found: ${source}`);
  return Bun.file(source).text();
};
var jsonInput = async (arg, label) => parseJsonArg(arg === "-" || arg.startsWith("@") ? await readInput(arg === "-" ? arg : arg.slice(1)) : arg, label);
var applyFilters = (q, filters) => {
  for (const f of filters) {
    const nullish = /^([A-Za-z_]\w*):(!?)null$/.exec(f);
    if (nullish) {
      nullish[2] ? q.not(nullish[1], "is", null) : q.is(nullish[1], null);
      continue;
    }
    const m = /^([^=<>!~]+)(>=|<=|!=|=|>|<|~)([\s\S]*)$/.exec(f);
    if (!m)
      die(`Invalid filter "${f}" (expected col=value, col!=value, col>value, col>=value, col<value, col<=value, col~text, col:null or col:!null)`);
    const [, col, op, value] = m;
    if (op === "=")
      q.eq(col, value);
    else if (op === "!=")
      q.neq(col, value);
    else if (op === ">")
      q.gt(col, value);
    else if (op === ">=")
      q.gte(col, value);
    else if (op === "<")
      q.lt(col, value);
    else if (op === "<=")
      q.lte(col, value);
    else
      q.ilike(col, `%${value}%`);
  }
  return q;
};
var wholeNumber = (value, label) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : die(`Invalid ${label}: ${value}`);
};
var applyOrder = (q) => {
  for (const part of opt.order?.split(",") ?? []) {
    const [col, dir = "asc"] = part.trim().split(/[.:\s]+/);
    if (!col || !/^(asc|desc)$/i.test(dir))
      die(`Invalid --order "${part}" (expected col, col.asc or col.desc)`);
    q.order(col, { ascending: dir.toLowerCase() === "asc" });
  }
  return q;
};
var chooseFormat = (path, fallback) => {
  if (opt.format && !["json", "ndjson", "csv"].includes(opt.format))
    die(`Unknown --format "${opt.format}" (use json, ndjson or csv)`);
  return opt.format ?? (opt.csv ? "csv" : path ? formatOf(path) : null) ?? fallback;
};
var openBrowser = (url) => {
  const command = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try {
    Bun.spawn(command, { stdout: "ignore", stderr: "ignore" }).unref();
  } catch {}
  console.log(url);
};
var HOOKS_TEMPLATE = `export default {
  canAccess({ user, table, method }) {
    return true;
  },

  beforeInsert(table, rows, { user }) {
    for (const row of rows) row.created_at ??= new Date().toISOString();
  },
};
`;
var serve = async () => {
  if (opt.port) {
    const n = Number(opt.port);
    if (!Number.isInteger(n) || n < 1 || n > 65535)
      die(`Invalid port: ${opt.port}`);
    process.env.BUSYBASE_PORT = String(n);
  }
  if (opt.host)
    process.env.BUSYBASE_HOST = opt.host;
  if (opt.dir)
    process.env.BUSYBASE_DIR = opt.dir;
  if (opt.token)
    process.env.BUSYBASE_STUDIO_TOKEN = opt.token;
  if (opt.hooks)
    process.env.BUSYBASE_HOOKS = /^[.\/]|^[A-Za-z]:/.test(opt.hooks) ? opt.hooks : `./${opt.hooks}`;
  if (opt.log)
    process.env.BUSYBASE_LOG = "1";
  const dashboard = `http://localhost:${process.env.BUSYBASE_PORT || 54321}/`;
  if (!opt.watch) {
    await init_server().then(() => ({}));
    if (opt.open)
      openBrowser(dashboard);
    return;
  }
  const hooksFile = process.env.BUSYBASE_HOOKS ? resolve(process.env.BUSYBASE_HOOKS) : die("--watch restarts the server when the hooks file changes; name one with --hooks");
  if (!existsSync(hooksFile))
    die(`File not found: ${hooksFile}`);
  const compiled = /^(\/\$bunfs|[A-Za-z]:[\\/]~BUN)/.test(Bun.main);
  const start = () => Bun.spawn([process.execPath, ...compiled ? [] : [Bun.main], "serve"], { stdio: ["inherit", "inherit", "inherit"], env: process.env });
  let child = start(), timer, restarting = null;
  const restart = async () => {
    console.log("[BusyBase] Hooks changed, restarting");
    child.kill();
    await child.exited;
    child = start();
    restarting = null;
  };
  const name = hooksFile.split(/[\\/]/).pop();
  watchFile(dirname(hooksFile), (_, changed) => {
    if (changed && changed !== name)
      return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      restarting ??= restart();
    }, 100);
  });
  const stop = async () => {
    clearTimeout(timer);
    await restarting;
    child.kill();
    process.exit(await child.exited);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (opt.open)
    openBrowser(dashboard);
};
var importRows = async (table, source) => {
  const format = chooseFormat(source === "-" ? undefined : source, "json");
  const text = await readInput(source);
  let types = {};
  if (format === "csv") {
    const res = await fetch(`${BASE_URL}/studio/api/tables/${encodeURIComponent(table)}`, { headers: STUDIO_TOKEN2 ? { Authorization: `Bearer ${STUDIO_TOKEN2}` } : {} }).catch(() => die(startHint()));
    const schema = res.ok ? await res.json() : null;
    types = Object.fromEntries((schema?.data?.columns ?? []).map((c) => [c.name, c.type]));
  }
  if (format === "csv") {
    const header = (() => {
      try {
        return parseCsv(text)[0] ?? [];
      } catch {
        return [];
      }
    })();
    const renamed = columnNames(header).map((n, i) => [header[i].trim(), n]).filter(([from, to]) => from !== to);
    if (renamed.length)
      console.error(`Renamed columns: ${renamed.map(([from, to]) => `"${from}" to ${to}`).join(", ")}`);
  }
  let rows;
  try {
    rows = parseRows(text, format, types);
  } catch (e) {
    return die(`Could not read ${source === "-" ? "stdin" : source} as ${format}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const BATCH = 500;
  for (let i = 0;i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const r = await (opt.upsert ? db2().from(table).upsert(part) : db2().from(table).insert(part));
    if (r.error)
      die(`${unreachable(r.error.message) ? startHint() : r.error.message}
${i} of ${rows.length} rows were imported before this error (failed in rows ${i + 1}-${i + part.length}).`);
    if (process.stderr.isTTY)
      process.stderr.write(`\r${i + part.length}/${rows.length}`);
  }
  if (process.stderr.isTTY && rows.length)
    process.stderr.write("\r\x1B[K");
  console.log(`Imported ${rows.length} ${rows.length === 1 ? "row" : "rows"} into ${table}`);
};
var exportRows = async (table, filters) => {
  const format = chooseFormat(opt.out, "json");
  const PAGE = 1000;
  const max = opt.limit === undefined ? Infinity : wholeNumber(opt.limit, "limit");
  const base = opt.offset === undefined ? 0 : wholeNumber(opt.offset, "offset");
  const page = (from, size) => {
    const q = applyFilters(db2().from(table).select(opt.select ?? "*"), filters);
    return applyOrder(q).offset(base + from).limit(size);
  };
  const first = await page(0, Math.min(PAGE, max));
  if (first.error)
    die(unreachable(first.error.message) ? startHint() : first.error.message);
  const temp = opt.out ? `${opt.out}.partial` : null;
  const file = temp ? await open2(temp, "w") : null;
  const write = async (s) => {
    if (file)
      await file.write(s);
    else
      await Bun.write(Bun.stdout, s);
  };
  const columns = first.data.length ? Object.keys(first.data[0]) : [];
  let total = 0, data = first.data;
  if (format === "csv")
    await write(csvLine(columns) + `
`);
  if (format === "json")
    await write("[");
  while (data.length) {
    const lines = data.map((r) => format === "csv" ? csvLine(columns.map((c) => r[c])) : JSON.stringify(r));
    await write(format === "json" ? (total ? `,
` : `
`) + lines.join(`,
`) : lines.join(`
`) + `
`);
    total += data.length;
    if (data.length < PAGE || total >= max)
      break;
    const next = await page(total, Math.min(PAGE, max - total));
    if (next.error) {
      await file?.close();
      if (temp)
        rmSync(temp, { force: true });
      die(next.error.message);
    }
    data = next.data;
  }
  if (format === "json")
    await write(`
]
`);
  await file?.close();
  if (temp) {
    renameSync(temp, opt.out);
    console.error(`Exported ${total} ${total === 1 ? "row" : "rows"} to ${opt.out}`);
  }
};
var restore = async (source) => {
  if (!existsSync(source))
    die(`File not found: ${source}`);
  const header = await Bun.file(source).slice(0, 15).text();
  if (header !== "SQLite format 3")
    die(`${source} is not a SQLite database`);
  const dir = opt.dir || process.env.BUSYBASE_DIR || "busybase_data";
  const target = join3(dir, "db.sqlite");
  if (resolve(source) === resolve(target))
    die("The backup and the target are the same file");
  const running = await fetch(`${BASE_URL}/studio/config`, { headers: STUDIO_TOKEN2 ? { Authorization: `Bearer ${STUDIO_TOKEN2}` } : {} }).then((r) => r.ok ? r.json() : null, () => null);
  if (running?.data?.BUSYBASE_DIR && resolve(running.data.BUSYBASE_DIR) === resolve(dir))
    die(`A server is using ${dir}. Stop it first, then restore.`);
  mkdirSync2(dir, { recursive: true });
  if (existsSync(target)) {
    if (!opt.force)
      die(`${target} already exists. Pass --force to replace it (the current database is kept next to it).`);
    const kept = `${target}.before-restore-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`;
    for (const suffix of ["", "-wal", "-shm"])
      if (existsSync(target + suffix))
        renameSync(target + suffix, kept + suffix);
    console.log(`Kept the previous database as ${kept}`);
  }
  await copyFile(source, target);
  console.log(`Restored ${source} to ${target}`);
};
var init = () => {
  const files = {
    ".env": `BUSYBASE_PORT=54321
BUSYBASE_DIR=busybase_data
BUSYBASE_HOOKS=./busybase.hooks.js
`,
    "busybase.hooks.js": HOOKS_TEMPLATE
  };
  for (const [name, content] of Object.entries(files)) {
    if (existsSync(name))
      console.log(`  kept     ${name} (already exists)`);
    else {
      writeFileSync(name, content);
      console.log(`  created  ${name}`);
    }
  }
  const ignored = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8") : "";
  const missing = ["busybase_data/", ".env"].filter((l) => !ignored.split(/\r?\n/).includes(l));
  if (missing.length) {
    writeFileSync(".gitignore", ignored + (ignored && !ignored.endsWith(`
`) ? `
` : "") + missing.join(`
`) + `
`);
    console.log(`  updated  .gitignore`);
  }
  console.log(`
Next: busybase serve --watch --log --open`);
};
var COLUMN_TYPES2 = ["text", "integer", "real", "boolean", "json"];
var createTable = async (name, specs) => {
  const columns = specs.map((s) => {
    const [column, type = "text"] = s.split(":");
    if (!COLUMN_TYPES2.includes(type.toLowerCase()))
      die(`Unknown type "${type}" for ${column} (use ${COLUMN_TYPES2.join(", ")})`);
    return { name: column, type };
  });
  const t = await studioData("/studio/api/tables", post({ name, columns }));
  console.log(`Created ${t.name} (${t.columns.map((c) => `${c.name} ${c.type.toLowerCase()}`).join(", ")})`);
};
var findUser = async (who) => {
  const all = await studioData("/studio/api/users");
  return all.find((u) => u.id === who || u.email && u.email === who.trim().toLowerCase()) ?? die(`No user has the email or id ${who}`);
};
var users = async ([action = "list", who, secret]) => {
  if (action === "list") {
    const list = (await studioData("/studio/api/users")).map((u) => ({ id: u.id, email: u.email || null, role: u.role, created: u.created, last_sign_in: u.last_sign_in || null }));
    return show(list, list, "table");
  }
  if (!who || !["add", "update", "signout", "delete"].includes(action))
    return usageError("users");
  if (action === "add") {
    const password = await passwordFor(secret, "users");
    const res = await fetch(`${BASE_URL}/auth/v1/signup`, { ...post({ email: who, password }), headers: { apikey: KEY, "Content-Type": "application/json" } }).catch(() => die(startHint()));
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.error)
      die(body?.error?.message ?? `Request failed (${res.status})`);
    if (opt.role)
      await studioData(`/studio/api/users/${encodeURIComponent((await findUser(who)).id)}`, post({ role: opt.role }, "PATCH"));
    return console.log(`Added ${who}`);
  }
  const user = await findUser(who), path = `/studio/api/users/${encodeURIComponent(user.id)}`, name = user.email || user.id;
  if (action === "delete") {
    await confirm(`Deleting user ${name}`);
    await studioData(path, { method: "DELETE" });
    return console.log(`Deleted ${name}`);
  }
  if (action === "signout")
    return console.log(`Ended ${plural((await studioData(`${path}/signout`, { method: "POST" })).sessions, "session")} of ${name}`);
  const change = { ...opt.email !== undefined ? { email: opt.email } : {}, ...opt.password !== undefined ? { password: opt.password } : {}, ...opt.role !== undefined ? { role: opt.role } : {} };
  if (!Object.keys(change).length)
    die("Nothing to update: pass --email, --password or --role");
  await studioData(path, post(change, "PATCH"));
  console.log(`Updated ${name}${opt.password !== undefined ? "; their existing sessions were ended" : ""}`);
};
var printSql = (r) => {
  if (!r.columns.length)
    return console.log(`OK, ${plural(r.rowsAffected, "row")} changed`);
  const rows = r.rows.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, v[i]])));
  show(rows, rows, "table");
  if (r.truncated)
    console.error(`Showing the first ${r.rows.length} of ${r.rowCount} rows`);
};
var SHELL_HELP = `End a statement with ; to run it.
  .tables          List tables
  .schema <table>  Show columns
  .write on|off    Allow statements that change data
  .exit            Leave (or Ctrl+D)`;
var sqlShell = async () => {
  await Promise.resolve().then(() => init_sql_console());
  const tables = await studioData("/studio/api/schema");
  const words = [...tables.map((t) => t.name), ...new Set(tables.flatMap((t) => t.columns.map((c) => c.name))), "select", "from", "where", "order by", "group by", "limit", "count(*)", "insert into", "update", "delete from", ".tables", ".schema", ".write", ".help", ".exit"];
  const historyFile = join3(HOME, "sql_history");
  const history = existsSync(historyFile) ? readFileSync(historyFile, "utf8").split(`
`).filter(Boolean) : [];
  let write = !!opt.write, buffer = "", closed = false;
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    history: history.slice(0, 500),
    historySize: 500,
    removeHistoryDuplicates: true,
    completer: (line) => {
      const word = /[\w.*(]*$/.exec(line)[0];
      return [word ? words.filter((w) => w.toLowerCase().startsWith(word.toLowerCase())) : [], word];
    }
  });
  const prompt = () => {
    rl.setPrompt(buffer ? "   ...> " : write ? "sql (writes on)> " : "sql> ");
    rl.prompt();
  };
  const dot = async (line) => {
    const [name, arg] = line.replace(/;$/, "").split(/\s+/);
    if (name === ".exit" || name === ".quit")
      return rl.close();
    if (name === ".tables")
      return console.log(toTable((await (await studioTry("/studio/api/schema")).json()).data.map((t) => ({ table: t.name, rows: t.count }))));
    if (name === ".schema" && arg)
      return console.log(toTable((await (await studioTry(tablePath(arg))).json()).data.columns));
    if (name === ".write" && (arg === "on" || arg === "off")) {
      write = arg === "on";
      return;
    }
    console.log(SHELL_HELP);
  };
  console.log(`BusyBase ${version} at ${BASE_URL}. ${write ? "Writes are on." : "Read-only; .write on allows changes."} .help lists commands.`);
  prompt();
  rl.on("close", () => {
    closed = true;
  });
  rl.on("SIGINT", () => {
    if (!buffer && !rl.line)
      return rl.close();
    process.stdout.write(`
`);
    buffer = "";
    rl.line = "";
    prompt();
  });
  for await (const line of rl) {
    try {
      if (!buffer && line.trim().startsWith("."))
        await dot(line.trim());
      else {
        buffer += (buffer ? `
` : "") + line;
        if (!buffer.trim())
          buffer = "";
        else if (/;\s*$/.test(line) && splitSql(buffer + " select 1").length > splitSql(buffer).length) {
          const sql = buffer;
          buffer = "";
          printSql((await (await studioTry("/studio/api/sql", post({ sql, write }))).json()).data);
        }
      }
    } catch (e) {
      console.error(errorLine(e instanceof Error ? e.message.replace("Allow writes to change data.", "Type .write on to allow changes.") : String(e)));
    }
    if (closed)
      break;
    prompt();
  }
  mkdirSync2(HOME, { recursive: true, mode: 448 });
  writeFileSync(historyFile, rl.history.slice(0, 500).join(`
`) + `
`, { mode: 384 });
  console.log();
};
var completionScript = (shell) => {
  const names = [...Object.keys(COMMANDS), "help"];
  const flags = Object.keys(OPTIONS).map((o) => `--${o}`);
  const withTable = Object.entries(COMMANDS).filter(([, c]) => /^\w+ <table>/.test(c.usage)).map(([n]) => n);
  const listTables = "busybase tables --csv 2>/dev/null | tail -n +2 | cut -d, -f1";
  if (shell === "bash" || shell === "zsh")
    return `${shell === "zsh" ? `autoload -U +X compinit && compinit -u
autoload -U +X bashcompinit && bashcompinit
` : ""}_busybase() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"
  COMPREPLY=()
  if [[ "$cur" == -* ]]; then COMPREPLY=($(compgen -W "${flags.join(" ")}" -- "$cur"))
  elif [[ $COMP_CWORD -eq 1 ]]; then COMPREPLY=($(compgen -W "${names.join(" ")}" -- "$cur"))
  elif [[ $COMP_CWORD -eq 2 ]]; then
    case "\${COMP_WORDS[1]}" in
      ${withTable.join("|")}) COMPREPLY=($(compgen -W "$(${listTables})" -- "$cur")) ;;
      help) COMPREPLY=($(compgen -W "${names.join(" ")}" -- "$cur")) ;;
      users) COMPREPLY=($(compgen -W "list add update signout delete" -- "$cur")) ;;
    esac
  fi
}
complete -o default -F _busybase busybase
`;
  if (shell === "fish")
    return [
      ...Object.entries(COMMANDS).map(([n, c]) => `complete -c busybase -n __fish_use_subcommand -f -a ${n} -d '${c.about.replace(/'/g, "\\'")}'`),
      `complete -c busybase -n '__fish_seen_subcommand_from ${withTable.join(" ")}' -f -a '(${listTables})'`,
      ...flags.map((f) => `complete -c busybase -l ${f.slice(2)}`),
      ""
    ].join(`
`);
  return usageError("completion");
};
var COMMANDS = {
  serve: {
    group: "Server",
    usage: "serve [--port n] [--dir path] [--hooks file]",
    about: "Start the server",
    notes: `  -p, --port <n>       Port (default 54321)
      --host <addr>    Bind address (default 127.0.0.1)
  -d, --dir <path>     Data directory (default busybase_data)
      --hooks <file>   Hooks file
      --token <token>  Token required for the admin API
      --log            Print every request
  -w, --watch          Restart when the hooks file changes
      --open           Open the dashboard in a browser`,
    examples: ["serve", "serve --port 8080 --dir ./data --log", "serve --hooks ./busybase.hooks.js --watch"],
    run: serve
  },
  init: { group: "Server", usage: "init", about: "Create a starter .env, hooks file and .gitignore entries here", run: init },
  status: {
    group: "Server",
    usage: "status",
    about: "Check the server and show what it holds",
    run: async () => {
      const [config, tables] = await Promise.all([studioData("/studio/config"), studioData("/studio/api/schema")]);
      const rows = tables.reduce((n, t) => n + t.count, 0);
      const info = { url: BASE_URL, version: config.version, data: config.BUSYBASE_DIR, tables: tables.length, rows };
      if (opt.json)
        return console.log(JSON.stringify(info, null, 2));
      for (const [k, v] of Object.entries(info))
        console.log(`${k.padEnd(8)} ${v}`);
    }
  },
  open: { group: "Server", usage: "open", about: "Open the dashboard in a browser", run: () => openBrowser(`${BASE_URL}/`) },
  test: {
    group: "Server",
    usage: "test",
    about: "Run the SDK self-test against a running server",
    run: async () => {
      const up = await fetch(`${BASE_URL}/healthz`).then((r) => r.ok, () => false);
      if (!up)
        die(startHint());
      await Promise.resolve().then(() => init_selftest());
      process.exit(await selftest(BASE_URL, KEY) ? 0 : 1);
    }
  },
  tables: {
    group: "Tables",
    usage: "tables",
    about: "List tables with row counts",
    run: async () => {
      const list = (await studioData("/studio/api/schema")).map((t) => ({ table: t.name, rows: t.count, columns: t.columns.length }));
      show(list, list, "table");
    }
  },
  schema: {
    group: "Tables",
    usage: "schema <table>",
    about: "Show a table's columns and types",
    run: async ([table]) => {
      if (!table)
        usageError("schema");
      const s = await studioData(`/studio/api/tables/${encodeURIComponent(table)}`);
      show(s.columns, s, "table");
    }
  },
  create: {
    group: "Tables",
    usage: "create <table> [column:type ...]",
    about: "Create a table (inserting into a new name also does this)",
    notes: `  Types: ${COLUMN_TYPES2.join(", ")}. Without a type a column is text. An id column is always added.`,
    examples: ["create todos title done:boolean priority:integer"],
    run: ([table, ...columns]) => table ? createTable(table, columns) : usageError("create")
  },
  rename: {
    group: "Tables",
    usage: "rename <table> <new-name>",
    about: "Rename a table",
    run: async ([table, name]) => {
      if (!table || !name)
        usageError("rename");
      await studioData(tablePath(table), post({ name }, "PATCH"));
      console.log(`Renamed ${table} to ${name}`);
    }
  },
  drop: {
    group: "Tables",
    usage: "drop <table> [--force]",
    about: "Delete a table and its rows",
    notes: "      --force          Do not ask first",
    run: async ([table]) => {
      if (!table)
        usageError("drop");
      const t = await studioData(tablePath(table));
      await confirm(`Deleting ${table} and its ${plural(t.count, "row")}`);
      await studioData(tablePath(table), { method: "DELETE" });
      console.log(`Deleted ${table}`);
    }
  },
  seed: {
    group: "Tables",
    usage: "seed",
    about: "Add sample tables (customers, orders, articles) to try things on",
    run: async () => {
      for (const t of (await studioData("/studio/api/sample", { method: "POST" })).tables)
        console.log(`Created ${t.name} with ${plural(t.count, "row")}`);
    }
  },
  query: {
    group: "Data",
    usage: "query <table> [filter ...]",
    about: "Read rows",
    notes: `  Filters: col=v  col!=v  col>v  col>=v  col<v  col<=v  col~text (contains)  col:null  col:!null
  Quote filters that hold <, > or !, so the shell leaves them alone.

  -s, --select <cols>  Columns to return
  -o, --order <cols>   Sort, e.g. created.desc,name
  -l, --limit <n>      Most rows to return (default 1000)
      --offset <n>     Rows to skip
      --count          Include the total count`,
    examples: ["query todos done=false", "query todos 'priority>=2' --order priority.desc --limit 10 --table"],
    run: async ([table, ...filters]) => {
      if (!table)
        usageError("query");
      const q = applyOrder(applyFilters(db2().from(table).select(opt.select ?? "*", opt.count ? { count: "exact" } : undefined), filters));
      if (opt.limit !== undefined)
        q.limit(wholeNumber(opt.limit, "limit"));
      if (opt.offset !== undefined)
        q.offset(wholeNumber(opt.offset, "offset"));
      const r = await q;
      done(r);
      if (opt.count && !r.error && (opt.table || opt.csv))
        console.error(`${r.count} rows match`);
    }
  },
  insert: {
    group: "Data",
    usage: "insert <table> <json | @file | ->",
    about: "Insert one row or an array of rows",
    examples: [`insert todos '{"title":"Buy milk"}'`, "insert todos @rows.json", "cat rows.json | busybase insert todos -"],
    run: async ([table, json]) => {
      if (!table || !json)
        usageError("insert");
      done(await db2().from(table).insert(await jsonInput(json, "insert body")));
    }
  },
  update: {
    group: "Data",
    usage: "update <table> <json> [filter ...]",
    about: "Update matching rows",
    examples: [`update todos '{"done":true}' id=42`],
    run: async ([table, json, ...filters]) => {
      if (!table || !json)
        usageError("update");
      done(await applyFilters(db2().from(table).update(await jsonInput(json, "update body")), filters));
    }
  },
  delete: {
    group: "Data",
    usage: "delete <table> <filter> ...",
    about: "Delete matching rows (a filter is required)",
    examples: ["delete todos done=true"],
    run: async ([table, ...filters]) => {
      if (!table || !filters.length)
        usageError("delete");
      done(await applyFilters(db2().from(table).delete(), filters));
    }
  },
  vec: {
    group: "Data",
    usage: "vec <table> <embedding-json> [limit]",
    about: "Vector similarity search",
    run: async ([table, json, limit = "10"]) => {
      if (!table || !json)
        usageError("vec");
      const embedding = await jsonInput(json, "embedding");
      if (!Array.isArray(embedding) || !embedding.every((n) => typeof n === "number"))
        die("Embedding must be a JSON array of numbers, e.g. '[1,0,0,0]'");
      done(await db2().from(table).select("*").vec(embedding, wholeNumber(limit, "limit")));
    }
  },
  watch: {
    group: "Data",
    usage: "watch <table>",
    about: "Print changes to a table as they happen",
    run: ([table]) => {
      if (!table)
        usageError("watch");
      db2().channel(`cli-${table}`).on("postgres_changes", { event: "*", schema: "public", table }, (p) => {
        if (opt.json)
          console.log(JSON.stringify(p));
        else
          console.log(`${p.commit_timestamp.slice(11, 23)} ${p.eventType.padEnd(6)} ${JSON.stringify(p.new ?? p.old)}`);
      }).subscribe();
      console.error(`Watching ${table} at ${BASE_URL} (Ctrl+C to stop)`);
    }
  },
  sql: {
    group: "Data",
    usage: "sql [statements | @file | -] [--write]",
    about: "Run SQL, or open a SQL shell (read-only unless --write)",
    notes: `  With no statement in a terminal, opens a shell with history and Tab completion.

      --write          Allow statements that change data. Hooks and realtime do not see these changes.`,
    examples: ["sql 'select count(*) from todos'", "sql 'delete from todos where done' --write"],
    run: async ([input = process.stdin.isTTY ? "" : "-"]) => {
      if (!input)
        return sqlShell();
      const text = input === "-" || input.startsWith("@") ? await readInput(input === "-" ? input : input.slice(1)) : input;
      const r = await studioData("/studio/api/sql", { method: "POST", body: JSON.stringify({ sql: text, write: !!opt.write }) });
      printSql(r);
    }
  },
  import: {
    group: "Move data",
    usage: "import <table> <file | -> [--upsert]",
    about: "Load a CSV, JSON or NDJSON file",
    notes: `  CSV may use commas, semicolons, tabs or |. Headers such as "First Name" become first_name.

      --upsert         Replace rows whose id already exists
  -f, --format <fmt>   json, ndjson or csv (default: from the file name)`,
    examples: ["import contacts contacts.csv", "import todos todos.json --upsert"],
    run: ([table, file]) => table && file ? importRows(table, file) : usageError("import")
  },
  export: {
    group: "Move data",
    usage: "export <table> [filter ...] [--out file]",
    about: "Save rows as JSON, NDJSON or CSV",
    notes: `      --out <file>     Write to a file (default: stdout)
  -f, --format <fmt>   json, ndjson or csv (default: from the file name)
      Takes the same filters, --select, --order and --limit as query.`,
    examples: ["export todos --out todos.csv", "export todos done=true -f ndjson"],
    run: ([table, ...filters]) => table ? exportRows(table, filters) : usageError("export")
  },
  backup: {
    group: "Move data",
    usage: "backup [file]",
    about: "Save a consistent copy of the whole database, while it runs",
    run: async ([file]) => {
      const target = file ?? `busybase-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.sqlite`;
      if (existsSync(target) && !opt.force)
        die(`${target} already exists. Pass --force to overwrite it.`);
      const res = await studio("/studio/api/backup");
      const temp = `${target}.partial`;
      writeFileSync(temp, "", { mode: 384 });
      const expected = Number(res.headers.get("X-Backup-Size"));
      const handle = await open2(temp, "w", 384);
      let written = 0;
      for await (const chunk of res.body) {
        await handle.write(chunk);
        written += chunk.length;
      }
      await handle.close();
      if (written !== expected) {
        rmSync(temp, { force: true });
        die(`The backup stopped early (${written} of ${expected} bytes)`);
      }
      renameSync(temp, target);
      console.log(`Saved ${target} (${(written / 1024).toFixed(0)} KB). It holds password hashes, so keep it private.`);
    }
  },
  restore: {
    group: "Move data",
    usage: "restore <file> [--dir path] [--force]",
    about: "Put a backup in place (stop the server first)",
    run: ([file]) => file ? restore(file) : usageError("restore")
  },
  types: {
    group: "Code",
    usage: "types [--out file]",
    about: "Generate TypeScript types from your tables",
    examples: ["types --out src/database.types.ts"],
    run: async () => {
      const text = await (await studio("/studio/api/types")).text();
      if (!opt.out)
        return process.stdout.write(text);
      writeFileSync(opt.out, text);
      console.error(`Wrote ${opt.out}`);
    }
  },
  completion: {
    group: "Code",
    usage: "completion <bash | zsh | fish>",
    about: "Print a script that completes commands and table names on Tab",
    notes: `  bash: echo 'eval "$(busybase completion bash)"' >> ~/.bashrc
  zsh:  echo 'eval "$(busybase completion zsh)"' >> ~/.zshrc
  fish: busybase completion fish > ~/.config/fish/completions/busybase.fish`,
    run: ([shell]) => process.stdout.write(completionScript(shell))
  },
  users: {
    group: "Auth",
    usage: "users [list | add <email> [password] | update <email> | signout <email> | delete <email>]",
    about: "List and manage users",
    notes: `      --email <email>  New email (update)
      --password <pw>  New password; ends their sessions (update)
      --role <role>    Role your hooks can check (add, update)
      --force          Delete without asking
  A user can be named by email or id. add asks for the password if you leave it out.`,
    examples: ["users", "users add ada@example.com --role admin", "users update ada@example.com --password 'new secret'"],
    run: users
  },
  signup: {
    group: "Auth",
    usage: "signup <email> [password]",
    about: "Register a user (asks for the password if left out)",
    run: async ([email, given]) => {
      if (!email)
        usageError("signup");
      const r = await db2().auth.signUp({ email, password: await passwordFor(given, "signup") });
      if (human() && !r.error)
        console.log(`Registered ${r.data.user.email}. Sign in with: busybase signin ${r.data.user.email}`);
      else
        done(r);
    }
  },
  signin: {
    group: "Auth",
    usage: "signin <email> [password]",
    about: "Sign in; later commands run as this user",
    run: async ([email, given]) => {
      if (!email)
        usageError("signin");
      const r = await db2().auth.signInWithPassword({ email, password: await passwordFor(given, "signin") });
      if (human() && !r.error)
        console.log(`Signed in as ${r.data.user.email}. Later commands run as this user, until "busybase signout".`);
      else
        done(r);
    }
  },
  signout: { group: "Auth", usage: "signout", about: "Sign out and forget the saved session", run: async () => done(await db2().auth.signOut()) },
  user: { group: "Auth", usage: "user", about: "Show the signed-in user", run: async () => done(await db2().auth.getUser(), "Sign in first: busybase signin <email> <password>") }
};
var overview = () => {
  const groups = [...new Set(Object.values(COMMANDS).map((c) => c.group))];
  const width = Math.max(...Object.keys(COMMANDS).map((n) => n.length)) + 2;
  return `BusyBase ${version}

Usage: busybase <command> [options]

Commands:
${groups.map((g) => `
  ${g}
${Object.entries(COMMANDS).filter(([, c]) => c.group === g).map(([n, c]) => `    ${n.padEnd(width)}${c.about}`).join(`
`)}`).join(`
`)}

Options for every command:
      --url <url>      Server (default ${BASE_URL})
      --token <token>  Admin API token, for a server that needs one
  -t, --table          Print rows as a table
      --csv            Print rows as CSV
      --json           Print JSON
  -h, --help           Show help; "busybase help <command>" shows more
  -v, --version        Show the version

BUSYBASE_URL, BUSYBASE_KEY and BUSYBASE_STUDIO_TOKEN set the same things from the environment or a .env file.`;
};
var distance = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1;i <= a.length; i++) {
    const row = [i];
    for (let j = 1;j <= b.length; j++)
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
};
var unknownCommand = (name) => {
  const [closest, d] = Object.keys(COMMANDS).map((n) => [n, distance(name, n)]).sort((a, b) => a[1] - b[1])[0];
  return die(`Unknown command: ${name}${d <= 2 ? `. Did you mean "${closest}"?` : ""}
Run "busybase help" to see every command.`);
};
var helpFor = (name) => {
  const c = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : unknownCommand(name);
  return [c.about, "", `Usage: busybase ${c.usage}`, ...c.notes ? ["", c.notes] : [], ...c.examples ? ["", "Examples:", ...c.examples.map((e) => e.startsWith("cat ") ? `  ${e}` : `  busybase ${e}`)] : []].join(`
`);
};
if (opt.version)
  console.log(version);
else if (cmd === "help" || opt.help || !cmd) {
  const topic = cmd === "help" ? args[0] : cmd;
  console.log(topic ? helpFor(topic) : overview());
} else
  await (Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : unknownCommand(cmd)).run(args);
