import { createClient, type Client } from "@libsql/client";
import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmbedded, registerBackend } from "../src/embedded.ts";
import BB from "../src/sdk.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = 54540;
const PROXY_PORT = 54541;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0, failed = 0;
const assert = (cond: unknown, name: string, detail?: unknown) => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail !== undefined ? " -- " + JSON.stringify(detail).slice(0, 300) : ""}`); }
};
const section = (name: string) => console.log(`\n=== ${name} ===`);
const tmp = (p: string) => mkdtempSync(join(tmpdir(), `bb-${p}-`));
const cleanup: string[] = [];

const startServer = async (port: number, dir: string, env: Record<string, string> = {}) => {
  const proc = Bun.spawn(["bun", "run", "src/server.ts"], {
    cwd: ROOT, env: { ...process.env, BUSYBASE_DIR: dir, BUSYBASE_PORT: String(port), ...env }, stdout: "pipe", stderr: "pipe",
  });
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://127.0.0.1:${port}/healthz`); return proc; } catch { await Bun.sleep(100); }
  }
  throw new Error(`server on ${port} did not start`);
};

section("Typed columns round-trip (embedded)");
{
  const dir = tmp("typed"); cleanup.push(dir);
  const bb = await createEmbedded({ dir });
  const ins = await bb.from("items").insert([
    { title: "a", done: false, n: 3, price: 2.5, tags: ["x", "y"], meta: { k: 1 }, note: null },
    { title: "b", done: true, n: 10, price: 1, tags: [], meta: {}, note: "hi" },
    { title: "c", done: false, n: 7, price: 0.5, tags: ["z"], meta: { k: 2 }, note: null },
  ]);
  assert(!ins.error && ins.data?.length === 3, "batch insert succeeds", ins);
  const a = ins.data?.find((r: any) => r.title === "a");
  assert(a?.done === false && a?.n === 3 && a?.price === 2.5, "insert echoes stored booleans and numbers", a);
  assert(Array.isArray(a?.tags) && a?.tags[1] === "y" && a?.meta?.k === 1 && a?.note === null, "insert echoes arrays, objects and nulls", a);
  const sel = await bb.from("items").select("*").eq("title", "b").single();
  assert(sel.data?.done === true && sel.data?.n === 10 && typeof sel.data?.n === "number", "select returns typed boolean and integer", sel.data);
  assert(Array.isArray(sel.data?.tags) && typeof sel.data?.meta === "object", "select returns parsed JSON columns", sel.data);
  assert(sel.data?.note === "hi", "a column first seen as null takes the type of its first non-null value", sel.data);

  const f = await bb.from("items").select("title").eq("done", false).order("title");
  assert(JSON.stringify(f.data) === JSON.stringify([{ title: "a" }, { title: "c" }]), "eq on a boolean column matches false", f.data);
  const t = await bb.from("items").select("title").is("done", true);
  assert(t.data?.length === 1 && t.data[0].title === "b", "is.true on a boolean column", t.data);
  const g = await bb.from("items").select("title").gt("n", 5).order("n");
  assert(JSON.stringify(g.data?.map((r: any) => r.title)) === '["c","b"]', "gt and order on an integer column compare numerically", g.data);
  const inn = await bb.from("items").select("title").in("n", [3, 10]).order("title");
  assert(inn.data?.length === 2, "in on an integer column", inn.data);
  const upd = await bb.from("items").update({ done: true, tags: ["w"] }).eq("title", "a").select("done,tags").single();
  assert(upd.data?.done === true && upd.data?.tags?.[0] === "w", "update returns typed values", upd.data);
  const added = await bb.from("items").insert({ title: "d", extra: 42 });
  const ext = await bb.from("items").select("extra").eq("title", "d").single();
  assert(!added.error && ext.data?.extra === 42, "a column added later is typed from its first value", ext);
  await bb.close();
}

