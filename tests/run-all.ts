#!/usr/bin/env bun
import { availableParallelism } from "node:os";

const ROOT = new URL("..", import.meta.url).pathname;
const SUITE_TIMEOUT_MS = 180_000;

const suites: { name: string; file: string; env?: Record<string, string> }[] = [
  { name: "Embedded Mode", file: "embedded" },
  { name: "Hooks Integration", file: "hooks" },
  { name: "Missing Hooks", file: "missing-hooks" },
  { name: "Security (SQL Injection)", file: "security", env: { BUSYBASE_PORT: "54601", BUSYBASE_DIR: "/tmp/bb_test_sec_" + Date.now() } },
  { name: "Auth Edge Cases", file: "auth-edge-cases" },
  { name: "REST Edge Cases", file: "rest-edge-cases" },
  { name: "Realtime Edge Cases", file: "realtime-edge-cases" },
  { name: "Server Routes", file: "server-routes" },
  { name: "SDK Edge Cases", file: "sdk-edge-cases" },
  { name: "SDK Advanced", file: "sdk-advanced" },
  { name: "CLI Commands", file: "cli-commands" },
  { name: "CLI Tools", file: "cli-tools" },
  { name: "Studio Access & Tools", file: "studio-tools" },
  { name: "Deep Coverage", file: "deep-coverage" },
  { name: "Edge Coverage", file: "edge-coverage" },
  { name: "Remaining Coverage", file: "remaining-coverage" },
  { name: "Vector Search", file: "vector" },
  { name: "Backend Registry", file: "backend-registry" },
  { name: "Refresh Token", file: "refresh-token" },
  { name: "Reserved Words", file: "reserved-words" },
  { name: "Typed Columns & SQL Paging", file: "typed-sql" },
  { name: "Official supabase-js Client", file: "supabase-js" },
];

const flags = process.argv.slice(2).filter(a => a.startsWith("-"));
const wanted = process.argv.slice(2).filter(a => !a.startsWith("-")).map(a => a.toLowerCase().replace(/^tests\//, "").replace(/\.ts$/, ""));
const unknownFlag = flags.find(f => !["--serial", "--verbose", "-v"].includes(f));
const selected = suites.filter(s => !wanted.length || wanted.some(w => s.file.includes(w) || s.name.toLowerCase().includes(w)));
if (unknownFlag || !selected.length) {
  console.error(`${unknownFlag ? `Unknown option ${unknownFlag}` : `No suite matches ${wanted.join(", ")}`}\nUsage: bun run test:all [suite ...] [--serial] [--verbose]\nSuites: ${suites.map(s => s.file).join(", ")}`);
  process.exit(2);
}
const verbose = flags.includes("--verbose") || flags.includes("-v");
const workers = flags.includes("--serial") ? 1 : Math.max(1, Math.min(4, availableParallelism()));

const portsOf = async (s: typeof suites[number]) =>
  [...new Set([...(await Bun.file(`${ROOT}tests/${s.file}.ts`).text()).matchAll(/\b(54[5-9]\d\d)\b/g)].map(m => m[1]).concat(s.env?.BUSYBASE_PORT ?? []))];
const busy: string[] = [];
await Promise.all(selected.map(async s => {
  for (const port of await portsOf(s))
    await fetch(`http://localhost:${port}/healthz`, { signal: AbortSignal.timeout(500) }).then(() => busy.push(`${port} (${s.file})`), () => {});
}));
if (busy.length) {
  console.error(`A server left over from an earlier run is holding: ${busy.join(", ")}. Stop it and run again.`);
  process.exit(1);
}

type Result = { name: string; ok: boolean; passed: number; failed: number; seconds: number; output: string };
const running = new Set<Bun.Subprocess>();
process.on("SIGINT", () => { for (const p of running) p.kill(); process.exit(130); });

const runSuite = async (s: typeof suites[number]): Promise<Result> => {
  const t0 = performance.now();
  const proc = Bun.spawn(["bun", "run", `tests/${s.file}.ts`], { cwd: ROOT, env: { ...process.env, ...s.env }, stdout: "pipe", stderr: "pipe" });
  running.add(proc);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; proc.kill(9); }, SUITE_TIMEOUT_MS);
  const [out, errOut] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const exitCode = await proc.exited;
  clearTimeout(timer);
  running.delete(proc);
  const number = (word: string) => parseInt(out.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? "0");
  const passed = number("passed"), failed = number("failed");
  const note = timedOut ? `\nTimed out after ${SUITE_TIMEOUT_MS / 1000}s` : !passed && !failed ? "\nThe suite reported no results" : "";
  const r = { name: s.name, ok: exitCode === 0 && passed > 0 && failed === 0, passed, failed, seconds: (performance.now() - t0) / 1000, output: out + errOut + note };
  console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${s.name}: ${passed} passed, ${failed} failed (${r.seconds.toFixed(1)}s)`);
  if (verbose || !r.ok) console.log(r.output);
  return r;
};

const t0 = performance.now();
const results: Result[] = [];
const queue = [...selected];
await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) results.push(await runSuite(s));
}));

const failedSuites = results.filter(r => !r.ok);
const total = (k: "passed" | "failed") => results.reduce((n, r) => n + r[k], 0);
if (failedSuites.length) console.log(`\n  Failed suites: ${failedSuites.map(r => r.name).join(", ")}`);
console.log(`\n  TOTAL: ${total("passed")} passed, ${total("failed")} failed in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
process.exit(failedSuites.length ? 1 : 0);
