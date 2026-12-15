import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import { revokeMcpToken } from "@/lib/mcp/tokens";

type RouteContext = { params: Promise<{ tokenId: string }> };

/** 撤銷金鑰（保留紀錄供稽核，不刪除文件） */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    const { tokenId } = await context.params;
    const revoked = await revokeMcpToken(tokenId);
    if (!revoked) {
      return NextResponse.json({ error: "找不到這把金鑰" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "撤銷 MCP 金鑰失敗" },
      { status: 500 },
    );
  }
}
