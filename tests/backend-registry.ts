import { createEmbedded, registerBackend } from "../src/embedded.ts";
import { createClient } from "@libsql/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0, failed = 0;
const assert = (cond: any, label: string) => {
  if (cond) { passed++; console.log("  PASS " + label); }
  else { failed++; console.log("  FAIL " + label); }
};

registerBackend("registry-fake", (cfg: { url: string }) => createClient({ url: cfg.url }));

const dir = mkdtempSync(join(tmpdir(), "busybase-backend-registry-"));
const db = await createEmbedded({ dir, backend: "registry-fake", url: "file:" + join(dir, "db.sqlite") });

const signup = await db.auth.signUp({ email: "reg@example.com", password: "Password123!" });
assert(signup.error === null, "signup returns no error");
const signin = await db.auth.signInWithPassword({ email: "reg@example.com", password: "Password123!" });
assert(signin.data?.session?.access_token, "signin returns access_token");
const ins = await db.from("notes").insert({ title: "first", body: "hello" });
assert(ins.error === null && ins.data?.[0]?.title === "first", "insert via registered backend");
const sel = await db.from("notes").select().eq("title", "first");
assert(sel.data?.length === 1 && sel.data?.[0]?.body === "hello", "select via registered backend");
const upd = await db.from("notes").update({ body: "updated" }).eq("title", "first");
assert(upd.error === null, "update via registered backend");
const after = await db.from("notes").select().eq("title", "first");
assert(after.data?.[0]?.body === "updated", "update persisted");
const del = await db.from("notes").delete().eq("title", "first");
assert(del.error === null, "delete via registered backend");
const remaining = await db.from("notes").select();
assert(remaining.data?.length === 0, "delete persisted");

let threw = false;
try { await createEmbedded({ dir: dir + "-unknown", backend: "does-not-exist" }); } catch { threw = true; }
assert(threw, "unknown backend throws");

await db.close();
console.log(passed + " passed, " + failed + " failed");
try { rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(failed === 0 ? 0 : 1);
