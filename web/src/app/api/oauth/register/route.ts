import { isMcpEnabled, jsonResponse, notFound, oauthErrorResponse, preflight } from "@/lib/mcp/http";
import { OAuthError, parseClientRegistration, registerOAuthClient } from "@/lib/mcp/oauth";

/**
 * RFC 7591 動態註冊：AI 工具自行登記名稱與回傳網址。
 * 註冊本身不給任何權限，之後仍須管理員登入同意才拿得到 token。
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  try {
    const text = await request.text();
    if (text.length > 16 * 1024) throw new OAuthError("invalid_client_metadata", "metadata too large");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new OAuthError("invalid_client_metadata", "invalid JSON body");
    }
    const input = parseClientRegistration(body);
    return jsonResponse(await registerOAuthClient(input), 201);
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
