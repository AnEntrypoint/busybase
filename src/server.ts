import { hooks } from './hooks.ts';
import { wsHandlers } from './realtime.ts';
import { cors, err, tableNames, selectRowsIn, clean, getDb, getUserByTokenIn, bearerToken, timingSafeEqual } from './db.ts';
import { initAuthTables, sweepExpired, handleAuthDefault } from './auth.ts';
import { handleRestDefault, restRateLimiter } from './rest.ts';
import { wantsPostgrest, wantsGotrue, toPostgrest, toGotrue } from './compat.ts';
import { handleStudioApi } from './studio-api.ts';
import studioIndex from '../studio/index.html' with { type: 'text' };
import studioAuth from '../studio/auth.js' with { type: 'text' };
import studioRealtime from '../studio/realtime.js' with { type: 'text' };
import studioSettings from '../studio/settings.js' with { type: 'text' };
import studioSql from '../studio/sql.js' with { type: 'text' };
import studioTables from '../studio/tables.js' with { type: 'text' };
import studioUtil from '../studio/util.js' with { type: 'text' };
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

const db = getDb();
await initAuthTables(db);
setInterval(() => sweepExpired(), 5 * 60_000).unref();
setInterval(() => restRateLimiter.sweep(), 5 * 60_000).unref();

const mime: Record<string, string> = {
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const ext = (p: string) => p.slice(p.lastIndexOf('.')) || '';

const assetText = (v: unknown): string => v as string;

const studioFiles: Record<string, string> = {
  'index.html': assetText(studioIndex),
  'auth.js': assetText(studioAuth),
  'realtime.js': assetText(studioRealtime),
  'settings.js': assetText(studioSettings),
  'sql.js': assetText(studioSql),
  'tables.js': assetText(studioTables),
  'util.js': assetText(studioUtil),
};

const isLoopback = (ip: string | null | undefined): boolean =>
  !!ip && (ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.'));

const studioAuthorized = (req: Request, searchParams: URLSearchParams, ip: string | null | undefined): boolean => {
  if (STUDIO_TOKEN) {
    const bearer = bearerToken(req);
    const qtoken = searchParams.get('token');
    return (!!bearer && timingSafeEqual(bearer, STUDIO_TOKEN)) || (!!qtoken && timingSafeEqual(qtoken, STUDIO_TOKEN));
  }
  return !!UNIX_SOCKET || isLoopback(ip);
};

const clientIp = (req: Request): string => {
  if (TRUST_PROXY) {
    const forwarded = req.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || req.headers.get('X-Real-IP')?.trim();
    if (forwarded) return forwarded;
  }
  return server.requestIP(req)?.address || 'unknown';
};

const server = Bun.serve({
  ...(UNIX_SOCKET ? { unix: UNIX_SOCKET } : { hostname: HOST, port: PORT }),
  maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
  websocket: wsHandlers,
  fetch: async (req) => {
   try {
    const { pathname, searchParams } = new URL(req.url);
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
      return wantsPostgrest(req) ? toPostgrest(req, res) : res;
    }

    if (pathname === '/studio' || pathname === '/studio/' || pathname.startsWith('/studio/')) {
      if (!studioAuthorized(req, searchParams, server.requestIP(req)?.address))
        return err('Studio access requires a valid token', 401);
    }

    if (pathname.startsWith('/studio/api/')) {
      const handled = await handleStudioApi(db, req, pathname, B);
      if (handled) return handled;
    }

    if (pathname === '/studio/config') {
      const data = {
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
      return new Response(studioFiles['index.html'], { headers: { 'Content-Type': 'text/html', ...cors } });
    }

    if (pathname.startsWith('/studio/')) {
      const name = pathname.slice(8);
      const asset = studioFiles[name];
      if (asset && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes('..')) {
        return new Response(asset, {
          headers: { 'Content-Type': mime[ext(name)] || 'application/octet-stream', ...cors },
        });
      }
      return err('Not found', 404);
    }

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
  },
});

console.log(`BusyBase: http://localhost:${PORT}  |  Studio: http://localhost:${PORT}/studio`);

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
