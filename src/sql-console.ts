import { open, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openClient, DIR } from "./db.ts";

export const MAX_SQL_ROWS = 1000;

export const splitSql = (sql: string): string[] => {
  const out: string[] = [];
  let start = 0, i = 0, code = "";
  const push = (end: number) => {
    if (code.trim()) out.push(sql.slice(start, end).trim());
    code = "";
  };
  while (i < sql.length) {
    const two = sql.slice(i, i + 2), ch = sql[i];
    if (two === "--") { const nl = sql.indexOf("\n", i); i = nl < 0 ? sql.length : nl; continue; }
    if (two === "/*") { const end = sql.indexOf("*/", i + 2); i = end < 0 ? sql.length : end + 2; code += " "; continue; }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      const close = ch === "[" ? "]" : ch;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] !== close) { j++; continue; }
        if (close !== "]" && sql[j + 1] === close) { j += 2; continue; }
        break;
      }
      i = j + 1; code += "?"; continue;
    }
    if (ch === ";") {
      const inTrigger = /^\s*create\s+(temp\s+|temporary\s+)?trigger\b/i.test(code) && !/\bend\s*$/i.test(code);
      if (!inTrigger) { push(i); i++; start = i; continue; }
    }
    code += ch; i++;
  }
  push(sql.length);
  return out;
};

const stripLeading = (s: string) => s.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");

const refusal = (statement: string): string | null => {
  const s = stripLeading(statement);
  const word = /^[A-Za-z]+/.exec(s)?.[0].toUpperCase() ?? "";
  if (word === "ATTACH" || word === "DETACH") return `${word} is not available in the SQL console`;
  if (word === "VACUUM") return "VACUUM is not available in the SQL console; use a backup instead";
  if (["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE"].includes(word)) return `${word} is not needed: all statements of one run already share a transaction`;
  if (/^pragma\s+(?:\w+\.)?query_only\b/i.test(s)) return "query_only is managed by the SQL console";
  return null;
};

const plain = (v: unknown): unknown =>
  typeof v === "bigint" ? (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString())
  : v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? `<${v.byteLength} bytes>` : v;

export interface SqlResult { columns: string[]; rows: unknown[][]; rowCount: number; truncated: boolean; rowsAffected: number; statements: number; ms: number }

export const runSql = async (sql: string, write: boolean): Promise<SqlResult | string> => {
  const statements = splitSql(sql);
  if (!statements.length) return "Nothing to run";
  for (const s of statements) { const no = refusal(s); if (no) return no; }
  const client = openClient(DIR);
  try {
    await client.execute("PRAGMA busy_timeout=5000");
    if (!write) await client.execute("PRAGMA query_only=ON");
    const t0 = performance.now();
    const results = await client.batch(statements, write ? "write" : "deferred");
    const ms = Math.round((performance.now() - t0) * 100) / 100;
    const last = results.findLast(r => r.columns.length) ?? results[results.length - 1];
    return {
      columns: last.columns,
      rows: last.rows.slice(0, MAX_SQL_ROWS).map(r => last.columns.map((_, i) => plain(r[i]))),
      rowCount: last.rows.length,
      truncated: last.rows.length > MAX_SQL_ROWS,
      rowsAffected: results.reduce((n, r) => n + r.rowsAffected, 0),
      statements: statements.length,
      ms,
    };
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).replace(/^(?:SQLITE_\w+: )+/, "");
    return /readonly database/i.test(message) ? "This run is read-only. Allow writes to change data." : message;
  } finally { client.close(); }
};

export const backupResponse = async (headers: Record<string, string>): Promise<Response> => {
  const dir = await mkdtemp(join(tmpdir(), "busybase-backup-"));
  const path = join(dir, "db.sqlite");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const client = openClient(DIR);
    try { await client.execute({ sql: "VACUUM INTO ?", args: [path] }); } finally { client.close(); }
    const file = await open(path, "r");
    const { size } = await file.stat();
    const finish = async () => { await file.close().catch(() => {}); await cleanup(); };
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { bytesRead, buffer } = await file.read(new Uint8Array(1 << 18), 0, 1 << 18);
        if (!bytesRead) { await finish(); controller.close(); return; }
        controller.enqueue(buffer.subarray(0, bytesRead));
      },
      cancel: finish,
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    return new Response(body, { headers: { ...headers, "Content-Type": "application/vnd.sqlite3", "X-Backup-Size": String(size), "Content-Disposition": `attachment; filename="busybase-${stamp}.sqlite"` } });
  } catch (e) { await cleanup(); throw e; }
};
