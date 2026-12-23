import { version } from '../package.json';
import { hooks, hooksLoadError } from './hooks.ts';
import { wsHandlers } from './realtime.ts';
import { cors, err, tableNames, selectRowsIn, clean, getDb, getUserByTokenIn, bearerToken, timingSafeEqual } from './db.ts';
import { initAuthTables, sweepExpired, handleAuthDefault } from './auth.ts';
import { handleRestDefault, restRateLimiter } from './rest.ts';
import { wantsPostgrest, wantsGotrue, toPostgrest, toGotrue, toCsvResponse } from './compat.ts';
import { handleStudioApi } from './studio-api.ts';
import guiPage from './gui.html' with { type: 'text' };
import docsPage from '../docs/docs.html' with { type: 'text' };
import sitePage from '../docs/index.html' with { type: 'text' };

const PORT = parseInt(process.env.BUSYBASE_PORT || '') || 54321;
const HOST = process.env.BUSYBASE_HOST || '127.0.0.1';
const UNIX_SOCKET = process.env.BUSYBASE_UNIX_SOCKET || null;
const STUDIO_TOKEN = process.env.BUSYBASE_STUDIO_TOKEN;
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.BUSYBASE_TRUST_PROXY || '');
const parsedMaxBody = parseInt(process.env.BUSYBASE_MAX_BODY_SIZE || '');
const MAX_REQUEST_BODY_SIZE =
  Number.isFinite(parsedMaxBody) && parsedMaxBody > 0 ? parsedMaxBody : 10 * 1024 * 1024;

if (!process.env.BUSYBASE_CORS_ORIGIN && process.env.NODE_ENV === 'production') {
  console.warn(
    '[BusyBase] BUSYBASE_CORS_ORIGIN is not set (defaulting to "*"). This is safe only because auth uses bearer tokens, not cookies. Set BUSYBASE_CORS_ORIGIN explicitly in production.',
  );
}

if (hooksLoadError) {
  console.error('[BusyBase] Not starting: the hooks file holds access rules, so running without it could expose data. Fix BUSYBASE_HOOKS or unset it.');
  process.exit(1);
}

const db = getDb();
await initAuthTables(db);
setInterval(() => sweepExpired(), 5 * 60_000).unref();
setInterval(() => restRateLimiter.sweep(), 5 * 60_000).unref();

const assetText = (v: unknown): string => v as string;

