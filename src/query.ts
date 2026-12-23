import { toCsv } from "./tabular.ts";

export type Row = Record<string, any>;

export interface BBError {
  message: string;
  code?: number | string;
  hint?: string;
  details?: string;
}

export interface BBResponse<T> {
  data: T;
  error: BBError | null;
  count?: number;
  status?: number;
}

export type Method = "GET" | "HEAD" | "POST" | "PATCH" | "DELETE";

export interface QueryState {
  table: string;
  method: Method;
  filters: Array<[string, string]>;
  select?: string;
  order: string[];
  limit?: number;
  offset?: number;
  vec?: string;
  onConflict?: string;
  prefer: Set<string>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface RawResult {
  data: any;
  error: BBError | null;
  count?: number;
  status: number;
}

export type Executor = (state: QueryState) => Promise<RawResult>;

export type FilterOperator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "is" | "in";

const quoteListValue = (v: unknown): string => {
  const s = String(v);
  return /[",()\s]/.test(s) || s === "" ? `"${s.replace(/"/g, '""')}"` : s;
};

const cleanSelect = (cols: string): string => {
  let quoted = false, out = "";
  for (const ch of cols) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && /\s/.test(ch)) continue;
    out += ch;
  }
  return out || "*";
};

const filterValue = (v: unknown): string => v === null ? "null" : String(v);

const multipleRows = (n: number): BBError => ({
  message: n ? "JSON object requested, multiple rows returned" : "JSON object requested, no rows returned",
  code: 406,
  details: `Results contain ${n} rows`,
});

export class QueryBuilder<T = Row, R = T[]> implements PromiseLike<BBResponse<R>> {
  protected state: QueryState;
  protected exec: Executor;
  protected mode: "many" | "single" | "maybe" = "many";
  protected head = false;
  protected shouldThrow = false;
  protected asCsv = false;

  constructor(exec: Executor, table: string, method: Method = "GET", body?: unknown) {
    this.exec = exec;
    this.state = { table, method, filters: [], order: [], prefer: new Set(), body };
  }

  select(columns = "*", options: { count?: "exact" | "planned" | "estimated"; head?: boolean } = {}): QueryBuilder<T, T[]> {
    this.state.select = cleanSelect(columns);
    if (this.state.method !== "GET" && this.state.method !== "HEAD") {
      this.state.prefer.delete("return=minimal");
      this.state.prefer.add("return=representation");
    }
    if (options.count) this.state.prefer.add(`count=${options.count}`);
    if (options.head) { this.head = true; if (this.state.method === "GET") this.state.method = "HEAD"; }
    return this as unknown as QueryBuilder<T, T[]>;
  }

  filter(column: string, operator: string, value: unknown): this {
    if (operator.startsWith("not.")) return this.not(column, operator.slice(4), value);
    this.state.filters.push([`${operator}.${column}`, operator === "in" && Array.isArray(value) ? value.map(quoteListValue).join(",") : filterValue(value)]);
    return this;
  }

  eq(column: string, value: unknown): this { return this.filter(column, "eq", value); }
  neq(column: string, value: unknown): this { return this.filter(column, "neq", value); }
  gt(column: string, value: unknown): this { return this.filter(column, "gt", value); }
  gte(column: string, value: unknown): this { return this.filter(column, "gte", value); }
  lt(column: string, value: unknown): this { return this.filter(column, "lt", value); }
  lte(column: string, value: unknown): this { return this.filter(column, "lte", value); }
  like(column: string, pattern: string): this { return this.filter(column, "like", pattern); }
  ilike(column: string, pattern: string): this { return this.filter(column, "ilike", pattern); }
  is(column: string, value: boolean | null | string): this { return this.filter(column, "is", value); }
  in(column: string, values: readonly unknown[]): this { return this.filter(column, "in", [...values]); }

  not(column: string, operator: string, value: unknown): this {
    const v = operator === "in" && Array.isArray(value) ? value.map(quoteListValue).join(",") : filterValue(value);
    this.state.filters.push([`not.${column}.${operator}`, v]);
    return this;
  }

  or(filters: string): this {
    this.state.filters.push(["or", `(${filters.replace(/^\((.*)\)$/s, "$1")})`]);
    return this;
  }

  match(query: Record<string, unknown>): this {
    for (const [k, v] of Object.entries(query)) this.eq(k, v);
    return this;
  }

  order(column: string, options: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    const { ascending = true, nullsFirst } = options;
    this.state.order.push(`${column}.${ascending ? "asc" : "desc"}${nullsFirst === undefined ? "" : nullsFirst ? ".nullsfirst" : ".nullslast"}`);
    return this;
  }

  limit(count: number): this { this.state.limit = count; return this; }
  offset(count: number): this { this.state.offset = count; return this; }
  range(from: number, to: number): this { this.state.offset = from; this.state.limit = to - from + 1; return this; }
  count(type: "exact" | "planned" | "estimated" = "exact"): this { this.state.prefer.add(`count=${type}`); return this; }

  vec(embedding: number[], limit = 10): this {
    this.state.vec = JSON.stringify(embedding);
    this.state.limit = limit;
    return this;
  }

  abortSignal(signal: AbortSignal): this { this.state.signal = signal; return this; }
  throwOnError(): this { this.shouldThrow = true; return this; }

  csv(): QueryBuilder<T, string> { this.asCsv = true; return this as unknown as QueryBuilder<T, string>; }
  single(): QueryBuilder<T, T> { this.mode = "single"; return this as unknown as QueryBuilder<T, T>; }
  maybeSingle(): QueryBuilder<T, T | null> { this.mode = "maybe"; return this as unknown as QueryBuilder<T, T | null>; }

  async execute(): Promise<BBResponse<R>> {
    let res: RawResult;
    try { res = await this.exec(this.state); }
    catch (e) { res = { data: null, error: { message: e instanceof Error ? e.message : String(e) }, status: 0 }; }
    const out = this.shape(res);
    if (out.error && this.shouldThrow) throw Object.assign(new Error(out.error.message), out.error);
    return out;
  }

  private shape(res: RawResult): BBResponse<R> {
    const base = { ...(res.count !== undefined ? { count: res.count } : {}), status: res.status };
    if (res.error) return { data: null as R, error: res.error, ...base };
    if (this.head) return { data: null as R, error: null, ...base };
    const data = res.data;
    if (this.asCsv) return { data: toCsv(Array.isArray(data) ? data : data ? [data] : []) as R, error: null, ...base };
    if (this.mode !== "many" && Array.isArray(data)) {
      if (data.length > 1 || (this.mode === "single" && data.length === 0)) return { data: null as R, error: multipleRows(data.length), ...base, status: 406 };
      return { data: (data[0] ?? null) as R, error: null, ...base };
    }
    return { data: (data ?? (this.state.method === "GET" ? [] : null)) as R, error: null, ...base };
  }

  then<A = BBResponse<R>, B = never>(onfulfilled?: ((value: BBResponse<R>) => A | PromiseLike<A>) | null, onrejected?: ((reason: any) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export interface InsertOptions { count?: "exact" | "planned" | "estimated"; }
export interface UpsertOptions extends InsertOptions { onConflict?: string; ignoreDuplicates?: boolean; }

export const makeTable = <T = Row>(exec: Executor, table: string) => ({
  select: (columns = "*", options: { count?: "exact" | "planned" | "estimated"; head?: boolean } = {}) =>
    new QueryBuilder<T>(exec, table, "GET").select(columns, options),
  insert: (values: Partial<T> | Partial<T>[], options: InsertOptions = {}) => {
    const b = new QueryBuilder<T>(exec, table, "POST", Array.isArray(values) ? values : [values]);
    if (options.count) b.count(options.count);
    return b;
  },
  upsert: (values: Partial<T> | Partial<T>[], options: UpsertOptions = {}) => {
    const b = new QueryBuilder<T>(exec, table, "POST", Array.isArray(values) ? values : [values]);
    (b as any).state.onConflict = options.onConflict ?? "id";
    (b as any).state.prefer.add(options.ignoreDuplicates ? "resolution=ignore-duplicates" : "resolution=merge-duplicates");
    if (options.count) b.count(options.count);
    return b;
  },
  update: (values: Partial<T>) => new QueryBuilder<T>(exec, table, "PATCH", values),
  delete: () => new QueryBuilder<T>(exec, table, "DELETE"),
});

export const toParams = (s: QueryState): Array<[string, string]> => {
  const out: Array<[string, string]> = [];
  if (s.select) out.push(["select", s.select]);
  out.push(...s.filters);
  if (s.order.length) out.push(["order", s.order.join(",")]);
  if (s.limit !== undefined) out.push(["limit", String(s.limit)]);
  if (s.offset !== undefined) out.push(["offset", String(s.offset)]);
  if (s.vec) out.push(["vec", s.vec]);
  if (s.onConflict) out.push(["on_conflict", s.onConflict]);
  return out;
};

export const toQueryString = (s: QueryState): string =>
  toParams(s).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");

export const preferHeader = (s: QueryState): Record<string, string> =>
  s.prefer.size ? { Prefer: [...s.prefer].join(",") } : {};

export const parseContentRangeTotal = (h: string | null): number | undefined => {
  const total = h?.split("/")[1];
  return total && total !== "*" && /^\d+$/.test(total) ? parseInt(total, 10) : undefined;
};

export type ChangeEvent = "INSERT" | "UPDATE" | "DELETE" | "*";

export interface ChangePayload<T = Row> {
  event: "INSERT" | "UPDATE" | "DELETE";
  eventType: "INSERT" | "UPDATE" | "DELETE";
  schema: string;
  table: string;
  commit_timestamp: string;
  new: T | null;
  old: T | null;
  errors: null;
}

export interface ChangeFilter { event: ChangeEvent; schema?: string; table: string; filter?: string; }

const compare = (a: unknown, b: string): number => {
  const na = Number(a), nb = Number(b);
  if (a !== null && a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  const sa = String(a);
  return sa < b ? -1 : sa > b ? 1 : 0;
};

export const matchesChangeFilter = (filter: string | undefined, payload: ChangePayload): boolean => {
  if (!filter) return true;
  const m = filter.match(/^([^=]+)=(eq|neq|gt|gte|lt|lte|in)\.(.*)$/s);
  if (!m) return true;
  const [, col, op, raw] = m;
  const row = payload.new ?? payload.old;
  if (!row || !(col in row)) return false;
  const v = row[col];
  if (op === "in") return raw.replace(/^\(/, "").replace(/\)$/, "").split(",").map(s => s.trim().replace(/^"(.*)"$/, "$1")).includes(String(v));
  const c = compare(v, raw);
  return op === "eq" ? String(v) === raw || c === 0 && v !== null
    : op === "neq" ? !(String(v) === raw || c === 0 && v !== null)
    : op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : c <= 0;
};

export const listenerMatches = (h: ChangeFilter, p: ChangePayload): boolean =>
  h.table === p.table && (h.event === "*" || h.event === p.eventType) && matchesChangeFilter(h.filter, p);
