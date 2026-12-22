#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch as watchFile, writeFileSync } from "node:fs";
import { copyFile, open } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import BB, { type StorageLike } from "./sdk.ts";
import { version } from "../package.json";
import { csvLine, formatOf, parseRows, toCsv, toTable, type Format } from "./tabular.ts";

type Command = { group: string; usage: string; about: string; notes?: string; examples?: string[]; run: (args: string[]) => unknown };

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  url: { type: "string" },
  key: { type: "string" },
  token: { type: "string" },
  table: { type: "boolean", short: "t" },
  csv: { type: "boolean" },
  json: { type: "boolean" },
  port: { type: "string", short: "p" },
  host: { type: "string" },
  dir: { type: "string", short: "d" },
  hooks: { type: "string" },
  log: { type: "boolean" },
  watch: { type: "boolean", short: "w" },
  open: { type: "boolean" },
  select: { type: "string", short: "s" },
  order: { type: "string", short: "o" },
  limit: { type: "string", short: "l" },
  offset: { type: "string" },
  count: { type: "boolean" },
  out: { type: "string" },
  format: { type: "string", short: "f" },
  upsert: { type: "boolean" },
  write: { type: "boolean" },
  force: { type: "boolean" },
} as const;

const die = (msg: string): never => { console.error("Error:", msg); process.exit(1); };

const parsed = (() => {
  try { return parseArgs({ args: process.argv.slice(2), options: OPTIONS, allowPositionals: true, strict: true }); }
  catch (e) { return die(`${e instanceof Error ? e.message : String(e)}\nRun "busybase help" to see every command and option.`); }
})();
const opt = parsed.values;
const [cmd, ...args] = parsed.positionals;

const BASE_URL = (opt.url || process.env.BUSYBASE_URL || `http://localhost:${process.env.BUSYBASE_PORT || 54321}`).replace(/\/+$/, "");
const KEY = opt.key || process.env.BUSYBASE_KEY || "local";
const STUDIO_TOKEN = opt.token || process.env.BUSYBASE_STUDIO_TOKEN;
const HOME = process.env.BUSYBASE_HOME || join(homedir(), ".busybase");

const fileStore = (): StorageLike => {
  const path = join(HOME, "sessions.json");
  const read = (): Record<string, Record<string, string>> => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; } };
  const write = (all: Record<string, Record<string, string>>) => {
    mkdirSync(HOME, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify(all, null, 2), { mode: 0o600 });
    chmodSync(path, 0o600);
  };
  return {
    getItem: k => read()[BASE_URL]?.[k] ?? null,
    setItem: (k, v) => { const all = read(); all[BASE_URL] = { ...all[BASE_URL], [k]: v }; write(all); },
    removeItem: k => {
      const all = read();
      if (all[BASE_URL]?.[k] === undefined) return;
      delete all[BASE_URL][k];
      if (!Object.keys(all[BASE_URL]).length) delete all[BASE_URL];
      write(all);
    },
  };
};

let client: ReturnType<typeof BB> | null = null;
const db = () => (client ??= BB(BASE_URL, KEY, { auth: { storage: fileStore() } }));

const unreachable = (message: string) => /ECONNREFUSED|Unable to connect|fetch failed|ConnectionRefused/i.test(message);
const startHint = () => `No BusyBase server answered at ${BASE_URL}. Start one with "busybase serve", or point elsewhere with --url.`;

const asRows = (data: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(data) ? data : data === null || data === undefined ? [] : [data];
  return list.map(r => r && typeof r === "object" ? r as Record<string, unknown> : { value: r });
};

const show = (rows: Record<string, unknown>[], json: unknown, prefer: "json" | "table" = "json") => {
  if (opt.csv) console.log(toCsv(rows));
  else if (opt.json || !(opt.table || (prefer === "table" && process.stdout.isTTY))) console.log(JSON.stringify(json, null, 2));
  else console.log(toTable(rows));
};

const done = (r: any, hint?: string) => {
  if (!r?.error) return show(asRows(r?.data), r);
  console.log(JSON.stringify(r, null, 2));
  if (unreachable(r.error.message ?? "")) console.error(startHint());
  else if (hint) console.error(hint);
  process.exitCode = 1;
};

