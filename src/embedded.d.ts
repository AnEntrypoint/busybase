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

export interface EmbeddedClient extends BBClient {
  close(): Promise<void>;
}

export declare function registerBackend(name: string, factory: BackendFactory): void;
export declare function createEmbedded(config?: EmbeddedConfig): Promise<EmbeddedClient>;
