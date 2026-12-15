import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import { revokeOAuthGrant } from "@/lib/mcp/oauth";

type RouteContext = { params: Promise<{ grantId: string }> };

/** 撤銷某個 AI 工具的授權：存取 token 立即失效，refresh token 也無法再換新 */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    const { grantId } = await context.params;
    const revoked = await revokeOAuthGrant(grantId, `admin:${session.uid}`);
    if (!revoked) {
      return NextResponse.json({ error: "找不到這個授權" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "撤銷授權失敗" },
      { status: 500 },
    );
  }
}
