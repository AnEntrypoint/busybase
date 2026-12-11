# BusyBase - Technical Reference

## Architecture

BusyBase is a Supabase-compatible REST/WebSocket database server backed by libSQL (SQLite via @libsql/client). Bun runs TypeScript natively — no build step required.

### Source Files (src/)
- `server.ts` — Thin orchestrator: starts Bun.serve, routes `/auth/v1/*` to auth.ts, `/rest/v1/*` to rest.ts, static files, WebSocket upgrade.
- `db.ts` — libSQL connection, table helpers (`openTbl`, `mkTbl`, `ensureCols`, `getRows`, `getAllRows`, `dbInsert`, `dbUpdate`, `dbDelete`), shared utilities (`toFilter`/`toFilterArgs`, `clean`, `makeUser`, `makeSession`, `issueSession`, `getUser`), CORS headers, response helpers (`ok`, `err`).
- `auth.ts` — All `/auth/v1/*` handlers: keypair auth, email signup/signin (plus refresh-token grant), user get/update, logout, password recovery, token verify. Keypair nonces and reset tokens are DB-backed (`_nonces`/`_reset_tokens`).
- `rest.ts` — All `/rest/v1/*` CRUD handlers (GET/POST/PUT/PATCH/DELETE), hook integration.
- `hooks.ts` — Hook interface, `fireHook`, `pipeHook`, `sendEmail`, built-in SMTP. Load via `BUSYBASE_HOOKS=./my-hooks.ts`.
- `realtime.ts` — WebSocket subscriptions (Supabase realtime protocol), `broadcastChange`.
- `sdk.ts` — Browser/Node client SDK. Ed25519 keypair auth, email auth, table CRUD, realtime subscriptions.
- `embedded.ts` — In-process libSQL mode. Use `createEmbedded({ dir })` for zero-config local usage.
- `cli.ts` — CLI: `busybase serve`, `busybase test`, plus table/auth commands.

### Build Step
Run `bun run build` to compile `.ts` sources to `.js` artifacts in `src/`. The `package.json` exports and `bin` point to the built `.js` files. The GitHub Actions publish workflow runs all build steps before `npm publish`. When developing locally with Bun, run `bun run src/cli.ts` directly — the build is only needed for npm publishing.

## Configuration (Environment Variables)
- `BUSYBASE_DIR` — Data directory (default: `busybase_data`). SQLite file stored at `<dir>/db.sqlite`.
- `BUSYBASE_PORT` — Server port (default: `54321`)
- `BUSYBASE_CORS_ORIGIN` — CORS origin header (default: `*`)
- `BUSYBASE_HOOKS` — Path to hooks file (optional). This file is dynamically `import()`ed with full process privileges at startup — it must be an operator-controlled path (config/deploy-time), never derived from end-user input.
- `BUSYBASE_STUDIO_TOKEN` — When set, gates all `/studio*` routes behind a token check (`?token=` query param or `Authorization: Bearer` header). Unset by default, when only loopback (or a Unix socket) may reach Studio; set it before exposing Studio beyond localhost.
- `BUSYBASE_URL` — Used in password-reset emails
- `BUSYBASE_SMTP_HOST/PORT/USER/PASS/FROM` — SMTP config for built-in email transport
- `BUSYBASE_MAX_BODY_SIZE` — Max request body size in bytes (default: `10485760`, 10MB)

## Single-Process Assumptions

- Keypair nonces and password-reset tokens are persisted in the `_nonces`/`_reset_tokens` tables, so either leg of those flows can land on any instance sharing the database. The auth rate-limiter buckets (`makeRateLimiter` in `db.ts`) are still per-process `Map`s, so rate limits apply per instance, not globally. Single-instance deployment remains the supported model overall.
- `GET /rest/v1/:table` with no `.limit()` call defaults to 1000 rows (`rest.ts`), independent of the hard `MAX_ROWS_FETCHED=50000` SQL-level ceiling in `db.ts`. `MAX_ROWS_FETCHED` truncates the SQL result before JS ordering, pagination and count, so `order=`+`limit=` or `count=exact` over more than 50k matching rows can be wrong; keep result sets under that ceiling for exact aggregates. A table with more than 1000 rows and no explicit `.limit()`/`.range()` silently returns a truncated first page — pass `count=exact` (or `Prefer: count=exact`) to see the real total via the response's `count` field / `Content-Range` header.

