import type { Client } from "@libsql/client";
import type { Hooks } from "./hooks.js";
import type { BBClient } from "./types.js";

export type * from "./types.js";

export interface EmbeddedConfig {
  dir?: string;
  hooks?: Hooks;
  backend?: string;
  url?: string;
}

export type BackendFactory = (cfg: { url: string; dir: string }) => Client | Promise<Client>;

export interface EmbeddedClient<DB = unknown> extends BBClient<DB> {
  close(): Promise<void>;
}

export declare function registerBackend(name: string, factory: BackendFactory): void;
export declare function createEmbedded<DB = unknown>(config?: EmbeddedConfig): Promise<EmbeddedClient<DB>>;
