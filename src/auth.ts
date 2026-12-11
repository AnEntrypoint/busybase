import type { Client } from "@libsql/client";
import { fireHook, sendEmail, hooks } from "./hooks.ts";
import { db as defaultDb, selectRowsIn, dbInsertIn, dbUpdateIn, dbUpdateByIdIn, makeUser, makeSession, issueSessionIn, deleteSessionByTokenIn, ok, err, getUserFromRequestIn, initAuthTablesFor, sweepExpiredIn, makeRateLimiter, findSessionByRefreshIn, hashToken } from "./db.ts";

const authAttemptsLimiter = makeRateLimiter(60_000, 30);
const authFailureLimiter = makeRateLimiter(60_000, 10);

const importPubKey = (b64: string) =>
  crypto.subtle.importKey("raw", Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { name: "Ed25519" }, false, ["verify"]);

export const initAuthTables = (client: Client = defaultDb) => initAuthTablesFor(client);

export const sweepExpired = async (client: Client = defaultDb) => {
  authAttemptsLimiter.sweep();
  authFailureLimiter.sweep();
  await sweepExpiredIn(client);
};

const RATE_LIMITED_ACTIONS = new Set(["signup", "token", "recover", "keypair"]);

let dummyHash: Promise<string> | null = null;
const verifyDummy = async (password: string): Promise<false> => {
  dummyHash ??= Bun.password.hash(crypto.randomUUID());
  await Bun.password.verify(password, await dummyHash).catch(() => false);
  return false;
};

const issueSessionWithHook = async (client: Client, uid: string, user: any) => {
  const { token, refresh, exp } = await issueSessionIn(client, uid);
  const session: Record<string, any> = makeSession(token, refresh, exp, user);
  if (hooks.onIssueSession) {
    try {
      const extra = await hooks.onIssueSession(user);
      if (extra && typeof extra === "object") {
        for (const [k, v] of Object.entries(extra)) {
          if (!["access_token", "refresh_token", "token_type", "expires_in", "expires_at", "user"].includes(k)) session[k] = v;
        }
      }
    } catch (e) {
      console.error("[BusyBase] Hook \"onIssueSession\" threw:", e);
    }
  }
  return session;
};

