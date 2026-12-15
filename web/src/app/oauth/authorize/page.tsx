import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { verifyAdmin } from "@/lib/admin-auth";
import { createLoginHref } from "@/lib/login-redirect";
import { isMcpEnabled, originFromHeaders } from "@/lib/mcp/http";
import { mcpResourceUrl, validateAuthorizeRequest } from "@/lib/mcp/oauth";
import { MCP_SCOPES, MCP_SCOPE_DESCRIPTIONS } from "@/lib/mcp/scopes";
import { verifyUserSession } from "@/lib/session-auth";
import { ConsentForm, type RedirectKind } from "./consent-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "授權 AI 工具",
  robots: { index: false, follow: false },
};

const PASSTHROUGH_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

type SearchParams = Record<string, string | string[] | undefined>;

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg items-center px-6 py-16">
      <div className="w-full rounded-lg bg-white p-6 shadow-[0_0_0_1px_rgba(10,10,10,0.08)]">
        <h1 className="text-lg font-semibold text-neutral-950">{title}</h1>
        <div className="mt-2 text-sm text-neutral-600">{children}</div>
      </div>
    </main>
  );
}

function describeRedirect(uri: string): { host: string; kind: RedirectKind } {
  try {
    const url = new URL(uri);
    if (url.protocol === "http:") return { host: url.host, kind: "loopback" };
    if (url.protocol === "https:") return { host: url.host, kind: "web" };
    return { host: url.protocol.replace(/:$/, ""), kind: "app" };
  } catch {
    return { host: uri, kind: "web" };
  }
}

export default async function OAuthAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  if (!isMcpEnabled()) notFound();

  const params = await searchParams;
  const origin = originFromHeaders(await headers());
  const validation = await validateAuthorizeRequest(params, mcpResourceUrl(origin));

  // 錯誤一律顯示在本站，不在使用者看到同意頁之前導到外部網址（避免被當成 open redirect）
  if (!validation.ok) {
    return (
      <Notice title="無法授權">
        {validation.kind === "redirect"
          ? `AI 工具送來的授權要求格式不正確（${validation.message}），請回到工具重新連線。`
          : validation.message}
      </Notice>
    );
  }

  const passthrough: Record<string, string> = {};
  for (const key of PASSTHROUGH_PARAMS) {
    const value = params[key];
    if (typeof value === "string") passthrough[key] = value;
  }

  const session = await verifyUserSession();
  if (!session) {
    redirect(createLoginHref("/oauth/authorize", new URLSearchParams(passthrough).toString()));
  }

  const admin = await verifyAdmin();
  if (!admin) {
    return (
      <Notice title="只有管理員可以授權">
        你目前登入的帳號（{session.email || "未知"}）不是社聯會後台管理員，無法讓 AI 工具連線。
      </Notice>
    );
  }

  const target = describeRedirect(validation.request.redirectUri);

  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <ConsentForm
        clientName={validation.client.client_name}
        redirectUri={validation.request.redirectUri}
        redirectHost={target.host}
        redirectKind={target.kind}
        adminEmail={admin.email}
        params={passthrough}
        requestedScopes={validation.request.scopes}
        scopes={MCP_SCOPES.map((scope) => ({ scope, ...MCP_SCOPE_DESCRIPTIONS[scope] }))}
      />
    </main>
  );
}
