# BusyBase - Technical Reference

## Architecture

BusyBase is a Supabase-compatible REST/WebSocket database server backed by libSQL (SQLite via @libsql/client). Bun runs TypeScript natively — no build step required.

### Source Files (src/)
- `server.ts` — Thin orchestrator: starts Bun.serve, routes `/auth/v1/*` to auth.ts, `/rest/v1/*` to rest.ts, `/studio/api/*` to studio-api.ts, static files, WebSocket upgrade.
- `studio-api.ts` — Studio admin API used by the GUI and CLI: schema with row counts, typed columns and an `indexed` flag; create/rename/duplicate/truncate/drop table; add/rename/index/drop column; edit, sign out and delete users; sample data, SQL, types, backup. Renaming or duplicating a table recreates its `uq_<table>_id` index, which upserts rely on.
- `sample-data.ts` — `sampleTables()`: the customers, orders and articles used by `busybase seed` and the GUI.
- `sql-console.ts` — `runSql` (statement splitter, refused statements, one transaction) and `backupResponse` (`VACUUM INTO` a private temp file, streamed; the size is in `X-Backup-Size` because Bun drops `Content-Length` on streams). Each run opens its own connection: libSQL's `"read"` batch mode does not block writes on local files, so read-only runs set `PRAGMA query_only=ON`, which must never touch the shared connection.
- `typegen.ts` — `generateTypes(schema)`: the `Database` type in the shape of `supabase gen types`, consumed by `BBClient<DB>`.
- `tabular.ts` — CSV/NDJSON/JSON reading and writing and terminal tables for the CLI, `.csv()` and `Accept: text/csv`. `detectDelimiter` and `columnNames` (header to valid, unique column name) have twins in `gui.html`; change both.
- `selftest.ts` — the `busybase test` self-test.
- `db.ts` — libSQL access layer: lazy default client (`getDb()`; importing the module opens nothing), schema helpers (`ensureTableIn`, `getColumnsIn`), column typing (`inferColumnType`, `encodeValue`/`decodeValue`/`decodeRow`), `RETURNING`-based writes (`insertRowsIn`, `updateRowsByIdIn`, `updateWhereIn`, `deleteWhereIn`), paged reads (`selectRowsIn`, `countRowsIn`, `vecSearchIn`), the parameterized filter compiler (`toFilterArgs`) and order compiler (`parseOrder`/`orderSql`), session/user helpers, CORS headers, response helpers (`ok`, `err`).
- `auth.ts` — All `/auth/v1/*` handlers: keypair auth, email signup/signin (plus refresh-token grant), user get/update, logout, password recovery, token verify. Keypair nonces and reset tokens are DB-backed (`_nonces`/`_reset_tokens`).
- `rest.ts` — All `/rest/v1/*` CRUD handlers (GET/POST/PUT/PATCH/DELETE), hook integration (every data hook gets a trailing `ctx = { user, method, req }`).
- `compat.ts` — Wire adapters for official Supabase clients: `toPostgrest` (raw rows, PostgREST errors, `vnd.pgrst.object+json`, minimal returns) and `toGotrue` (raw session/user, GoTrue error codes). Selected per request by `wantsPostgrest`/`wantsGotrue` (Accept/Content-Profile, `X-Supabase-Api-Version`, or a `supabase-js`-style `X-Client-Info`).
- `query.ts` — The query builder shared by `sdk.ts` and `embedded.ts` (`QueryBuilder`, `makeTable`), param serialization, and realtime change-filter matching (`matchesChangeFilter`, also used server-side).
- `hooks.ts` — Hook interface, `fireHook`, `pipeHook`, `sendEmail`, built-in SMTP. Load via `BUSYBASE_HOOKS=./my-hooks.ts`.
- `realtime.ts` — WebSocket subscriptions, `broadcastChange`. Two protocols on one endpoint: the simple `{type:"subscribe",table}` protocol (used by `sdk.ts`) and, when the URL carries `vsn=1.0.0|2.0.0`, Phoenix channels as spoken by `@supabase/realtime-js` (`phx_join` with `postgres_changes` bindings, heartbeats, `phx_leave`, `access_token`; server-side `filter` matching per binding id).
- `sdk.ts` — Browser/Node client SDK. Ed25519 keypair auth, email auth (auto-refresh within 24h of expiry, sign-out scopes, `verifyOtp` recovery), table CRUD via `query.ts`, realtime channels with `filter`. `BB(url, key, { auth: { persistSession, autoRefreshToken, storage }, global: { headers, fetch } })`.
- `types.d.ts` — Hand-written public types (`BBClient`, `QueryBuilder`, `AuthClient`, `RealtimeChannel`, `User`, `Session`, …) re-exported by `sdk.d.ts` and `embedded.d.ts`. `tests/type-conformance.ts` assigns the real implementations to these interfaces, and `tsconfig.dts.json` compiles `tests/dts/consumer.ts` against the published declarations in strict mode; both run in `bun run typecheck`.
- `embedded.ts` — In-process libSQL mode. Use `createEmbedded({ dir })` for zero-config local usage.
- `cli.ts` — CLI. Every command is an entry in `COMMANDS` (usage, help text, examples, `run`), and help is generated from it. Sessions are stored per server URL in `~/.busybase/sessions.json` (`BUSYBASE_HOME` overrides the directory; tests set it).

