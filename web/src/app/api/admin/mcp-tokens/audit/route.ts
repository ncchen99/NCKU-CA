import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import { listMcpAuditLogs } from "@/lib/mcp/audit";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    const limit = Number(request.nextUrl.searchParams.get("limit") ?? 100);
    const logs = await listMcpAuditLogs(Number.isFinite(limit) ? limit : 100);
    return NextResponse.json({ logs }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "取得 MCP 稽核紀錄失敗" },
      { status: 500 },
    );
  }
}