const studio = async (path: string, init: RequestInit = {}): Promise<Response> => {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(STUDIO_TOKEN ? { Authorization: `Bearer ${STUDIO_TOKEN}` } : {}) };
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers }).catch(() => die(startHint()));
  if (res.ok) return res;
  const message = await res.json().then((b: any) => b?.error?.message, () => null) ?? `Request failed (${res.status})`;
  if (res.status === 401) return die(`${message}\nPass the token with --token or BUSYBASE_STUDIO_TOKEN.`);
  return die(path === "/studio/api/sql" && !opt.write && /read-only/.test(message) ? "This statement changes data. Run it again with --write to allow that." : message);
};
const studioData = async (path: string, init?: RequestInit): Promise<any> => (await (await studio(path, init)).json() as any).data;

const usageError = (name: string): never => die(`Usage: busybase ${COMMANDS[name].usage}`);

const parseJsonArg = (s: string, label: string): any => {
  try { return JSON.parse(s); } catch (e) { return die(`Invalid JSON for ${label}: ${e instanceof Error ? e.message : String(e)}`); }
};

const readInput = async (source: string): Promise<string> => {
  if (source === "-") return Bun.stdin.text();
  if (!existsSync(source)) return die(`File not found: ${source}`);
  return Bun.file(source).text();
};
const jsonInput = async (arg: string, label: string) =>
  parseJsonArg(arg === "-" || arg.startsWith("@") ? await readInput(arg === "-" ? arg : arg.slice(1)) : arg, label);

const applyFilters = (q: any, filters: string[]) => {
  for (const f of filters) {
    const nullish = /^([A-Za-z_]\w*):(!?)null$/.exec(f);
    if (nullish) { nullish[2] ? q.not(nullish[1], "is", null) : q.is(nullish[1], null); continue; }
    const m = /^([^=<>!~]+)(>=|<=|!=|=|>|<|~)([\s\S]*)$/.exec(f);
    if (!m) die(`Invalid filter "${f}" (expected col=value, col!=value, col>value, col>=value, col<value, col<=value, col~text, col:null or col:!null)`);
    const [, col, op, value] = m!;
    if (op === "=") q.eq(col, value);
    else if (op === "!=") q.neq(col, value);
    else if (op === ">") q.gt(col, value);
    else if (op === ">=") q.gte(col, value);
    else if (op === "<") q.lt(col, value);
    else if (op === "<=") q.lte(col, value);
    else q.ilike(col, `%${value}%`);
  }
  return q;
};

const wholeNumber = (value: string, label: string): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : die(`Invalid ${label}: ${value}`);
};

const applyOrder = (q: any) => {
  for (const part of opt.order?.split(",") ?? []) {
    const [col, dir = "asc"] = part.trim().split(/[.:\s]+/);
    if (!col || !/^(asc|desc)$/i.test(dir)) die(`Invalid --order "${part}" (expected col, col.asc or col.desc)`);
    q.order(col, { ascending: dir.toLowerCase() === "asc" });
  }
  return q;
};

const chooseFormat = (path: string | undefined, fallback: Format): Format => {
  if (opt.format && !["json", "ndjson", "csv"].includes(opt.format)) die(`Unknown --format "${opt.format}" (use json, ndjson or csv)`);
  return (opt.format as Format | undefined) ?? (opt.csv ? "csv" : path ? formatOf(path) : null) ?? fallback;
};

const openBrowser = (url: string) => {
  const command = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try { Bun.spawn(command, { stdout: "ignore", stderr: "ignore" }).unref(); } catch {}
  console.log(url);
};

const HOOKS_TEMPLATE = `export default {
  canAccess({ user, table, method }) {
    return true;
  },

  beforeInsert(table, rows, { user }) {
    for (const row of rows) row.created_at ??= new Date().toISOString();
  },
};
`;

