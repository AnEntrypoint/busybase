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

console.log("\n[manage tables]");
{
  const api = async (path: string, method = "GET", body?: unknown) => {
    const res = await fetch(`${BASE}/studio/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() as any };
  };
  const column = async (table: string, name: string) => (await api(`/tables/${table}`)).data.columns.find((c: any) => c.name === name);
  const seeded = await api("/sample", "POST");
  assert(seeded.status === 201 && seeded.data.tables.map((t: any) => t.name).join() === "customers,orders,articles", "Sample data is created", seeded);
  assert((await api("/sample", "POST")).status === 409 && (await api("/tables/customers")).data.count === 12, "Sample data is never added twice");
  const near = await (await fetch(`${BASE}/rest/v1/articles?vec=${encodeURIComponent("[0.9,0.1,0.05]")}&limit=2`)).json() as any;
  assert(near.data[0].id === "article-1" && near.data[1].id === "article-2", "Sample articles work with vector search", near);

  assert((await api("/tables/orders/columns/status", "PATCH", { indexed: true })).data.columns.find((c: any) => c.name === "status").indexed === true, "A column can be indexed");
  assert(/USING INDEX/.test((await sql("explain query plan select * from orders where status = 'paid'")).data.rows.flat().join()), "Queries use the index");
  const renamed = await api("/tables/orders/columns/status", "PATCH", { name: "state" });
  assert(renamed.data.columns.some((c: any) => c.name === "state" && c.indexed) && !renamed.data.columns.some((c: any) => c.name === "status"), "Renaming a column keeps its index", renamed);
  assert((await api("/tables/orders/columns/state", "PATCH", { name: "ITEM" })).status === 409 && (await api("/tables/orders/columns/state", "PATCH", { name: "a b" })).status === 400, "Taken and invalid column names are refused");
  await api("/tables/orders/columns/state", "PATCH", { indexed: false });
  assert((await column("orders", "state")).indexed === false, "An index can be removed");
  await api("/tables/orders/columns/state", "PATCH", { indexed: true });
  assert((await api("/tables/orders/columns/state", "DELETE")).status === 200 && !(await column("orders", "state")), "An indexed column can be deleted");
  assert((await api("/tables/orders/columns/id", "DELETE")).status === 400 && (await api("/tables/orders/columns/id", "PATCH", { indexed: false })).status === 409, "The id column and its index are protected");
  assert((await api("/tables/orders/columns/nope", "DELETE")).status === 404, "An unknown column is 404");

  assert((await api("/tables/orders", "PATCH", { name: "Customers" })).status === 409 && (await api("/tables/orders", "PATCH", { name: "_users" })).status === 400, "Taken and reserved table names are refused");
  assert((await api("/tables/orders", "PATCH", { name: "sales" })).data.count === 36 && (await api("/tables/orders")).status === 404, "A table can be renamed");
  assert((await fetch(`${BASE}/rest/v1/sales?on_conflict=id`, { method: "POST", headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" }, body: '{"id":"order-1001","item":"Changed"}' })).ok && (await api("/tables/sales")).data.count === 36, "Upsert by id still works after a rename");
  const copy = await api("/tables/sales/duplicate", "POST", { name: "sales_copy" });
  assert(copy.status === 201 && copy.data.count === 36 && copy.data.columns.find((c: any) => c.name === "paid").type === "BOOLEAN" && copy.data.columns[0].indexed, "A copy has the rows, types and id index", copy);
  assert((await api("/tables/sales/duplicate", "POST", { name: "sales_empty", rows: false })).data.count === 0, "A copy can leave the rows out");
  assert((await api("/tables/sales_copy/truncate", "POST")).data.deleted === 36 && (await api("/tables/sales_copy")).data.count === 0 && (await api("/tables/sales")).data.count === 36, "Emptying a table keeps it and leaves the original alone");
  assert((await api("/tables/_users/truncate", "POST")).status === 400 && (await api("/tables/_users/columns/pw", "DELETE")).status === 400, "Auth tables cannot be changed this way");
}

console.log("\n[csv]");
{
  const { default: BB } = await import("../src/sdk.ts");
  const res = await fetch(`${BASE}/rest/v1/customers?select=id,name&order=id.asc&limit=1`, { headers: { Accept: "text/csv" } });
  assert(res.headers.get("Content-Type")?.startsWith("text/csv") === true && await res.text() === "id,name\ncustomer-1,Amara Osei", "Accept: text/csv returns CSV");
  assert((await fetch(`${BASE}/rest/v1/customers?nope=zz.1`, { headers: { Accept: "text/csv" } })).status === 400, "Errors stay errors with text/csv");
  const viaSdk = await BB(BASE, "local").from("customers").select("id,plan").order("id").limit(1).csv();
  assert(viaSdk.data === "id,plan\ncustomer-1,pro", "csv() returns a string", viaSdk);
}

console.log("\n[manage users]");
{
  const post = (path: string, body: unknown, headers = {}) => fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...await r.json() as any }));
  const patch = (id: string, body: unknown) => fetch(`${BASE}/studio/api/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...await r.json() as any }));
  await post("/auth/v1/signup", { email: "one@example.com", password: "first-pass" });
  await post("/auth/v1/signup", { email: "two@example.com", password: "first-pass" });
  const login = (password: string) => post("/auth/v1/token?grant_type=password", { email: "one@example.com", password });
  const first = await login("first-pass"), id = first.data.user.id, token = first.data.session.access_token;
  const who = (t: string) => fetch(`${BASE}/auth/v1/user`, { headers: { Authorization: `Bearer ${t}` } }).then(r => r.status);
  const edited = await patch(id, { role: "admin", data: { plan: "pro" } });
  assert(edited.data.role === "admin" && JSON.parse(edited.data.meta).plan === "pro" && !("pw" in edited.data), "Role and metadata change, and the password hash is not returned", edited);
  assert(await who(token) === 200, "Editing a profile keeps the user signed in");
  assert((await patch(id, { email: "TWO@example.com" })).status === 409 && (await patch(id, { email: "nope" })).status === 400 && (await patch(id, { password: "x" })).status === 400 && (await patch(id, {})).status === 400 && (await patch("missing", { role: "x" })).status === 404, "Bad changes are refused");
  assert((await patch(id, { password: "second-pass" })).status === 200 && await who(token) === 401 && (await login("first-pass")).error && !(await login("second-pass")).error, "A new password replaces the old one and ends sessions");
  const out = await post(`/studio/api/users/${id}/signout`, {});
  assert(out.data.sessions >= 1 && !(await login("second-pass")).error, "Signing out everywhere ends sessions but keeps the account", out);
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
