import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import {
  createMcpToken,
  listMcpTokens,
  MCP_TOKEN_DEFAULT_TTL_DAYS,
  MCP_TOKEN_MAX_TTL_DAYS,
} from "@/lib/mcp/tokens";
import { DEFAULT_MCP_SCOPES, MCP_SCOPES, MCP_SCOPE_DESCRIPTIONS } from "@/lib/mcp/scopes";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    const tokens = await listMcpTokens();
    return NextResponse.json(
      {
        enabled: process.env.MCP_ENABLED === "true",
        tokens,
        scopes: MCP_SCOPES.map((scope) => ({ scope, ...MCP_SCOPE_DESCRIPTIONS[scope] })),
        default_scopes: DEFAULT_MCP_SCOPES,
        default_ttl_days: MCP_TOKEN_DEFAULT_TTL_DAYS,
        max_ttl_days: MCP_TOKEN_MAX_TTL_DAYS,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "取得 MCP 金鑰失敗" },
      { status: 500 },
    );
  }
}

/** 建立金鑰。明文金鑰只會在這個回應出現一次。 */
export async function POST(request: NextRequest) {
  const session = await verifyAdmin();
  if (!session) return unauthorizedResponse();

  try {
    const body = (await request.json()) as {
      name?: unknown;
      scopes?: unknown;
      ttl_days?: unknown;
    };
    const { token, record } = await createMcpToken({
      name: typeof body.name === "string" ? body.name : "",
      ownerUid: session.uid,
      ownerEmail: session.email,
      scopes: body.scopes,
      ttlDays: body.ttl_days,
    });
    return NextResponse.json(
      { token, record },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "建立 MCP 金鑰失敗" },
      { status: 400 },
    );
  }
}