const serve = async () => {
  if (opt.port) { const n = Number(opt.port); if (!Number.isInteger(n) || n < 1 || n > 65535) die(`Invalid port: ${opt.port}`); process.env.BUSYBASE_PORT = String(n); }
  if (opt.host) process.env.BUSYBASE_HOST = opt.host;
  if (opt.dir) process.env.BUSYBASE_DIR = opt.dir;
  if (opt.token) process.env.BUSYBASE_STUDIO_TOKEN = opt.token;
  if (opt.hooks) process.env.BUSYBASE_HOOKS = /^[.\/]|^[A-Za-z]:/.test(opt.hooks) ? opt.hooks : `./${opt.hooks}`;
  if (opt.log) process.env.BUSYBASE_LOG = "1";
  const dashboard = `http://localhost:${process.env.BUSYBASE_PORT || 54321}/`;
  if (!opt.watch) { await import("./server.ts"); if (opt.open) openBrowser(dashboard); return; }

  const hooksFile = process.env.BUSYBASE_HOOKS ? resolve(process.env.BUSYBASE_HOOKS) : die("--watch restarts the server when the hooks file changes; name one with --hooks");
  if (!existsSync(hooksFile)) die(`File not found: ${hooksFile}`);
  const compiled = /^(\/\$bunfs|[A-Za-z]:[\\/]~BUN)/.test(Bun.main);
  const start = () => Bun.spawn([process.execPath, ...(compiled ? [] : [Bun.main]), "serve"], { stdio: ["inherit", "inherit", "inherit"], env: process.env });
  let child = start(), timer: ReturnType<typeof setTimeout> | undefined, restarting: Promise<void> | null = null;
  const restart = async () => {
    console.log("[BusyBase] Hooks changed, restarting");
    child.kill();
    await child.exited;
    child = start();
    restarting = null;
  };
  const name = hooksFile.split(/[\\/]/).pop();
  watchFile(dirname(hooksFile), (_, changed) => {
    if (changed && changed !== name) return;
    clearTimeout(timer);
    timer = setTimeout(() => { restarting ??= restart(); }, 100);
  });
  const stop = async () => { clearTimeout(timer); await restarting; child.kill(); process.exit(await child.exited); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (opt.open) openBrowser(dashboard);
};

const importRows = async (table: string, source: string) => {
  const format = chooseFormat(source === "-" ? undefined : source, "json");
  const text = await readInput(source);
  let types: Record<string, string> = {};
  if (format === "csv") {
    const res = await fetch(`${BASE_URL}/studio/api/tables/${encodeURIComponent(table)}`, { headers: STUDIO_TOKEN ? { Authorization: `Bearer ${STUDIO_TOKEN}` } : {} }).catch(() => die(startHint()));
    const schema: any = res.ok ? await res.json() : null;
    types = Object.fromEntries((schema?.data?.columns ?? []).map((c: any) => [c.name, c.type]));
  }
  let rows: Record<string, unknown>[];
  try { rows = parseRows(text, format, types); } catch (e) { return die(`Could not read ${source === "-" ? "stdin" : source} as ${format}: ${e instanceof Error ? e.message : String(e)}`); }
  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const r: any = await (opt.upsert ? db().from(table).upsert(part) : db().from(table).insert(part));
    if (r.error) die(`${unreachable(r.error.message) ? startHint() : r.error.message}\n${i} of ${rows.length} rows were imported before this error (failed in rows ${i + 1}-${i + part.length}).`);
    if (process.stderr.isTTY) process.stderr.write(`\r${i + part.length}/${rows.length}`);
  }
  if (process.stderr.isTTY && rows.length) process.stderr.write("\r\x1b[K");
  console.log(`Imported ${rows.length} ${rows.length === 1 ? "row" : "rows"} into ${table}`);
};

