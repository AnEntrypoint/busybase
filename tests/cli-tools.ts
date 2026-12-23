import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { columnNames, csvToRows, detectDelimiter, parseCsv, parseRows, toCsv, toTable } from "../src/tabular.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = 54560;
const BASE = `http://localhost:${PORT}`;
const work = mkdtempSync(join(tmpdir(), "bb-cli-tools-"));
const at = (name: string) => join(work, name);
let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, detail?: unknown) => {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`); }
};
const cliIn = async (cwd: string, stdin: string | null, ...args: string[]) => {
  const proc = Bun.spawn(["bun", join(ROOT, "src/cli.ts"), ...args], { cwd, env: { ...process.env, BUSYBASE_URL: BASE, BUSYBASE_HOME: at("home") }, stdin: stdin === null ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { out, err, code: await proc.exited };
};
const cli = (...args: string[]) => cliIn(ROOT, null, ...args);
const count = async (table: string, ...filters: string[]) => JSON.parse((await cli("query", table, ...filters)).out).data.length;

console.log("[formats]");
assert(JSON.stringify(parseCsv('\uFEFFa,b\r\n"x, ""y""","l1\nl2"\r\n')) === JSON.stringify([["a", "b"], ['x, "y"', "l1\nl2"]]), "CSV with quotes, newlines, CRLF and a BOM");
assert(JSON.stringify(csvToRows("id,zip,n,ok,j,big\n7,007,1.5,true,\"{\"\"a\"\":1}\",12345678901234567890\n,010,,false,,")) === JSON.stringify([{ id: "7", zip: "007", n: 1.5, ok: true, j: { a: 1 }, big: "12345678901234567890" }, { zip: "010", n: null, ok: false, j: null, big: null }]), "CSV types are inferred without losing leading zeros or big numbers", csvToRows("id,zip,n,ok,j,big\n7,007,1.5,true,\"{\"\"a\"\":1}\",12345678901234567890\n,010,,false,,"));
assert(csvToRows("n\n5", { n: "TEXT" })[0].n === "5", "A TEXT column keeps CSV digits as text");
assert((() => { try { csvToRows("a,b\n1"); return false; } catch (e: any) { return /Row 1 has 1 cells/.test(e.message); } })(), "A short CSV row names its line");
const odd = [{ a: 'x,"y"', b: " pad " }];
assert(JSON.stringify(csvToRows(toCsv(odd))) === JSON.stringify(odd), "CSV output reads back the same");
assert(parseRows('{"a":1}\n{"a":2}\n', "ndjson").length === 2 && parseRows('{"data":[{"a":1}]}', "json").length === 1, "NDJSON and {data} envelopes are read");
assert(!toTable([{ a: "\x1b[31mred\n" }]).includes("\x1b"), "Tables drop control characters from data");

const server = Bun.spawn(["bun", join(ROOT, "src/cli.ts"), "serve", "--port", String(PORT), "--dir", at("data")], { cwd: ROOT, env: { ...process.env, BUSYBASE_HOME: at("home") }, stdout: "ignore", stderr: "inherit" });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch {} await Bun.sleep(100); }
assert(existsSync(at("data/db.sqlite")), "serve --port --dir are honoured");

assert(columnNames(["ID", "First Name", "Prénom", "2024", "", "first name", "ok_1"]).join() === "id,first_name,prenom,_2024,column_5,first_name_2,ok_1", "CSV headers become valid, unique column names", columnNames(["ID", "First Name", "Prénom", "2024", "", "first name", "ok_1"]));
assert(detectDelimiter('"a,b";c\n1;2') === ";" && detectDelimiter("a\tb") === "\t" && detectDelimiter("a") === ",", "The delimiter is detected outside quotes");

console.log("\n[help]");
{
  const v = await cli("--version");
  assert(v.out.trim() === (await Bun.file(ROOT + "package.json").json()).version, "--version", v);
  const typo = await cli("qurey");
  assert(typo.code === 1 && typo.err.includes('Did you mean "query"'), "A typo suggests the command", typo);
  assert((await cli("query", "--help")).out.includes("Examples:"), "query --help shows examples");
  assert((await cli("constructor")).code === 1, "Object property names are not commands");
  assert((await cli("query", "t", "--nope")).code === 1, "Unknown options are refused");
  const down = await cli("query", "t", "--url", "http://localhost:1");
  assert(down.code === 1 && down.err.includes("busybase serve"), "An unreachable server says how to start one", down);
}

console.log("\n[import, query, export]");
{
  writeFileSync(at("in.csv"), "id,name,score,vip\n" + Array.from({ length: 1201 }, (_, i) => `u${i},User ${i},${i},${i % 2 === 0}`).join("\n"));
  const imp = await cli("import", "people", at("in.csv"));
  assert(imp.code === 0 && imp.out.includes("Imported 1201 rows"), "CSV import in batches", imp);
  assert(JSON.parse((await cli("schema", "people")).out).columns.map((c: any) => c.type).join() === "TEXT,TEXT,INTEGER,BOOLEAN", "Imported columns are typed");
  assert(await count("people", "score>=1199") === 2 && await count("people", "score<2") === 2, "Range filters");
  assert(await count("people", "name~user 120") === 2, "Contains filter");
  assert(await count("people", "score:null") === 0 && await count("people", "score:!null", "--limit", "5") === 5, "Null filters and --limit");
  const top = await cli("query", "people", "-o", "score.desc", "-l", "1", "-s", "id,score", "--csv");
  assert(top.out === "id,score\nu1200,1200\n", "Order, select and CSV output", top.out);
  assert((await cli("query", "people", "score=1", "--table")).out.includes("─"), "Table output");
  for (const [file, lines] of [["out.csv", 1202], ["out.ndjson", 1201]] as const) {
    const r = await cli("export", "people", "--out", at(file));
    assert(r.code === 0 && readFileSync(at(file), "utf8").trimEnd().split("\n").length === lines, `Export every page to ${file}`, r);
  }
  assert(JSON.parse((await cli("export", "people", "score<3")).out).length === 3, "Filtered JSON export to stdout");
  assert(JSON.parse((await cli("export", "people", "score<0")).out).length === 0, "An empty export is valid JSON");
  assert((await cli("import", "people", at("out.csv"))).code === 1, "Importing the same ids fails");
  assert((await cli("import", "people", at("out.csv"), "--upsert")).code === 0 && JSON.parse((await cli("tables")).out)[0].rows === 1201, "--upsert replaces them");
  assert((await cliIn(ROOT, '[{"x":1},{"x":2}]', "insert", "piped", "-")).code === 0 && await count("piped") === 2, "insert reads stdin");
  assert((await cli("export", "missing_table", "--out", at("none.csv"))).code === 0 || !existsSync(at("none.csv.partial")), "No partial file is left behind");
}

console.log("\n[sql, types, watch]");
{
  assert(JSON.parse((await cli("sql", "select count(*) n from people")).out)[0].n === 1201, "sql reads");
  const ro = await cli("sql", "delete from piped");
  assert(ro.code === 1 && ro.err.includes("--write"), "sql refuses writes and names --write", ro);
  assert((await cli("sql", "delete from piped", "--write")).out.includes("2 rows changed"), "sql --write");
  assert((await cli("types", "--out", at("db.ts"))).code === 0 && readFileSync(at("db.ts"), "utf8").includes("people: {"), "types writes a file");
  const watcher = Bun.spawn(["bun", join(ROOT, "src/cli.ts"), "watch", "piped"], { env: { ...process.env, BUSYBASE_URL: BASE, BUSYBASE_HOME: at("home") }, stdout: "pipe", stderr: "ignore" });
  const reader = watcher.stdout.getReader();
  const first = reader.read();
  let seen = "";
  for (let i = 0; i < 25 && !seen; i++) {
    await cli("insert", "piped", '{"x":3}');
    seen = await Promise.race([first.then(c => new TextDecoder().decode(c.value)), Bun.sleep(100).then(() => "")]);
  }
  watcher.kill();
  assert(seen.includes("INSERT"), "watch prints changes", seen);
}

console.log("\n[session, backup, restore, init]");
{
  await cli("signup", "cli@example.com", "secret123");
  await cli("signin", "cli@example.com", "secret123");
  assert((await cli("user")).out.includes("cli@example.com"), "The session is kept between commands");
  assert((statSync(at("home/sessions.json")).mode & 0o777) === 0o600, "The session file is private");
  await cli("signout");
  assert((await cli("user")).code === 1, "signout forgets it");
  const b = await cli("backup", at("b.sqlite"));
  assert(b.code === 0 && (statSync(at("b.sqlite")).mode & 0o777) === 0o600, "backup writes a private file", b);
  assert((await cli("backup", at("b.sqlite"))).code === 1, "backup does not overwrite");
  assert((await cli("restore", at("b.sqlite"), "--dir", at("data"), "--force")).err.includes("Stop it first"), "restore refuses a running server's directory");
  assert((await cli("restore", at("in.csv"), "--dir", at("new"))).err.includes("not a SQLite database"), "restore checks the file");
  assert((await cli("restore", at("b.sqlite"), "--dir", at("new"))).code === 0, "restore");
  assert((await cli("restore", at("b.sqlite"), "--dir", at("new"))).code === 1, "restore does not overwrite");
  assert((await cli("restore", at("b.sqlite"), "--dir", at("new"), "--force")).out.includes("Kept the previous database"), "restore --force keeps the old database");
  assert((await cli("seed")).out.includes("Created orders with 36 rows") && (await cli("seed")).code === 1, "seed adds sample tables once");
  assert((await cli("create", "chores", "title", "done:boolean")).out.includes("done boolean") && (await cli("create", "x", "a:money")).code === 1, "create checks column types");
  assert((await cli("rename", "chores", "jobs")).code === 0 && (await cli("drop", "jobs")).code === 1 && (await cli("drop", "jobs", "--force")).code === 0, "drop needs --force without a terminal");
  writeFileSync(at("folks.csv"), "ID;First Name;Zip Code\n1;Ada;00123\n");
  const people = await cli("import", "folks", at("folks.csv"));
  assert(people.err.includes('"First Name" to first_name') && JSON.parse((await cli("query", "folks")).out).data[0].zip_code === "00123", "import accepts semicolons and spreadsheet headers", people);
  assert((await cli("users", "add", "u@example.com", "secret123", "--role", "admin")).code === 0 && (await cli("users", "--csv")).out.includes("u@example.com,admin"), "users add and list");
  assert((await cli("users", "update", "u@example.com", "--password", "another1")).code === 0 && (await cli("signin", "u@example.com", "another1")).code === 0, "users update sets a password");
  assert((await cli("users", "signout", "u@example.com")).out.includes("Ended") && (await cli("users", "delete", "u@example.com", "--force")).code === 0, "users signout and delete");
  assert((await cliIn(ROOT, "select 41 + 1 as n", "sql")).out.includes("42"), "sql reads a pipe without an argument");
  for (const shell of ["bash", "zsh", "fish"]) { const c = await cli("completion", shell); assert(c.code === 0 && c.out.includes("backup") && c.out.includes("import"), `completion ${shell}`); }
  mkdirSync(at("project"));
  writeFileSync(at("project/.env"), "KEEP=1");
  const i = await cliIn(at("project"), null, "init");
  assert(i.code === 0 && readFileSync(at("project/.env"), "utf8") === "KEEP=1", "init keeps existing files", i);
  const hooks = (await import(at("project/busybase.hooks.js"))).default;
  const rows: any[] = [{}];
  hooks.beforeInsert("t", rows, {});
  assert(typeof rows[0].created_at === "string", "The starter hooks file works");
}

server.kill();
await server.exited;
rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
