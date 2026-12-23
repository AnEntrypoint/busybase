export interface HookUser {
  id: string; email: string | null; role: string;
  user_metadata: Record<string, any>; app_metadata: Record<string, any>;
  created_at: string;
  [key: string]: any;
}

export interface HookContext {
  user: HookUser | null;
  method: string;
  req: Request;
}

export interface Hooks {
  onSignup?:        (user: HookUser) => any;
  onSignin?:        (user: HookUser) => any;
  onSignout?:       (user: HookUser) => any;
  onEmailChange?:   (user: HookUser, newEmail: string) => any;
  onPasswordReset?: (email: string, token: string) => any;
  onUserUpdate?:    (user: HookUser, changes: Record<string, any>) => any;
  onRequest?: (req: Request) => Response | void | Promise<Response | void>;
  beforeInsert?: (table: string, rows: any[], ctx: HookContext) => any;
  afterInsert?:  (rows: any[], table: string, ctx: HookContext) => any;
  beforeUpdate?: (table: string, rows: any[], changes: any, ctx: HookContext) => any;
  afterUpdate?:  (rows: any[], table: string, ctx: HookContext) => any;
  beforeDelete?: (table: string, rows: any[], ctx: HookContext) => any;
  afterDelete?:  (table: string, rows: any[], ctx: HookContext) => any;
  beforeSelect?: (params: Record<string, string>, table: string, ctx: HookContext) => any;
  afterSelect?:  (rows: any[], table: string, ctx: HookContext) => any;

  sendEmail?: (opts: { to: string; subject: string; html: string; text?: string }) => any;
  onIssueSession?: (user: HookUser) => Record<string, any> | void | Promise<Record<string, any> | void>;
  canAccess?: (opts: { user: HookUser | null; table: string; method: string; req?: Request }) => any;
}

const smtpHost = process.env.BUSYBASE_SMTP_HOST;
const smtpPort = parseInt(process.env.BUSYBASE_SMTP_PORT || "587");
const smtpUser = process.env.BUSYBASE_SMTP_USER || "";
const smtpPass = process.env.BUSYBASE_SMTP_PASS || "";
const smtpFrom = process.env.BUSYBASE_SMTP_FROM || smtpUser;
const b64e = (s: string) => Buffer.from(s).toString("base64");

const cleanHeader = (v: string): string => v.replace(/[\r\n]+/g, " ");
const dotStuff = (body: string): string => body.replace(/^\./gm, "..");

const smtpSend = async (to: string, subject: string, html: string) => {
  if (!smtpHost) return false;
  const safeTo = cleanHeader(to), safeSubject = cleanHeader(subject), safeFrom = cleanHeader(smtpFrom);
  let buffer = "";
  let notify: (() => void) | null = null;
  let conn: any;
  const useTls = smtpPort === 465;
  const isTerminalReplyLine = (line: string | undefined): boolean => !!line && /^\d{3} /.test(line);
  const isMultiLineReplyComplete = (buf: string): boolean => {
    const lines = buf.split("\r\n").filter(Boolean);
    return isTerminalReplyLine(lines[lines.length - 1]);
  };
  const handlers = {
    open() {},
    data(_s: any, d: any) { buffer += d.toString(); if (isMultiLineReplyComplete(buffer)) notify?.(); },
    error(_s: any, e: any) { console.error("[SMTP]", e); },
    close() {},
  };
  conn = await Bun.connect({ hostname: smtpHost, port: smtpPort, tls: useTls, socket: handlers });
  const send = (l: string) => conn.write(l + "\r\n");
  const wait = (label: string): Promise<string[]> => new Promise((resolve, reject) => {
    buffer = "";
    const timer = setTimeout(() => reject(new Error(`SMTP ${label} timed out waiting for a complete reply: ${JSON.stringify(buffer)}`)), 15000);
    notify = () => { clearTimeout(timer); resolve(buffer.split("\r\n").filter(Boolean)); };
  });
  const expectOk = async (label: string) => {
    const lines = await wait(label);
    const code = parseInt(lines[lines.length - 1]?.slice(0, 3) || "0");
    if (code >= 400 || code === 0) throw new Error(`SMTP ${label} failed: ${lines.join(" ") || "no response"}`);
    return lines;
  };
  try {
    await expectOk("connect");
    send("EHLO busybase");
    const ehloLines = await expectOk("EHLO");
    if (!useTls && smtpUser) {
      const advertisesStartTls = ehloLines.some(l => /STARTTLS/i.test(l));
      if (!advertisesStartTls || typeof conn.upgrade !== "function") {
        throw new Error("SMTP server does not offer STARTTLS; refusing to send credentials over plaintext (use port 465 implicit TLS)");
      }
      send("STARTTLS"); await expectOk("STARTTLS");
      buffer = "";
      const upgraded = conn.upgrade({ tls: { servername: smtpHost }, socket: handlers });
      if (upgraded) conn = upgraded;
      send("EHLO busybase"); await expectOk("EHLO after STARTTLS");
    }
    if (smtpUser) {
      send("AUTH LOGIN"); await expectOk("AUTH LOGIN");
      send(b64e(smtpUser)); await expectOk("AUTH username");
      send(b64e(smtpPass)); await expectOk("AUTH password");
    }
    send(`MAIL FROM:<${safeFrom}>`); await expectOk("MAIL FROM");
    send(`RCPT TO:<${safeTo}>`); await expectOk("RCPT TO");
    send("DATA"); await expectOk("DATA");
    send(`From: ${safeFrom}\r\nTo: ${safeTo}\r\nSubject: ${safeSubject}\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${dotStuff(html)}\r\n.`);
    await expectOk("message body");
    send("QUIT");
  } finally { try { conn.end(); } catch {} }
  return true;
};