const exportRows = async (table: string, filters: string[]) => {
  const format = chooseFormat(opt.out, "json");
  const PAGE = 1000;
  const max = opt.limit === undefined ? Infinity : wholeNumber(opt.limit, "limit");
  const base = opt.offset === undefined ? 0 : wholeNumber(opt.offset, "offset");
  const page = (from: number, size: number): Promise<any> => {
    const q = applyFilters(db().from(table).select(opt.select ?? "*"), filters);
    return applyOrder(q).offset(base + from).limit(size);
  };
  const first = await page(0, Math.min(PAGE, max));
  if (first.error) die(unreachable(first.error.message) ? startHint() : first.error.message);
  const temp = opt.out ? `${opt.out}.partial` : null;
  const file = temp ? await open(temp, "w") : null;
  const write = async (s: string) => { if (file) await file.write(s); else await Bun.write(Bun.stdout, s); };
  const columns = first.data.length ? Object.keys(first.data[0]) : [];
  let total = 0, data = first.data;
  if (format === "csv") await write(csvLine(columns) + "\n");
  if (format === "json") await write("[");
  while (data.length) {
    const lines = data.map((r: any) => format === "csv" ? csvLine(columns.map(c => r[c])) : JSON.stringify(r));
    await write(format === "json" ? (total ? ",\n" : "\n") + lines.join(",\n") : lines.join("\n") + "\n");
    total += data.length;
    if (data.length < PAGE || total >= max) break;
    const next = await page(total, Math.min(PAGE, max - total));
    if (next.error) { await file?.close(); if (temp) rmSync(temp, { force: true }); die(next.error.message); }
    data = next.data;
  }
  if (format === "json") await write("\n]\n");
  await file?.close();
  if (temp) { renameSync(temp, opt.out!); console.error(`Exported ${total} ${total === 1 ? "row" : "rows"} to ${opt.out}`); }
};

const restore = async (source: string) => {
  if (!existsSync(source)) die(`File not found: ${source}`);
  const header = await Bun.file(source).slice(0, 15).text();
  if (header !== "SQLite format 3") die(`${source} is not a SQLite database`);
  const dir = opt.dir || process.env.BUSYBASE_DIR || "busybase_data";
  const target = join(dir, "db.sqlite");
  if (resolve(source) === resolve(target)) die("The backup and the target are the same file");
  const running = await fetch(`${BASE_URL}/studio/config`, { headers: STUDIO_TOKEN ? { Authorization: `Bearer ${STUDIO_TOKEN}` } : {} }).then(r => r.ok ? r.json() : null, () => null) as any;
  if (running?.data?.BUSYBASE_DIR && resolve(running.data.BUSYBASE_DIR) === resolve(dir)) die(`A server is using ${dir}. Stop it first, then restore.`);
  mkdirSync(dir, { recursive: true });
  if (existsSync(target)) {
    if (!opt.force) die(`${target} already exists. Pass --force to replace it (the current database is kept next to it).`);
    const kept = `${target}.before-restore-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`;
    for (const suffix of ["", "-wal", "-shm"]) if (existsSync(target + suffix)) renameSync(target + suffix, kept + suffix);
    console.log(`Kept the previous database as ${kept}`);
  }
  await copyFile(source, target);
  console.log(`Restored ${source} to ${target}`);
};

const init = () => {
  const files: Record<string, string> = {
    ".env": "BUSYBASE_PORT=54321\nBUSYBASE_DIR=busybase_data\nBUSYBASE_HOOKS=./busybase.hooks.js\n",
    "busybase.hooks.js": HOOKS_TEMPLATE,
  };
  for (const [name, content] of Object.entries(files)) {
    if (existsSync(name)) console.log(`  kept     ${name} (already exists)`);
    else { writeFileSync(name, content); console.log(`  created  ${name}`); }
  }
  const ignored = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8") : "";
  const missing = ["busybase_data/", ".env"].filter(l => !ignored.split(/\r?\n/).includes(l));
  if (missing.length) { writeFileSync(".gitignore", ignored + (ignored && !ignored.endsWith("\n") ? "\n" : "") + missing.join("\n") + "\n"); console.log(`  updated  .gitignore`); }
  console.log(`\nNext: busybase serve --watch --log --open`);
};