const isLoopback = (ip: string | null | undefined): boolean =>
  !!ip && (ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.'));

const PROXY_HEADERS = ['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Real-IP'];
const isLocalHostname = (h: string): boolean =>
  h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
const hostOf = (origin: string): string | null => { try { return new URL(origin).host; } catch { return null; } };

const studioDenial = (req: Request, url: URL, ip: string | null | undefined): string | null => {
  if (STUDIO_TOKEN) {
    const bearer = bearerToken(req);
    const qtoken = url.searchParams.get('token');
    const valid = (!!bearer && timingSafeEqual(bearer, STUDIO_TOKEN)) || (!!qtoken && timingSafeEqual(qtoken, STUDIO_TOKEN));
    return valid ? null : 'Studio access requires a valid token';
  }
  if (UNIX_SOCKET) return null;
  if (!isLoopback(ip) || !isLocalHostname(url.hostname) || PROXY_HEADERS.some(h => req.headers.has(h)))
    return 'Without BUSYBASE_STUDIO_TOKEN, Studio only answers on localhost. Set a token to use it remotely or behind a proxy.';
  const origin = req.headers.get('Origin');
  if (origin && hostOf(origin) !== url.host)
    return 'Without BUSYBASE_STUDIO_TOKEN, Studio refuses requests from other websites. Set a token to call it from another origin.';
  return null;
};

const clientIp = (req: Request): string => {
  if (TRUST_PROXY) {
    const forwarded = req.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || req.headers.get('X-Real-IP')?.trim();
    if (forwarded) return forwarded;
  }
  return server.requestIP(req)?.address || 'unknown';
};

const LOG_REQUESTS = /^(1|true|yes)$/i.test(process.env.BUSYBASE_LOG || '');

const handle = async (req: Request): Promise<Response | undefined> => {
   try {
    const url = new URL(req.url);
    const { pathname, searchParams } = url;
    if (req.headers.get('upgrade') === 'websocket' && pathname === '/realtime/v1/websocket') {
      if (hooks.onRequest) {
        const response = await hooks.onRequest(req);
        if (response) return response;
      }
      const wsToken = bearerToken(req) || searchParams.get('token') || searchParams.get('access_token');
      const wsUser = wsToken ? await getUserByTokenIn(db, wsToken).catch(() => null) : null;
      const vsn = searchParams.get('vsn');
      const upgraded = server.upgrade(req, { data: { tables: new Set(), user: wsUser, token: wsToken || null, vsn: vsn === '1.0.0' || vsn === '2.0.0' ? vsn : null, apikey: searchParams.get('apikey') } });
      return upgraded ? undefined : new Response('WebSocket upgrade failed', { status: 400 });
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (pathname === '/healthz') return Response.json({ status: 'ok' }, { headers: cors });
    if (hooks.onRequest) {
      const r = await hooks.onRequest(req);
      if (r) return r;
    }

    const hasBody =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';
    let B: any = {};
    if (hasBody) {
      const text = await req.text().catch(() => "");
      if (text) {
        try { B = JSON.parse(text); } catch { return err("Invalid JSON body"); }
      }
    }

    if (pathname.startsWith('/auth/v1/')) {
      const action = pathname.split('/')[3];
      const result = await handleAuthDefault(action, req, B, clientIp(req));
      if (!result) return err('Not found', 404);
      return wantsGotrue(req) ? toGotrue(action === 'user' && req.method !== 'GET' ? 'update' : action, result) : result;
    }

    if (pathname.startsWith('/rest/v1/')) {
      let table: string | undefined;
      try { table = pathname.slice(9).split('/').map(decodeURIComponent).filter(Boolean)[0]; } catch { return err("Invalid table name"); }
      if (!table) return err('Table required');
      const ip = clientIp(req);
      const restParams: Record<string, string> = {};
      for (const [k, v] of searchParams) {
        if (k in restParams) return err(`Duplicate query parameter: ${k}`);
        restParams[k] = v;
      }
      const range = req.headers.get('Range')?.trim().match(/^(?:items=)?(\d+)-(\d*)$/);
      if (range && restParams.offset === undefined && restParams.limit === undefined) {
        const from = parseInt(range[1], 10), to = range[2] === '' ? null : parseInt(range[2], 10);
        if (to === null) restParams.offset = String(from);
        else if (to >= from) { restParams.offset = String(from); restParams.limit = String(to - from + 1); }
      }
      if (req.method === 'HEAD') {
        const res = await handleRestDefault(table, new Request(req.url, { method: 'GET', headers: req.headers }), restParams, {}, ip);
        return new Response(null, { status: res.status, headers: res.headers });
      }
      const res = await handleRestDefault(table, req, restParams, B, ip);
      if (req.method === 'GET' && res.ok && /^\s*text\/csv/i.test(req.headers.get('Accept') ?? '')) return toCsvResponse(res);
      return wantsPostgrest(req) ? toPostgrest(req, res) : res;
    }

    if (pathname === '/studio' || pathname.startsWith('/studio/')) {
      const denial = studioDenial(req, url, server.requestIP(req)?.address);
      if (denial) return err(denial, 401);
    }

    if (pathname.startsWith('/studio/api/')) {
      const handled = await handleStudioApi(db, req, pathname, B);
      if (handled) return handled;
    }

    if (pathname === '/studio/config') {
      const data = {
        version,
        BUSYBASE_DIR: process.env.BUSYBASE_DIR || 'busybase_data',
        BUSYBASE_PORT: String(PORT),
        BUSYBASE_CORS_ORIGIN: process.env.BUSYBASE_CORS_ORIGIN || '*',
      };
      return Response.json({ data, error: null }, { headers: cors });
    }

    if (pathname === '/studio/api/tables') {
      const data = await tableNames();
      return Response.json({ data, error: null }, { headers: cors });
    }

    if (pathname === '/studio/api/users') {
      const rows = await selectRowsIn(db, '_users', '1', [], new Map(), { orderSql: 'created DESC' });
      return Response.json({ data: clean(rows), error: null }, { headers: cors });
    }

    if (pathname === '/studio') {
      const redirectUrl = new URL(req.url);
      redirectUrl.pathname = '/studio/';
      return new Response(null, {
        status: 301,
        headers: { Location: redirectUrl.pathname + redirectUrl.search, ...cors },
      });
    }

    if (pathname === '/studio/') {
      return new Response(assetText(guiPage), { headers: { 'Content-Type': 'text/html', ...cors } });
    }

    if (pathname.startsWith('/studio/')) return err('Not found', 404);

    const staticRoutes: Record<string, string> = {
      '/': assetText(guiPage),
      '/gui': assetText(guiPage),
      '/docs': assetText(docsPage),
      '/site': assetText(sitePage),
    };
    if (pathname in staticRoutes) {
      return new Response(staticRoutes[pathname], { headers: { 'Content-Type': 'text/html', ...cors } });
    }

    return err('Not found', 404);
   } catch (e) {
    console.error('[BusyBase] Unhandled request error:', e);
    return err('Internal server error', 500);
   }
};

const logged = async (req: Request): Promise<Response | undefined> => {
  const t0 = performance.now();
  const res = await handle(req);
  const { pathname } = new URL(req.url);
  console.log(`${new Date().toISOString().slice(11, 23)} ${req.method.padEnd(6)} ${res?.status ?? 101} ${pathname} ${(performance.now() - t0).toFixed(1)}ms`);
  return res;
};

const listen = () => {
  try {
    return Bun.serve({
      ...(UNIX_SOCKET ? { unix: UNIX_SOCKET } : { hostname: HOST, port: PORT }),
      maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
      websocket: wsHandlers,
      fetch: LOG_REQUESTS ? logged : handle,
    });
  } catch (e: any) {
    if (e?.code === 'EADDRINUSE') console.error(`[BusyBase] ${UNIX_SOCKET ? `Socket ${UNIX_SOCKET}` : `Port ${PORT}`} is already in use. BusyBase may already be running; otherwise pick another with BUSYBASE_PORT (or "busybase serve --port ${PORT + 1}").`);
    else if (e?.code === 'EACCES') console.error(`[BusyBase] No permission to listen on ${UNIX_SOCKET || `${HOST}:${PORT}`}. Ports below 1024 usually need extra privileges.`);
    else console.error(`[BusyBase] Could not start on ${UNIX_SOCKET || `${HOST}:${PORT}`}:`, e?.message ?? e);
    process.exit(1);
  }
};
const server: ReturnType<typeof listen> = listen();

const hookNames = Object.entries(hooks).filter(([, v]) => typeof v === 'function').map(([k]) => k);
const local = `http://localhost:${PORT}`;
console.log([
  `BusyBase ${version}`,
  ...(UNIX_SOCKET ? [`  Socket     ${UNIX_SOCKET}`] : [
    `  Dashboard  ${local}/`,
    `  REST       ${local}/rest/v1`,
    ...(HOST === '127.0.0.1' || HOST === 'localhost' ? [] : [`  Listening  ${HOST}:${PORT}`]),
  ]),
  `  Data       ${process.env.BUSYBASE_DIR || 'busybase_data'}/db.sqlite`,
  ...(hookNames.length ? [`  Hooks      ${hookNames.join(', ')}`] : []),
  `  Admin API  ${STUDIO_TOKEN ? 'token required' : UNIX_SOCKET ? 'open on the socket' : 'this machine only (set BUSYBASE_STUDIO_TOKEN for remote access)'}`,
].join('\n'));

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[BusyBase] Received ${signal}, shutting down gracefully...`);
  try { await server.stop(); } catch {}
  try { db.close(); } catch {}
  process.exit(0);
};
process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
