"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EyeIcon } from "@heroicons/react/24/outline";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AdminErrorBanner,
  AdminErrorState,
  AdminSpinnerLoading,
  ConfirmDialog,
} from "@/components/admin/shared";
import { FormFieldEditor } from "@/components/admin/form-field-editor";
import {
  FormSettingsPanel,
  FormSettingsSummary,
} from "@/components/admin/form-settings-panel";
import { adminFetch } from "@/lib/admin-utils";
import { getAdminFormById } from "@/lib/client-firestore";
import { getFormTemplate } from "@/lib/form-templates";
import {
  EMPTY_DRAFT,
  FORM_STATUS_LABELS,
  FORM_TYPE_OPTIONS,
  draftFromForm,
  draftFromTemplate,
  draftToRequestBody,
  type FormDraft,
} from "@/lib/form-draft";
import { toast } from "@/components/ui/use-toast";

type EditorTab = "questions" | "settings";

interface FormEditorProps {
  /** 編輯既有表單時傳入；沒有就是建立新表單 */
  formId?: string;
  /** 建立新表單時套用的模板 key */
  templateKey?: string;
}

const LIST_HREF = "/admin/forms";

function initialDraft(templateKey?: string): FormDraft {
  if (!templateKey) return EMPTY_DRAFT;
  const template = getFormTemplate(templateKey);
  return template ? draftFromTemplate(template) : EMPTY_DRAFT;
}

/**
 * 表單編輯頁：取代原本的彈出視窗，像 Google 表單一樣用整頁編輯。
 * 上方固定列放返回、表單名稱、狀態和儲存，下面是「問題 / 設定」兩個分頁。
 */