### Build Step
Run `bun run build` to compile `.ts` sources to `.js` artifacts in `src/`. The `package.json` exports and `bin` point to the built `.js` files, which are committed (git-installed consumers resolve them directly), so rebuild before committing a source change. The GitHub Actions publish workflow runs all build steps before `npm publish`. When developing locally with Bun, run `bun run src/cli.ts` directly.

## Configuration (Environment Variables)
- `BUSYBASE_DIR` — Data directory (default: `busybase_data`). SQLite file stored at `<dir>/db.sqlite`.
- `BUSYBASE_PORT` — Server port (default: `54321`)
- `BUSYBASE_CORS_ORIGIN` — CORS origin header (default: `*`)
- `BUSYBASE_HOOKS` — Path to hooks file (optional). This file is dynamically `import()`ed with full process privileges at startup — it must be an operator-controlled path (config/deploy-time), never derived from end-user input. If it cannot be loaded the server exits, because the file holds access rules.
- `BUSYBASE_STUDIO_TOKEN` — When set, gates all `/studio*` routes behind a token check (`?token=` query param or `Authorization: Bearer` header). Unset by default, when `studioDenial` in server.ts only admits loopback (or a Unix socket) with a local `Host`, no proxy headers and no foreign `Origin`; the last two checks stop other websites and DNS rebinding from driving a developer's local server.
- `BUSYBASE_LOG` — `1` prints every request (path only, never the query string, which may hold tokens)
- `BUSYBASE_URL` — Used in password-reset emails
- `BUSYBASE_SMTP_HOST/PORT/USER/PASS/FROM` — SMTP config for built-in email transport
- `BUSYBASE_MAX_BODY_SIZE` — Max request body size in bytes (default: `10485760`, 10MB)
- `BUSYBASE_HOST` — Bind address (default `127.0.0.1`); `BUSYBASE_UNIX_SOCKET` — listen on a Unix socket instead
- `BUSYBASE_TRUST_PROXY` — `1` to take the client IP (for rate limits) from `X-Forwarded-For`/`X-Real-IP`; only set behind a proxy that overwrites those headers
- `BUSYBASE_MIN_PASSWORD_LENGTH` — Minimum password length (default `6`)

## Single-Process Assumptions

