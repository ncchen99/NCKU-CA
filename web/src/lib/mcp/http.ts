import { OAuthError } from "@/lib/mcp/oauth";

/** MCP 與 OAuth 端點共用的 HTTP 小工具 */

export function isMcpEnabled(): boolean {
  return process.env.MCP_ENABLED === "true";
}

/** 對外網址的 origin（Vercel 上 request.url 即實際網域） */
export function requestOrigin(request: Request): string {
  return new URL(request.url).origin;
}

/**
 * 這些端點只用 Bearer token 或 PKCE，不讀 cookie，開放跨來源呼叫是安全的，
 * 也讓在瀏覽器裡執行的 MCP 工具（例如 MCP Inspector）能連線。
 */
export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export function notFound(): Response {
  return new Response("Not Found", { status: 404 });
}

export function preflight(): Response {
  if (!isMcpEnabled()) return notFound();
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", Pragma: "no-cache", ...CORS_HEADERS, ...headers },
  });
}

export function oauthErrorResponse(error: unknown): Response {
  if (error instanceof OAuthError) {
    return jsonResponse({ error: error.code, error_description: error.message }, error.status);
  }
  console.error("[mcp-oauth] unexpected error", error);
  return jsonResponse({ error: "server_error", error_description: "internal error" }, 500);
}

/** 讀取 application/x-www-form-urlencoded（OAuth 標準）或 JSON 的參數 */
export async function readParams(request: Request): Promise<Record<string, string>> {
  const contentType = request.headers.get("content-type") ?? "";
  const text = await request.text();
  if (text.length > 16 * 1024) throw new OAuthError("invalid_request", "request body too large");
  if (contentType.includes("application/json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new OAuthError("invalid_request", "invalid JSON body");
    }
    const result: Record<string, string> = {};
    if (parsed && typeof parsed === "object") {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "string") result[key] = value;
      }
    }
    return result;
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** Server Component 沒有 request.url，依轉發 header 推回對外 origin（與 request.url 一致） */
export function originFromHeaders(headers: Headers): string {
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host") || "localhost:3000";
  const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : isLocal ? "http" : "https";
  return `${proto}://${host}`;
}
