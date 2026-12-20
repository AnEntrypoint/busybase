import { createClient } from "@supabase/supabase-js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BB from "../src/sdk.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = 54545;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = mkdtempSync(join(tmpdir(), "bb-supabase-js-"));
let passed = 0, failed = 0;
const assert = (cond: unknown, name: string, detail?: unknown) => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail !== undefined ? " -- " + JSON.stringify(detail).slice(0, 300) : ""}`); }
};
const section = (name: string) => console.log(`\n=== ${name} ===`);
const waitFor = async (cond: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!cond() && Date.now() - start < ms) await Bun.sleep(25);
  return cond();
};

const server = Bun.spawn(["bun", "run", "src/server.ts"], {
  cwd: ROOT, env: { ...process.env, BUSYBASE_DIR: DIR, BUSYBASE_PORT: String(PORT) }, stdout: "pipe", stderr: "pipe",
});
for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/healthz`); break; } catch { await Bun.sleep(100); } }

const sb = createClient(BASE, "anon-key", { auth: { persistSession: false, autoRefreshToken: false } });

try {
  section("PostgREST wire format");
  {
    const plain = await sb.from("todos").insert({ id: "t1", title: "Buy milk", done: false, n: 1 });
    assert(!plain.error && plain.data === null && plain.status === 201, "insert without select returns 201 and no body", plain);
    const one = await sb.from("todos").insert({ id: "t2", title: "Walk dog", done: true, n: 2 }).select().single();
    assert(one.data?.id === "t2" && one.data?.done === true && one.data?.n === 2, "insert().select().single() returns a typed object", one);
    await sb.from("todos").insert([{ id: "t3", title: "Read", done: false, n: 3 }, { id: "t4", title: "Nap", done: false, n: null }]);
    const list = await sb.from("todos").select("id,title").eq("done", false).order("n", { ascending: false }).limit(2);
    assert(JSON.stringify(list.data) === '[{"id":"t4","title":"Nap"},{"id":"t3","title":"Read"}]', "select with eq/order/limit (desc puts nulls first)", list);
    const counted = await sb.from("todos").select("*", { count: "exact", head: true }).eq("done", false);
    assert(counted.count === 3 && counted.data === null, "head:true with count:exact", counted);
    const page = await sb.from("todos").select("id", { count: "exact" }).order("id").range(1, 2);
    assert(JSON.stringify(page.data) === '[{"id":"t2"},{"id":"t3"}]' && page.count === 4, "range() with count", page);
    const single = await sb.from("todos").select("title").eq("id", "t1").single();
    assert(single.data?.title === "Buy milk", "single()", single);
    const none = await sb.from("todos").select().eq("id", "nope").maybeSingle();
    assert(none.data === null && !none.error, "maybeSingle() with no rows", none);
    const many = await sb.from("todos").select().single();
    assert(many.error?.code === "PGRST116" && many.data === null, "single() over many rows errors with PGRST116", many.error);
    const filt = await sb.from("todos").select("id").or("n.gte.3,title.ilike.%milk%").not("id", "eq", "t3").order("id");
    assert(JSON.stringify(filt.data) === '[{"id":"t1"}]', "or() / not() / ilike", filt);
    const nul = await sb.from("todos").select("id").is("n", null);
    assert(nul.data?.length === 1 && nul.data[0].id === "t4", "is(col, null)", nul);
    const inn = await sb.from("todos").select("id").in("id", ["t1", "t2"]).order("id");
    assert(inn.data?.length === 2, "in()", inn);
    const up = await sb.from("todos").update({ done: true }).eq("id", "t1").select("id,done");
    assert(up.data?.[0]?.done === true, "update().eq().select()", up);
    const noRep = await sb.from("todos").update({ n: 5 }).eq("id", "t1");
    assert(!noRep.error && noRep.data === null && noRep.status === 204, "update without select returns 204", noRep);
    const ups = await sb.from("todos").upsert({ id: "t1", title: "Buy oat milk" }).select("title").single();
    assert(ups.data?.title === "Buy oat milk", "upsert merges on the primary key", ups);
    const del = await sb.from("todos").delete().in("id", ["t3", "t4"]).select("id");
    assert(del.data?.length === 2, "delete().in().select() returns deleted rows", del);
    const bad = await sb.from("todos").select("missing_col");
    assert(bad.error?.message?.includes("Unknown column") && bad.error?.code === "PGRST100" && bad.status === 400, "errors use the PostgREST shape", bad);
    const dupe = await sb.from("todos").insert({ id: "t2", title: "dup" });
    assert(dupe.error?.code === "23505" && dupe.status === 409, "unique violations map to 23505", dupe);
  }

  section("GoTrue wire format");
  {
    const su = await sb.auth.signUp({ email: "sb@example.com", password: "secret123", options: { data: { name: "Sam" } } });
    assert(su.data.user?.email === "sb@example.com" && su.data.user?.user_metadata?.name === "Sam" && !su.error, "signUp returns the user", su);
    const dup = await sb.auth.signUp({ email: "sb@example.com", password: "secret123" });
    assert(dup.error?.code === "user_already_exists", "duplicate signUp maps to user_already_exists", dup.error);
    const badPw = await sb.auth.signInWithPassword({ email: "sb@example.com", password: "nope-nope" });
    assert(badPw.error?.code === "invalid_credentials" && badPw.error?.status === 400, "bad credentials map to invalid_credentials", badPw.error);
    const si = await sb.auth.signInWithPassword({ email: "sb@example.com", password: "secret123" });
    assert(!!si.data.session?.access_token && si.data.user?.email === "sb@example.com", "signInWithPassword returns a session", si);
    const gu = await sb.auth.getUser();
    assert(gu.data.user?.id === si.data.user?.id, "getUser() with the session token", gu);
    const uu = await sb.auth.updateUser({ data: { plan: "pro" } });
    assert(uu.data.user?.user_metadata?.plan === "pro", "updateUser()", uu);
    const rf = await sb.auth.refreshSession();
    assert(!!rf.data.session?.access_token && rf.data.session.access_token !== si.data.session?.access_token, "refreshSession() rotates tokens", rf.error);
    const mine = await sb.from("todos").select("id").limit(1);
    assert(!mine.error, "REST calls carry the signed-in token", mine.error);
    const so = await sb.auth.signOut();
    assert(!so.error, "signOut()", so.error);
    const after = await sb.auth.getUser(rf.data.session!.access_token);
    assert(!!after.error, "the token is revoked after signOut", after);
  }

  section("Realtime (Phoenix channels)");
  {
    const rt = createClient(BASE, "anon-key", { auth: { persistSession: false, autoRefreshToken: false } });
    const all: any[] = [], onlyB: any[] = [];
    let status = "";
    const ch = rt.channel("room1")
      .on("postgres_changes", { event: "*", schema: "public", table: "live" }, p => all.push(p))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "live", filter: "id=eq.b" }, p => onlyB.push(p))
      .subscribe(s => { status = s; });
    assert(await waitFor(() => status === "SUBSCRIBED"), "channel reaches SUBSCRIBED", status);
    await sb.from("live").insert([{ id: "a", v: 1 }, { id: "b", v: 2 }]);
    await sb.from("live").update({ v: 9 }).in("id", ["a", "b"]);
    await sb.from("live").delete().eq("id", "a");
    assert(await waitFor(() => all.length >= 5), "all INSERT/UPDATE/DELETE events arrive", all.map(p => p.eventType));
    const ins = all.find(p => p.eventType === "INSERT" && p.new?.id === "a");
    assert(ins?.schema === "public" && ins?.table === "live" && ins?.new?.v === 1, "INSERT payload shape", ins);
    const upd = all.find(p => p.eventType === "UPDATE" && p.new?.id === "a");
    assert(upd?.old?.v === 1 && upd?.new?.v === 9, "UPDATE payload has new and old", upd);
    const delE = all.find(p => p.eventType === "DELETE");
    assert(delE?.old?.id === "a", "DELETE payload has old", delE);
    assert(onlyB.length === 1 && onlyB[0].new?.id === "b", "server-side filter delivers only matching rows to a binding", onlyB);
    await rt.removeChannel(ch);
    await sb.from("live").insert({ id: "c" });
    await Bun.sleep(200);
    assert(all.length === 5, "no events after removeChannel", all.length);
    rt.realtime.disconnect();
  }

  section("BusyBase's own SDK is unaffected");
  {
    const bb = BB(BASE, "local", { auth: { persistSession: false } });
    const r = await bb.from("todos").select("id").eq("id", "t1");
    assert(r.data?.length === 1 && r.error === null, "the native SDK still receives the {data,error} envelope", r);
  }
} finally {
  server.kill();
  await server.exited;
  try { rmSync(DIR, { recursive: true, force: true }); } catch {}
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