section("Legacy TEXT tables keep string semantics");
{
  const dir = tmp("legacy"); cleanup.push(dir);
  const raw: Client = createClient({ url: "file:" + join(dir, "db.sqlite") });
  await raw.execute(`CREATE TABLE legacy ("id" TEXT, "name" TEXT, "score" TEXT, "flag" TEXT)`);
  await raw.batch([
    { sql: "INSERT INTO legacy VALUES (?,?,?,?)", args: ["1", "ten", "10", "true"] },
    { sql: "INSERT INTO legacy VALUES (?,?,?,?)", args: ["2", "nine", "9", "false"] },
    { sql: "INSERT INTO legacy VALUES (?,?,?,?)", args: ["3", "word", "x", "true"] },
    { sql: "INSERT INTO legacy VALUES (?,?,?,?)", args: ["4", "nil", null, null] },
  ], "write");
  registerBackend("legacy-raw", () => raw);
  const bb = await createEmbedded({ dir, backend: "legacy-raw" });
  const asc = await bb.from("legacy").select("name").order("score");
  assert(JSON.stringify(asc.data?.map((r: any) => r.name)) === '["nine","ten","word","nil"]', "numeric-looking text sorts numerically, then text, nulls last", asc.data);
  const desc = await bb.from("legacy").select("name").order("score", { ascending: false });
  assert(desc.data?.[0]?.name === "nil", "descending order puts nulls first by default", desc.data);
  const nl = await bb.from("legacy").select("name").order("score", { ascending: false, nullsFirst: false });
  assert(nl.data?.[3]?.name === "nil" && nl.data?.[0]?.name === "word", "nullsFirst:false moves nulls last on a descending sort", nl.data);
  const gt = await bb.from("legacy").select("name").gt("score", 9.5);
  assert(gt.data?.length === 1 && gt.data[0].name === "ten", "range filters on text columns still compare numerically", gt.data);
  const ins = await bb.from("legacy").insert({ id: "5", name: "new", score: 12, flag: false });
  const back = await bb.from("legacy").select("score,flag").eq("id", "5").single();
  assert(!ins.error && back.data?.score === "12" && back.data?.flag === "false", "numbers and booleans written to TEXT columns stay strings", back.data);
  const isTrue = await bb.from("legacy").select("id").is("flag", true);
  assert(isTrue.data?.length === 2, "is.true matches 'true' text", isTrue.data);
  await bb.close();
}

section("SQL pagination, counting and ordering");
{
  const dir = tmp("paging"); cleanup.push(dir);
  const bb = await createEmbedded({ dir });
  const rows = Array.from({ length: 1500 }, (_, i) => ({ n: i, grp: i % 3 === 0 ? "a" : "b", maybe: i % 5 === 0 ? null : i }));
  const ins = await bb.from("big").insert(rows);
  assert(!ins.error && ins.data?.length === 1500, "1500-row batch insert", ins.error);
  const def = await bb.from("big").select("n").count();
  assert(def.data?.length === 1000 && def.count === 1500, "default limit is 1000 while count reports the full total", { len: def.data?.length, count: def.count });
  const top = await bb.from("big").select("n").order("n", { ascending: false }).limit(3);
  assert(JSON.stringify(top.data?.map((r: any) => r.n)) === "[1499,1498,1497]", "order+limit returns the true top rows", top.data);
  const page = await bb.from("big").select("n").eq("grp", "a").order("n").range(10, 12).count("exact");
  assert(JSON.stringify(page.data?.map((r: any) => r.n)) === "[30,33,36]" && page.count === 500, "range over a filtered set with exact count", page);
  const multi = await bb.from("big").select("grp,n").order("grp").order("n", { ascending: false }).limit(2);
  assert(multi.data?.[0]?.grp === "a" && multi.data?.[0]?.n === 1497 && multi.data?.[1]?.n === 1494, "chained order() calls build a multi-column sort", multi.data);
  const nullsFirst = await bb.from("big").select("maybe").order("maybe", { nullsFirst: true }).limit(1);
  assert(nullsFirst.data?.[0]?.maybe === null, "nullsFirst:true on an ascending sort", nullsFirst.data);
  const head = await bb.from("big").select("*", { count: "exact", head: true }).eq("grp", "b");
  assert(head.data === null && head.count === 1000, "head:true returns only the count", head);
  const bad = await bb.from("big").select("n").order("n.sideways");
  assert(!!bad.error, "an unknown order modifier is rejected", bad);
  await bb.close();
}

