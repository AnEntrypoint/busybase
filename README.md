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
| Supabase JS v2 compatible | ✅ | ✅ | ❌ |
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

### Email / Password

```ts
await db.auth.signUp({ email, password, options: { data: { name: "Alice" } } });
const { data: { user, session } } = await db.auth.signInWithPassword({ email, password });
await db.auth.updateUser({ password: "newpassword", data: { plan: "pro" } });
await db.auth.signOut();
```

---

## Database (CRUD)

Tables are created automatically on first insert. No schema definition required.

```ts
// Insert
const { data } = await db.from("todos").insert({ title: "Buy milk" });
await db.from("todos").insert([{ title: "A" }, { title: "B" }]); // batch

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

// Delete
await db.from("todos").delete().eq("done", true);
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

### Modifiers

| Method | Description |
|---|---|
| `.order(col, { ascending })` | Sort results |
| `.limit(n)` | Max rows (default: 1000) |
| `.offset(n)` | Skip N rows |
| `.range(from, to)` | Rows from–to inclusive |
| `.count("exact")` | Add `count` + `Content-Range` header |
| `.single()` | Return object (error if 0 rows) |
| `.maybeSingle()` | Return object or null (no error) |
| `.vec(embedding, limit)` | Vector similarity search |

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

Works with any embedding model — OpenAI, Ollama, Cohere, local models, etc.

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
  "table": "todos",
  "new": { "id": "abc", "title": "Buy milk" },
  "old": null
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
ch.unsubscribe();

// Tear down all channels:
db.removeAllChannels();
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
| `beforeInsert(table, rows)` | Data | Before rows inserted |
| `afterInsert(rows, table)` | Data | Transforms rows before they are written (pipe) |
| `beforeUpdate(table, rows, changes)` | Data | Before rows updated |
| `afterUpdate(rows, table)` | Data | Transforms rows before they are written (pipe) |
| `beforeDelete(table, rows)` | Data | Before rows deleted |
| `afterDelete(table, rows)` | Data | After rows deleted |
| `beforeSelect(params, table)` | Data | Before query executes (pipe) |
| `afterSelect(rows, table)` | Data | After query executes (pipe) |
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
| `PATCH` | `/auth/v1/update` | Update user |
| `POST` | `/auth/v1/logout` | Sign out |
| `POST` | `/auth/v1/recover` | Request password reset |
| `POST` | `/auth/v1/verify` | Confirm reset token + new password |

Supports: `Prefer: return=minimal` (204 response), `Prefer: count=exact` + `Content-Range` header, CORS on all routes.

---

## CLI

```sh
busybase serve                           # Start server
busybase test                            # Full SDK e2e test suite
busybase signup user@example.com pass    # Register user
busybase signin user@example.com pass    # Sign in (prints token)
busybase user                            # Get current user
busybase insert todos '{"title":"Buy milk"}'
busybase query  todos done=false
busybase update todos '{"done":"true"}' title=Buy\ milk
busybase delete todos done=true
busybase vec embeddings '[1,0,0,0]' 5    # Vector search
```

---

## Configuration

| Variable | Default | Description |
|---|---|---|
| `BUSYBASE_PORT` | `54321` | HTTP port |
| `BUSYBASE_DIR` | `busybase_data` | Data directory (`db.sqlite` file) |
| `BUSYBASE_URL` | `http://localhost:54321` | Public URL (used in reset email links) |
| `BUSYBASE_CORS_ORIGIN` | `*` | CORS origin header |
| `BUSYBASE_STUDIO_TOKEN` | — | When set, gates all `/studio*` routes behind a token check (`?token=` or `Authorization: Bearer`) |
| `BUSYBASE_HOOKS` | — | Path to your hooks file |
| `BUSYBASE_SMTP_HOST` | — | SMTP hostname |
| `BUSYBASE_SMTP_PORT` | `587` | SMTP port |
| `BUSYBASE_SMTP_USER` | — | SMTP username |
| `BUSYBASE_SMTP_PASS` | — | SMTP password |
| `BUSYBASE_SMTP_FROM` | SMTP_USER | From address |
| `BUSYBASE_MAX_BODY_SIZE` | `10485760` (10MB) | Max request body size in bytes |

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

## License

ISC — see [LICENSE](LICENSE).
