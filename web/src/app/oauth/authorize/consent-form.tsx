"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

interface ScopeOption {
  scope: string;
  label: string;
  description: string;
  risky: boolean;
}

export type RedirectKind = "loopback" | "web" | "app";

interface ConsentFormProps {
  clientName: string;
  redirectUri: string;
  redirectHost: string;
  redirectKind: RedirectKind;
  adminEmail: string;
  params: Record<string, string>;
  requestedScopes: string[];
  scopes: ScopeOption[];
}

export function ConsentForm({
  clientName,
  redirectUri,
  redirectHost,
  redirectKind,
  adminEmail,
  params,
  requestedScopes,
  scopes,
}: ConsentFormProps) {
  // 只預先勾選低風險的權限；發布、刪除、讀取個資一定要管理員自己勾
  const riskyScopes = new Set(scopes.filter((s) => s.risky).map((s) => s.scope));
  const [selected, setSelected] = useState<string[]>(() =>
    requestedScopes.filter((scope) => !riskyScopes.has(scope)),
  );
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"approve" | "deny" | null>(null);

  const toggle = (scope: string) =>
    setSelected((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));

  const submit = async (decision: "approve" | "deny") => {
    if (decision === "approve" && selected.length === 0) {
      setError("請至少勾選一個權限");
      return;
    }
    setSubmitting(decision);
    setError(null);
    try {
      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params, decision, scopes: selected }),
      });
      const body = (await response.json().catch(() => ({}))) as { redirect_to?: string; error?: string };
      if (!response.ok || !body.redirect_to) {
        setError(body.error ?? "授權失敗，請回到 AI 工具重新連線");
        return;
      }
      setDone(decision);
      window.location.assign(body.redirect_to);
    } catch {
      setError("網路連線失敗，請再試一次");
    } finally {
      setSubmitting(null);
    }
  };

  if (done) {
    return (
      <div className="rounded-lg bg-white p-6 shadow-[0_0_0_1px_rgba(10,10,10,0.08)]">
        <h1 className="text-lg font-semibold text-neutral-950">
          {done === "approve" ? "已授權，可以回到 AI 工具了" : "已拒絕這次連線"}
        </h1>
        <p className="mt-2 text-sm text-neutral-600">這個分頁可以關掉。之後可在後台「AI 代理人」頁面隨時撤銷授權。</p>
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-white p-6 shadow-[0_0_0_1px_rgba(10,10,10,0.08)]">
      <p className="text-[13px] text-neutral-500">成大社聯會後台</p>
      <h1 className="mt-1 text-lg font-semibold text-neutral-950">
        允許「{clientName}」以你的身分操作後台？
      </h1>
      <p className="mt-2 text-[13px] text-neutral-500">
        工具名稱由工具自行填寫，不代表真的是它。請確認這是你剛剛在電腦上要連線的 AI 工具。
      </p>
      <div
        className={`mt-3 rounded-lg px-3 py-2 text-[13px] ${
          redirectKind === "loopback" ? "bg-neutral-50 text-neutral-600" : "bg-amber-50 text-amber-800"
        }`}
      >
        {redirectKind === "loopback" && <>授權後會交給這台電腦上的程式（{redirectHost}）。</>}
        {redirectKind === "web" && (
          <>
            授權後，存取權會交給 <span className="font-semibold">{redirectHost}</span> 這個網站。如果你不認得這個網站，請按拒絕。
          </>
        )}
        {redirectKind === "app" && (
          <>授權後會交給電腦上註冊了「{redirectHost}」的應用程式。如果你沒有剛從這個 App 發起連線，請按拒絕。</>
        )}
        <span className="mt-1 block break-all font-mono text-[11px] opacity-80">{redirectUri}</span>
      </div>
      <p className="mt-1 text-[13px] text-neutral-500">登入帳號：{adminEmail || "—"}</p>

      <div className="mt-5">
        <p className="text-sm font-medium text-neutral-950">它可以做的事</p>
        <p className="mt-0.5 text-[12px] text-neutral-500">
          預設只有讀取和寫草稿。標紅色的權限不會自動勾選，請只在需要時自己勾。
        </p>
        <div className="mt-3 space-y-2">
          {scopes.map((scope) => (
            <label key={scope.scope} className="flex cursor-pointer items-start gap-3 rounded-lg px-1 py-1">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={selected.includes(scope.scope)}
                onChange={() => toggle(scope.scope)}
              />
              <span>
                <span className="text-sm text-neutral-950">{scope.label}</span>
                {scope.risky && (
                  <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[11px] text-red-700">
                    影響公開網站或個資
                  </span>
                )}
                {scope.risky && requestedScopes.includes(scope.scope) && !selected.includes(scope.scope) && (
                  <span className="ml-2 text-[11px] text-neutral-500">工具有要求</span>
                )}
                <span className="block text-[12px] text-neutral-500">{scope.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</p>}

      <p className="mt-5 text-[12px] text-neutral-500">
        授權最長 90 天，每次操作都會留下紀錄，可在後台「AI 代理人」頁面隨時撤銷。
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => submit("deny")} disabled={submitting !== null}>
          {submitting === "deny" ? "處理中…" : "拒絕"}
        </Button>
        <Button onClick={() => submit("approve")} disabled={submitting !== null}>
          {submitting === "approve" ? "處理中…" : "允許"}
        </Button>
      </div>
    </div>
  );
}
