import { isMcpEnabled, jsonResponse, notFound, preflight, requestOrigin } from "@/lib/mcp/http";
import { protectedResourceMetadata } from "@/lib/mcp/oauth";

/** RFC 9728：告訴 AI 工具 MCP 端點由哪個授權伺服器保護 */
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  if (!isMcpEnabled()) return notFound();
  return jsonResponse(protectedResourceMetadata(requestOrigin(request)), 200, {
    "Cache-Control": "public, max-age=300",
  });
}

export const OPTIONS = preflight;
