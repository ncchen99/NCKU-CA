import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcpRequest } from "@/lib/mcp/tokens";
import { buildMcpServer } from "@/lib/mcp/server";
import { CORS_HEADERS, isMcpEnabled, preflight, requestOrigin } from "@/lib/mcp/http";
import { protectedResourceMetadataUrl } from "@/lib/mcp/oauth";

/**
 * 後台 MCP server（Streamable HTTP，無狀態、JSON 回應）。
 *
 * - 預設關閉：需在環境變數設定 MCP_ENABLED=true 才會啟用。
 * - 只接受 Authorization: Bearer <MCP 金鑰或 OAuth 存取 token>，完全不讀 cookie，
 *   所以不受瀏覽器 CSRF 影響（proxy.ts 對此路徑略過同源檢查）。
 * - 未帶有效 token 時回 401，並在 WWW-Authenticate 指向 OAuth metadata，
 *   支援 MCP 授權規格的工具會自動走登入流程。
 * 設計說明見 specs/mcp-server.md。
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 1024 * 1024;

function jsonRpcError(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
    { status, headers: { "Cache-Control": "no-store", ...CORS_HEADERS, ...headers } },
  );
}

export async function POST(request: Request) {
  if (!isMcpEnabled()) return new Response("Not Found", { status: 404 });

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonRpcError(413, "請求內容太大");
  }

  const auth = await authenticateMcpRequest(request.headers.get("authorization"));
  if (!auth.ok) {
    const headers: Record<string, string> = {};
    if (auth.status === 401) {
      const metadataUrl = protectedResourceMetadataUrl(requestOrigin(request));
      headers["WWW-Authenticate"] =
        `Bearer realm="nckuca-mcp", error="invalid_token", resource_metadata="${metadataUrl}"`;
    }
    if (auth.retryAfterSec) headers["Retry-After"] = String(auth.retryAfterSec);
    return jsonRpcError(auth.status, auth.error, headers);
  }

  const server = buildMcpServer(auth.context);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    // 沒有 Content-Length（chunked）時也在讀取中途擋下過大的請求
    maxRequestBodySize: MAX_BODY_BYTES,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", "no-store");
    for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value);
    return response;
  } catch (error) {
    console.error("[mcp] request failed", error);
    return jsonRpcError(500, "MCP server 發生錯誤");
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

/** 無狀態模式不提供 SSE 串流與 session 刪除 */
function methodNotAllowed() {
  if (!isMcpEnabled()) return new Response("Not Found", { status: 404 });
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = preflight;