export function FormEditor({ formId, templateKey }: FormEditorProps) {
  const router = useRouter();
  const isNew = !formId;

  const [draft, setDraft] = useState<FormDraft>(() => initialDraft(templateKey));
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    isNew ? null : JSON.stringify(initialDraft(templateKey)),
  );
  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [tab, setTab] = useState<EditorTab>("questions");
  const [titleMissing, setTitleMissing] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!formId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const form = (await getAdminFormById(formId)) as unknown as Record<string, unknown> | null;
      if (!form) throw new Error("表單不存在或已被刪除");
      const next = draftFromForm(form);
      setDraft(next);
      setSavedSnapshot(JSON.stringify(next));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "載入表單資料失敗");
    } finally {
      setLoading(false);
    }
  }, [formId]);

  useEffect(() => {
    load();
  }, [load]);

  // 新表單一開始就算「有未儲存的內容」，只要使用者動過或套用了模板
  const dirty = useMemo(() => {
    if (loading || loadError) return false;
    if (savedSnapshot === null) {
      return JSON.stringify(draft) !== JSON.stringify(EMPTY_DRAFT) || !!templateKey;
    }
    return JSON.stringify(draft) !== savedSnapshot;
  }, [draft, savedSnapshot, loading, loadError, templateKey]);

  /* ── 離開前提醒：關閉分頁、重新整理、點側邊欄或其他站內連結 ── */
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    }
    function onClickCapture(e: MouseEvent) {
      if (!dirtyRef.current) return;
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingHref(url.pathname + url.search + url.hash);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClickCapture, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClickCapture, true);
    };
  }, []);

  function updateDraft(patch: Partial<FormDraft>) {
    if (patch.title?.trim()) setTitleMissing(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  const handleSave = useCallback(async () => {
    if (saving) return;
    if (!draft.title.trim()) {
      setTitleMissing(true);
      setTab("questions");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const payload = draftToRequestBody(draft);
      // 編輯既有表單時關掉截止時間，要明確告訴伺服器移除，否則舊的截止時間會留著
      if (formId && !draft.closes_at) payload.closes_at = null;
      const body = JSON.stringify(payload);
      if (formId) {
        await adminFetch(`/api/admin/forms/${formId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body,
        });
        setSavedSnapshot(JSON.stringify(draft));
        toast("表單已儲存", "success");
      } else {
        const created = await adminFetch<{ id: string }>("/api/admin/forms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        dirtyRef.current = false;
        toast("表單已建立", "success");
        router.replace(`/admin/forms/${created.id}/edit`);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setSaving(false);
    }
  }, [draft, formId, router, saving]);

  // Ctrl/Cmd + S 儲存
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const status = FORM_STATUS_LABELS[draft.status] ?? FORM_STATUS_LABELS.draft;
  const saveLabel = saving ? "儲存中…" : isNew ? "建立表單" : "儲存";

  return (
    <>
      {/* ── 固定在上方的工具列：貼齊內容區左右邊緣，左側用麵包屑標示位置 ── */}
      <div className="sticky top-0 z-30 border-b border-border bg-white/95 px-8 backdrop-blur">
        <div className="flex items-center gap-4 pt-3">
          <nav aria-label="目前位置" className="flex min-w-0 flex-1 items-center gap-1.5">
            <Link
              href={LIST_HREF}
              className="shrink-0 rounded-md px-1.5 py-1 -ml-1.5 text-[14px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
            >
              表單管理
            </Link>
            <ChevronRightIcon className="h-4 w-4 shrink-0 text-neutral-300" aria-hidden="true" />
            <h1 className="truncate text-[15px] font-semibold text-neutral-950" aria-current="page">
              {draft.title.trim() || (isNew ? "新表單" : "未命名表單")}
            </h1>
            {!loading && !loadError && (
              <Badge variant={status.variant}>{status.label}</Badge>
            )}
            {dirty && (
              <span className="shrink-0 text-[12px] text-neutral-400">尚未儲存</span>
            )}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {formId && (
              <Link
                href={`/admin/forms/${formId}`}
                className="inline-flex h-[36px] items-center gap-1.5 rounded-full border border-border bg-white px-4 text-sm font-[450] text-neutral-700 transition-colors hover:bg-neutral-50"
              >
                <EyeIcon className="h-4 w-4" />
                預覽與回覆
              </Link>
            )}
            <Button
              onClick={handleSave}
              disabled={saving || loading || !!loadError || (!isNew && !dirty)}
            >
              {saveLabel}
            </Button>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-center gap-6">
          {(
            [
              { key: "questions", label: "問題", count: draft.fields.length },
              { key: "settings", label: "設定" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`-mb-px border-b-2 px-2 pb-2.5 pt-1 text-[14px] font-medium transition-colors ${tab === t.key
                ? "border-primary text-primary"
                : "border-transparent text-neutral-500 hover:text-neutral-800"
                }`}
            >
              {t.label}
              {"count" in t && t.count > 0 && (
                <span className="ml-1.5 text-[12px] font-normal text-neutral-400">
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="px-8 pt-6">
      {loading ? (
        <div className="flex min-h-[300px] items-center justify-center">
          <AdminSpinnerLoading message="正在載入表單..." />
        </div>
      ) : loadError ? (
        <AdminErrorState message={loadError} onRetry={load} />
      ) : (
        <div className="mx-auto max-w-3xl space-y-3 pb-16">
          {saveError && <AdminErrorBanner message={saveError} />}

          {tab === "questions" ? (
            <>
              {/* 標題卡：直接在這裡改名稱與說明，就像填寫者看到的樣子 */}
              <div className="overflow-hidden rounded-xl border border-border bg-white shadow-[0_1px_3px_rgba(10,10,10,0.04)]">
                <div className="h-2 bg-primary" />
                <div className="space-y-2 px-5 pb-4 pt-4 sm:px-6">
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) => updateDraft({ title: e.target.value })}
                    placeholder="未命名表單"
                    aria-label="表單名稱"
                    autoFocus={isNew}
                    className={`block w-full border-0 border-b bg-transparent px-0 pb-2 text-[24px] font-semibold tracking-tight text-neutral-950 outline-none transition-colors placeholder:text-neutral-300 focus:border-primary ${titleMissing ? "border-red-400" : "border-transparent hover:border-neutral-200"}`}
                  />
                  {titleMissing && (
                    <p className="text-xs text-red-500">請輸入表單名稱</p>
                  )}
                  <textarea
                    value={draft.description}
                    onChange={(e) => updateDraft({ description: e.target.value })}
                    placeholder="表單說明（選填）"
                    aria-label="表單說明"
                    rows={Math.min(6, Math.max(1, draft.description.split("\n").length))}
                    className="block w-full resize-none border-0 border-b border-transparent bg-transparent px-0 py-1 text-[14px] text-neutral-700 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-200 focus:border-primary"
                  />
                  <div className="pt-1">
                    <FormSettingsSummary
                      value={draft}
                      onOpenSettings={() => setTab("settings")}
                    />
                  </div>
                </div>
              </div>

              <FormFieldEditor
                fields={draft.fields}
                onChange={(fields) => updateDraft({ fields })}
                stickyTopClass="top-[112px]"
              />
            </>
          ) : (
            <FormSettingsPanel
              value={draft}
              onChange={(patch) => updateDraft(patch as Partial<FormDraft>)}
              formTypeOptions={FORM_TYPE_OPTIONS}
            />
          )}
        </div>
      )}
      </div>

      <ConfirmDialog
        open={pendingHref !== null}
        onClose={() => setPendingHref(null)}
        onConfirm={() => {
          const href = pendingHref;
          dirtyRef.current = false;
          setPendingHref(null);
          if (href) router.push(href);
        }}
        title="確定要離開嗎？"
        description="尚未儲存的內容將會遺失。"
        confirmLabel="不儲存並離開"
        cancelLabel="繼續編輯"
        variant="danger"
      />
    </>
  );
}
