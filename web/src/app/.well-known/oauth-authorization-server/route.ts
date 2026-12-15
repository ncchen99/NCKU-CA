import { isMcpEnabled, jsonResponse, notFound, preflight, requestOrigin } from "@/lib/mcp/http";
import { authorizationServerMetadata } from "@/lib/mcp/oauth";

/** RFC 8414：授權伺服器的端點與支援的流程 */
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  if (!isMcpEnabled()) return notFound();
  return jsonResponse(authorizationServerMetadata(requestOrigin(request)), 200, {
    "Cache-Control": "public, max-age=300",
  });
}

export const OPTIONS = preflight;
