# BusyBase — agent notes

Facts that code structure alone does not show. CLAUDE.md is the technical reference; this file only records rationale and constraints not stated there.

## Code policy

- Comments are forbidden in source. Write self-explanatory code; rationale that cannot be expressed in code goes here instead. Generated bundles under src/*.js are build artifacts and exempt. They are listed in `.gitignore` but tracked anyway, because `package.json` points `main`/`exports`/`bin` at them and git-installed consumers resolve them directly: run `bun run build` before committing a source change so they never go stale.

## Invariants and semantics

- Embedded hooks are process-global: every `createEmbedded()` call clears the hooks singleton and applies its own hooks (last client wins). `Object.assign` without clearing leaks hooks between clients.
- `afterUpdate` pipe transforms are persisted (written per-row by id) before the response and broadcast; `afterSelect` transforms are response-only. `afterInsert` transforms are persisted (they run before the insert).
- `toFilterArgs` builds parameterized SQL (`?` placeholders plus bound args); REST handlers never interpolate user values into SQL strings. The legacy string-rendering `toFilter` remains only as a compatibility wrapper. An unsupported query parameter, invalid column, invalid operator, or null byte in a filter rejects the request with 400. Silently dropping a filter would return unfiltered rows.
- Realtime subscriptions carrying a token are revalidated against current session state on every subscribe; a revoked or expired token silently denies that subscription.
- Batch POST inserts are atomic when the client supports transactions, and every row is validated before any write.
- Tables with an `id` column get a best-effort unique index (`uq_<table>_id`) when the table is ensured; pre-existing duplicate ids leave the index absent rather than failing the write.
- Auth rate limits (per IP): `token` counts failures only (10/min), so legitimate successful sign-ins never lock a user out; `signup`/`keypair`/`recover` attempts are capped at 30/min. Embedded mode passes a null IP and is not rate limited (in-process callers are trusted).
- The HTTP SDK persists the session (`_bb_session`) and sends it as `?token=` when opening a realtime channel.
- Built-in SMTP never sends credentials over plaintext: implicit TLS on port 465, STARTTLS on 587, otherwise it refuses. Header values have CR/LF stripped and DATA bodies are dot-stuffed.

- Column types are inferred once, from the first non-null value, and never migrated. Values written to a `TEXT`-affinity column are always stringified (`encodeValue`), which is what keeps tables created before typed columns returning exactly the strings they always returned. Do not "fix" this by binding native numbers into TEXT columns: booleans would become `1`/`0` text and break existing `eq.flag=true` filters.
- Writes return what SQLite stored (`INSERT/UPDATE/DELETE … RETURNING *`, decoded by column type), never the request body, so responses, realtime payloads and later reads agree. Multi-statement writes go through `client.batch(…, "write")`, not `client.transaction()`: the local libSQL client hands its connection to a transaction and lazily opens a new one afterwards, so every `transaction()` costs a fresh connection.
- `GET` never loads more than the requested page: filters, order, limit/offset and `COUNT(*)` are SQL. The JS-side numeric-aware sort was replaced by `orderSql`, which reproduces it for `TEXT`/`JSON` columns (numbers first, numerically; then text; nulls last ascending / first descending, overridable with `.nullsfirst`/`.nullslast`).
- Supabase-client compatibility is response-shape only (`compat.ts`): the request grammar (PostgREST `col=op.value`, `Prefer`, `on_conflict`, `/auth/v1/token?grant_type=`) is accepted for every caller, and the adapters only rewrite bodies/status codes when a request identifies as a Supabase client. BusyBase's own SDK and the GUI never send those headers and keep the `{data, error}` envelope.
- Phoenix realtime replies must echo each `postgres_changes` binding's `event`/`schema`/`table`/`filter` exactly as the client sent them, in order, with a server-assigned `id`; realtime-js unsubscribes with "mismatch between server and client bindings" otherwise.
- Importing `db.ts` must not touch the filesystem: the default client is created by `getDb()` on first use. Embedded mode only ever opens the directory it was given.
- Internal auth tables are reserved: `validId` rejects `_users`, `_sessions`, `_nonces`, `_reset_tokens` (case-insensitively) and any `sqlite_` name, so no REST, embedded or realtime request can reach them. Password-reset tokens are stored hashed, like session tokens; the plaintext only leaves through the email or `onPasswordReset` hook.
- Standalone binaries must be built with `scripts/compile.ts`, not plain `bun build --compile`: `libsql` picks its native package with a computed `require`, which Bun cannot see, so the script rewrites it to a static one. Test a binary only outside the checkout (`scripts/smoke-standalone.sh`); inside it, `node_modules` hides a missing library.
- Standalone binaries serve the GUI and docs through `with { type: "text" }` imports in `server.ts`; a new served page must be imported that way or the binary will 404 it.

## Tests

- Derive the repo root from `import.meta.url`; never hardcode absolute paths (they break on every other machine).
- `bun run test:all [name ...]` runs suites in parallel, so every suite needs its own literal ports in 54500-54999 (never `PORT + 1`) and its own data directory. A suite that crashes mid-run can orphan its server; the runner looks for those literal ports and refuses to start while one still answers.
- `bun run typecheck` (`tsc --noEmit` over `src` + `tests`, non-strict) must pass. The published declarations in `src/*.d.ts` are hand-maintained mirrors of the `.ts` exports — update them in the same change whenever an exported surface changes.
- `tests/supabase-js.ts` drives a real server with the official `@supabase/supabase-js` (devDependency) — the regression test for `compat.ts` and the Phoenix adapter.
- `tests/plugkit-backend.ts` is excluded from `test:all`: its WASM binary is downloaded from GitHub Releases by the plugkit client's postinstall (`trustedDependencies` allows it under Bun). `tests/backend-registry.ts` covers the backend-registry plumbing deterministically without network.