section("Builder: mutations with select(), match, or/and, throwOnError");
{
  const dir = tmp("builder"); cleanup.push(dir);
  const bb = await createEmbedded({ dir });
  const one = await bb.from("notes").insert({ title: "x", body: "y" }).select("id,title").single();
  assert(one.data && !Array.isArray(one.data) && Object.keys(one.data).join() === "id,title", "insert().select(cols).single() returns one projected row", one.data);
  const aliased = await bb.from("notes").select("heading:title").single();
  assert(aliased.data?.heading === "x", "select aliases (alias:column)", aliased.data);
  const nullId = await bb.from("notes").insert({ id: null, title: "auto" }).select("id").single();
  assert(typeof nullId.data?.id === "string" && nullId.data.id.length > 0, "an explicit null id is replaced by a generated one", nullId.data);
  await bb.from("notes").insert([{ id: "k1", title: "keep" }]);
  const ign = await bb.from("notes").upsert([{ id: "k1", title: "changed" }, { id: "k2", title: "fresh" }], { ignoreDuplicates: true }).select("id");
  assert(ign.data?.length === 1 && ign.data[0].id === "k2", "upsert ignoreDuplicates returns only inserted rows", ign.data);
  const merged = await bb.from("notes").upsert({ id: "k1", title: "merged" }).select("title").single();
  assert(merged.data?.title === "merged", "upsert merge returns the merged row", merged.data);
  const m = await bb.from("notes").select("id").match({ id: "k2", title: "fresh" });
  assert(m.data?.length === 1, "match() applies every key as eq", m.data);
  const nested = await bb.from("notes").select("id").or("id.eq.k1,and(title.eq.fresh,id.eq.k2)").order("id");
  assert(JSON.stringify(nested.data) === '[{"id":"k1"},{"id":"k2"}]', "or() with a nested and() group", nested.data);
  const del = await bb.from("notes").delete().eq("id", "k2").select("id");
  assert(del.data?.length === 1 && del.data[0].id === "k2", "delete().select() returns the deleted rows", del.data);
  let threw = false;
  try { await bb.from("notes").select("nope_col").throwOnError(); } catch (e: any) { threw = /Unknown column/.test(e.message); }
  assert(threw, "throwOnError() rejects with the server error");
  const dup = await bb.from("notes").select("*").eq("id", "a").eq("id", "b");
  assert(dup.error?.message?.includes("Duplicate query parameter"), "embedded rejects duplicate filters like the HTTP server", dup.error);
  await bb.close();
}

section("Vector search on typed vector columns");
{
  const dir = tmp("vec"); cleanup.push(dir);
  const bb = await createEmbedded({ dir });
  await bb.from("docs").insert([
    { id: "a", vector: [1, 0, 0] }, { id: "b", vector: [0, 1, 0] }, { id: "zero", vector: [0, 0, 0] },
    { id: "bad", vector: ["x", 1, 2] }, { id: "short", vector: [1, 0] }, { id: "none", vector: null },
  ]);
  const r = await bb.from("docs").select("id,_distance").vec([1, 0.1, 0], 10);
  assert(JSON.stringify(r.data?.map((x: any) => x.id)) === '["a","b"]', "only well-formed, non-zero vectors of matching length are ranked", r.data);
  assert(typeof r.data?.[0]?._distance === "number", "_distance can be projected", r.data);
  const back = await bb.from("docs").select("vector").eq("id", "a").single();
  assert(Array.isArray(back.data?.vector), "a vector inserted as an array reads back as an array", back.data);
  await bb.close();
}

