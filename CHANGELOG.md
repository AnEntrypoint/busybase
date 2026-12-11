# Changelog

## Unreleased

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
