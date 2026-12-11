 

import { Subprocess } from "bun";

const PORT = 54503;
const BASE = `http://localhost:${PORT}`;
const REST = `${BASE}/rest/v1`;
const DIR = "/tmp/bb_rest_test";

 

let pass = 0;
let fail = 0;

function assert(cond: boolean, label: string) {
  if (cond) {
    pass++;
    console.log(`  PASS  ${label}`);
  } else {
    fail++;
    console.log(`  FAIL  ${label}`);
  }
}

async function api(
  method: string,
  path: string,
  body?: any,
  headers?: Record<string, string>,
): Promise<{ status: number; body: any; headers: Headers }> {
  const opts: RequestInit = {
    method,
    headers: { "Content-Type": "application/json", ...headers },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`${REST}${path}`, opts);
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json, headers: res.headers };
}

 

async function cleanup() {
  const { rmSync } = await import("node:fs");
  try {
    rmSync(DIR, { recursive: true, force: true });
  } catch {}
}

let server: Subprocess;

async function startServer(): Promise<void> {
  await cleanup();
  server = Bun.spawn(["bun", "run", "src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      BUSYBASE_DIR: DIR,
      BUSYBASE_PORT: String(PORT),
    },
    stdout: "pipe",
    stderr: "pipe",
  });

   
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(`${BASE}/studio/config`);
      return;
    } catch {
      await Bun.sleep(100);
    }
  }
  throw new Error("Server did not start in time");
}

function stopServer() {
  try {
    server?.kill();
  } catch {}
}

 