section("Hook context, realtime payload and filters (embedded)");
{
  const dir = tmp("hooks"); cleanup.push(dir);
  const seen: any[] = [];
  const bb = await createEmbedded({
    dir,
    hooks: {
      beforeSelect: (params, table, ctx) => table === "owned" && ctx.user ? { ...params, "eq.owner": ctx.user.id } : params,
      afterSelect: (rows, _table, ctx) => { seen.push({ n: rows.length, method: ctx.method }); return rows; },
    },
  });
  await bb.from("owned").insert([{ owner: "someone-else", v: 1 }]);
  const { data: s } = await bb.auth.keypair.signIn();
  await bb.from("owned").insert([{ owner: s?.user?.id, v: 2 }]);
  const mine = await bb.from("owned").select("v");
  assert(mine.data?.length === 1 && mine.data[0].v === 2, "beforeSelect can scope rows to ctx.user (row-level filtering)", mine.data);
  assert(seen.at(-1)?.method === "GET" && seen.at(-1)?.n === 1, "afterSelect receives ctx and the SQL page", seen);

  const events: any[] = [], filtered: any[] = [];
  const ch = bb.channel("c1")
    .on("postgres_changes", { event: "*", schema: "public", table: "live" }, (p: any) => events.push(p))
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "live", filter: "id=eq.two" }, (p: any) => filtered.push(p))
    .subscribe();
  await bb.from("live").insert([{ id: "one", v: 1 }, { id: "two", v: 2 }]);
  await bb.from("live").update({ v: 3 }).in("id", ["one", "two"]);
  assert(events.length === 4 && events[0].schema === "public" && typeof events[0].commit_timestamp === "string", "payload carries schema and commit_timestamp", events[0]);
  assert(events[2].new?.v === 3 && events[2].old?.v === 1, "UPDATE payload carries new and old rows", events[2]);
  assert(filtered.length === 1 && filtered[0].new.id === "two", "a channel filter only fires for matching rows", filtered);
  assert(bb.getChannels().length === 1, "getChannels lists subscribed channels");
  await bb.removeChannel(ch);
  await bb.from("live").insert({ id: "three" });
  assert(events.length === 4 && bb.getChannels().length === 0, "removeChannel stops delivery");
  await bb.close();
}

section("Auth hardening (embedded)");
{
  const dir = tmp("auth"); cleanup.push(dir);
  let resetToken = "";
  const bb = await createEmbedded({ dir, hooks: { onPasswordReset: (_e: string, t: string) => { resetToken = t; } } });
  const badEmail = await bb.auth.signUp({ email: "not-an-email", password: "secret12" });
  assert(badEmail.error?.message === "Invalid email address", "signup rejects a malformed email", badEmail.error);
  const shortPw = await bb.auth.signUp({ email: "a@example.com", password: "123" });
  assert(/at least 6/.test(shortPw.error?.message ?? ""), "signup enforces a minimum password length", shortPw.error);
  const badData = await bb.auth.signUp({ email: "a@example.com", password: "secret12", options: { data: "x" as any } });
  assert(badData.error?.message === "data must be an object", "signup rejects non-object metadata", badData.error);
  const okSignup = await bb.auth.signUp({ email: "  A@Example.com ", password: "secret12" });
  assert(okSignup.data?.user?.email === "a@example.com" && okSignup.data?.user?.is_anonymous === false, "signup trims and lowercases the email", okSignup);
  const emptyEmail = await bb.auth.signInWithPassword({ email: "", password: "secret12" });
  assert(!!emptyEmail.error, "password grant with an empty email fails", emptyEmail);

  const s1 = await bb.auth.signInWithPassword({ email: "a@example.com", password: "secret12" });
  const t1 = s1.data?.session?.access_token;
  const s2 = await bb.auth.signInWithPassword({ email: "a@example.com", password: "secret12" });
  const t2 = s2.data?.session?.access_token;
  const others = await bb.auth.signOut({ scope: "others" });
  assert(!others.error, "signOut({scope:'others'}) succeeds", others);
  assert(!!(await bb.auth.getUser(t2)).data?.user && !(await bb.auth.getUser(t1)).data?.user, "scope 'others' revokes every other session but keeps the current one");
  await bb.auth.signInWithPassword({ email: "a@example.com", password: "secret12" });
  const s3 = await bb.auth.signInWithPassword({ email: "a@example.com", password: "secret12" });
  await bb.auth.signOut({ scope: "global" });
  assert(!(await bb.auth.getUser(t2)).data?.user && !(await bb.auth.getUser(s3.data?.session?.access_token)).data?.user, "scope 'global' revokes every session");

  const live = await bb.auth.signInWithPassword({ email: "a@example.com", password: "secret12" });
  await bb.auth.resetPasswordForEmail("a@example.com");
  assert(resetToken.length > 0, "recovery hands the token to onPasswordReset");
  const weak = await bb.auth.verifyOtp({ token: resetToken, type: "recovery", password: "1" });
  assert(!!weak.error, "recovery rejects a too-short password", weak);
  const rec = await bb.auth.verifyOtp({ token: resetToken, type: "recovery", password: "newsecret1" });
  assert(!!rec.data?.session?.access_token, "verifyOtp completes recovery and returns a session", rec);
  assert(!(await bb.auth.getUser(live.data?.session?.access_token)).data?.user, "recovery revokes sessions issued before the reset");
  const reuse = await bb.auth.verifyOtp({ token: resetToken, type: "recovery", password: "another12" });
  assert(!!reuse.error, "a recovery token is single-use", reuse);
  const newPw = await bb.auth.signInWithPassword({ email: "a@example.com", password: "newsecret1" });
  assert(!!newPw.data?.session, "the new password works");

  const { privkey, pubkey } = await bb.auth.keypair.generate();
  const [k1, k2, k3] = await Promise.all([1, 2, 3].map(async () => (await createEmbedded({ dir })).auth.keypair.signIn(privkey, pubkey)));
  const ids = new Set([k1, k2, k3].map(r => r.data?.user?.id));
  assert(ids.size === 1 && !ids.has(undefined), "concurrent first sign-ins with one keypair resolve to a single user", [...ids]);
  assert(k1.data?.user?.is_anonymous === true, "keypair users are flagged is_anonymous", k1.data?.user);
  await bb.close();
}

