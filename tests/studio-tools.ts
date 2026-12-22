import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { splitSql } from "../src/sql-console.ts";
import { generateTypes } from "../src/typegen.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = 54550;
const BASE = `http://localhost:${PORT}`;
const work = mkdtempSync(join(tmpdir(), "bb-studio-tools-"));
let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, detail?: unknown) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`); }
};
const env = (extra: Record<string, string> = {}) => ({ ...process.env, BUSYBASE_DIR: join(work, "data"), BUSYBASE_PORT: String(PORT), ...extra });
const start = async (extra?: Record<string, string>) => {
  const proc = Bun.spawn(["bun", "run", "src/server.ts"], { cwd: ROOT, env: env(extra), stdout: "pipe", stderr: "pipe" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) return proc; } catch {} await Bun.sleep(100); }
  throw new Error("Server did not start");
};
const failStart = async (extra: Record<string, string>) => {
  const proc = Bun.spawn(["bun", "run", "src/server.ts"], { cwd: ROOT, env: env(extra), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), 8000);
  const stderr = await new Response(proc.stderr).text();
  const code = await proc.exited;
  clearTimeout(timer);
  return { code, stderr };
};
const status = (path: string, init: RequestInit = {}) => fetch(BASE + path, init).then(async r => { await r.text(); return r.status; });
const sql = async (text: string, write = false) => {
  const r = await fetch(`${BASE}/studio/api/sql`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql: text, write }) });
  return { status: r.status, ...(await r.json() as any) };
};
const insert = (table: string, rows: unknown) => fetch(`${BASE}/rest/v1/${table}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rows) });

assert(JSON.stringify(splitSql("select ';' ; -- a;b\n select \"x;y\" /* ; */; ;")) === JSON.stringify(["select ';'", "-- a;b\n select \"x;y\" /* ; */"]), "splitSql ignores semicolons in strings, names and comments", splitSql("select ';' ; -- a;b\n select \"x;y\" /* ; */; ;"));
assert(splitSql("create trigger t after insert on a begin update a set x=1; delete from b; end; select 1").length === 2, "splitSql keeps a trigger body together");
assert(splitSql(" -- only a comment").length === 0, "splitSql finds nothing in a comment");
assert(generateTypes([{ name: "odd-name", columns: [{ name: "id", type: "TEXT" }, { name: "a b", type: "JSON" }] }]).includes('"a b": Json | null'), "generateTypes quotes names that are not identifiers");

let server = await start({ BUSYBASE_LOG: "1" });
console.log("\n[local-only access without a token]");
{
  await insert("todos", [{ title: "a", done: true, n: 1 }, { title: "b", done: false, n: 2 }]);
  assert(await status("/studio/api/users") === 200, "A local call without Origin is allowed");
  assert(await status("/studio/api/users", { headers: { Origin: BASE } }) === 200, "The dashboard's own origin is allowed");
  assert(await status("/studio/api/tables/todos", { method: "DELETE", headers: { Origin: "https://evil.example" } }) === 401, "Another website cannot drop a table");
  assert(await status("/studio/api/sql", { method: "POST", headers: { Origin: "null", "Content-Type": "text/plain" }, body: '{"sql":"drop table todos","write":true}' }) === 401, "An opaque origin cannot run SQL");
  assert(await status("/studio/api/users", { headers: { Origin: "http://localhost:1" } }) === 401, "Another local port is another origin");
  assert(await status("/studio/api/users", { headers: { Host: "evil.example" } }) === 401, "A rebound host name is refused");
  assert(await status("/studio/api/users", { headers: { "X-Forwarded-For": "203.0.113.9" } }) === 401, "A proxied request needs a token");
  assert((await (await fetch(`${BASE}/rest/v1/todos`)).json() as any).data.length === 2, "The table survived");
}