export const handleAuth = async (client: Client, action: string, req: Request, B: any, ip: string | null = "unknown"): Promise<Response | null> => {
  if (ip !== null && action === "token" && authFailureLimiter.check(`${ip}:token`)) {
    return err("Too many requests, please try again later", 429);
  }
  if (ip !== null && action !== "token" && RATE_LIMITED_ACTIONS.has(action) && authAttemptsLimiter.limited(`${ip}:${action}`)) {
    return err("Too many requests, please try again later", 429);
  }

  if (action === "user" && (req.method === "PUT" || req.method === "PATCH") && B && Object.keys(B).length) action = "update";

  if (action === "keypair" && req.method === "GET") {
    const nonce = crypto.randomUUID();
    await dbInsertIn(client, "_nonces", { nonce, exp: Date.now() + 60_000 });
    return ok({ nonce });
  }

  if (action === "keypair" && req.method === "POST") {
    const { pubkey, nonce, signature } = B;
    if (!pubkey || !nonce || !signature) return err("pubkey, nonce and signature required");
    const nonceRows = await selectRowsIn(client, "_nonces", "nonce = ?", [nonce]);
    const exp = nonceRows[0]?.exp;
    if (!exp || exp < Date.now()) return err("Invalid or expired nonce", 401);
    const nonceUsed = await client.execute({ sql: "DELETE FROM _nonces WHERE nonce=?", args: [nonce] });
    if (Number(nonceUsed.rowsAffected) !== 1) return err("Invalid or expired nonce", 401);
    let valid = false;
    try {
      const key = await importPubKey(pubkey);
      const sig = Uint8Array.from(atob(signature), c => c.charCodeAt(0));
      valid = await crypto.subtle.verify("Ed25519", key, sig, new TextEncoder().encode(nonce));
    } catch { return err("Invalid signature", 401); }
    if (!valid) return err("Signature verification failed", 401);
    const now = new Date().toISOString();
    let users = await selectRowsIn(client, "_users", "pubkey = ?", [pubkey]);
    let u = users[0];
    if (!u) {
      u = { id: crypto.randomUUID(), email: "", pw: "", pubkey, role: "authenticated", meta: "{}", app_meta: "{}", created: now, updated: now, last_sign_in: now };
      const hookErr = await fireHook("onSignup", makeUser(u));
      if (hookErr) return err(hookErr, 400);
      await dbInsertIn(client, "_users", u);
    } else {
      await dbUpdateByIdIn(client, "_users", u.id, { last_sign_in: now, updated: now });
      u = { ...u, last_sign_in: now, updated: now };
    }
    const user = makeUser(u);
    const signinErr = await fireHook("onSignin", user);
    if (signinErr) return err(signinErr, 400);
    const session = await issueSessionWithHook(client, u.id, user);
    return ok({ user, session });
  }

  if (action === "signup") {
    if (!B.email || !B.password) return err("Email & password required");
    const emailLower = B.email.toLowerCase();
    if ((await selectRowsIn(client, "_users", "email = ?", [emailLower])).length) return err("User already registered", 400, "Check if user already exists");
    const now = new Date().toISOString();
    const u = { id: crypto.randomUUID(), email: emailLower, pw: await Bun.password.hash(B.password), pubkey: "", role: "authenticated", meta: JSON.stringify(B.data || {}), app_meta: "{}", created: now, updated: now, last_sign_in: now };
    const signupHookErr = await fireHook("onSignup", makeUser(u));
    if (signupHookErr) return err(signupHookErr, 400);
    try { await dbInsertIn(client, "_users", u); }
    catch (e) { if (/UNIQUE constraint failed/.test(e instanceof Error ? e.message : String(e))) return err("User already registered", 400, "Check if user already exists"); throw e; }
    return ok({ user: makeUser(u), session: null });
  }

  if (action === "token") {
    if (B.refresh_token) {
      const s = await findSessionByRefreshIn(client, String(B.refresh_token)).catch(() => null);
      const users = s ? await selectRowsIn(client, "_users", "id = ?", [s.uid]) : [];
      const u = users[0];
      if (!s || !u) {
        if (ip !== null) authFailureLimiter.record(`${ip}:token`);
        return err("Invalid refresh token", 400);
      }
      await client.execute({ sql: "DELETE FROM _sessions WHERE token=?", args: [s.token] });
      const user = makeUser(u);
      const session = await issueSessionWithHook(client, u.id, user);
      return ok({ user, session });
    }
    const emailLower = (B.email || "").toLowerCase();
    const users = await selectRowsIn(client, "_users", "email = ?", [emailLower]);
    const u = users[0];
    const pwOk = u?.pw ? await Bun.password.verify(B.password || "", u.pw).catch(() => false) : await verifyDummy(B.password || "");
    if (!u || !pwOk) {
      if (ip !== null) authFailureLimiter.record(`${ip}:token`);
      return err("Invalid login credentials", 400);
    }
    const now = new Date().toISOString();
    await dbUpdateByIdIn(client, "_users", u.id, { last_sign_in: now, updated: now });
    const user = makeUser({ ...u, last_sign_in: now, updated: now });
    const signinErr = await fireHook("onSignin", user);
    if (signinErr) return err(signinErr, 400);
    const session = await issueSessionWithHook(client, u.id, user);
    return ok({ user, session });
  }

  if (action === "user") {
    const user = await getUserFromRequestIn(client, req);
    if (!user) return err("Not authenticated", 401);
    return ok({ user });
  }

  if (action === "update") {
    const user = await getUserFromRequestIn(client, req);
    if (!user) return err("Not authenticated", 401);
    const existing = await selectRowsIn(client, "_users", "id = ?", [user.id]);
    const u = existing[0];
    if (!u) return err("User not found", 404);
    const now = new Date().toISOString();
    const newEmail = B.email ? B.email.toLowerCase() : u.email;
    if (B.email && newEmail !== u.email) {
      const taken = await selectRowsIn(client, "_users", "email = ?", [newEmail]);
      if (taken.length) return err("Email already in use", 400);
      const emailHookErr = await fireHook("onEmailChange", makeUser(u), newEmail);
      if (emailHookErr) return err(emailHookErr, 400);
    }
    const merged = { email: newEmail, pw: B.password ? await Bun.password.hash(B.password) : u.pw, meta: JSON.stringify({ ...JSON.parse(u.meta || "{}"), ...(B.data || {}) }), app_meta: u.app_meta, updated: now };
    await dbUpdateByIdIn(client, "_users", u.id, merged);
    const updatedUser = makeUser({ ...u, ...merged });
    await fireHook("onUserUpdate", updatedUser, B);
    return ok({ user: updatedUser });
  }

  if (action === "logout") {
    const token = req.headers.get("Authorization")?.split(" ")[1];
    const user = token ? await getUserFromRequestIn(client, req).catch(() => null) : null;
    if (token) await deleteSessionByTokenIn(client, token).catch(() => {});
    if (user) await fireHook("onSignout", user);
    return ok({});
  }

  if (action === "recover") {
    const email = (B.email || "").toLowerCase();
    if (!email) return err("Email required");
    const users = await selectRowsIn(client, "_users", "email = ?", [email]);
    if (users[0]) {
      const resetToken = crypto.randomUUID();
      await dbInsertIn(client, "_reset_tokens", { token: await hashToken(resetToken), uid: users[0].id, exp: Date.now() + 60 * 60_000 });
      await fireHook("onPasswordReset", email, resetToken);
      if (!hooks.onPasswordReset) {
        const siteUrl = process.env.BUSYBASE_URL || `http://localhost:${process.env.BUSYBASE_PORT || 54321}`;
        await sendEmail(email, "Reset your password", `<p>Click <a href="${siteUrl}/auth/v1/verify?token=${resetToken}&type=recovery">here</a> to reset your password. This link expires in 1 hour.</p>`);
      }
    } else {
      await verifyDummy(crypto.randomUUID());
    }
    return ok({});
  }

  if (action === "verify") {
    const token = B.token ?? new URL(req.url).searchParams.get("token");
    const type = B.type ?? new URL(req.url).searchParams.get("type");
    const password = B.password;
    if (type === "recovery" && token) {
      const tokenHash = await hashToken(String(token));
      const entries = await selectRowsIn(client, "_reset_tokens", "token = ?", [tokenHash]);
      const entry = entries[0];
      if (!entry || entry.exp < Date.now()) return err("Invalid or expired token", 401);
      if (!password) return err("New password required");
      await client.execute({ sql: "DELETE FROM _reset_tokens WHERE token=?", args: [tokenHash] });
      const users = await selectRowsIn(client, "_users", "id = ?", [entry.uid]);
      const u = users[0];
      if (!u) return err("User not found", 404);
      const now = new Date().toISOString();
      await dbUpdateByIdIn(client, "_users", u.id, { pw: await Bun.password.hash(password), updated: now });
      const user = makeUser({ ...u, updated: now });
      const session = await issueSessionWithHook(client, u.id, user);
      return ok({ user, session });
    }
    return err("Invalid verification type", 400);
  }

  return null;
};

export const handleAuthDefault = (action: string, req: Request, B: any, ip = "unknown") =>
  handleAuth(defaultDb, action, req, B, ip);