section("No stray data directory from importing the embedded client");
{
  const cwd = tmp("cwd"); cleanup.push(cwd);
  const dir = tmp("cwd-data"); cleanup.push(dir);
  const script = `import { createEmbedded } from ${JSON.stringify(join(ROOT, "src/embedded.ts"))}; const bb = await createEmbedded({ dir: ${JSON.stringify(dir)} }); await bb.from("t").insert({ a: 1 }); await bb.close();`;
  const file = join(cwd, "probe.ts");
  await Bun.write(file, script);
  const p = Bun.spawn(["bun", "run", file], { cwd, stdout: "pipe", stderr: "pipe" });
  await p.exited;
  assert(p.exitCode === 0 && !existsSync(join(cwd, "busybase_data")), "createEmbedded({dir}) leaves the working directory untouched", readdirSync(cwd));
}

section("HTTP: SDK encoding, PostgREST params, CORS, Range");
{
  const dir = tmp("http"); cleanup.push(dir);
  const server = await startServer(PORT, dir);
  try {
    const db = BB(BASE, "local", { auth: { persistSession: false } });
    const weird = ["a&b=c", "50% off", "x+y", "comma,value", 'quote"d', "paren(s)", "#hash"];
    await db.from("enc").insert(weird.map((v, i) => ({ i, v })));
    const got = await db.from("enc").select("v").in("v", weird).order("i");
    assert(JSON.stringify(got.data?.map((r: any) => r.v)) === JSON.stringify(weird), ".in() values with reserved URL characters match exactly", got);
    const eqHash = await db.from("enc").select("i").eq("v", "#hash");
    assert(eqHash.data?.length === 1, ".eq() with a # value is URL-encoded", eqHash);

    const pg = await (await fetch(`${BASE}/rest/v1/enc?select=v&i=gte.1&v=like.*off*&order=i.desc`)).json();
    assert(pg.data?.length === 1 && pg.data[0].v === "50% off", "PostgREST-style col=op.value params and * wildcards", pg);
    const notIn = await (await fetch(`${BASE}/rest/v1/enc?select=i&i=not.in.(0,1,2,3,4,5)`)).json();
    assert(notIn.data?.length === 1 && notIn.data[0].i === 6, "PostgREST not.in", notIn);

    const opt = await fetch(`${BASE}/rest/v1/enc`, { method: "OPTIONS" });
    assert(/Content-Range/.test(opt.headers.get("Access-Control-Expose-Headers") ?? ""), "CORS exposes Content-Range", [...opt.headers]);
    assert(/X-Client-Info/i.test(opt.headers.get("Access-Control-Allow-Headers") ?? ""), "CORS allows supabase-js headers", opt.headers.get("Access-Control-Allow-Headers"));

    const open = await fetch(`${BASE}/rest/v1/enc?select=i&order=i`, { headers: { Range: "items=5-" } });
    const openJson = await open.json();
    assert(openJson.data?.length === 2 && openJson.data[0].i === 5, "open-ended Range header", openJson);

    const head = await db.from("enc").select("*", { count: "exact", head: true });
    assert(head.count === 7 && head.data === null, "HTTP head:true count via HEAD + Content-Range", head);

    const ctrl = new AbortController(); ctrl.abort();
    const aborted = await db.from("enc").select().abortSignal(ctrl.signal);
    assert(!!aborted.error, "abortSignal() cancels the request", aborted);

    const ins = await db.from("enc").insert({ i: 99, v: "z" }).select("i").single();
    assert(ins.data?.i === 99 && Object.keys(ins.data).length === 1, "HTTP insert().select().single()", ins);

    const u1 = BB(BASE, "local", { auth: { persistSession: false } });
    await u1.auth.signUp({ email: "refresh@example.com", password: "secret12" });
    const si = await u1.auth.signInWithPassword({ email: "refresh@example.com", password: "secret12" });
    const events: string[] = [];
    u1.auth.onAuthStateChange(e => events.push(e));
    await u1.auth.setSession({ ...si.data!.session!, expires_at: Math.floor(Date.now() / 1000) + 60 });
    await u1.from("enc").select("i").limit(1);
    const after = await u1.auth.getSession();
    assert(events.includes("TOKEN_REFRESHED") && after.data.session?.access_token !== si.data?.session?.access_token, "the SDK refreshes a session close to expiry before a request", events);

    const users = await (await fetch(`${BASE}/studio/api/users`)).json();
    assert(Array.isArray(users.data) && users.data.every((u: any) => !("pw" in u)), "Studio users list strips password hashes", users);
  } finally { server.kill(); await server.exited; }
}