console.log("\n[sql]");
{
  const r = await sql("select title, n from todos order by n");
  assert(r.data?.columns.join() === "title,n" && r.data.rows[1][1] === 2 && r.data.rowCount === 2, "SELECT returns columns and rows", r);
  const ro = await sql("delete from todos");
  assert(ro.status === 400 && /read-only/.test(ro.error.message), "Writes are refused by default", ro);
  assert((await sql("with x as (select 1) insert into todos(id) select 'z'")).status === 400, "A CTE cannot hide a write");
  assert((await sql("pragma query_only=off; delete from todos")).status === 400, "query_only cannot be switched off");
  const w = await sql("update todos set n = n + 10; select n from todos order by n", true);
  assert(w.data?.rowsAffected === 2 && w.data.rows[0][0] === 11, "write: true runs several statements", w);
  const bad = await sql("delete from todos; select nope from todos", true);
  assert(bad.status === 400 && (await sql("select count(*) from todos")).data.rows[0][0] === 2, "A failing statement rolls the whole run back", bad);
  for (const s of ["attach '/tmp/x.db' as x", "/* c */ ATTACH '/tmp/x.db' as x", "vacuum into '/tmp/x.db'", "begin", "commit"]) assert((await sql(s, true)).status === 400, `${s} is refused`);
  assert((await sql("  ")).status === 400 && (await sql(null as any)).status === 400, "Empty and non-string SQL are 400");
  const many = await sql("with recursive c(n) as (select 1 union all select n+1 from c where n < 1500) select n from c");
  assert(many.data?.rows.length === 1000 && many.data.truncated && many.data.rowCount === 1500, "Long results are cut at 1000 rows and say so");
  assert((await insert("todos", { title: "after" })).status === 201, "REST writes still work after read-only runs");
}

console.log("\n[types and backup]");
{
  const types = await (await fetch(`${BASE}/studio/api/types`)).text();
  assert(/todos: \{\n\s+Row: \{\n\s+id: string\n\s+title: string \| null\n\s+done: boolean \| null\n\s+n: number \| null/.test(types), "Types follow the column types", types.slice(0, 400));
  const res = await fetch(`${BASE}/studio/api/backup`);
  const bytes = await res.arrayBuffer();
  const file = join(work, "backup.sqlite");
  writeFileSync(file, Buffer.from(bytes));
  const copy = new Database(file, { readonly: true });
  assert((copy.query("select count(*) n from todos").get() as any).n === 3, "The backup opens and holds the rows");
  copy.close();
  assert(Number(res.headers.get("X-Backup-Size")) === bytes.byteLength, "The backup has the announced size");
  assert(/attachment; filename="busybase-.*\.sqlite"/.test(res.headers.get("Content-Disposition") ?? ""), "The backup downloads as a file");
  assert((await (await fetch(`${BASE}/studio/config`)).json() as any).data.version === (await Bun.file(ROOT + "package.json").json()).version, "config reports the version");
}

console.log("\n[startup]");
{
  const taken = await failStart({});
  assert(taken.code === 1 && taken.stderr.includes(`Port ${PORT} is already in use`) && !taken.stderr.includes("at "), "A taken port gives one clear line", taken);
  server.kill();
  const log = await new Response(server.stdout).text();
  await server.exited;
  assert(/POST\s+201 \/rest\/v1\/todos \d/.test(log) && !log.includes("token="), "BUSYBASE_LOG prints requests without query strings", log.slice(0, 300));
  assert(log.includes(`http://localhost:${PORT}/`) && log.includes("this machine only"), "The banner shows the dashboard and who may use the admin API");
  const hooks = await failStart({ BUSYBASE_HOOKS: "./does-not-exist.ts" });
  assert(hooks.code === 1 && hooks.stderr.includes("Not starting"), "A hooks file that does not load stops the server", hooks);
  server = await start({ BUSYBASE_STUDIO_TOKEN: "t0ken" });
  assert(await status("/studio/api/sql", { method: "POST", body: '{"sql":"select 1"}' }) === 401, "With a token set, SQL needs it");
  assert(await status("/studio/api/sql", { method: "POST", headers: { Authorization: "Bearer t0ken", Origin: "https://admin.example", "X-Forwarded-For": "203.0.113.9" }, body: '{"sql":"select 1"}' }) === 200, "With the token, other origins and proxies work");
}

server.kill();
await server.exited;
rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
