export interface EmbedOptions {
  root?: string;
  kind?: "query" | "passage";
  timeoutMs?: number;
}

export declare function embedText(text: string, opts?: EmbedOptions): Promise<number[] | null>;
export declare function embedBatch(texts: string[], opts?: EmbedOptions): Promise<(number[] | null)[] | null>;