- Keypair nonces and password-reset tokens are persisted in the `_nonces`/`_reset_tokens` tables, so either leg of those flows can land on any instance sharing the database. The auth rate-limiter buckets (`makeRateLimiter` in `db.ts`) are still per-process `Map`s, so rate limits apply per instance, not globally. Single-instance deployment remains the supported model overall.
- `GET /rest/v1/:table` compiles filters, `order`, `limit`/`offset` and `count` into SQL (`SELECT … ORDER BY … LIMIT ? OFFSET ?` plus `COUNT(*)`), so paging and counts are exact at any table size. With no `.limit()` it returns at most 1000 rows (`DEFAULT_LIMIT` in `rest.ts`); pass `count=exact` (or `Prefer: count=exact`) to see the real total via `count` / `Content-Range`. `afterSelect` receives that page, not the whole match set. PATCH/DELETE pre-select their full match set with no cap.

## SQLite Schema

Tables are created on-demand via `CREATE TABLE IF NOT EXISTS`; new columns are added via `ALTER TABLE ADD COLUMN`. A column's declared type comes from the first non-null value written to it (`sampleRow` across a batch): `TEXT`, `INTEGER`, `REAL`, `BOOLEAN` (stored 1/0) or `JSON` (stored as JSON text). Reads decode `BOOLEAN` and `JSON` back to booleans and objects; numeric columns come back as numbers natively. Writes encode per declared type (`encodeValue`): anything written to a `TEXT`-affinity column is stringified, which keeps pre-existing all-`TEXT` tables (created before typed columns) byte-for-byte compatible. Filters bind per type (`true`/`false` → 1/0 on `BOOLEAN`, numbers on numeric columns); on `TEXT` columns range filters and ORDER BY still treat numeric-looking strings numerically (`numericKeySql`). A string written to a `JSON` column is stored JSON-encoded, so `eq` against it must match the encoded text. Auth tables (`_users`, `_sessions`, `_nonces`, `_reset_tokens`) are created at startup with fixed schemas and indexes on every lookup column (session token/refresh/uid/exp, user id, unique email and pubkey). The database runs in WAL mode with a 5s busy timeout.

No sentinel rows needed — SQLite schema is defined by CREATE TABLE, not by data inference.

## Vector Search

`.vec(embedding, limit)` runs entirely in SQL (`db.ts`: `vecSearchIn`): one query applies the other filters, computes `vector_distance_cos(vector32(vector), vector32(?))` only for rows whose `vector` is a JSON array of numbers of the query's length (the guard sits inside a `CASE`, because SQLite may evaluate select-list expressions before an equivalent `WHERE` and `vector32` throws for the whole query on one bad row), drops zero vectors (`NULL` distance), orders by `_distance`, and applies `limit`; an `order=` param re-sorts that top-k in an outer query. `vector` may be a `JSON` column (insert an array) or a legacy `TEXT` column holding JSON. `cosineDistance`/`parseVector` remain exported utilities.

## Hooks
Every data hook (`canAccess`, `before*`, `after*`) receives the caller as a trailing `ctx = { user, method, req }` (`canAccess` gets `req` in its options object); the user lookup only happens when at least one data hook is defined. `beforeDelete` restricts the DELETE to the ids it was shown, so rows inserted between the pre-select and the delete are never removed unseen. Return `{ error: string }` from any hook to abort the operation. Return a transformed value from `pipeHook` hooks (`beforeSelect`, `afterSelect`, `afterInsert`, `afterUpdate`). `pipeHook` treats `undefined`/`null` returns as pass-through and logs thrown errors instead of failing the request. `afterUpdate` transforms are persisted before the response; `afterSelect` transforms are response-only. The hooks file may use named exports, a default export, or a `hooks` export; it is loaded once at startup via `BUSYBASE_HOOKS`. The auth lifecycle hooks `onSignout` (logout), `onUserUpdate` (profile update), and `onIssueSession` (extra session fields are merged, token fields protected) are fired by `auth.ts`.

## GM Integration (optional embedding generation)

