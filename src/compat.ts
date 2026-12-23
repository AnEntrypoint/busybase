import { cors } from "./db.ts";
import { toCsv } from "./tabular.ts";

const SUPABASE_CLIENT = /^(supabase|postgrest|gotrue|auth)-(js|py|dart|swift|kt|csharp)/i;

export const wantsPostgrest = (req: Request): boolean =>
  req.headers.has("accept-profile") || req.headers.has("content-profile")
  || (req.headers.get("accept") || "").includes("application/vnd.pgrst")
  || SUPABASE_CLIENT.test(req.headers.get("x-client-info") || "");

export const wantsGotrue = (req: Request): boolean =>
  req.headers.has("x-supabase-api-version") || SUPABASE_CLIENT.test(req.headers.get("x-client-info") || "");

const PGRST_CODES: Record<number, string> = {
  400: "PGRST100", 401: "PGRST301", 403: "42501", 404: "42P01", 405: "PGRST105", 406: "PGRST116", 409: "23505", 429: "PGRST429",
};

const passHeaders = (res: Response): Record<string, string> => {
  const out: Record<string, string> = { ...cors };
  const range = res.headers.get("Content-Range");
  if (range) out["Content-Range"] = range;
  return out;
};

const readEnvelope = async (res: Response): Promise<{ data: any; error: any; count?: number } | null> => {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
};

export const toPostgrest = async (req: Request, res: Response): Promise<Response> => {
  if (req.method === "HEAD" || res.status === 204) return res;
  const headers = passHeaders(res);
  const body = await readEnvelope(res);
  if (!body) return new Response(null, { status: res.status, headers });
  if (body.error) {
    const status = res.status >= 400 ? res.status : 400;
    return Response.json({
      code: PGRST_CODES[status] ?? "PGRST000",
      message: body.error.message ?? "Request failed",
      details: body.error.details ?? null,
      hint: body.error.hint || null,
    }, { status, headers });
  }
  const prefer = req.headers.get("prefer") || "";
  if (req.method !== "GET" && !prefer.includes("return=representation")) {
    return new Response(null, { status: req.method === "POST" ? 201 : 204, headers });
  }
  const rows = Array.isArray(body.data) ? body.data : [];
  if ((req.headers.get("accept") || "").includes("application/vnd.pgrst.object+json")) {
    if (rows.length !== 1) {
      return Response.json({
        code: "PGRST116",
        message: "JSON object requested, multiple (or no) rows returned",
        details: `The result contains ${rows.length} rows`,
        hint: null,
      }, { status: 406, headers });
    }
    return Response.json(rows[0], { status: res.status, headers });
  }
  return Response.json(rows, { status: res.status, headers });
};

export const toCsvResponse = async (res: Response): Promise<Response> => {
  const body = await readEnvelope(res);
  return new Response(toCsv(Array.isArray(body?.data) ? body.data : []), { status: res.status, headers: { ...passHeaders(res), "Content-Type": "text/csv; charset=utf-8" } });
};

const gotrueCode = (status: number, message: string): string => {
  if (status === 429) return "over_request_rate_limit";
  if (/Invalid login credentials/i.test(message)) return "invalid_credentials";
  if (/already registered/i.test(message)) return "user_already_exists";
  if (/already in use/i.test(message)) return "email_exists";
  if (/at least \d+ characters|too long/i.test(message)) return "weak_password";
  if (/Invalid email/i.test(message)) return "email_address_invalid";
  if (/refresh token/i.test(message)) return "refresh_token_not_found";
  if (/expired/i.test(message)) return "otp_expired";
  if (status === 401) return "no_authorization";
  if (status === 404) return "not_found";
  return status >= 500 ? "unexpected_failure" : "validation_failed";
};

export const toGotrue = async (action: string, res: Response): Promise<Response> => {
  const headers = { ...cors, "X-Supabase-Api-Version": "2024-01-01" };
  const body = await readEnvelope(res);
  if (!body) return new Response(null, { status: res.status, headers });
  if (body.error) {
    const status = res.status >= 400 ? res.status : 400;
    const message = body.error.message ?? "Request failed";
    return Response.json({ code: gotrueCode(status, message), error_code: gotrueCode(status, message), msg: message, message }, { status, headers });
  }
  const data = body.data ?? {};
  if (action === "logout") return new Response(null, { status: 204, headers });
  if (action === "token" || action === "verify") return Response.json(data.session ?? data, { status: res.status, headers });
  if (action === "signup") return Response.json(data.session ?? data.user ?? data, { status: res.status, headers });
  if (action === "user" || action === "update") return Response.json(data.user ?? data, { status: res.status, headers });
  return Response.json(data, { status: res.status, headers });
};
