import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, watch, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir, platform } from "node:os";
import { join } from "node:path";

const RUNNER_PATH = join(homedir(), ".gm-tools", platform() === "win32" ? "agentplug-runner.exe" : "agentplug-runner");
const SESSION_ID = `busybase-${process.pid}-${Date.now()}`;
let taskCounter = 0;
const ensuredAtByRoot = new Map<string, number>();
const ENSURE_INTERVAL_MS = 15_000;

const spoolPaths = (root: string) => {
  const spoolDir = join(root, ".gm", "exec-spool");
  return { inDir: join(spoolDir, "in", "bert"), outDir: join(spoolDir, "out"), spoolDir };
};

const ensureRunnerRunning = (root: string) => {
  if (!existsSync(RUNNER_PATH)) return false;
  const now = Date.now();
  if (now - (ensuredAtByRoot.get(root) || 0) < ENSURE_INTERVAL_MS) return true;
  ensuredAtByRoot.set(root, now);
  try {
    const child = spawn(RUNNER_PATH, ["spool"], {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => {});
    child.unref();
  } catch {}
  return true;
};

const writeAtomic = (inDir: string, inPath: string, body: string) => {
  mkdirSync(inDir, { recursive: true });
  const tmpPath = join(inDir, `.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  writeFileSync(tmpPath, body, "utf8");
  renameSync(tmpPath, inPath);
};

const waitForOut = (outDir: string, outPath: string, timeoutMs: number): Promise<boolean> =>
  new Promise(resolve => {
    if (existsSync(outPath)) return resolve(true);
    let settled = false;
    let watcher: ReturnType<typeof watch> | undefined;
    const finish = (found: boolean) => {
      if (settled) return;
      settled = true;
      watcher?.close();
      clearTimeout(deadline);
      clearInterval(fallback);
      resolve(found);
    };
    try {
      watcher = watch(outDir, { persistent: false }, (_e, filename) => {
        if (!filename || filename.toString() === outPath.slice(outDir.length + 1)) finish(existsSync(outPath));
      });
    } catch {}
    const fallback = setInterval(() => { if (existsSync(outPath)) finish(true); }, 200);
    const deadline = setTimeout(() => finish(existsSync(outPath)), timeoutMs);
  });

type BertResponse = { ok: true; embedding?: number[]; embeddings?: number[][]; dim?: number } | { ok: false; error?: string };

const dispatchBert = async (body: Record<string, unknown>, root: string, timeoutMs: number): Promise<BertResponse | null> => {
  if (!ensureRunnerRunning(root)) return null;
  taskCounter += 1;
  const task = `${SESSION_ID}-${taskCounter}`;
  const { inDir, outDir } = spoolPaths(root);
  const inPath = join(inDir, `${task}.txt`);
  const outPath = join(outDir, `bert-${task}.json`);
  mkdirSync(outDir, { recursive: true });
  writeAtomic(inDir, inPath, JSON.stringify({ ...body, session_id: SESSION_ID }));
  const landed = await waitForOut(outDir, outPath, timeoutMs);
  if (!landed) {
    try { unlinkSync(inPath); } catch {}
    try { unlinkSync(outPath); } catch {}
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(outPath, "utf8"));
    return (parsed?.data ?? parsed) as BertResponse;
  } catch {
    return null;
  } finally {
    try { unlinkSync(outPath); } catch {}
  }
};

export interface EmbedOptions {
  root?: string;
  kind?: "query" | "passage";
  timeoutMs?: number;
}

export const embedText = async (text: string, opts: EmbedOptions = {}): Promise<number[] | null> => {
  if (!text || !text.trim()) return null;
  const res = await dispatchBert({ verb: "embed", text, kind: opts.kind }, opts.root || process.cwd(), opts.timeoutMs ?? 30_000);
  return res && res.ok && Array.isArray(res.embedding) ? res.embedding : null;
};

export const embedBatch = async (texts: string[], opts: EmbedOptions = {}): Promise<(number[] | null)[] | null> => {
  const nonEmpty = texts.filter(t => t && t.trim());
  if (!nonEmpty.length) return null;
  const res = await dispatchBert({ verb: "embed_batch", texts: nonEmpty }, opts.root || process.cwd(), opts.timeoutMs ?? 60_000);
  if (!res || !res.ok || !Array.isArray(res.embeddings)) return null;
  const aligned: (number[] | null)[] = texts.map(() => null);
  let j = 0;
  texts.forEach((t, i) => { if (t && t.trim()) aligned[i] = res.embeddings![j++] ?? null; });
  return aligned;
};
