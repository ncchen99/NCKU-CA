import { NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import { listOAuthGrants } from "@/lib/mcp/oauth";

/** 列出 AI 工具經登入同意取得的授權 */
export async function GET() {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    return NextResponse.json({ grants: await listOAuthGrants() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "無法載入已授權的 AI 工具" },
      { status: 500 },
    );
  }
}