async function runTests() {
   
  {
    const r = await api("POST", "/empty_body_test");
    assert(r.status === 400 && r.body?.error?.message === "Empty body", "1. POST with empty body returns error");
  }

   
  {
    const r = await api("POST", "/empty_obj_test", {});
    assert(r.status === 400 && r.body?.error?.message === "Empty body", "2. POST with empty object {} returns error");
  }

   
  {
     
    const r1 = await api("GET", "/my-table");
    assert(r1.status === 400 && /[Ii]nvalid table/.test(r1.body?.error?.message), "3a. Table with hyphens rejected");

     
    const r2 = await api("GET", "/_users");
    assert(r2.status === 400 && /[Ii]nvalid table/.test(r2.body?.error?.message), "3b. _users table rejected");

     
    const r3 = await api("GET", "/_sessions");
    assert(r3.status === 400 && /[Ii]nvalid table/.test(r3.body?.error?.message), "3c. _sessions table rejected");

     
    const r4 = await api("GET", "/1table");
    assert(r4.status === 400 && /[Ii]nvalid table/.test(r4.body?.error?.message), "3d. Table starting with number rejected");

     
    const r5 = await api("GET", "/my%20table");
    assert(r5.status === 400 && /[Ii]nvalid table/.test(r5.body?.error?.message), "3e. Table with spaces rejected");
  }

   
  {
    const r = await api("GET", "/nonexistent_table_xyz");
    assert(r.status === 200 && Array.isArray(r.body?.data) && r.body.data.length === 0, "4. GET on non-existent table returns empty array");
  }

   
  {
    const r1 = await api("PUT", "/some_table", { name: "x" });
    assert(r1.status === 400 && /[Nn]o filter/.test(r1.body?.error?.message), "5a. PUT without filter returns error");

    const r2 = await api("PATCH", "/some_table", { name: "x" });
    assert(r2.status === 400 && /[Nn]o filter/.test(r2.body?.error?.message), "5b. PATCH without filter returns error");
  }

   
  {
    const r = await api("DELETE", "/some_table");
    assert(r.status === 400 && /[Nn]o filter/.test(r.body?.error?.message), "6. DELETE without filter returns error");
  }

   
  {
    const r1 = await api("PUT", "/nosuchtable?eq.id=abc", { name: "x" });
    assert(r1.status === 404 && /[Tt]able not found/.test(r1.body?.error?.message), "7a. PUT on non-existent table returns 404");

    const r2 = await api("PATCH", "/nosuchtable?eq.id=abc", { name: "x" });
    assert(r2.status === 404 && /[Tt]able not found/.test(r2.body?.error?.message), "7b. PATCH on non-existent table returns 404");
  }

   
  {
    const r = await api("POST", "/auto_create_tbl", { name: "alice", score: "10" });
    assert(r.status === 201 && r.body?.data?.[0]?.name === "alice", "8. Auto table creation on first POST");
  }

   
  {
    const r = await api("POST", "/auto_create_tbl", { name: "bob", score: "20", extra_col: "hello" });
    assert(r.status === 201 && r.body?.data?.[0]?.extra_col === "hello", "9. Auto column creation on subsequent POST with new keys");

     
    const g = await api("GET", "/auto_create_tbl?eq.name=bob");
    assert(g.body?.data?.[0]?.extra_col === "hello", "9b. New column visible in GET");
  }

   
  {
    const r = await api("POST", "/null_test", { name: "with_null", value: null });
    assert(r.status === 201, "10a. POST with null value succeeds");

    const g = await api("GET", "/null_test?eq.name=with_null");
    assert(g.body?.data?.[0]?.value === null, "10b. Null value preserved in select");

     
    const g2 = await api("GET", "/null_test?is.value=null");
    assert(g2.body?.data?.length >= 1, "10c. IS NULL filter works");
  }

   
  {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      name: `batch_${i}`,
      idx: String(i),
    }));
    const r = await api("POST", "/batch_tbl", rows);
    assert(r.status === 201 && r.body?.data?.length === 100, "11a. Batch insert 100 rows returns 100");

    const g = await api("GET", "/batch_tbl");
    assert(g.body?.data?.length === 100, "11b. GET returns all 100 rows");
  }

   
  {
    const g = await api("GET", "/auto_create_tbl?select=name,score");
    const row = g.body?.data?.[0];
    assert(
      row && "name" in row && "score" in row && !("id" in row) && !("extra_col" in row),
      "12. select=name,score returns only those columns",
    );
  }

   
  {
    const g = await api("GET", "/auto_create_tbl?order=name.desc");
    const names = g.body?.data?.map((r: any) => r.name);
    assert(names?.[0] === "bob" && names?.[1] === "alice", "13. order=name.desc sorts descending");
  }

   
  {
     
    await api("POST", "/filter_tbl", [
      { name: "a", score: "10", tag: "x" },
      { name: "b", score: "20", tag: "x" },
      { name: "c", score: "30", tag: "y" },
    ]);

    const g = await api("GET", "/filter_tbl?eq.tag=x&gt.score=10");
    assert(g.body?.data?.length === 1 && g.body.data[0].name === "b", "14. Multiple filters (eq + gt) combined with AND");
  }

   
  {
    const g = await api("GET", "/batch_tbl?limit=10&offset=5&count=exact");
    assert(g.body?.data?.length === 10, "15a. limit=10 returns 10 rows");
    assert(g.body?.count === 100, "15b. count=exact returns total count");
    const cr = g.headers.get("Content-Range");
    assert(cr === "5-14/100", "15c. Content-Range header is 5-14/100");
  }

   
  {
     
    const rp = await api(
      "PATCH",
      "/auto_create_tbl?eq.name=alice",
      { score: "99" },
      { Prefer: "return=minimal" },
    );
    assert(rp.status === 204, "16a. PATCH with return=minimal gives 204");

     
    await api("POST", "/minimal_del", { name: "bye" });
    const rd = await api("DELETE", "/minimal_del?eq.name=bye", undefined, {
      Prefer: "return=minimal",
    });
    assert(rd.status === 204, "16b. DELETE with return=minimal gives 204");
  }

   
  {
    const res = await fetch(`${REST}/auto_create_tbl`, { method: "TRACE" });
    const j = await res.json();
    assert(res.status === 405 || j?.error?.message === "Method not allowed", "17. TRACE method returns 405 or error");
  }

   
  {
    const r = await api("POST", "/_leading_underscore", { val: "1" });
     
    assert(r.status === 201, "18a. Table with leading underscore accepted");

    const r2 = await api("POST", "/MixedCaseTable", { val: "2" });
    assert(r2.status === 201, "18b. Mixed-case table name accepted");

    const r3 = await api("POST", "/with_123_numbers", { val: "3" });
    assert(r3.status === 201, "18c. Table with numbers (not leading) accepted");
  }

   
  {
    const r = await api("PATCH", "/auto_create_tbl?eq.name=nobody_here", { score: "0" });
    assert(r.status === 200 && Array.isArray(r.body?.data) && r.body.data.length === 0, "19. PATCH matching nothing returns empty array");
  }

   
  {
    const r = await api("DELETE", "/auto_create_tbl?eq.name=ghost");
    assert(r.status === 200 && Array.isArray(r.body?.data) && r.body.data.length === 0, "20. DELETE matching nothing returns empty array");
  }

  {
    const first = await api("POST", "/dup_tbl", [{ id: "dup1", v: 1 }]);
    assert(first.status === 201, "21a. first insert with explicit id succeeds");
    const dup = await api("POST", "/dup_tbl", [{ id: "dup1", v: 2 }]);
    assert(dup.status === 409, "21b. duplicate id insert returns 409");
    assert(String(dup.body?.error?.message || "").includes("unique constraint"), "21c. duplicate id error names the constraint");
  }

  {
    await api("POST", "/pct_tbl", [{ name: "100%", n: 1 }, { name: "abc", n: 2 }]);
    const r = await api("GET", "/pct_tbl?or=name.eq.100%25");
    assert(r.status === 200 && r.body?.data?.length === 1 && r.body.data[0].name === "100%", "22. or filter handles a percent-encoded value");
  }

  {
    await api("POST", "/flag_tbl", [{ id: "f1", flag: true }, { id: "f2", flag: false }]);
    const t = await api("GET", "/flag_tbl?is.flag=true");
    assert(t.body?.data?.length === 1 && t.body.data[0].id === "f1", "23. is.flag=true matches stored boolean true");
    const f = await api("GET", "/flag_tbl?is.flag=false");
    assert(f.body?.data?.length === 1 && f.body.data[0].id === "f2", "24. is.flag=false matches stored boolean false");
    const unk = await api("GET", "/flag_tbl?eq.nope=1");
    assert(unk.status === 400, "25. filter on an unknown column returns 400");
  }

  {
    const head = await fetch(`${REST}/auto_create_tbl`, { method: "HEAD" });
    assert(head.status === 200 && (await head.text()) === "", "26. HEAD returns 200 with an empty body");
  }

  {
    await api("POST", "/range_tbl", [{ id: "r0" }, { id: "r1" }, { id: "r2" }, { id: "r3" }]);
    const ranged = await fetch(`${REST}/range_tbl`, { headers: { Range: "1-2" } });
    const rj = await ranged.json();
    assert(rj.data?.length === 2 && rj.data[0].id === "r1" && rj.data[1].id === "r2", "27. Range header paginates like offset/limit");
  }

  {
    const dup = await api("GET", "/auto_create_tbl?limit=1&limit=2");
    assert(dup.status === 400 && /[Dd]uplicate/.test(dup.body?.error?.message), "28. duplicate query parameter returns 400");
  }

  {
    const created = await api("POST", "/del_rep", [{ id: "d1" }]);
    assert(created.status === 201, "29a. delete-representation setup insert");
    const deleted = await api("DELETE", "/del_rep?eq.id=d1", undefined, { Prefer: "return=representation" });
    assert(deleted.body?.data?.length === 1 && deleted.body.data[0].id === "d1", "29b. DELETE return=representation returns the deleted rows");
  }

  {
    await api("POST", "/compat_tbl", [{ id: "c1", name: "a,b" }, { id: "c2", name: "plain" }]);
    const inParens = await api("GET", "/compat_tbl?in.id=(c1,c2)");
    assert(inParens.body?.data?.length === 2, "30. in.(a,b) PostgREST shape works");
    const orParens = await api("GET", "/compat_tbl?or=(name.eq.plain,name.eq.nope)");
    assert(orParens.body?.data?.length === 1 && orParens.body.data[0].id === "c2", "31. or=(...) PostgREST shape works");
    const quotedIn = await api("GET", "/compat_tbl?in.name=%22a%2Cb%22");
    assert(quotedIn.body?.data?.length === 1 && quotedIn.body.data[0].id === "c1", "32. quoted in value containing a comma matches exactly");
    const apiKey = await api("GET", "/compat_tbl?apikey=anything");
    assert(apiKey.status === 200 && apiKey.body?.data?.length === 2, "33. apikey query parameter is accepted and ignored");
  }

  {
    const merge = { Prefer: "resolution=merge-duplicates" };
    const first = await api("POST", "/upsert_tbl?on_conflict=email", [{ email: "u@x.y", name: "one" }], merge);
    assert(first.status === 201, "34a. upsert insert succeeds");
    const firstId = first.body?.data?.[0]?.id;
    const second = await api("POST", "/upsert_tbl?on_conflict=email", [{ email: "u@x.y", name: "two" }], merge);
    assert(second.status === 201, "34b. upsert merge succeeds");
    const rows = await api("GET", "/upsert_tbl?eq.email=u@x.y");
    assert(rows.body?.data?.length === 1 && rows.body.data[0].name === "two", "34c. upsert merged instead of duplicating");
    assert(rows.body?.data?.[0]?.id === firstId, "34d. upsert keeps the original id");
    const ignore = await api("POST", "/upsert_tbl?on_conflict=email", [{ email: "u@x.y", name: "three" }], { Prefer: "resolution=ignore-duplicates" });
    assert(ignore.status === 201, "34e. upsert ignore succeeds");
    const rows2 = await api("GET", "/upsert_tbl?eq.email=u@x.y");
    assert(rows2.body?.data?.length === 1 && rows2.body.data[0].name === "two", "34f. ignore-duplicates keeps the original row");
  }
}

 

async function main() {
  console.log("Starting BusyBase server on port", PORT, "...");
  await startServer();
  console.log("Server ready. Running tests...\n");

  try {
    await runTests();
  } catch (e: any) {
    console.error("\nFATAL:", e.message || e);
    fail++;
  } finally {
    stopServer();
    await cleanup();
  }

  console.log(`\n── Results: ${pass} passed, ${fail} failed ──`);
  process.exit(fail > 0 ? 1 : 0);
}

main();
