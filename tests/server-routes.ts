 

const PORT = 54505;
const BASE = `http://localhost:${PORT}`;
const DIR = `/tmp/bb_routes_test_${Date.now()}`;
let passed = 0;
let failed = 0;

function assert(ok: boolean, name: string, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? " — " + detail : ""}`);
  }
}

async function startServer() {
  const proc = Bun.spawn(["bun", "run", "src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, BUSYBASE_DIR: DIR, BUSYBASE_PORT: String(PORT) },
    stdout: "pipe", stderr: "pipe",
  });
  for (let i = 0; i < 40; i++) {
    try { await fetch(`${BASE}/studio/config`); return proc; } catch { await Bun.sleep(150); }
  }
  throw new Error("Server did not start");
}

async function run() {
  const serverProc = await startServer();
  console.log("Server ready. Running tests...\n");
   
  {
    const res = await fetch(`${BASE}/rest/v1/anything`, { method: "OPTIONS" });
    assert(res.status === 204, "OPTIONS → 204");
    assert(res.headers.get("Access-Control-Allow-Origin") === "*", "OPTIONS CORS Allow-Origin");
    assert(
      res.headers.get("Access-Control-Allow-Methods")?.includes("GET") === true,
      "OPTIONS CORS Allow-Methods includes GET"
    );
    assert(
      res.headers.get("Access-Control-Allow-Headers")?.includes("Content-Type") === true,
      "OPTIONS CORS Allow-Headers includes Content-Type"
    );
  }

   
  {
    const res = await fetch(`${BASE}/studio`);
    assert(res.status === 200, "GET /studio → 200");
    assert(
      (res.headers.get("Content-Type") || "").includes("text/html"),
      "GET /studio Content-Type is HTML"
    );
    const body = await res.text();
    assert(body.includes("<"), "GET /studio body contains HTML");
  }

   
  {
    const res = await fetch(`${BASE}/studio/`);
    assert(res.status === 200, "GET /studio/ → 200");
    assert(
      (res.headers.get("Content-Type") || "").includes("text/html"),
      "GET /studio/ Content-Type is HTML"
    );
    const studioBody = await res.text();
    const guiBody = await (await fetch(`${BASE}/gui`)).text();
    assert(studioBody === guiBody, "GET /studio/ serves the same admin GUI as /gui");
    assert(studioBody.includes("adoptUrlToken"), "The GUI adopts a ?token= from its own URL");
  }

   
  {
    const res = await fetch(`${BASE}/studio/config`);
    assert(res.status === 200, "GET /studio/config → 200");
    const json = await res.json();
    assert(json.data != null, "GET /studio/config has data");
    assert(typeof json.data.BUSYBASE_DIR === "string", "config has BUSYBASE_DIR");
    assert(typeof json.data.BUSYBASE_PORT === "string", "config has BUSYBASE_PORT");
    assert(typeof json.data.BUSYBASE_CORS_ORIGIN === "string", "config has BUSYBASE_CORS_ORIGIN");
    assert(json.data.BUSYBASE_SMTP_PASS === undefined, "config does not expose SMTP_PASS");
    assert(json.data.BUSYBASE_SMTP_HOST === undefined, "config does not expose SMTP_HOST");
    assert(json.error === null, "config error is null");
  }

   
  {
    const res = await fetch(`${BASE}/studio/api/tables`);
    assert(res.status === 200, "GET /studio/api/tables → 200");
    const json = await res.json();
    assert(Array.isArray(json.data), "tables data is array");
    assert(json.error === null, "tables error is null");
  }

   
  {
    const res = await fetch(`${BASE}/studio/api/users`);
    assert(res.status === 200, "GET /studio/api/users → 200");
    const json = await res.json();
    assert(Array.isArray(json.data), "users data is array");
    assert(json.error === null, "users error is null");
  }

   
  {
    const res = await fetch(`${BASE}/studio/tables.js`);
    assert(res.status === 404, "Retired studio panel /studio/tables.js → 404", `got ${res.status}`);
    await res.text();
  }

   
  {
    const res = await fetch(`${BASE}/studio/..%2F..%2F..%2Fetc%2Fpasswd`);
    assert(res.status === 404, "Path traversal via encoded dots → 404", `got ${res.status}`);
    await res.text();
  }

   
  {
    const res = await fetch(`${BASE}/studio/nonexistent.js`);
    assert(res.status === 404, "GET /studio/nonexistent.js → 404");
    await res.text();
  }

   
  {
    const res = await fetch(`${BASE}/unknown-route`);
    assert(res.status === 404, "GET /unknown-route → 404");
    await res.text();
  }

   
  {
    const res = await fetch(`${BASE}/`);
    assert(
      res.status === 200 || res.status === 404,
      "GET / → 200 or 404",
      `got ${res.status}`
    );
    if (res.status === 200) {
      assert(
        (res.headers.get("Content-Type") || "").includes("text/html"),
        "GET / Content-Type is HTML"
      );
    }
    await res.text();
  }

   
  {
    const endpoints = ["/studio/config", "/studio/api/tables", "/rest/v1/_users"];
    for (const ep of endpoints) {
      const res = await fetch(`${BASE}${ep}`);
      assert(
        res.headers.get("Access-Control-Allow-Origin") != null,
        `CORS header present on ${ep}`
      );
      await res.text();
    }
  }

   
  {
    try {
      const ws = new WebSocket(`ws://localhost:54505/realtime/v1/websocket`);
      const connected = await new Promise<boolean>((resolve) => {
        ws.onopen = () => resolve(true);
        ws.onerror = () => resolve(false);
        setTimeout(() => resolve(false), 3000);
      });
      assert(connected, "WebSocket upgrade on /realtime/v1/websocket succeeds");
      ws.close();
    } catch (e: any) {
      assert(false, "WebSocket upgrade on /realtime/v1/websocket succeeds", e.message);
    }
  }

   
  {
    try {
      const ws = new WebSocket(`ws://localhost:54505/rest/v1/anything`);
      const connected = await new Promise<boolean>((resolve) => {
        ws.onopen = () => resolve(true);
        ws.onerror = () => resolve(false);
        ws.onclose = () => resolve(false);
        setTimeout(() => resolve(false), 3000);
      });
      assert(!connected, "WebSocket upgrade on /rest/v1/anything fails");
      ws.close();
    } catch {
      assert(true, "WebSocket upgrade on /rest/v1/anything fails");
    }
  }

   
  {
    const res = await fetch(`${BASE}/auth/v1/nonexistent-action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert(res.status === 404, "POST /auth/v1/nonexistent-action → 404", `got ${res.status}`);
    const json = await res.json();
    assert(json.error != null, "auth nonexistent-action returns error object");
  }

   
  {
    const post = (path: string, body: unknown) => fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const created = await post("/studio/api/tables", { name: "gui_items", columns: [{ name: "title", type: "TEXT" }, { name: "done", type: "BOOLEAN" }, { name: "qty", type: "INTEGER" }, { name: "price", type: "REAL" }, { name: "meta", type: "JSON" }] });
    const cj: any = await created.json();
    assert(created.status === 201, "POST /studio/api/tables → 201", `got ${created.status}`);
    assert(JSON.stringify(cj.data?.columns?.map((c: any) => c.type)) === JSON.stringify(["TEXT", "TEXT", "BOOLEAN", "INTEGER", "REAL", "JSON"]), "Created table has id plus typed columns", JSON.stringify(cj.data?.columns));
    assert(cj.data?.count === 0, "Created table starts empty");
    assert((await post("/studio/api/tables", { name: "gui_items", columns: [] })).status === 409, "Creating an existing table → 409");
    assert((await post("/studio/api/tables", { name: "_users", columns: [] })).status === 400, "Creating a reserved table → 400");
    assert((await post("/studio/api/tables", { name: "bad name", columns: [] })).status === 400, "Invalid table name → 400");
    assert((await post("/studio/api/tables", { name: "gui_bad", columns: [{ name: "x", type: "BLOB" }] })).status === 400, "Unknown column type → 400");
    assert((await post("/studio/api/tables", { name: "gui_dup", columns: [{ name: "x", type: "TEXT" }, { name: "x", type: "TEXT" }] })).status === 400, "Duplicate column → 400");

    const ins = await post("/rest/v1/gui_items", { title: "a", done: true, qty: 2, price: 1.5, meta: { k: 1 } });
    const row: any = (await ins.json()).data?.[0];
    assert(row?.done === true && row?.qty === 2 && row?.meta?.k === 1, "Rows in a studio-created table read back typed", JSON.stringify(row));

    const col = await post("/studio/api/tables/gui_items/columns", { name: "due", type: "TEXT" });
    assert(col.status === 201, "POST /studio/api/tables/:name/columns → 201", `got ${col.status}`);
    assert((await post("/studio/api/tables/gui_items/columns", { name: "due", type: "TEXT" })).status === 409, "Adding an existing column → 409");
    assert((await post("/studio/api/tables/nope_table/columns", { name: "x", type: "TEXT" })).status === 404, "Adding a column to a missing table → 404");
    const patched = await fetch(`${BASE}/rest/v1/gui_items?id=eq.${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ due: "soon" }) });
    assert(patched.status === 200, "PATCH accepts a column added through the studio API", `got ${patched.status}`);

    const one: any = await (await fetch(`${BASE}/studio/api/tables/gui_items`)).json();
    assert(one.data?.name === "gui_items" && one.data?.count === 1 && one.data?.columns?.some((c: any) => c.name === "due"), "GET /studio/api/tables/:name returns its schema");
    assert((await fetch(`${BASE}/studio/api/tables/nope_table`)).status === 404, "GET /studio/api/tables/:missing → 404");

    const schema: any = await (await fetch(`${BASE}/studio/api/schema`)).json();
    assert(Array.isArray(schema.data) && schema.data.some((t: any) => t.name === "gui_items" && t.count === 1), "GET /studio/api/schema lists tables with counts");
    assert(!schema.data.some((t: any) => t.name.startsWith("_")), "Schema hides internal tables");

    const dropped = await fetch(`${BASE}/studio/api/tables/gui_items`, { method: "DELETE" });
    assert(dropped.status === 200, "DELETE /studio/api/tables/:name → 200", `got ${dropped.status}`);
    assert((await fetch(`${BASE}/studio/api/tables/gui_items`)).status === 404, "Dropped table is gone");

    const email = `gui_${Date.now()}@example.com`;
    const su: any = await (await post("/auth/v1/signup", { email, password: "secret123" })).json();
    const uid = su.data?.user?.id;
    const si: any = await (await post("/auth/v1/token?grant_type=password", { email, password: "secret123" })).json();
    const token = si.data?.access_token ?? si.data?.session?.access_token;
    assert(!!uid && !!token, "Signup for user deletion test");
    const del = await fetch(`${BASE}/studio/api/users/${uid}`, { method: "DELETE" });
    assert(del.status === 200, "DELETE /studio/api/users/:id → 200", `got ${del.status}`);
    const after = await fetch(`${BASE}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}` } });
    assert(after.status === 401, "Deleting a user revokes their sessions", `got ${after.status}`);
    assert((await fetch(`${BASE}/studio/api/users/${uid}`, { method: "DELETE" })).status === 404, "Deleting a missing user → 404");
  }

  {
    const res = await fetch(`${BASE}/gui`);
    const html = await res.text();
    assert(res.status === 200 && html.includes("<title>") && html.includes("BusyBase"), "GET /gui serves the admin GUI");
    assert(!/https?:\/\/(cdn\.jsdelivr|unpkg|esm\.sh)/.test(html), "GUI loads no third-party scripts or styles");
  }

  {
    const TOKEN_PORT = PORT + 1;
    const TOKEN_BASE = `http://localhost:${TOKEN_PORT}`;
    const tokenProc = Bun.spawn(["bun", "run", "src/server.ts"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, BUSYBASE_DIR: `${DIR}_token`, BUSYBASE_PORT: String(TOKEN_PORT), BUSYBASE_STUDIO_TOKEN: "s3cret" },
      stdout: "pipe", stderr: "pipe",
    });
    for (let i = 0; i < 40; i++) {
      try { await fetch(`${TOKEN_BASE}/healthz`); break; } catch { await Bun.sleep(150); }
    }
    const noToken = await fetch(`${TOKEN_BASE}/studio/`);
    assert(noToken.status === 401, "Studio without token → 401", `got ${noToken.status}`);
    const qToken = await fetch(`${TOKEN_BASE}/studio/?token=s3cret`);
    assert(qToken.status === 200, "Studio with ?token → 200", `got ${qToken.status}`);
    assert((await qToken.text()).includes("adoptUrlToken"), "Token-gated /studio/ serves the GUI");
    const redirect = await fetch(`${TOKEN_BASE}/studio?token=s3cret`, { redirect: "manual" });
    assert(redirect.status === 301 && redirect.headers.get("Location") === "/studio/?token=s3cret", "/studio redirect keeps the token", `${redirect.status} ${redirect.headers.get("Location")}`);
    const bearer = await fetch(`${TOKEN_BASE}/studio/api/users`, { headers: { Authorization: "Bearer s3cret" } });
    assert(bearer.status === 200, "Studio API with bearer token → 200", `got ${bearer.status}`);
    const wrong = await fetch(`${TOKEN_BASE}/studio/api/users`, { headers: { Authorization: "Bearer nope" } });
    assert((await fetch(`${TOKEN_BASE}/studio/api/schema`)).status === 401, "Studio schema API without token → 401");
    assert((await fetch(`${TOKEN_BASE}/studio/api/tables`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "t", columns: [] }) })).status === 401, "Studio create-table without token → 401");
    assert(wrong.status === 401, "Studio API with wrong token → 401", `got ${wrong.status}`);
    tokenProc.kill();
    await tokenProc.exited;
  }

  serverProc.kill();
  await serverProc.exited;
  console.log(`\n${passed + failed} tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error("Test suite error:", e);
  process.exit(1);
});
