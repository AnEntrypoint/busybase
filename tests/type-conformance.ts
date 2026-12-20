import BB from "../src/sdk.ts";
import { createEmbedded } from "../src/embedded.ts";
import type { BBClient } from "../src/types.d.ts";

type EmbeddedClient = BBClient & { close(): Promise<void> };

export const httpClientConforms = (): BBClient => BB("http://localhost:54321", "local");
export const embeddedClientConforms = async (): Promise<EmbeddedClient> => createEmbedded({ dir: "/tmp/never-created" });