## SQLite Schema

Tables are created on-demand via `CREATE TABLE IF NOT EXISTS` with TEXT columns derived from the first inserted row's keys. New columns are added automatically via `ALTER TABLE ADD COLUMN`. Auth tables (`_users`, `_sessions`, `_nonces`, `_reset_tokens`) are created at startup with fixed schemas.

No sentinel rows needed — SQLite schema is defined by CREATE TABLE, not by data inference.

## Vector Search

`.vec(embedding, limit)` scores a JSON-encoded `vector` TEXT column against the query embedding using libSQL's native `vector_distance_cos`/`vector32` (`db.ts`: `vecSearch`), not a JS-level loop. Rows are fetched first (respecting any other filters), then parsed and filtered in JS to those with a syntactically valid vector of matching length — a mismatched length is excluded, never coerced, because `vector_distance_cos` throws for the whole query on a single length mismatch — and the surviving candidates are scored, sorted, and truncated to `limit` in one native SQL round-trip via `json_each`. `cosineDistance`/`parseVector` remain exported as standalone utilities (`parseVector` still used for the pre-filter) but no longer do the actual scoring. `dbInsertIn`/`dbUpdateIn` JSON-encode array/object values automatically, so `insert({ vector: [0.1, 0.2] })` stores valid JSON without the caller stringifying it.

## Hooks
Return `{ error: string }` from any hook to abort the operation. Return a transformed value from `pipeHook` hooks (`beforeSelect`, `afterSelect`, `afterInsert`, `afterUpdate`). `pipeHook` treats `undefined`/`null` returns as pass-through and logs thrown errors instead of failing the request. `afterUpdate` transforms are persisted before the response; `afterSelect` transforms are response-only. The hooks file may use named exports, a default export, or a `hooks` export; it is loaded once at startup via `BUSYBASE_HOOKS`. The auth lifecycle hooks `onSignout` (logout), `onUserUpdate` (profile update), and `onIssueSession` (extra session fields are merged, token fields protected) are fired by `auth.ts`.

## GM Integration (optional embedding generation)

`import { embedText, embedBatch } from 'busybase/embed'` generates real embeddings (`BAAI/bge-small-en-v1.5`, 384-dim, L2-normalized) via gm's shared `bert` WASM plugin, instead of requiring callers to pre-compute vectors before calling `.vec()`/inserting into a `vector` column. There is no dedicated REST endpoint for this — it's meant to be called from a `BUSYBASE_HOOKS` file's `beforeInsert`/`beforeUpdate` hook, setting `row.vector = await embedText(row.content)` before the row is written.

This is genuinely optional and fails soft, never hard: if gm isn't installed (`~/.gm-tools/agentplug-runner[.exe]` absent), if this project's `.gm/exec-spool` hasn't been picked up by the shared daemon yet, or if the request doesn't land within `timeoutMs` (default 30s for `embedText`, 60s for `embedBatch`), both functions resolve to `null` rather than throwing or hanging the request. A hook that wants embeddings to be mandatory should check for `null` itself and return `{ error }`.

