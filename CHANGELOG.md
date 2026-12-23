# Changelog

## Unreleased

- `binaries`: the Linux and Windows downloads are published as soon as they pass their checks. The macOS one is added to the same release when its build finishes, so a shortage of macOS build machines no longer holds back the other two.
- `gui`: unsaved work is kept. Closing the row panel asks before discarding edits, and closing a half-filled form offers to reopen it. `Ctrl/⌘ Z` undoes the last edit. **`Del` on a cell now sets it to NULL; deleting the row is `Ctrl/⌘ Del`.**
- `gui`: import accepts spreadsheet headers (`First Name` becomes `first_name`), semicolon, tab and `|` separators, NDJSON and pasted text, and can create a new table from a file. It no longer turns `00123` into `123`: types are chosen per column.
- `gui`: table editor: columns fit their content and can be dragged; right-click menus filter by a value, set NULL or find similar rows; paste cells from a spreadsheet; saved views; `customer_id` links to `customers`, and a row lists the rows that refer to it; previous/next row in the row panel. Tables and columns can be renamed, and tables duplicated or emptied; columns can be indexed and deleted.
- `gui`: SQL editor: highlighting, completion of tables, aliases and columns, saved queries, examples, query plans, results as CSV, JSON or Markdown. Users can be edited, given a new password and signed out everywhere. An empty database shows how to start. The layout is tidier at laptop and phone sizes.
- `studio`: `PATCH /studio/api/tables/:name`, `POST …/duplicate`, `POST …/truncate`, `PATCH`/`DELETE …/columns/:column`, `PATCH /studio/api/users/:id`, `POST …/signout` and `POST /studio/api/sample`.
- `cli`: new `create`, `rename`, `drop`, `seed`, `users` and `completion`; `sql` without a statement opens a shell with history and Tab completion; `signup` and `signin` ask for a password you leave out. **In a terminal, results now print as a table; pass `--json` for JSON. Piped output is still JSON.**
- `rest`/`sdk`: `Accept: text/csv` and `.csv()` return rows as CSV.
- `docs`: search (`/` or `Ctrl/⌘ K`).
- `security`: without `BUSYBASE_STUDIO_TOKEN`, `/studio*` now refuses requests from another origin, requests whose `Host` is not a local name (DNS rebinding) and requests that came through a proxy. Before this, any website open in a browser on the same machine could read users and drop tables through a local server. **If you reach Studio through a reverse proxy or call it from another origin, set a token.**
- `server`: a hooks file that cannot be loaded stops the server instead of starting it without its access rules. A port already in use gives one clear line. The start-up banner shows the dashboard, data file, active hooks and who may use the admin API. `BUSYBASE_LOG=1` prints every request.
- `binaries`: the standalone executables start on machines without the repository. The native SQLite library was never embedded, so every published binary failed with `Cannot find module '@libsql/…'`; CI missed it because it tested them next to `node_modules`. They are now built with `bun run compile` and tested in an empty directory on every push.
- `cli`: rebuilt. New `init`, `status`, `open`, `tables`, `schema`, `sql`, `watch`, `import`, `export`, `backup`, `restore`, `types` and `signout`; `serve` takes `--port`, `--host`, `--dir`, `--hooks`, `--log`, `--watch` and `--open`; `query` takes comparison, contains and null filters plus `--select`, `--order`, `--limit`, `--offset` and `--count`; `--table`/`--csv` output; JSON from `@file` or stdin; `--version`, per-command help, and suggestions for mistyped commands. `signin` is remembered between commands (`busybase user` could never work before), so later commands run as that user until `signout`.
- `gui`: SQL editor (`g q`): read-only until writes are allowed, runs the selection or everything, CSV, history. Settings and the command palette can copy TypeScript types and download a backup.
- `studio`: `POST /studio/api/sql`, `GET /studio/api/types`, `GET /studio/api/backup`; `/studio/config` includes the version.
- `types`: `createClient<Database>()` and `createEmbedded<Database>()` type table names, columns and rows from the generated file.
- `dev`: `bun run dev`, `bun run check` and CONTRIBUTING.md; `bun run test:all` runs suites in parallel, takes suite names, prints only failures and reports leftover servers.
- `studio`: `/studio/` now serves the admin GUI, and the older five-panel Studio (`studio/*.js`) is removed: one admin UI instead of two that drifted apart. The GUI adopts a `?token=` from its own URL (saved in the browser, then stripped from the address bar), so `/studio/?token=…` signs a remote browser in to the studio API in one step. The `/studio/config` and `/studio/api/*` routes are unchanged.
- `gui`: the admin GUI at `/` and `/gui` is rebuilt as a self-contained page modelled on the shadcn dashboard: inset sidebar with live table list and row counts, overview KPI cards, a sign-ups area chart (3 months / 30 days / 7 days), live activity and connection snippets. It no longer loads anything from a CDN, so it works offline. The table editor has server-side search, a filter builder (11 operators), multi-column sort, resizable and hideable columns (remembered per table), pagination with exact counts, spreadsheet keyboard navigation and type-to-edit, typed inline editing with undo, a row sheet for JSON and long text, NULL handling, bulk select and delete with undo, duplicate, CSV/JSON import (drag and drop, insert or upsert) and export (page, selection or all rows), live updates over realtime, and deep links that keep the view in the URL. Also: a command palette (`Ctrl/⌘ K`), keyboard shortcuts (`?`), users page with search and delete, realtime inspector with diffs, API explorer with history and cURL/fetch export, a redacted request log, light/dark/system themes, compact density and a mobile layout.
- `studio`: admin API used by the GUI: `GET /studio/api/schema` (tables, row counts, typed columns), `POST /studio/api/tables` (create a table with typed columns), `GET`/`DELETE /studio/api/tables/:name`, `POST /studio/api/tables/:name/columns`, `DELETE /studio/api/users/:id` (also revokes the user's sessions and reset tokens). Gated like every `/studio*` route.
- `rest`: quoted values inside `and=(…)`/`or=(…)` are unquoted before comparison (`title.eq."Hello, world"` used to match nothing), and `\"`/`\\` escapes work inside quotes.
- `compat`: the official `@supabase/supabase-js` client works against BusyBase. Requests from Supabase clients get PostgREST responses (raw rows, `{code,message,details,hint}` errors, `vnd.pgrst.object+json` for `.single()`, 201/204 minimal returns), GoTrue responses (raw session/user, GoTrue error codes) and Phoenix-channel realtime (`vsn` 1.0.0/2.0.0, heartbeats, per-binding server-side `filter`). BusyBase's own SDK is unaffected.
- `db`: typed columns. New columns are typed from their first non-null value (`TEXT`, `INTEGER`, `REAL`, `BOOLEAN`, `JSON`) and values read back with that type, so `done: false` no longer comes back as the truthy string `"false"` and arrays/objects come back parsed. Existing all-`TEXT` tables are unchanged. **Behaviour change for new tables:** code that `JSON.parse`d array/object columns or compared numbers as strings should read the values directly.
- `rest`: filtering, ordering, `limit`/`offset` and `count` run in SQL instead of loading up to 50,000 rows into JS; counts and pages are exact at any size. `limit=10` on a 20k-row table went from ~37 ms to <1 ms; batch inserts are ~3× faster; single inserts ~2× faster.
- `rest`: writes return the stored rows (`RETURNING *`); multi-row writes are atomic through `batch`; `?select=` projects write responses; `select` supports `alias:column`; PostgREST-style filters (`?col=op.value`, `not.`, `in.()`, `and=()`, nested `and()` inside `or`) and `*` LIKE wildcards are accepted; `order` takes `.nullsfirst`/`.nullslast` and multiple columns; `Range: items=N-` open ranges; an explicit `id: null` gets a generated id; `Content-Range` uses the PostgREST `*/total` form.
- `rest`: with a `beforeDelete` hook, only the rows the hook saw are deleted; `afterDelete` and realtime get the rows actually deleted.
- `hooks`: every data hook receives `ctx = { user, method, req }`, enabling row-level rules (e.g. `beforeSelect` adding `eq.owner=<user id>`).
- `vector`: `.vec()` ranks entirely in SQL and skips zero, malformed and wrong-length vectors; vectors can be inserted as arrays.
- `sdk`/`embedded`: one shared query builder. `insert()/upsert()/update()/delete()` chain `.select()`, `.single()`, `.maybeSingle()`; added `match()`, `filter()`, chained `order()` with `nullsFirst`, `select(cols, { count, head })`, `throwOnError()`, `abortSignal()`, `removeChannel()`, `getChannels()`, `signOut({ scope })`, `verifyOtp()` for recovery, `getUser(jwt)`. Fixed `.in()` values containing `&`, `#`, `+` or `%` breaking the URL. Embedded rejects duplicate filters like the HTTP server.
- `sdk`: sessions refresh automatically within 24h of expiry; `BB(url, key, { auth: { persistSession, autoRefreshToken, storage }, global: { headers, fetch } })`.
- `realtime`: payloads include `schema`, `commit_timestamp` and `errors`; channels accept a `filter` (`id=eq.1`, `n=gt.5`, `id=in.(a,b)`).
- `auth`: emails are validated, trimmed and lower-cased; minimum password length (`BUSYBASE_MIN_PASSWORD_LENGTH`, default 6); non-object bodies and metadata are rejected with 400 instead of 500; `POST /auth/v1/logout?scope=global|others`; recovery revokes earlier sessions and is single-use under races; concurrent first keypair sign-ins resolve to one user (unique pubkey index); password grant with an empty email always fails; `is_anonymous` on users; `PUT /auth/v1/user` and `/auth/v1/token?grant_type=…` accepted.
- `db`: indexes on every auth lookup column (session lookups were full scans), WAL journal mode, 5s busy timeout; importing the module no longer creates `./busybase_data` (embedded users got a stray directory).
- `server`: `BUSYBASE_TRUST_PROXY` keys rate limits on `X-Forwarded-For`; CORS allows the headers Supabase clients send and exposes `Content-Range`; preflights are cacheable.
- `studio`/`gui`: JSON cells render as JSON and edits keep numbers/booleans/JSON typed; the GUI no longer double-saves a cell on Enter+blur.
- `types`: real TypeScript declarations (`QueryBuilder`, `AuthClient`, `RealtimeChannel`, `User`, `Session`, `HookContext`, …) replace `any`; `bun run typecheck` verifies the implementation against them and compiles a strict consumer against the published `.d.ts`.

- `rest`: atomic upsert via `on_conflict` with `Prefer: resolution=merge-duplicates`/`ignore-duplicates`; multi-row updates run in one transaction.
- `sdk`/`embedded`: `upsert(data, { onConflict, ignoreDuplicates })` (default conflict target `id`) replaces the racy read-then-write loop and no longer duplicates rows on non-id conflict keys.
- `studio`: when no `BUSYBASE_STUDIO_TOKEN` is set, Studio is reachable from loopback (or a Unix socket) only; remote requests are rejected.
- `realtime`: a subscribe that resolves after its socket closed is dropped; `sdk` reconnects with exponential backoff instead of a fixed 1s retry.
- `tests`: cover Studio token gating, auth rate limiting, upsert merge/ignore and `afterUpdate` persistence.
- `security`: internal auth tables (`_users`, `_sessions`, `_nonces`, `_reset_tokens`) and `sqlite_*` names are reserved case-insensitively, closing REST/embedded/realtime access that allowed injecting a password-reset token (account takeover) or an admin user.
- `auth`: password-reset tokens are stored as SHA-256 hashes at rest; `app_metadata` is no longer settable through the user-facing update; keypair nonces are single-use; signup is race-safe via a partial unique email index; `PUT /auth/v1/user` updates the user; `onSignin` can reject a sign-in.
- `rest`/`db`: duplicate-id inserts return 409, invalid JSON returns 400, `is.true`/`is.false` match stored booleans, unknown filter columns return 400 instead of 500, multi-column `order` with Postgres null ordering runs before column projection, `HEAD` and the `Range` header are supported, `DELETE` honours `return=representation`, and `apikey`, `or=(...)`, `in.(...)` and quoted `in` values are accepted.
- `sdk`/`embedded`: `single()`/`maybeSingle()` error when more than one row matches; `.in()` values containing commas are matched exactly.
- `server`: malformed REST paths and rejected REST promises return JSON errors instead of Bun's HTML error page.
- `build`: Studio, GUI and docs are embedded in the standalone binaries, which now serve them; CI gained a pull-request workflow, a build check, and a binary smoke test of `/healthz` and `/studio/`.
- `docs`: corrected hook signatures, LIKE semantics, license, password hashing, session storage and Studio routes.
- `db`: quoted all generated identifiers, so reserved-word table and column names (`order`, `select`, `group`, …) work across CRUD and filters.
- `auth`: keypair nonces and password-reset tokens are now DB-backed (`_nonces`/`_reset_tokens` tables); added refresh-token rotation via `auth.refreshSession()` in the SDK and embedded clients.
- `rest`/`db`: the filter pipeline is parameterized (`toFilterArgs`); user values are bound as arguments, never interpolated into SQL strings.
- `realtime`: subscriptions carrying a token are revalidated against current session state on every subscribe.
- `sdk`: realtime channels reconnect automatically after unexpected drops; `updateUser` now refreshes the stored session user before emitting `USER_UPDATED`.
- `cli`: commands exit non-zero when the server returns an error.
- `gui`: the Logs tab redacts access/refresh tokens; a failed keypair restore no longer overwrites saved keys.
- `studio`: table/user load failures surface as messages instead of silent empty panels; the realtime panel can subscribe to tables created after connecting.
- Tooling: `bun run typecheck` runs `tsc` over `src` and `tests`; published type declarations (`src/*.d.ts`) cover all export subpaths; CI runs the full test suites plus typecheck before building.

## v1.0.5

- CI: made auto-declaudeify report-only so it stops destroying release commits.

## v1.0.4

- `embedded`: added a real `close()` method to the embedded client — releases the underlying libSQL client so a second `createEmbedded()` call against the same database file doesn't silently open a second native handle onto an already-open file. Documented a Windows-specific native-binding limitation: `close()` does not synchronously release the OS-level file lock while the owning process keeps running.

## v1.0.3

- `embedded`: serialized `ensureCols` per table via a promise-chain lock, closing a concurrent-insert race where multiple callers could all observe "column missing" before any committed the `ALTER TABLE ADD COLUMN`, causing "duplicate column name" errors for every caller after the first.

## v1.0.2

- CI: fixed the publish workflow to build via the package's own build script — a stale `--external` flag had been bundling libSQL with a Bun-only `require` shim, breaking Node.js consumers of the published package.

## v1.0.1

- Query filters: added numeric-aware comparisons — a filter literal like `created_at >= '0'` now matches numeric-affinity columns as well as text columns, instead of matching zero rows against a column storing native INTEGER/REAL values.
- `embedded`: `ensureCols` now also runs on the UPDATE path, not just INSERT — previously the first update carrying a field the table had never seen threw `no such column`.
- Identifier quoting: table and column names are quoted in generated DDL/DML, so a name that collides with a SQL reserved word (e.g. a table called `case`) no longer causes a syntax error.
- `embedded`: added a pluggable backend selector via `registerBackend(name, factory)` and `EmbeddedConfig.backend`/`EmbeddedConfig.url` — any object implementing `@libsql/client`'s `Client` interface can back an embedded instance, not just local-file libSQL.

## v1.0.0

- Initial release: Supabase-compatible REST/WebSocket database server backed by libSQL, Ed25519 keypair auth, pluggable hooks, realtime subscriptions, embedded mode, Studio UI.
