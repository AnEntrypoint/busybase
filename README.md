# BusyBase

[![License: ISC](https://img.shields.io/badge/License-ISC-7c6af7.svg)](LICENSE)
[![Built with Bun](https://img.shields.io/badge/Built%20with-Bun-f9f1e1.svg?logo=bun)](https://bun.sh)
[![libSQL](https://img.shields.io/badge/Storage-libSQL-38bdf8.svg)](https://github.com/tursodatabase/libsql)
[![Supabase Compatible](https://img.shields.io/badge/API-Supabase%20JS%20v2-3ecf8e.svg)](https://supabase.com/docs/reference/javascript)
[![Releases](https://img.shields.io/github/v/release/AnEntrypoint/busybase?color=a78bfa)](https://github.com/AnEntrypoint/busybase/releases)

**A minimal, drop-in Supabase alternative — self-hosted, no Docker, no Postgres, no config files.**

Built on [Bun](https://bun.sh) + [libSQL](https://github.com/tursodatabase/libsql) (SQLite). Single process. File-based storage. Native **vector search**. **Ed25519 keypair auth** (anonymous-first). Supabase JS v2 compatible API. Ships as a single binary.

**[Documentation](https://anentrypoint.github.io/busybase/docs.html)** · **[Website](https://anentrypoint.github.io/busybase/)** · **[Releases](https://github.com/AnEntrypoint/busybase/releases)**

---

## Feature Table

| Feature | BusyBase | Supabase (self-hosted) | PocketBase |
|---|:---:|:---:|:---:|
| Works with the official `@supabase/supabase-js` | ✅ (REST, auth, realtime) | ✅ | ❌ |
| Supabase JS v2-style SDK built in | ✅ | ✅ | ❌ |
| Single binary deploy | ✅ | ❌ | ✅ |
| No Docker required | ✅ | ❌ | ✅ |
| Vector search | Yes (native libSQL) | Partial (pgvector) | No |
| Ed25519 keypair auth | ✅ | ❌ | ❌ |
| Anonymous-first auth | ✅ | ⚠️ anon key | ❌ |
| File-based storage | ✅ | ❌ | ✅ |
| Pluggable hooks (18 hooks) | ✅ | ⚠️ Edge Functions | ⚠️ JS hooks |
| Zero config startup | ✅ | ❌ | ✅ |
| Built-in SMTP email | ✅ | ⚠️ external | ✅ |
| Realtime subscriptions | ✅ | ✅ | ✅ |

---

## Quick Start

```sh
# Start server (default: http://localhost:54321)
bunx busybase serve

# Or download a standalone binary — no Bun required
curl -L https://github.com/AnEntrypoint/busybase/releases/latest/download/busybase-linux-x64 -o busybase
chmod +x busybase && ./busybase serve
```

```ts
import BB from "busybase";

const db = BB("http://localhost:54321", "local");

// Anonymous-first auth — no email/password needed!
const { data: { user, session } } = await db.auth.keypair.signIn();

// Insert (auto-creates table)
await db.from("todos").insert({ title: "Buy milk", done: false });

// Query
const { data } = await db.from("todos").select("*").eq("done", false);

// Vector search
await db.from("docs").insert({ text: "Bun is fast", vector: [0.9, 0.1, 0.0] });
const { data: results } = await db.from("docs").select("*").vec([0.85, 0.1, 0.0], 5);
```

```sh
# Run the full SDK test suite against your live server
bunx busybase test
```

### Using the official Supabase client

BusyBase speaks the PostgREST, GoTrue and Realtime (Phoenix channels) wire formats whenever a request comes from a Supabase client library, so existing apps can point `@supabase/supabase-js` at it unchanged:

```ts
import { createClient } from "@supabase/supabase-js";

const supabase = createClient("http://localhost:54321", "any-anon-key");
await supabase.auth.signInWithPassword({ email, password });
const { data } = await supabase.from("todos").select("id,title").eq("done", false).order("created_at", { ascending: false });
supabase.channel("todos").on("postgres_changes", { event: "*", schema: "public", table: "todos" }, console.log).subscribe();
```

Supported: filters, ordering, paging, `count`, `head`, `single`/`maybeSingle`, insert/upsert/update/delete with `.select()`, email/password auth with refresh and sign-out scopes, and `postgres_changes` subscriptions with `filter`. Not supported: embedded resources (`select("*, other(*)")`), RPC, Storage, Edge Functions, broadcast/presence channels, OAuth/OTP providers.

---

## Installation

```sh
# Run without installing
bunx busybase serve

# Install globally
bun install -g busybase

# SDK only
bun add busybase
npm install busybase
```

---

## Auth

BusyBase supports two auth flows — both return the standard `{ data, error }` shape.

### Keypair Auth (Ed25519 — anonymous-first, zero deps)

```ts
// Sign in instantly — no email, no password, no form
const { data } = await db.auth.keypair.signIn();
// data.user.id — persistent UUID, same every time
// data.session.access_token

// Backup your keypair (save these!)
const { privkey, pubkey } = db.auth.keypair.export();

// Restore on any device
await db.auth.keypair.restore(privkey, pubkey);
// Same user.id ✓

// Add email/password to a keypair account later
await db.auth.updateUser({ email: "user@example.com", password: "secret" });
```

Keypair users carry `is_anonymous: true` until they add an email.

### Email / Password

```ts
await db.auth.signUp({ email, password, options: { data: { name: "Alice" } } });
const { data: { user, session } } = await db.auth.signInWithPassword({ email, password });
await db.auth.updateUser({ password: "newpassword", data: { plan: "pro" } });
await db.auth.signOut();                     // this session only
await db.auth.signOut({ scope: "global" });  // every session of this user ("others" keeps the current one)

// Password recovery: the token arrives by email (or via the onPasswordReset hook)
await db.auth.resetPasswordForEmail(email);
await db.auth.verifyOtp({ type: "recovery", token, password: "new-password" }); // signs in, revokes older sessions
```

Emails are trimmed, lower-cased and validated; passwords must be at least 6 characters (`BUSYBASE_MIN_PASSWORD_LENGTH`). Sessions last 7 days; the SDK refreshes a session automatically when less than a day remains (`BB(url, key, { auth: { autoRefreshToken: false } })` turns that off, `persistSession: false` keeps it in memory only).

---

## Database (CRUD)

Tables are created automatically on first insert. No schema definition required.

### Column types

A new column takes its type from the first non-null value written to it, and values come back with that type:

| First value | Column type | Reads back as |
|---|---|---|
| `"text"` | `TEXT` | string |
| `42` | `INTEGER` | number |
| `4.2` | `REAL` | number |
| `true` / `false` | `BOOLEAN` | boolean |
| `[...]` / `{...}` | `JSON` | array / object |

Filters follow the column type (`.eq("done", false)`, `.gt("n", 5)` compare as booleans and numbers). Tables created before typed columns keep their `TEXT` columns and string values; on those, range filters and ordering still treat numeric-looking strings as numbers.

```ts
// Insert (returns the stored rows; .select() projects them, .single() unwraps one)
const { data } = await db.from("todos").insert({ title: "Buy milk" });
const { data: row } = await db.from("todos").insert({ title: "A" }).select("id").single();
await db.from("todos").insert([{ title: "A" }, { title: "B" }]); // batch, atomic

// Upsert (conflict target defaults to id)
await db.from("todos").upsert({ id: "abc", title: "Renamed" });
await db.from("todos").upsert(rows, { onConflict: "slug", ignoreDuplicates: true });

// Select
await db.from("todos").select("*");
await db.from("todos").select("id,title"); // specific columns

// Filters
await db.from("todos").select("*")
  .eq("done", false)
  .like("title", "Buy")
  .order("title", { ascending: true })
  .limit(20)
  .offset(0);

// Update
await db.from("todos").update({ done: true }).eq("id", "abc");

// Delete (add .select() to get the deleted rows back)
const { data: removed } = await db.from("todos").delete().eq("done", true).select();

// Count only
const { count } = await db.from("todos").select("*", { count: "exact", head: true });
```

### Filter operators

| Method | SQL |
|---|---|
| `.eq(col, val)` | `col = val` |
| `.neq(col, val)` | `col != val` |
| `.gt(col, val)` | `col > val` |
| `.gte(col, val)` | `col >= val` |
| `.lt(col, val)` | `col < val` |
| `.lte(col, val)` | `col <= val` |
| `.like(col, val)` | `col LIKE val` (val may use `%` wildcards) |
| `.ilike(col, val)` | case-insensitive `col LIKE val` |
| `.is(col, null)` | `col IS NULL` |
| `.in(col, [a,b,c])` | `col IN (a, b, c)` |
| `.not(col, "eq", val)` | `NOT col = val` |
| `.or("a.eq.1,b.eq.2")` | `a=1 OR b=2` |
| `.or("a.eq.1,and(b.gt.2,c.lt.5)")` | `a=1 OR (b>2 AND c<5)` |
| `.match({ a: 1, b: 2 })` | `a=1 AND b=2` |
| `.filter(col, "gte", val)` | any operator by name |

`like`/`ilike` patterns accept `*` as well as `%`.

### Modifiers

| Method | Description |
|---|---|
| `.select("id,label:title")` | Pick and rename columns |
| `.order(col, { ascending, nullsFirst })` | Sort; chain calls for multi-column sorts |
| `.limit(n)` | Max rows (default: 1000) |
| `.offset(n)` | Skip N rows |
| `.range(from, to)` | Rows from–to inclusive |
| `.count("exact")` | Add `count` + `Content-Range` header |
| `.single()` | Return object (error if 0 rows) |
| `.maybeSingle()` | Return object or null (no error) |
| `.csv()` | Return the rows as a CSV string (over HTTP: `Accept: text/csv`) |
| `.vec(embedding, limit)` | Vector similarity search |
| `.throwOnError()` | Reject instead of resolving `{ error }` |
| `.abortSignal(signal)` | Cancel the HTTP request |

Filtering, ordering, paging and counting all run in SQL, so `count` is exact for any table size and a page costs the same however large the table is.

---

## Vector Search

```ts
// Insert with vectors
await db.from("articles").insert([
  { title: "Cats article", vector: [0.9, 0.1, 0.0, 0.0] },
  { title: "Dogs article", vector: [0.1, 0.9, 0.0, 0.0] },
]);

// Search by similarity (returns _distance field)
const { data } = await db.from("articles").select("*").vec([0.85, 0.15, 0.0, 0.0], 5);
// data[0].title === "Cats article"
// data[0]._distance === 0.02...

// Combine with filters
await db.from("articles").select("*").vec([...], 10).eq("category", "pets");
```

Works with any embedding model — OpenAI, Ollama, Cohere, local models, etc. Ranking runs in libSQL (`vector_distance_cos`); rows whose `vector` is missing, malformed, all zeros or of a different length are skipped.

---

## Realtime

Subscribe to table changes via WebSocket — `INSERT`, `UPDATE`, and `DELETE` events are broadcast to all active subscribers.

### WebSocket endpoint

```
ws://localhost:54321/realtime/v1/websocket
```

Subscribe to a table by sending a JSON message after connecting:

```json
{ "type": "subscribe", "table": "todos" }
```

Unsubscribe:

```json
{ "type": "unsubscribe", "table": "todos" }
```

### Event shape

```json
{
  "event": "INSERT",
  "eventType": "INSERT",
  "schema": "public",
  "table": "todos",
  "commit_timestamp": "2026-01-01T00:00:00.000Z",
  "new": { "id": "abc", "title": "Buy milk" },
  "old": null,
  "errors": null
}
```

`eventType` is one of `INSERT`, `UPDATE`, or `DELETE`. For `UPDATE`, both `new` and `old` are populated. For `DELETE`, `new` is `null`.

### SDK — `channel()` (Supabase-compatible)

```ts
const db = BB("http://localhost:54321", "local");

const ch = db.channel("todos-changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "todos" }, (payload) => {
    console.log(payload.eventType, payload.new, payload.old);
  })
  .subscribe((status) => console.log("status:", status));

// Later:
await db.removeChannel(ch);

// Tear down all channels:
await db.removeAllChannels();
```

Only deliver matching rows with a `filter` (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`):

```ts
db.channel("one-todo")
  .on("postgres_changes", { event: "UPDATE", schema: "public", table: "todos", filter: "id=eq.abc" }, console.log)
  .subscribe();
```

Filter by event type:

```ts
db.channel("inserts-only")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "todos" }, (payload) => {
    console.log("New row:", payload.new);
  })
  .subscribe();
```

---

## Hooks

Point `BUSYBASE_HOOKS` to a TypeScript file:

```sh
BUSYBASE_HOOKS=./hooks.ts bunx busybase serve
```

All 18 hooks are optional. A fire hook that returns `{ error: "message" }` (or `false`) aborts the operation; pipe hooks ignore returned errors and keep the original value.

Every data hook receives a trailing `ctx` argument, `{ user, method, req }`, where `user` is the signed-in caller (or `null`). That makes row-level rules a few lines:

```ts
export const beforeSelect = (params, table, ctx) =>
  table === "notes" ? { ...params, "eq.owner": ctx.user?.id ?? "" } : params;

export const beforeInsert = (table, rows, ctx) => {
  if (table === "notes") rows.forEach(r => r.owner = ctx.user?.id);
};
```

`beforeSelect` runs before the SQL query, so filters it adds are applied by the database and counted correctly; `afterSelect` sees the rows of the requested page.

```ts
// hooks.ts
export const canAccess = ({ user, table, method }) => {
  if (!user && method !== "GET") return { error: "Login required" };
};

export const beforeInsert = (table, rows) => {
  if (table === "comments") rows.forEach(r => r.created_at = new Date().toISOString());
};

export const onSignup = async (user) => {
  await sendWelcomeEmail(user.email);
};

export const sendEmail = async ({ to, subject, html }) => {
  // Override built-in SMTP — use Resend, SendGrid, etc.
  await resend.emails.send({ from: "noreply@myapp.com", to, subject, html });
};
```

### All available hooks

| Hook | Category | Description |
|---|---|---|
| `onSignup(user)` | Auth | New user created |
| `onSignin(user)` | Auth | User signed in |
| `onSignout(user)` | Auth | User signed out |
| `onEmailChange(user, newEmail)` | Auth | Email update requested |
| `onPasswordReset(email, token)` | Auth | Password reset requested |
| `onUserUpdate(user, changes)` | Auth | User metadata updated |
| `onRequest(req)` | Middleware | Every HTTP request (return Response to short-circuit) |
| `canAccess({ user, table, method })` | Access | Row-level access control |
| `beforeInsert(table, rows, ctx)` | Data | Before rows inserted |
| `afterInsert(rows, table, ctx)` | Data | Transforms rows before they are written (pipe) |
| `beforeUpdate(table, rows, changes, ctx)` | Data | Before rows updated |
| `afterUpdate(rows, table, ctx)` | Data | Transforms rows before they are written (pipe) |
| `beforeDelete(table, rows, ctx)` | Data | Before rows deleted (only the rows it saw are deleted) |
| `afterDelete(table, rows, ctx)` | Data | After rows deleted |
| `beforeSelect(params, table, ctx)` | Data | Rewrites query params before SQL runs (pipe) |
| `afterSelect(rows, table, ctx)` | Data | Transforms the returned page (pipe) |
| `sendEmail({ to, subject, html })` | Email | Override all email sending |
| `onIssueSession(user)` | Session | Customize session payload |

---

## REST API

| Method | Path | Description |
|---|---|---|
| `GET` | `/rest/v1/:table` | Query rows |
| `POST` | `/rest/v1/:table` | Insert rows |
| `PATCH` | `/rest/v1/:table?eq.col=val` | Update rows |
| `DELETE` | `/rest/v1/:table?eq.col=val` | Delete rows |
| `GET` | `/auth/v1/keypair` | Get nonce (step 1 of keypair auth) |
| `POST` | `/auth/v1/keypair` | Verify signature (step 2) |
| `POST` | `/auth/v1/signup` | Register email/password user |
| `POST` | `/auth/v1/token` | Sign in with email/password |
| `GET` | `/auth/v1/user` | Get current user |
| `PUT`/`PATCH` | `/auth/v1/user` | Update user (`/auth/v1/update` also accepted) |
| `POST` | `/auth/v1/logout?scope=local\|global\|others` | Sign out |
| `POST` | `/auth/v1/recover` | Request password reset |
| `POST` | `/auth/v1/verify` | Confirm reset token + new password |

Filters can be written BusyBase-style (`?eq.title=Buy%20milk`) or PostgREST-style (`?title=eq.Buy%20milk`, `?id=in.(1,2)`, `?n=not.is.null`, `?or=(a.eq.1,b.eq.2)`). Supports `Prefer: return=minimal|representation`, `Prefer: count=exact` with `Content-Range`, `Prefer: resolution=merge-duplicates|ignore-duplicates` with `?on_conflict=`, `Range: items=0-24`, `HEAD`, and CORS on all routes (including the headers Supabase clients send).

---

## Admin Dashboard

Open `http://localhost:54321/` once the server runs (it is also served at `/gui` and, behind the studio token, at `/studio/`; `/studio/?token=…` saves the token in the browser). The dashboard is a single self-contained page (no CDN, works offline) with:

- **Overview** — table and user counts, a sign-ups chart, row counts per table, a live change feed and copy-ready client snippets. An empty database offers to create a table, import a file or load sample data.
- **Table editor** — search, a filter builder, multi-column sort, columns you can move, fit and hide, saved views, exact pagination, spreadsheet keyboard navigation (arrows, `Enter` to edit, type to start editing, `Space` to select, paste cells from a spreadsheet), typed inline edits with undo (`Ctrl/⌘ Z`), right-click menus, links to related rows (`customer_id` opens `customers`), similar rows by vector, a row panel for JSON and long text, bulk delete with undo, CSV/JSON/NDJSON import (drag a file onto the table, paste text, or import as a new table; insert or upsert by id) and export, live updates, and an **API** tab that turns the current view into SDK, supabase-js or cURL code. The view (filters, sort, page) lives in the URL, so it can be bookmarked and shared.
- **Columns** and tables can be renamed, indexed, duplicated, emptied and deleted.
- **SQL Editor** — read-only until you allow writes; highlighting, completion of tables and columns, saved queries, query plans, run a selection with `Ctrl/⌘ ↵`, results as CSV, JSON or Markdown, history.
- **Users** — edit email, role and metadata, set a password, sign someone out everywhere.
- **Realtime** inspector (with before/after diffs), **API Explorer** (history, cURL/fetch export), **Request Log**, and **Settings** (theme, density, page size, studio token, TypeScript types, database backup).
- `Ctrl/⌘ K` opens a command palette; `?` lists every shortcut. Sign in as any user from the sidebar to see your hooks and row rules exactly as that user would.

Listing tables and users, and changing tables, columns and users, go through the Studio admin API, so they work from the server's own machine, or remotely once `BUSYBASE_STUDIO_TOKEN` is set and entered in Settings.

---

## CLI

`busybase help` lists every command; `busybase help <command>` shows its options and examples.

```sh
# Server
busybase serve --port 8080 --dir ./data --log   # --log prints every request
busybase serve --hooks ./busybase.hooks.js --watch   # restart when the hooks file changes
busybase init                            # starter .env, hooks file and .gitignore entries
busybase status                          # version, tables and row counts
busybase open                            # open the dashboard
busybase test                            # SDK self-test against a running server
busybase completion zsh                  # Tab completion; also bash and fish

# Tables
busybase seed                            # sample customers, orders and articles
busybase create todos title done:boolean priority:integer
busybase tables
busybase schema todos
busybase rename todos tasks
busybase drop tasks                      # asks first; --force skips the question

# Data
busybase query todos done=false 'priority>=2' --order priority.desc --limit 10 --table
busybase insert todos '{"title":"Buy milk"}'   # or @rows.json, or - for stdin
busybase update todos '{"done":true}' id=42
busybase delete todos done=true
busybase vec embeddings '[1,0,0,0]' 5    # vector search
busybase watch todos                     # print changes as they happen
busybase sql 'select count(*) from todos'      # read-only unless --write
busybase sql                             # SQL shell with history and Tab completion

# Move data
busybase import contacts contacts.csv    # CSV, JSON or NDJSON; --upsert replaces matching ids
busybase export todos --out todos.csv
busybase backup nightly.sqlite           # consistent copy while the server runs
busybase restore nightly.sqlite --dir ./data   # stop the server first

# Code and auth
busybase types --out src/database.types.ts     # TypeScript types from your tables
busybase signup user@example.com         # asks for the password if you leave it out
busybase signin user@example.com         # later commands run as this user, until signout
busybase user
busybase users                           # list; also add, update, signout and delete
```

Filters are `col=v`, `col!=v`, `col>v`, `col>=v`, `col<v`, `col<=v`, `col~text` (contains), `col:null` and `col:!null`; quote the ones your shell would interpret. Results print as a table in a terminal and as JSON when piped; choose with `--json`, `--table` or `--csv`. CSV imports accept commas, semicolons, tabs or `|`, turn headers such as `First Name` into `first_name`, and keep leading zeros. Commands talk to `BUSYBASE_URL` (or `--url`). `status`, `tables`, `schema`, `create`, `rename`, `drop`, `seed`, `users`, `sql`, `types` and `backup` use the admin API, so a remote server needs `BUSYBASE_STUDIO_TOKEN` (or `--token`). The signed-in session is stored in `~/.busybase/sessions.json`, readable only by you.

### Typed queries

```ts
import { createClient } from "busybase";
import type { Database } from "./database.types";

const db = createClient<Database>("http://localhost:54321", "local");
const { data } = await db.from("todos").select();   // table names, columns and rows are typed
```

The generated file has the shape `supabase gen types` produces, so it works with `@supabase/supabase-js` too.

---

## Configuration

| Variable | Default | Description |
|---|---|---|
| `BUSYBASE_PORT` | `54321` | HTTP port |
| `BUSYBASE_DIR` | `busybase_data` | Data directory (`db.sqlite` file) |
| `BUSYBASE_URL` | `http://localhost:54321` | Public URL (used in reset email links) |
| `BUSYBASE_CORS_ORIGIN` | `*` | CORS origin header |
| `BUSYBASE_STUDIO_TOKEN` | — | When set, gates all `/studio*` routes behind a token check (`?token=` or `Authorization: Bearer`). Without it, those routes answer only on localhost, and refuse other websites, other origins and proxied requests |
| `BUSYBASE_HOOKS` | — | Path to your hooks file. The server refuses to start if it cannot be loaded |
| `BUSYBASE_LOG` | — | Set to `1` to print every request (method, status, path, time) |
| `BUSYBASE_SMTP_HOST` | — | SMTP hostname |
| `BUSYBASE_SMTP_PORT` | `587` | SMTP port |
| `BUSYBASE_SMTP_USER` | — | SMTP username |
| `BUSYBASE_SMTP_PASS` | — | SMTP password |
| `BUSYBASE_SMTP_FROM` | SMTP_USER | From address |
| `BUSYBASE_MAX_BODY_SIZE` | `10485760` (10MB) | Max request body size in bytes |
| `BUSYBASE_HOST` | `127.0.0.1` | Interface to bind (set `0.0.0.0` to accept remote connections) |
| `BUSYBASE_UNIX_SOCKET` | — | Listen on a Unix socket instead of TCP |
| `BUSYBASE_TRUST_PROXY` | — | Set to `1` behind a reverse proxy so rate limits key on `X-Forwarded-For` |
| `BUSYBASE_MIN_PASSWORD_LENGTH` | `6` | Minimum password length for sign-up, update and recovery |

---

## Standalone Binaries

Every push to `main` builds self-contained executables — no Bun or Node.js required:

| Platform | File |
|---|---|
| Linux x64 | `busybase-linux-x64` |
| macOS ARM64 (Apple Silicon) | `busybase-macos-arm64` |
| Windows x64 | `busybase-windows-x64.exe` |

Download from [Releases](https://github.com/AnEntrypoint/busybase/releases).

---

## Architecture

- **Runtime:** [Bun](https://bun.sh) — native TypeScript, sub-ms startup, single binary compilation
- **Storage:** [libSQL](https://github.com/tursodatabase/libsql) (SQLite) — single `db.sqlite` file, no server process, `cp -r` to backup
- **Auth:** Ed25519 via WebCrypto (zero deps) + password hashing via `Bun.password` (argon2id)
- **Sessions:** SHA-256 hashes of the tokens are stored in the `_sessions` table, 7-day expiry
- **Vector search:** libSQL native `vector_distance_cos` scoring over a JSON-encoded `vector` column — rows without a valid vector of matching length are excluded from results, not padded with a sentinel
- **CLI = SDK = Server** — the CLI uses the real SDK, making `busybase test` a true e2e test runner

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md): `bun install`, `bun run dev`, `bun run check`.

## License

ISC — see [LICENSE](LICENSE).
