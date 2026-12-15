import { isMcpEnabled, jsonResponse, notFound, oauthErrorResponse, preflight, readParams } from "@/lib/mcp/http";
import { OAuthError, exchangeAuthorizationCode, refreshAccessToken } from "@/lib/mcp/oauth";

/** OAuth token 端點：授權碼（PKCE）換 token、refresh token 換新 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  try {
    const params = await readParams(request);
    if (params.grant_type === "authorization_code") {
      return jsonResponse(
        await exchangeAuthorizationCode({
          code: params.code,
          clientId: params.client_id,
          redirectUri: params.redirect_uri,
          codeVerifier: params.code_verifier,
          resource: params.resource,
        }),
      );
    }
    if (params.grant_type === "refresh_token") {
      return jsonResponse(
        await refreshAccessToken({
          refreshToken: params.refresh_token,
          clientId: params.client_id,
          scope: params.scope,
        }),
      );
    }
    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