const hooksFile = process.env.BUSYBASE_HOOKS;
let userHooks: Hooks = {};
export let hooksLoadError: unknown = null;
if (hooksFile) {
  try {
    const mod: any = await import(hooksFile.startsWith(".") ? Bun.resolveSync(hooksFile, process.cwd()) : hooksFile);
    userHooks = (mod.default ?? mod.hooks ?? mod) as Hooks;
    console.log(`[BusyBase] Hooks loaded: ${hooksFile}`);
  } catch (e) {
    hooksLoadError = e;
    console.error(`[BusyBase] Could not load hooks file: ${hooksFile}\n  ${e instanceof Error ? e.message : String(e)}`);
  }
}

export const hooks: Hooks = userHooks;

export const fireHookOn = async <K extends keyof Hooks>(h: Hooks, name: K, ...args: Parameters<NonNullable<Hooks[K]>>): Promise<string | null> => {
  const fn = h[name] as ((...a: any[]) => any) | undefined;
  if (!fn) return null;
  try {
    const r = await fn(...args);
    if (r === false) return "Access denied";
    if (r && typeof r === "object" && typeof r.error === "string") return r.error;
  } catch (e: any) {
    console.error(`[BusyBase] Hook "${String(name)}" threw:`, e);
    return e instanceof Error && e.message ? e.message : "Internal error";
  }
  return null;
};

export const pipeHookOn = async <K extends keyof Hooks>(h: Hooks, name: K, value: any, ...args: any[]): Promise<any> => {
  const fn = h[name] as ((...a: any[]) => any) | undefined;
  if (!fn) return value;
  try {
    const r = await fn(value, ...args);
    if (r === undefined || r === null) return value;
    if (typeof r === "object" && typeof r.error === "string") {
      console.error(`[BusyBase] Pipe hook "${String(name)}" returned an error, ignoring its result:`, r.error);
      return value;
    }
    return r;
  } catch (e) {
    console.error(`[BusyBase] Pipe hook "${String(name)}" threw, using unmodified value:`, e);
    return value;
  }
};

export const fireHook = <K extends keyof Hooks>(name: K, ...args: Parameters<NonNullable<Hooks[K]>>) => fireHookOn(hooks, name, ...args);
export const pipeHook = <K extends keyof Hooks>(name: K, value: any, ...args: any[]) => pipeHookOn(hooks, name, value, ...args);

export const sendEmailOn = async (h: Hooks, to: string, subject: string, html: string, text = "") => {
  if (h.sendEmail) { await h.sendEmail({ to, subject, html, text }); return; }
  try {
    const sent = await smtpSend(to, subject, html);
    if (!sent) console.log(`[BusyBase] No email transport configured. Would send to ${to}: ${subject}`);
  } catch (e) {
    console.error(`[BusyBase] Failed to send email to ${to}:`, e);
  }
};

export const sendEmail = (to: string, subject: string, html: string, text = "") => sendEmailOn(hooks, to, subject, html, text);
