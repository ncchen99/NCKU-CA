import { verifyAdmin } from "@/lib/admin-auth";
import { isMcpEnabled, notFound, requestOrigin } from "@/lib/mcp/http";
import {
  appendQuery,
  createAuthorizationCode,
  mcpResourceUrl,
  validateAuthorizeRequest,
} from "@/lib/mcp/oauth";
import { normalizeScopes } from "@/lib/mcp/scopes";

/**
 * 同意頁按下「允許」或「拒絕」後呼叫。
 *
 * - 以後台 session cookie 驗證管理員，proxy.ts 會擋掉跨來源請求（CSRF）。
 * - 重新驗證整個授權請求，不信任同意頁送來以外的任何狀態。
 * - 回傳 JSON 的導回網址，由頁面導過去（CSP form-action 'self' 會擋表單直接轉址）。
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();

  const admin = await verifyAdmin();
  if (!admin) return json({ error: "只有管理員可以授權 AI 工具，請重新登入" }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "請求格式錯誤" }, 400);
  }

  const params: Record<string, string> = {};
  const raw = body.params;
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string") params[key] = value;
    }
  }

  const validation = await validateAuthorizeRequest(params, mcpResourceUrl(requestOrigin(request)));
  if (!validation.ok) {
    if (validation.kind === "redirect") return json({ redirect_to: validation.redirectTo });
    return json({ error: validation.message }, 400);
  }
  const { request: authRequest } = validation;

  if (body.decision !== "approve") {
    return json({
      redirect_to: appendQuery(authRequest.redirectUri, {
        error: "access_denied",
        error_description: "the administrator denied the request",
        state: authRequest.state,
      }),
    });
  }

  const scopes = normalizeScopes(body.scopes);
  if (scopes.length === 0) return json({ error: "請至少勾選一個權限" }, 400);

  const code = await createAuthorizationCode({
    request: authRequest,
    scopes,
    ownerUid: admin.uid,
    ownerEmail: admin.email,
  });

  return json({
    redirect_to: appendQuery(authRequest.redirectUri, {
      code,
      state: authRequest.state,
      iss: requestOrigin(request),
    }),
  });
}
