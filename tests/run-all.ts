#!/usr/bin/env bun
const ROOT = new URL("..", import.meta.url).pathname;
const NL = String.fromCharCode(10);
const suites = [
  { name: "Embedded Mode", file: "tests/embedded.ts", env: {} },
  { name: "Hooks Integration", file: "tests/hooks.ts", env: {} },
  { name: "Missing Hooks", file: "tests/missing-hooks.ts", env: {} },
  { name: "Security (SQL Injection)", file: "tests/security.ts", env: { BUSYBASE_PORT: "54601", BUSYBASE_DIR: "/tmp/bb_test_sec_" + Date.now() } },
  { name: "Auth Edge Cases", file: "tests/auth-edge-cases.ts", env: {} },
  { name: "REST Edge Cases", file: "tests/rest-edge-cases.ts", env: {} },
  { name: "Realtime Edge Cases", file: "tests/realtime-edge-cases.ts", env: {} },
  { name: "Server Routes", file: "tests/server-routes.ts", env: {} },
  { name: "SDK Edge Cases", file: "tests/sdk-edge-cases.ts", env: {} },
  { name: "SDK Advanced", file: "tests/sdk-advanced.ts", env: {} },
  { name: "CLI Commands", file: "tests/cli-commands.ts", env: {} },
  { name: "Deep Coverage", file: "tests/deep-coverage.ts", env: {} },
  { name: "Edge Coverage", file: "tests/edge-coverage.ts", env: {} },
  { name: "Remaining Coverage", file: "tests/remaining-coverage.ts", env: {} },
  { name: "Vector Search", file: "tests/vector.ts", env: {} },
  { name: "Backend Registry", file: "tests/backend-registry.ts", env: {} },
  { name: "Refresh Token", file: "tests/refresh-token.ts", env: {} },
  { name: "Reserved Words", file: "tests/reserved-words.ts", env: {} },
  { name: "Typed Columns & SQL Paging", file: "tests/typed-sql.ts", env: {} },
  { name: "Official supabase-js Client", file: "tests/supabase-js.ts", env: {} },
];
let totalPass = 0, totalFail = 0;
const suiteResults: { name: string; pass: boolean; output: string }[] = [];
for (const suite of suites) {
  console.log(NL + "=".repeat(60) + NL + "  Running: " + suite.name + NL + "=".repeat(60));
  const proc = Bun.spawn(["bun", "run", suite.file], {
    cwd: ROOT, env: { ...process.env, ...suite.env }, stdout: "pipe", stderr: "pipe",
  });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const exitCode = await proc.exited;
  console.log(out);
  if (err && exitCode !== 0) console.error(err);
  const passMatch = out.match(/[0-9]+ passed/);
  const failMatch = out.match(/[0-9]+ failed/);
  const p = passMatch ? parseInt(passMatch[0]) : 0;
  const f = failMatch ? parseInt(failMatch[0]) : 0;
  totalPass += p; totalFail += f;
  suiteResults.push({ name: suite.name, pass: exitCode === 0, output: p + " passed, " + f + " failed" });
}
console.log(NL + "=".repeat(60) + NL + "  COMBINED RESULTS" + NL + "=".repeat(60));
for (const r of suiteResults) console.log("  " + (r.pass ? "PASS" : "FAIL") + "  " + r.name + ": " + r.output);
console.log(NL + "  TOTAL: " + totalPass + " passed, " + totalFail + " failed" + NL);
if (totalFail > 0 || suiteResults.some(r => !r.pass)) process.exit(1);