const COMMANDS: Record<string, Command> = {
  serve: {
    group: "Server", usage: "serve [--port n] [--dir path] [--hooks file]", about: "Start the server",
    notes: "  -p, --port <n>       Port (default 54321)\n      --host <addr>    Bind address (default 127.0.0.1)\n  -d, --dir <path>     Data directory (default busybase_data)\n      --hooks <file>   Hooks file\n      --token <token>  Token required for the admin API\n      --log            Print every request\n  -w, --watch          Restart when the hooks file changes\n      --open           Open the dashboard in a browser",
    examples: ["serve", "serve --port 8080 --dir ./data --log", "serve --hooks ./busybase.hooks.js --watch"], run: serve,
  },
  init: { group: "Server", usage: "init", about: "Create a starter .env, hooks file and .gitignore entries here", run: init },
  status: {
    group: "Server", usage: "status", about: "Check the server and show what it holds",
    run: async () => {
      const [config, tables] = await Promise.all([studioData("/studio/config"), studioData("/studio/api/schema")]);
      const rows = tables.reduce((n: number, t: any) => n + t.count, 0);
      const info = { url: BASE_URL, version: config.version, data: config.BUSYBASE_DIR, tables: tables.length, rows };
      if (opt.json) return console.log(JSON.stringify(info, null, 2));
      for (const [k, v] of Object.entries(info)) console.log(`${k.padEnd(8)} ${v}`);
    },
  },
  open: { group: "Server", usage: "open", about: "Open the dashboard in a browser", run: () => openBrowser(`${BASE_URL}/`) },
  test: {
    group: "Server", usage: "test", about: "Run the SDK self-test against a running server",
    run: async () => {
      const up = await fetch(`${BASE_URL}/healthz`).then(r => r.ok, () => false);
      if (!up) die(startHint());
      const { selftest } = await import("./selftest.ts");
      process.exit(await selftest(BASE_URL, KEY) ? 0 : 1);
    },
  },
  tables: {
    group: "Data", usage: "tables", about: "List tables with row counts",
    run: async () => { const list = (await studioData("/studio/api/schema")).map((t: any) => ({ table: t.name, rows: t.count, columns: t.columns.length })); show(list, list, "table"); },
  },
  schema: {
    group: "Data", usage: "schema <table>", about: "Show a table's columns and types",
    run: async ([table]) => { if (!table) usageError("schema"); const s = await studioData(`/studio/api/tables/${encodeURIComponent(table)}`); show(s.columns, s, "table"); },
  },
  query: {
    group: "Data", usage: "query <table> [filter ...]", about: "Read rows",
    notes: "  Filters: col=v  col!=v  col>v  col>=v  col<v  col<=v  col~text (contains)  col:null  col:!null\n  Quote filters that hold <, > or !, so the shell leaves them alone.\n\n  -s, --select <cols>  Columns to return\n  -o, --order <cols>   Sort, e.g. created.desc,name\n  -l, --limit <n>      Most rows to return (default 1000)\n      --offset <n>     Rows to skip\n      --count          Include the total count",
    examples: ["query todos done=false", "query todos 'priority>=2' --order priority.desc --limit 10 --table"],
    run: async ([table, ...filters]) => {
      if (!table) usageError("query");
      const q: any = applyOrder(applyFilters(db().from(table).select(opt.select ?? "*", opt.count ? { count: "exact" } : undefined), filters));
      if (opt.limit !== undefined) q.limit(wholeNumber(opt.limit, "limit"));
      if (opt.offset !== undefined) q.offset(wholeNumber(opt.offset, "offset"));
      const r = await q;
      done(r);
      if (opt.count && !r.error && (opt.table || opt.csv)) console.error(`${r.count} rows match`);
    },
  },
  insert: {
    group: "Data", usage: "insert <table> <json | @file | ->", about: "Insert one row or an array of rows",
    examples: ["insert todos '{\"title\":\"Buy milk\"}'", "insert todos @rows.json", "cat rows.json | busybase insert todos -"],
    run: async ([table, json]) => { if (!table || !json) usageError("insert"); done(await db().from(table).insert(await jsonInput(json, "insert body"))); },
  },
  update: {
    group: "Data", usage: "update <table> <json> [filter ...]", about: "Update matching rows",
    examples: ["update todos '{\"done\":true}' id=42"],
    run: async ([table, json, ...filters]) => { if (!table || !json) usageError("update"); done(await applyFilters(db().from(table).update(await jsonInput(json, "update body")), filters)); },
  },
  delete: {
    group: "Data", usage: "delete <table> <filter> ...", about: "Delete matching rows (a filter is required)",
    examples: ["delete todos done=true"],
    run: async ([table, ...filters]) => { if (!table || !filters.length) usageError("delete"); done(await applyFilters(db().from(table).delete(), filters)); },
  },
  vec: {
    group: "Data", usage: "vec <table> <embedding-json> [limit]", about: "Vector similarity search",
    run: async ([table, json, limit = "10"]) => {
      if (!table || !json) usageError("vec");
      const embedding = await jsonInput(json, "embedding");
      if (!Array.isArray(embedding) || !embedding.every(n => typeof n === "number")) die("Embedding must be a JSON array of numbers, e.g. '[1,0,0,0]'");
      done(await db().from(table).select("*").vec(embedding, wholeNumber(limit, "limit")));
    },
  },
  watch: {
    group: "Data", usage: "watch <table>", about: "Print changes to a table as they happen",
    run: ([table]) => {
      if (!table) usageError("watch");
      db().channel(`cli-${table}`).on("postgres_changes", { event: "*", schema: "public", table }, (p: any) => {
        if (opt.json) console.log(JSON.stringify(p));
        else console.log(`${p.commit_timestamp.slice(11, 23)} ${p.eventType.padEnd(6)} ${JSON.stringify(p.new ?? p.old)}`);
      }).subscribe();
      console.error(`Watching ${table} at ${BASE_URL} (Ctrl+C to stop)`);
    },
  },
  sql: {
    group: "Data", usage: "sql <statements | @file | -> [--write]", about: "Run SQL (read-only unless --write)",
    notes: "      --write          Allow statements that change data. Hooks and realtime do not see these changes.",
    examples: ["sql 'select count(*) from todos'", "sql 'delete from todos where done' --write"],
    run: async ([input]) => {
      if (!input) usageError("sql");
      const text = input === "-" || input.startsWith("@") ? await readInput(input === "-" ? input : input.slice(1)) : input;
      const r = await studioData("/studio/api/sql", { method: "POST", body: JSON.stringify({ sql: text, write: !!opt.write }) });
      if (!r.columns.length) return console.log(`OK, ${r.rowsAffected} ${r.rowsAffected === 1 ? "row" : "rows"} changed`);
      const rows = r.rows.map((v: unknown[]) => Object.fromEntries(r.columns.map((c: string, i: number) => [c, v[i]])));
      show(rows, rows, "table");
      if (r.truncated) console.error(`Showing the first ${r.rows.length} of ${r.rowCount} rows`);
    },
  },
  import: {
    group: "Move data", usage: "import <table> <file | -> [--upsert]", about: "Load a CSV, JSON or NDJSON file",
    notes: "      --upsert         Replace rows whose id already exists\n  -f, --format <fmt>   json, ndjson or csv (default: from the file name)",
    examples: ["import contacts contacts.csv", "import todos todos.json --upsert"],
    run: ([table, file]) => table && file ? importRows(table, file) : usageError("import"),
  },
  export: {
    group: "Move data", usage: "export <table> [filter ...] [--out file]", about: "Save rows as JSON, NDJSON or CSV",
    notes: "      --out <file>     Write to a file (default: stdout)\n  -f, --format <fmt>   json, ndjson or csv (default: from the file name)\n      Takes the same filters, --select, --order and --limit as query.",
    examples: ["export todos --out todos.csv", "export todos done=true -f ndjson"],
    run: ([table, ...filters]) => table ? exportRows(table, filters) : usageError("export"),
  },
  backup: {
    group: "Move data", usage: "backup [file]", about: "Save a consistent copy of the whole database, while it runs",
    run: async ([file]) => {
      const target = file ?? `busybase-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.sqlite`;
      if (existsSync(target) && !opt.force) die(`${target} already exists. Pass --force to overwrite it.`);
      const res = await studio("/studio/api/backup");
      const temp = `${target}.partial`;
      writeFileSync(temp, "", { mode: 0o600 });
      const expected = Number(res.headers.get("X-Backup-Size"));
      const handle = await open(temp, "w", 0o600);
      let written = 0;
      for await (const chunk of res.body as any) { await handle.write(chunk); written += chunk.length; }
      await handle.close();
      if (written !== expected) { rmSync(temp, { force: true }); die(`The backup stopped early (${written} of ${expected} bytes)`); }
      renameSync(temp, target);
      console.log(`Saved ${target} (${(written / 1024).toFixed(0)} KB). It holds password hashes, so keep it private.`);
    },
  },
  restore: {
    group: "Move data", usage: "restore <file> [--dir path] [--force]", about: "Put a backup in place (stop the server first)",
    run: ([file]) => file ? restore(file) : usageError("restore"),
  },
  types: {
    group: "Code", usage: "types [--out file]", about: "Generate TypeScript types from your tables",
    examples: ["types --out src/database.types.ts"],
    run: async () => {
      const text = await (await studio("/studio/api/types")).text();
      if (!opt.out) return process.stdout.write(text);
      writeFileSync(opt.out, text);
      console.error(`Wrote ${opt.out}`);
    },
  },
  signup: {
    group: "Auth", usage: "signup <email> <password>", about: "Register a user",
    run: async ([email, password]) => { if (!email || !password) usageError("signup"); done(await db().auth.signUp({ email, password })); },
  },
  signin: {
    group: "Auth", usage: "signin <email> <password>", about: "Sign in; later commands run as this user",
    run: async ([email, password]) => { if (!email || !password) usageError("signin"); done(await db().auth.signInWithPassword({ email, password })); },
  },
  signout: { group: "Auth", usage: "signout", about: "Sign out and forget the saved session", run: async () => done(await db().auth.signOut()) },
  user: { group: "Auth", usage: "user", about: "Show the signed-in user", run: async () => done(await db().auth.getUser(), 'Sign in first: busybase signin <email> <password>') },
};

