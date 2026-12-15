import { isMcpEnabled, jsonResponse, notFound, oauthErrorResponse, preflight, readParams } from "@/lib/mcp/http";
import { revokeOAuthToken } from "@/lib/mcp/oauth";

/** RFC 7009：AI 工具登出時撤銷 token；不論 token 是否存在都回 200 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  try {
    const params = await readParams(request);
    await revokeOAuthToken(params.token, params.client_id);
    return jsonResponse({});
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