`import { embedText, embedBatch } from 'busybase/embed'` generates real embeddings (`BAAI/bge-small-en-v1.5`, 384-dim, L2-normalized) via gm's shared `bert` WASM plugin, instead of requiring callers to pre-compute vectors before calling `.vec()`/inserting into a `vector` column. There is no dedicated REST endpoint for this — it's meant to be called from a `BUSYBASE_HOOKS` file's `beforeInsert`/`beforeUpdate` hook, setting `row.vector = await embedText(row.content)` before the row is written.

This is genuinely optional and fails soft, never hard: if gm isn't installed (`~/.gm-tools/agentplug-runner[.exe]` absent), if this project's `.gm/exec-spool` hasn't been picked up by the shared daemon yet, or if the request doesn't land within `timeoutMs` (default 30s for `embedText`, 60s for `embedBatch`), both functions resolve to `null` rather than throwing or hanging the request. A hook that wants embeddings to be mandatory should check for `null` itself and return `{ error }`.

Dispatch goes through the same file-based exec-spool protocol gm's own tooling uses (`src/embed.ts`): write `.gm/exec-spool/in/bert/<task>.txt` atomically (temp file + rename), poll `.gm/exec-spool/out/bert-<task>.json`. The first call from a given project directory also spawns/registers `agentplug-runner spool` there if the binary is present but the daemon hasn't seen this project yet (mirrors `gm-mcp`'s `ensureSpoolRunnerRunning`) — expect a multi-second cold-start on that first call while the daemon picks up the registration and loads the model.

Because `bert` is one of gm's `STATELESS_SHARED_PLUGIN_NAMES`, registering gets this for free: every project registered with the same daemon shares one machine-wide, concurrency-capped embedding pool, so a burst of embed calls from busybase is naturally rate-limited against whatever else is running on the machine through gm, rather than each project contending independently.

## Embedded Mode
`import { createEmbedded } from 'busybase/embedded'` — returns a client with the same interface as the HTTP SDK but running in-process using libSQL in local file mode. Used by zellous for zero-config local deployment. The returned client also has `close()` (unsubscribes channels, stops the sweep timer, closes the DB client).

An alternate storage backend can be selected with `createEmbedded({ backend: 'plugkit', url })`; register factories with `registerBackend(name, factory)` where `factory({ url, dir })` returns a libSQL-shaped client. The `plugkit` name lazily loads `libsql-plugkit-client` (a devDependency here; its postinstall downloads `plugkit.wasm` under Bun's `trustedDependencies`). Unknown backend names throw at creation.

Sessions can be renewed with `auth.refreshSession()` (HTTP SDK and embedded): it POSTs `{ refresh_token }` to `/auth/v1/token`, which rotates both tokens and invalidates the old session row. `POST /auth/v1/logout?scope=global|others` revokes every / every other session of the user; completing a password recovery (`/auth/v1/verify`) revokes all earlier sessions and outstanding reset tokens.

## Studio

`/studio/` serves the admin GUI (`src/gui.html`, see below), gated like every `/studio*` route. The older five-panel Studio (`studio/*.js`) was retired in its favour.

### Studio Server Routes (server.ts)
- `GET /studio` — 301 redirects to `/studio/`, keeping the query string (so `?token=` survives)
- `GET /studio/` — serves the admin GUI; any other non-API `/studio/*` path is 404
- `POST /studio/api/sql` (`{ sql, write }`), `GET /studio/api/types`, `GET /studio/api/backup` — see `sql-console.ts` and `typegen.ts`; SQL writes bypass hooks and realtime
- `GET /studio/config` — returns `{ version, BUSYBASE_DIR, BUSYBASE_PORT, BUSYBASE_CORS_ORIGIN }` (no secrets)
- `GET /studio/api/tables` — returns `{ data: string[] }` of all table names via `tableNames()` from db.ts
- `GET /studio/api/users` — returns `{ data }` of all `_users` rows with `pw` and `pubkey` stripped (`clean()`); gated like every `/studio*` route
- `/studio/api/schema`, `/studio/api/tables` (POST), `/studio/api/tables/:name` (GET/DELETE), `/studio/api/tables/:name/columns` (POST), `/studio/api/users/:id` (DELETE), and the `PATCH`/`duplicate`/`truncate`/`signout`/`sample` routes beside them — the admin API in `src/studio-api.ts` (`handleStudioApi`), dispatched before the legacy routes above. Table names must be identifiers and not reserved; column types are `TEXT`/`INTEGER`/`REAL`/`BOOLEAN`/`JSON` (created through `ensureTableIn` with a typed sample row, `id TEXT` first). Deleting a user, or setting a new password for one, also deletes their `_sessions` and `_reset_tokens`.

## GUI

`src/gui.html`, served at `/`, `/gui` and `/studio/` (imported as text in server.ts, so restart the server to see edits), is the single-page admin app. It is one self-contained file with no external requests: inline CSS (shadcn neutral oklch tokens, light/dark, `compact` density) and one inline ES module containing a small keyed virtual DOM (`h`, `patch`, `patchKids`; props `key`, `ref`, `onmount`, `html`; `on*` handlers are delegated through `el.__on`), lucide icon paths, and the app. The look follows the shadcn `dashboard-01` block (v0 "Shadcn Dashboard" template): inset sidebar, KPI section cards, interactive area chart, data table.

State lives in one module-level `S` object; `render()` batches a redraw per animation frame. Routing is hash-based: `#/`, `#/users`, `#/realtime`, `#/sql`, `#/api`, `#/logs`, `#/settings`, `#/tables/<name>?tab&page&size&order&q&f=col.op.value` (the table view is kept in the URL with `history.replaceState`). Preferences persist in `localStorage` under `bb.*`; the session and keypair keep the old keys `_bb_gui_session`, `_bb_privkey`, `_bb_pubkey`.

- **Table editor** — grid state per table (`S.grids[name]`): server-side search (`or=` ilike over TEXT columns), filters (`and=`), sort, `limit`/`offset` with `count=exact`; inline edits PATCH by id with undo toasts; JSON and long text open the row sheet; bulk delete uses `Prefer: return=representation` so undo can re-insert; import posts 500-row batches; live mode reloads on realtime events. Column order, widths, hidden columns and saved views persist per table (`bb.order.*`, `bb.widths.*`, `bb.hidden.*`, `bb.views.*`; `forgetGrid` moves or clears them). `relatedTable` links `<name>_id` columns to a table by name.
- **Unsaved input** — `leaveSheet` asks before discarding row edits and `leaveDialog` offers Reopen; use them, not `closeSheet`/`closeDialog`, for Esc, overlay and close buttons. Undo toasts feed `undoStack` (`Ctrl/⌘ Z`).
- **SQL editor** — a transparent textarea over a highlighted `<pre>` with identical metrics (`SqlInput`); suggestions come from `sqlSuggest`.
- **Overview, Users, Realtime, SQL Editor, API Explorer, Request Log, Settings** pages; command palette (`Ctrl/⌘ K`); shortcuts dialog (`?`).
- Tables, users, schema and table/column creation need the studio admin API (`/studio/api/*`), so they work from localhost or with the studio token saved in Settings (sent as `?token=`). A `?token=` in the page's own URL (e.g. `/studio/?token=…`) is saved the same way and stripped from the address bar (`adoptUrlToken`). Without it the GUI still browses and edits any table opened by name.

Overlay focus: `refocus()` restores focus one frame later and skips when another overlay opened meanwhile; keyboard shortcuts are gated on state (`S.menu`, `S.dialog`, …), not on what is in the DOM, because the DOM updates a frame late.

### GitHub Pages (docs/)
- `docs/index.html` — Marketing site: hero, features grid, comparison table vs Supabase, quick start code tabs, footer. Pure HTML/CSS/JS, no build step. Deployed via GitHub Pages.
