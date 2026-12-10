import { createEmbedded } from "../src/embedded.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0, failed = 0;
const assert = (cond: any, label: string, _detail?: string) => {
  if (cond) { passed++; console.log("  PASS " + label); }
  else { failed++; console.log("  FAIL " + label); }
};

const dir = mkdtempSync(join(tmpdir(), "busybase-reserved-"));
const db = await createEmbedded({ dir });

for (const table of ["order", "select", "case", "group", "table"]) {
  const ins = await db.from(table).insert({ id: "r1", name: "x", group: "g1", select: "s1" });
  assert(!ins.error, "insert into reserved-word table " + table, JSON.stringify(ins.error));
  const sel = await db.from(table).select("*").eq("group", "g1");
  assert(sel.data?.length === 1 && sel.data?.[0]?.select === "s1", "select with reserved-word columns on " + table, JSON.stringify(sel.error));
  const upd = await db.from(table).update({ group: "g2" }).eq("id", "r1");
  assert(!upd.error, "update on reserved-word table " + table, JSON.stringify(upd.error));
  const del = await db.from(table).delete().eq("id", "r1");
  assert(!del.error, "delete on reserved-word table " + table, JSON.stringify(del.error));
}

await db.close();
console.log(passed + " passed, " + failed + " failed");
try { rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(failed === 0 ? 0 : 1);