section("Trusted proxy: rate limits key on X-Forwarded-For");
{
  const dir = tmp("proxy"); cleanup.push(dir);
  const server = await startServer(PROXY_PORT, dir, { BUSYBASE_TRUST_PROXY: "1" });
  try {
    const attempt = (ip: string) => fetch(`http://127.0.0.1:${PROXY_PORT}/auth/v1/token`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": `${ip}, 10.0.0.1` },
      body: JSON.stringify({ email: "nobody@example.com", password: "wrongpass" }),
    });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await attempt("203.0.113.5")).status);
    assert(statuses.at(-1) === 429, "failures from one forwarded client are rate limited", statuses);
    const other = await attempt("198.51.100.7");
    assert(other.status === 400, "a different forwarded client is not affected", other.status);
  } finally { server.kill(); await server.exited; }
}

section("Quoted values inside and=/or= filters");
{
  const dir = tmp("quoted"); cleanup.push(dir);
  const bb = await createEmbedded({ dir });
  await bb.from("notes").insert([
    { id: "q1", title: "Hello, world", tag: "a" },
    { id: "q2", title: 'Say "hi"', tag: "b" },
    { id: "q3", title: "plain", tag: "c" },
    { id: "q4", title: "a\\b", tag: "d" },
  ]);
  const ids = (r: any) => (r.data || []).map((x: any) => x.id).sort().join(",");
  const or1 = await bb.from("notes").select("*").or('title.eq."Hello, world",tag.eq.c');
  assert(ids(or1) === "q1,q3", "or= compares a quoted value containing a comma without its quotes", or1);
  const or2 = await bb.from("notes").select("*").or('title.ilike."*, WOR*"');
  assert(ids(or2) === "q1", "or= ilike with a quoted wildcard pattern", or2);
  const or3 = await bb.from("notes").select("*").or('title.eq."Say \\"hi\\""');
  assert(ids(or3) === "q2", "backslash-escaped quote inside a quoted value", or3);
  const or4 = await bb.from("notes").select("*").or('title.eq."a\\\\b"');
  assert(ids(or4) === "q4", "escaped backslash inside a quoted value", or4);
  const in1 = await bb.from("notes").select("*").or('title.in.("Hello, world","plain")');
  assert(ids(in1) === "q1,q3", "in.() with quoted members inside or=", in1);
  const and1 = await bb.from("notes").select("*").or('and(title.eq."Hello, world",tag.eq.a),tag.eq.b');
  assert(ids(and1) === "q1,q2", "nested and() with a quoted value", and1);
  await bb.close?.();
}

for (const d of cleanup) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