Dispatch goes through the same file-based exec-spool protocol gm's own tooling uses (`src/embed.ts`): write `.gm/exec-spool/in/bert/<task>.txt` atomically (temp file + rename), poll `.gm/exec-spool/out/bert-<task>.json`. The first call from a given project directory also spawns/registers `agentplug-runner spool` there if the binary is present but the daemon hasn't seen this project yet (mirrors `gm-mcp`'s `ensureSpoolRunnerRunning`) — expect a multi-second cold-start on that first call while the daemon picks up the registration and loads the model.

Because `bert` is one of gm's `STATELESS_SHARED_PLUGIN_NAMES`, registering gets this for free: every project registered with the same daemon shares one machine-wide, concurrency-capped embedding pool, so a burst of embed calls from busybase is naturally rate-limited against whatever else is running on the machine through gm, rather than each project contending independently.

## Embedded Mode
`import { createEmbedded } from 'busybase/embedded'` — returns a client with the same interface as the HTTP SDK but running in-process using libSQL in local file mode. Used by zellous for zero-config local deployment. The returned client also has `close()` (unsubscribes channels, stops the sweep timer, closes the DB client).

An alternate storage backend can be selected with `createEmbedded({ backend: 'plugkit', url })`; register factories with `registerBackend(name, factory)` where `factory({ url, dir })` returns a libSQL-shaped client. The `plugkit` name lazily loads `libsql-plugkit-client` (a devDependency here; its postinstall downloads `plugkit.wasm` under Bun's `trustedDependencies`). Unknown backend names throw at creation.

Sessions can be renewed with `auth.refreshSession()` (HTTP SDK and embedded): it POSTs `{ refresh_token }` to `/auth/v1/token`, which rotates both tokens and invalidates the old session row.

## Studio

BusyBase Studio is a zero-dependency browser UI served directly from the running server at `/studio`.

### Studio Files (studio/)
- `index.html` — Shell: sidebar nav (Tables/Auth/Realtime/SQL/Settings), dynamically loads panel modules into `#app` via ES module imports. No build step.
- `tables.js` — Table browser: lists tables via `/studio/api/tables`, shows rows, supports inline cell edit, add row, delete row.
- `auth.js` — User management: lists users from `/studio/api/users`, create user form posting to `/auth/v1/signup`.
- `realtime.js` — Live event log: WebSocket connection to `/realtime/v1/websocket`, scrolling log of INSERT/UPDATE/DELETE events with timestamp and payload.
- `sql.js` — Query panel: table dropdown, SQL WHERE clause input, Run button, results table.
- `settings.js` — Config viewer: fetches `/studio/config`, shows env var table and SDK usage snippet.

Panels may return a cleanup function from `render(container)`; the shell calls it before switching panels (the realtime panel returns its disconnect). Shared helpers (`esc`, `apiJson`) live in `studio/util.js`.

### Studio Server Routes (server.ts)
- `GET /studio` — 301 redirects to `/studio/` (its panel modules resolve relative imports against the request URL, so the trailing slash is required)
- `GET /studio/` — serves `studio/index.html`
- `GET /studio/*.js` — serves studio JS panel files
- `GET /studio/config` — returns `{ BUSYBASE_DIR, BUSYBASE_PORT, BUSYBASE_CORS_ORIGIN }` (no secrets)
- `GET /studio/api/tables` — returns `{ data: string[] }` of all table names via `tableNames()` from db.ts
- `GET /studio/api/users` — returns `{ data }` of all `_users` rows with `pw` and `pubkey` stripped (`clean()`); gated like every `/studio*` route

## GUI

`src/gui.html`, served at `/` and `/gui` (server.ts `staticRoutes`), is a separate single-page admin app from Studio — a webjsx SPA styled with `anentrypoint-design` (loaded from jsdelivr CDN as a single ESM bundle: `dist/247420.js` for components/webjsx/mount, `dist/247420.css` for styles). Same CDN-availability caveat as Studio's own external dependencies: it will not load without internet access to jsdelivr.

Four tabs, driven by one module-level `S` state object and a `render()` function returned by `anentrypoint-design`'s `mount(rootEl, viewFn)`:
- **Data** — table list (server-backed via `/studio/api/tables`, display order persisted in `localStorage`), row browser with inline dblclick-to-edit cells, add/delete row, add/remove table
- **Auth** — keypair (anonymous Ed25519) sign-in/restore/export, email/password sign-up/sign-in
- **API Explorer** — canned REST/auth request examples, editable request textarea, Run button showing raw JSON response
- **Logs** — rolling log of every `api()` call made by the GUI itself (method, path, response), newest first

`anentrypoint-design` component API notes (undocumented in its generated `.d.ts`, confirmed by reading its bundle): `Btn`/`Alert`/`Panel` take `children` as a prop key on the single props object, NOT a second positional argument like `h()`. `TextField.onInput`/`Select.onChange` call back with `(value, event)` — the value string first, not a DOM event. `Topbar.items` is `[label, href]` tuples. `Side.sections` is `[{group, items:[{label,href,active,onClick}]}]`. `Table.rows` is array-of-arrays positional to `headers`, not array-of-objects.

### GitHub Pages (docs/)
- `docs/index.html` — Marketing site: hero, features grid, comparison table vs Supabase, quick start code tabs, footer. Pure HTML/CSS/JS, no build step. Deployed via GitHub Pages.