const overview = () => {
  const groups = [...new Set(Object.values(COMMANDS).map(c => c.group))];
  const width = Math.max(...Object.keys(COMMANDS).map(n => n.length)) + 2;
  return `BusyBase ${version}

Usage: busybase <command> [options]

Commands:
${groups.map(g => `\n  ${g}\n${Object.entries(COMMANDS).filter(([, c]) => c.group === g).map(([n, c]) => `    ${n.padEnd(width)}${c.about}`).join("\n")}`).join("\n")}

Options for every command:
      --url <url>      Server (default ${BASE_URL})
      --token <token>  Admin API token, for a server that needs one
  -t, --table          Print rows as a table
      --csv            Print rows as CSV
      --json           Print JSON
  -h, --help           Show help; "busybase help <command>" shows more
  -v, --version        Show the version

BUSYBASE_URL, BUSYBASE_KEY and BUSYBASE_STUDIO_TOKEN set the same things from the environment or a .env file.`;
};

const distance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
};

const unknownCommand = (name: string): never => {
  const [closest, d] = Object.keys(COMMANDS).map(n => [n, distance(name, n)] as const).sort((a, b) => a[1] - b[1])[0];
  return die(`Unknown command: ${name}${d <= 2 ? `. Did you mean "${closest}"?` : ""}\nRun "busybase help" to see every command.`);
};

const helpFor = (name: string) => {
  const c = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : unknownCommand(name);
  return [c.about, "", `Usage: busybase ${c.usage}`, ...(c.notes ? ["", c.notes] : []), ...(c.examples ? ["", "Examples:", ...c.examples.map(e => e.startsWith("cat ") ? `  ${e}` : `  busybase ${e}`)] : [])].join("\n");
};

if (opt.version) console.log(version);
else if (cmd === "help" || opt.help || !cmd) { const topic = cmd === "help" ? args[0] : cmd; console.log(topic ? helpFor(topic) : overview()); }
else await (Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : unknownCommand(cmd)).run(args);
