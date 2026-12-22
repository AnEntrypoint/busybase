import type { BBClient } from "./types.js";

export type * from "./types.js";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  auth?: { persistSession?: boolean; autoRefreshToken?: boolean; storage?: StorageLike };
  global?: { headers?: Record<string, string>; fetch?: FetchLike };
}

/** @deprecated use Session */
export type BBSession = import("./types.js").Session;
/** @deprecated use BBResponse */
export type BBResult<T = any> = import("./types.js").BBResponse<T>;

declare const BB: <DB = unknown>(url: string, key: string, options?: ClientOptions) => BBClient<DB>;

export default BB;
export { BB as createClient };
