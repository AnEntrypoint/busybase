# BusyBase — agent notes

Facts that code structure alone does not show. CLAUDE.md is the technical reference; this file only records rationale and constraints not stated there.

## Code policy

- Comments are forbidden in source. Write self-explanatory code; rationale that cannot be expressed in code goes here instead. Generated bundles under src/*.js are build artifacts (gitignored) and exempt.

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

- Internal auth tables are reserved: `validId` rejects `_users`, `_sessions`, `_nonces`, `_reset_tokens` (case-insensitively) and any `sqlite_` name, so no REST, embedded or realtime request can reach them. Password-reset tokens are stored hashed, like session tokens; the plaintext only leaves through the email or `onPasswordReset` hook.
- Standalone binaries serve Studio, GUI and docs through `with { type: "text" }` imports in `server.ts`; a new Studio file must be added to the `studioFiles` map or the binary will 404 it.

## Studio

- A panel's `render(container)` may return a cleanup function; `studio/index.html` calls it before switching panels. The realtime panel depends on this to disconnect its WebSocket.

## Tests

- Derive the repo root from `import.meta.url`; never hardcode absolute paths (they break on every other machine).
- Suites spawn servers on fixed, distinct ports and must run sequentially (`bun run test:all`). A suite that crashes mid-run can orphan its server on its fixed port, and later runs then talk to the orphan (stale code and data); kill the listener on that port before re-running.
- `bun run typecheck` (`tsc --noEmit` over `src` + `tests`, non-strict) must pass. The published declarations in `src/*.d.ts` are hand-maintained mirrors of the `.ts` exports — update them in the same change whenever an exported surface changes.
- `tests/plugkit-backend.ts` is excluded from `test:all`: its WASM binary is downloaded from GitHub Releases by the plugkit client's postinstall (`trustedDependencies` allows it under Bun). `tests/backend-registry.ts` covers the backend-registry plumbing deterministically without network.
