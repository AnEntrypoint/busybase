import { createEmbedded } from "../src/embedded.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0, failed = 0;
const assert = (cond: any, label: string) => {
  if (cond) { passed++; console.log("  PASS " + label); }
  else { failed++; console.log("  FAIL " + label); }
};

const dir = mkdtempSync(join(tmpdir(), "busybase-refresh-"));
const db = await createEmbedded({ dir });
await db.auth.signUp({ email: "ref@example.com", password: "Password123!" });
const signin = await db.auth.signInWithPassword({ email: "ref@example.com", password: "Password123!" });
const firstAccess = signin.data?.session?.access_token;
const firstRefresh = signin.data?.session?.refresh_token;
assert(firstAccess && firstRefresh, "signin issues access and refresh tokens");
const refreshed = await db.auth.refreshSession();
const secondAccess = refreshed.data?.session?.access_token;
const secondRefresh = refreshed.data?.session?.refresh_token;
assert(!refreshed.error && secondAccess && secondAccess !== firstAccess, "refresh rotates access token");
assert(secondRefresh && secondRefresh !== firstRefresh, "refresh rotates refresh token");
const user = await db.auth.getUser();
assert(user.data?.user?.email === "ref@example.com", "refreshed session authenticates");
const reuse = await db.auth.refreshSession(firstRefresh);
assert(!!reuse.error, "rotated-out refresh token is rejected");
const garbage = await db.auth.refreshSession("not-a-real-refresh-token");
assert(!!garbage.error, "unknown refresh token is rejected");
const afterFailures = await db.auth.getUser();
assert(afterFailures.data?.user?.email === "ref@example.com", "failed refresh attempts do not kill current session");
await db.close();
console.log(passed + " passed, " + failed + " failed");
try { rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(failed === 0 ? 0 : 1);
