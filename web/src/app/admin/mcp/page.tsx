"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyIcon, ClipboardDocumentIcon, CpuChipIcon } from "@heroicons/react/24/outline";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  AdminPageHeader,
  AdminErrorState,
  AdminEmptyState,
  AdminErrorBanner,
  ConfirmDialog,
  FormField,
  FormModal,
} from "@/components/admin/shared";
import { adminFetch } from "@/lib/admin-utils";
import { toast } from "@/components/ui/use-toast";

interface ScopeInfo {
  scope: string;
  label: string;
  description: string;
  risky: boolean;
}

interface TokenRecord {
  id: string;
  name: string;
  owner_email: string;
  scopes: string[];
  token_hint: string;
  created_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

interface TokensResponse {
  enabled: boolean;
  tokens: TokenRecord[];
  scopes: ScopeInfo[];
  default_scopes: string[];
  default_ttl_days: number;
  max_ttl_days: number;
}

interface GrantRecord {
  id: string;
  client_name: string;
  redirect_host: string;
  owner_email: string;
  scopes: string[];
  created_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

interface AuditLog {
  id: string;
  token_name: string;
  tool: string;
  outcome: "ok" | "error" | "denied";
  target_id: string | null;
  message: string | null;
  at: string | null;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function tokenState(token: Pick<TokenRecord, "revoked_at" | "expires_at">): { label: string; variant: "success" | "warning" | "neutral" } {
  if (token.revoked_at) return { label: "已撤銷", variant: "neutral" };
  if (token.expires_at && new Date(token.expires_at).getTime() <= Date.now()) {
    return { label: "已過期", variant: "neutral" };
  }
  return { label: "有效", variant: "success" };
}

const OUTCOME_LABEL: Record<AuditLog["outcome"], string> = {
  ok: "成功",
  error: "失敗",
  denied: "權限不足",
};

export default function McpTokensPage() {
  const [data, setData] = useState<TokensResponse | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [grants, setGrants] = useState<GrantRecord[]>([]);
  const [revokeGrantTarget, setRevokeGrantTarget] = useState<GrantRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [ttlDays, setTtlDays] = useState("30");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [newToken, setNewToken] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<TokenRecord | null>(null);
  const [revokeLoading, setRevokeLoading] = useState(false);

  const endpoint = useMemo(
    () => (typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`),
    [],
  );

  const fetchAll = useCallback(async (background = false) => {
    if (!background) {
      setLoading(true);
      setError(null);
    }
    try {
      const [tokens, audit, oauth] = await Promise.all([
        adminFetch<TokensResponse>("/api/admin/mcp-tokens"),
        adminFetch<{ logs: AuditLog[] }>("/api/admin/mcp-tokens/audit?limit=50"),
        adminFetch<{ grants: GrantRecord[] }>("/api/admin/mcp-oauth-grants"),
      ]);
      setData(tokens);
      setLogs(audit.logs);
      setGrants(oauth.grants);
    } catch (err) {
      const message = err instanceof Error ? err.message : "無法載入 MCP 金鑰";
      if (background) toast(message, "error");
      else setError(message);
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const openCreate = () => {
    setName("");
    setTtlDays(String(data?.default_ttl_days ?? 30));
    setSelectedScopes(data?.default_scopes ?? []);
    setCreateError(null);
    setCreateOpen(true);
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleCreate = async () => {
    if (!name.trim()) {
      setCreateError("請為金鑰命名，例如「NCC 的 Claude」");
      return;
    }
    if (selectedScopes.length === 0) {
      setCreateError("請至少選擇一個權限");
      return;
    }
    setCreateLoading(true);
    setCreateError(null);
    try {
      const result = await adminFetch<{ token: string }>("/api/admin/mcp-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes: selectedScopes,
          ttl_days: Number(ttlDays),
        }),
      });
      setCreateOpen(false);
      setNewToken(result.token);
      await fetchAll(true);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "建立失敗");
    } finally {
      setCreateLoading(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevokeLoading(true);
    try {
      await adminFetch(`/api/admin/mcp-tokens/${revokeTarget.id}`, { method: "DELETE" });
      toast("金鑰已撤銷", "success");
      setRevokeTarget(null);
      await fetchAll(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : "撤銷失敗", "error");
    } finally {
      setRevokeLoading(false);
    }
  };

  const handleRevokeGrant = async () => {
    if (!revokeGrantTarget) return;
    setRevokeLoading(true);
    try {
      await adminFetch(`/api/admin/mcp-oauth-grants/${revokeGrantTarget.id}`, { method: "DELETE" });
      toast("已撤銷這個 AI 工具的授權", "success");
      setRevokeGrantTarget(null);
      await fetchAll(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : "撤銷失敗", "error");
    } finally {
      setRevokeLoading(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("已複製", "success");
    } catch {
      toast("複製失敗，請手動選取", "error");
    }
  };

  const scopeLabel = (scope: string) =>
    data?.scopes.find((s) => s.scope === scope)?.label ?? scope;

  return (
    <>
      <AdminPageHeader
        title="AI 代理人（MCP）"
        subtitle="讓 Claude 等 AI 代理人透過 MCP 協助撰寫文章與表單草稿；每個授權和金鑰都可隨時撤銷"
        count={!loading && !error ? data?.tokens.length : undefined}
        action={
          <Button onClick={openCreate} disabled={loading || !!error}>
            建立金鑰
          </Button>
        }
      />

      {loading ? (
        <div className="mt-6 h-32 animate-pulse rounded-xl bg-neutral-100" />
      ) : error ? (
        <div className="mt-6">
          <AdminErrorState message={error} onRetry={fetchAll} />
        </div>
      ) : data ? (
        <div className="mt-6 space-y-6">
          {!data.enabled && (
            <AdminErrorBanner message="MCP 端點目前未啟用。需在部署環境變數設定 MCP_ENABLED=true 並重新部署後，AI 工具才能連線。" />
          )}

          <Card className="p-5">
            <p className="text-sm font-semibold text-neutral-950">連線資訊</p>
            <p className="mt-1 text-[13px] text-neutral-500">
              在 AI 工具新增「遠端 HTTP」MCP 伺服器，網址填下面這個。支援 MCP 登入的工具（Claude、Claude
              Code、Cursor 等）會自動開啟登入頁，用管理員帳號登入並勾選權限就完成。
              不支援登入的工具，再到下方建立金鑰，並在 Header 加上
              <code className="mx-1 rounded bg-neutral-100 px-1">Authorization: Bearer 你的金鑰</code>。
            </p>
            <div className="mt-3 flex items-center gap-2">
              <code className="flex-1 truncate rounded-lg bg-neutral-950/[0.03] px-3 py-2 text-[13px] ring-1 ring-inset ring-neutral-950/5">
                {endpoint}
              </code>
              <button
                type="button"
                onClick={() => copy(endpoint)}
                className="rounded-full p-2 text-neutral-500 hover:bg-neutral-100"
                aria-label="複製網址"
              >
                <ClipboardDocumentIcon className="h-4 w-4" />
              </button>
            </div>
          </Card>

          <div>
            <p className="text-sm font-semibold text-neutral-950">已登入授權的 AI 工具</p>
            {grants.length === 0 ? (
              <p className="mt-2 text-[13px] text-neutral-500">還沒有 AI 工具透過登入取得授權。</p>
            ) : (
              <div className="mt-3 space-y-3">
                {grants.map((grant) => {
                  const state = tokenState(grant);
                  const active = state.label === "有效";
                  return (
                    <Card key={grant.id} className="px-5 py-4">
                      <div className="flex items-start gap-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100">
                          <CpuChipIcon className="h-5 w-5 text-neutral-500" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-neutral-950">{grant.client_name}</h3>
                            <Badge variant={state.variant}>{state.label}</Badge>
                            <span className="font-mono text-[12px] text-neutral-400">{grant.redirect_host}</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {grant.scopes.map((scope) => (
                              <span
                                key={scope}
                                className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-600"
                              >
                                {scopeLabel(scope)}
                              </span>
                            ))}
                          </div>
                          <p className="mt-2 text-[12px] text-neutral-400">
                            授權者 {grant.owner_email || "—"} · 授權於 {formatDateTime(grant.created_at)} · 到期{" "}
                            {formatDateTime(grant.expires_at)} · 最後使用 {formatDateTime(grant.last_used_at)}
                          </p>
                        </div>
                        {active && (
                          <button
                            type="button"
                            onClick={() => setRevokeGrantTarget(grant)}
                            className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                          >
                            撤銷
                          </button>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          <p className="text-sm font-semibold text-neutral-950">手動金鑰</p>
          {data.tokens.length === 0 ? (
            <AdminEmptyState message="尚未建立任何 MCP 金鑰" />
          ) : (
            <div className="space-y-3">
              {data.tokens.map((token) => {
                const state = tokenState(token);
                const active = state.label === "有效";
                return (
                  <Card key={token.id} className="px-5 py-4">
                    <div className="flex items-start gap-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100">
                        <KeyIcon className="h-5 w-5 text-neutral-500" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-neutral-950">{token.name}</h3>
                          <Badge variant={state.variant}>{state.label}</Badge>
                          <span className="font-mono text-[12px] text-neutral-400">{token.token_hint}</span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {token.scopes.map((scope) => (
                            <span
                              key={scope}
                              className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-600"
                            >
                              {scopeLabel(scope)}
                            </span>
                          ))}
                        </div>
                        <p className="mt-2 text-[12px] text-neutral-400">
                          建立者 {token.owner_email || "—"} · 建立於 {formatDateTime(token.created_at)} · 到期{" "}
                          {formatDateTime(token.expires_at)} · 最後使用 {formatDateTime(token.last_used_at)}
                        </p>
                      </div>
                      {active && (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(token)}
                          className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                        >
                          撤銷
                        </button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          <div>
            <p className="text-sm font-semibold text-neutral-950">最近 50 筆操作紀錄</p>
            {logs.length === 0 ? (
              <p className="mt-2 text-[13px] text-neutral-500">還沒有任何 MCP 操作。</p>
            ) : (
              <Card className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] text-neutral-500">
                    <tr>
                      <th className="px-4 py-2 font-medium">時間</th>
                      <th className="px-4 py-2 font-medium">金鑰</th>
                      <th className="px-4 py-2 font-medium">工具</th>
                      <th className="px-4 py-2 font-medium">結果</th>
                      <th className="px-4 py-2 font-medium">對象</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id} className="border-t border-border align-top">
                        <td className="whitespace-nowrap px-4 py-2 text-neutral-500">{formatDateTime(log.at)}</td>
                        <td className="px-4 py-2">{log.token_name}</td>
                        <td className="px-4 py-2 font-mono text-[12px]">{log.tool}</td>
                        <td className="px-4 py-2" title={log.message ?? undefined}>
                          <span className={log.outcome === "ok" ? "text-emerald-700" : "text-red-600"}>
                            {OUTCOME_LABEL[log.outcome]}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-[12px] text-neutral-500">{log.target_id ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        </div>
      ) : null}

      <FormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
        title="建立 MCP 金鑰"
        submitLabel="建立"
        loading={createLoading}
      >
        {createError && <AdminErrorBanner message={createError} />}
        <FormField
          label="名稱"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如：NCC 的 Claude Code"
          hint="方便日後辨識是誰在用、要撤銷哪一把"
        />
        <FormField
          label="有效天數"
          type="number"
          min={1}
          max={data?.max_ttl_days ?? 90}
          value={ttlDays}
          onChange={(e) => setTtlDays(e.target.value)}
          hint={`最長 ${data?.max_ttl_days ?? 90} 天，到期後需重新建立`}
        />
        <div>
          <p className="text-sm font-medium text-neutral-950">權限</p>
          <p className="mt-0.5 text-[12px] text-neutral-500">
            預設只能讀取和寫草稿。標示「影響公開網站」的權限請只在需要時勾選。
          </p>
          <div className="mt-3 space-y-2">
            {data?.scopes.map((scope) => (
              <label key={scope.scope} className="flex cursor-pointer items-start gap-3 rounded-lg px-1 py-1">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={selectedScopes.includes(scope.scope)}
                  onChange={() => toggleScope(scope.scope)}
                />
                <span>
                  <span className="text-sm text-neutral-950">{scope.label}</span>
                  {scope.risky && (
                    <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[11px] text-red-700">
                      影響公開網站或個資
                    </span>
                  )}
                  <span className="block text-[12px] text-neutral-500">{scope.description}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      </FormModal>

      <Modal open={!!newToken} onClose={() => setNewToken(null)} title="金鑰已建立">
        <p className="text-sm text-neutral-600">
          這是唯一一次顯示完整金鑰，請現在複製並存到安全的地方（例如密碼管理器或 MCP 用戶端設定）。關閉後只能撤銷再重建。
        </p>
        <div className="mt-4 flex items-center gap-2">
          <code className="flex-1 break-all rounded-lg bg-neutral-950/[0.03] px-3 py-2 text-[13px] ring-1 ring-inset ring-neutral-950/5">
            {newToken}
          </code>
          <button
            type="button"
            onClick={() => newToken && copy(newToken)}
            className="rounded-full p-2 text-neutral-500 hover:bg-neutral-100"
            aria-label="複製金鑰"
          >
            <ClipboardDocumentIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-6 flex justify-end">
          <Button onClick={() => setNewToken(null)}>我已複製</Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        onConfirm={handleRevoke}
        title={`撤銷「${revokeTarget?.name ?? ""}」？`}
        description="撤銷後使用這把金鑰的 AI 代理人會立即失去存取權，無法復原。"
        confirmLabel="撤銷"
        variant="danger"
        loading={revokeLoading}
      />

      <ConfirmDialog
        open={!!revokeGrantTarget}
        onClose={() => setRevokeGrantTarget(null)}
        onConfirm={handleRevokeGrant}
        title={`撤銷「${revokeGrantTarget?.client_name ?? ""}」的授權？`}
        description="撤銷後這個 AI 工具會立即失去存取權，要再使用需重新登入授權。"
        confirmLabel="撤銷"
        variant="danger"
        loading={revokeLoading}
      />
    </>
  );
}
