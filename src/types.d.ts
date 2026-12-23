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

export type CountOption = "exact" | "planned" | "estimated";
export type FilterOperator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "is" | "in";

export interface QueryBuilder<T = Row, R = T[]> extends PromiseLike<BBResponse<R>> {
  select(columns?: string, options?: { count?: CountOption; head?: boolean }): QueryBuilder<T, T[]>;
  filter(column: string, operator: FilterOperator | `not.${FilterOperator}` | string, value: unknown): this;
  eq(column: string, value: unknown): this;
  neq(column: string, value: unknown): this;
  gt(column: string, value: unknown): this;
  gte(column: string, value: unknown): this;
  lt(column: string, value: unknown): this;
  lte(column: string, value: unknown): this;
  like(column: string, pattern: string): this;
  ilike(column: string, pattern: string): this;
  is(column: string, value: boolean | null | string): this;
  in(column: string, values: readonly unknown[]): this;
  not(column: string, operator: FilterOperator | string, value: unknown): this;
  or(filters: string): this;
  match(query: Record<string, unknown>): this;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this;
  limit(count: number): this;
  offset(count: number): this;
  range(from: number, to: number): this;
  count(type?: CountOption): this;
  vec(embedding: number[], limit?: number): this;
  abortSignal(signal: AbortSignal): this;
  throwOnError(): this;
  csv(): QueryBuilder<T, string>;
  single(): QueryBuilder<T, T>;
  maybeSingle(): QueryBuilder<T, T | null>;
  execute(): Promise<BBResponse<R>>;
}

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface TableClient<T = Row, I = Partial<T>, U = Partial<T>> {
  select(columns?: string, options?: { count?: CountOption; head?: boolean }): QueryBuilder<T>;
  insert(values: I | I[], options?: { count?: CountOption }): QueryBuilder<T>;
  upsert(values: I | I[], options?: { onConflict?: string; ignoreDuplicates?: boolean; count?: CountOption }): QueryBuilder<T>;
  update(values: U): QueryBuilder<T>;
  delete(): QueryBuilder<T>;
}

export interface User {
  id: string;
  email: string | null;
  role: string;
  aud: string;
  user_metadata: Record<string, any>;
  app_metadata: Record<string, any>;
  identities: unknown[];
  created_at: string;
  updated_at: string;
  last_sign_in_at: string;
  email_confirmed_at: string | null;
  is_anonymous: boolean;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  expires_in?: number;
  expires_at?: number;
  user?: User;
  [key: string]: any;
}

export type AuthChangeEvent = "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED" | "USER_UPDATED" | "PASSWORD_RECOVERY";

export type AuthResponse = BBResponse<{ user: User | null; session: Session | null } | null>;
export type UserResponse = BBResponse<{ user: User } | null>;

export interface KeypairAuth {
  generate(): Promise<{ pubkey: string; privkey: string }>;
  signIn(privkey?: string, pubkey?: string): Promise<AuthResponse>;
  restore(privkey: string, pubkey: string): Promise<AuthResponse>;
  export(): { privkey: string | null; pubkey: string | null };
  forget(): void;
}

export interface AuthClient {
  signIn(): Promise<AuthResponse>;
  signUp(credentials: { email: string; password: string; options?: { data?: Record<string, any> } }): Promise<AuthResponse>;
  signInWithPassword(credentials: { email: string; password: string }): Promise<AuthResponse>;
  signOut(options?: { scope?: "local" | "global" | "others" }): Promise<BBResponse<unknown>>;
  getUser(jwt?: string): Promise<UserResponse>;
  getSession(): Promise<{ data: { session: Session | null }; error: null }>;
  refreshSession(refresh?: string | { refresh_token: string }): Promise<AuthResponse>;
  updateUser(attributes: { email?: string; password?: string; data?: Record<string, any> }): Promise<UserResponse>;
  setSession(session: { access_token: string; refresh_token: string; [key: string]: any }): Promise<{ data: { session: Session }; error: null }>;
  resetPasswordForEmail(email: string): Promise<BBResponse<unknown>>;
  verifyOtp(params: { token: string; type?: "recovery"; password: string }): Promise<AuthResponse>;
  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void): { data: { subscription: { unsubscribe(): void } } };
  keypair: KeypairAuth;
}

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

export interface ChangeFilter {
  event: "INSERT" | "UPDATE" | "DELETE" | "*";
  schema?: string;
  table: string;
  filter?: string;
}

export interface RealtimeChannel {
  topic: string;
  on<T = Row>(type: "postgres_changes", filter: ChangeFilter, callback: (payload: ChangePayload<T>) => void): RealtimeChannel;
  subscribe(callback?: (status: "SUBSCRIBED" | "CHANNEL_ERROR" | "TIMED_OUT" | "CLOSED") => void): RealtimeChannel;
  unsubscribe(): Promise<"ok">;
}

type TableShape = { Row: any; Insert: any; Update: any };

export type From<DB> = DB extends { public: { Tables: infer T extends Record<string, TableShape> } }
  ? <N extends keyof T & string>(table: N) => TableClient<T[N]["Row"], T[N]["Insert"], T[N]["Update"]>
  : <T = Row>(table: string) => TableClient<T>;

export interface BBClient<DB = unknown> {
  from: From<DB>;
  auth: AuthClient;
  channel(name: string): RealtimeChannel;
  removeChannel(channel: RealtimeChannel): Promise<"ok">;
  removeAllChannels(): Promise<"ok"[]>;
  getChannels(): RealtimeChannel[];
}
