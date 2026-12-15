"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import {
  PlusIcon,
  EyeIcon,
  PencilSquareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  AdminPageHeader,
  AdminFilterBar,
  AdminTableSkeleton,
  AdminErrorState,
  AdminErrorBanner,
  FullPageFormModal,
  ConfirmDialog,
  AdminDataTable,
  adminSortableHeader,
  compareZh,
  type TabItem,
} from "@/components/admin/shared";
import { FormFieldEditor } from "@/components/admin/form-field-editor";
import { FormTemplatePicker } from "@/components/admin/form-template-picker";
import {
  FormSettingsPanel,
  FormSettingsSummary,
} from "@/components/admin/form-settings-panel";
import { formatTimestamp, adminFetch, timestampToMs } from "@/lib/admin-utils";
import {
  getAdminForms,
  getAdminFormById,
  getAdminFormResponseCount,
} from "@/lib/client-firestore";
import { toast } from "@/components/ui/use-toast";
import type { FormField as FormFieldType } from "@/types";
import type { FormTemplate } from "@/lib/form-templates";

type FormStatus = "all" | "open" | "closed" | "draft";

interface FormFieldDef {
  id: string;
  label: string;
  type: string;
  required?: boolean;
}

interface DepositPolicy {
  required: boolean;
  amount?: number;
  binding_mode: "linked_to_response" | "independent";
  refund_rule?: string;
}

interface Form {
  id: string;
  title: string;
  description: string;
  form_type:
  | "expo_registration"
  | "winter_association_registration"
  | "general_registration"
  | "attendance_survey"
  | "custom";
  status: "draft" | "open" | "closed";
  settings: Record<string, unknown>;
  deposit_policy: DepositPolicy;
  fields: FormFieldDef[];
  created_by: string;
  created_at: unknown;
  closes_at?: unknown;
  responseCount?: number;
}

interface FormDraft {
  title: string;
  description: string;
  form_type: Form["form_type"];
  status: Form["status"];
  deposit_required: boolean;
  deposit_amount: string;
  deposit_binding_mode: "linked_to_response" | "independent";
  closes_at: string;
  fields: FormFieldType[];
}

const EMPTY_DRAFT: FormDraft = {
  title: "",
  description: "",
  form_type: "general_registration",
  status: "draft",
  deposit_required: false,
  deposit_amount: "",
  deposit_binding_mode: "independent",
  closes_at: "",
  fields: [],
};

const formTypeLabels: Record<string, string> = {
  expo_registration: "社團博覽會報名",
  winter_association_registration: "寒假場協報名",
  general_registration: "一般報名",
  attendance_survey: "出席調查",
  custom: "自訂表單",
};

const formTypeOptions = Object.entries(formTypeLabels).map(([value, label]) => ({
  value,
  label,
}));

const tabs: TabItem<FormStatus>[] = [
  { key: "all", label: "全部" },
  { key: "open", label: "開放中" },
  { key: "closed", label: "已關閉" },
  { key: "draft", label: "草稿" },
];

const statusConfig: Record<
  string,
  { variant: "success" | "neutral" | "warning"; label: string }
> = {
  open: { variant: "success", label: "開放中" },
  closed: { variant: "neutral", label: "已關閉" },
  draft: { variant: "warning", label: "草稿" },
};

export default function FormsPage() {
  const [activeTab, setActiveTab] = useState<FormStatus>("all");
  const [search, setSearch] = useState("");
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /* ── Modal State ── */
  const [modalOpen, setModalOpen] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [formFetching, setFormFetching] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [editingForm, setEditingForm] = useState<Form | null>(null);
  const [draft, setDraft] = useState<FormDraft>(EMPTY_DRAFT);

  /* ── Template Picker Step ── */
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);

  /* ── Delete ── */
  const [deleteTarget, setDeleteTarget] = useState<Form | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  /* ── Active tab for form modal ── */
  const [formModalTab, setFormModalTab] = useState<"questions" | "settings">("questions");
  const [titleMissing, setTitleMissing] = useState(false);

  const fetchForms = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    if (!background) setError(null);
    try {
      const data = (await getAdminForms()) as unknown as Form[];

      const formsWithCounts = await Promise.all(
        data.map(async (form) => {
          try {
            const count = await getAdminFormResponseCount(form.id);
            return { ...form, responseCount: count };
          } catch {
            return { ...form, responseCount: 0 };
          }
        }),
      );

      setForms(formsWithCounts);
    } catch (err) {
      if (!background) {
        setError(err instanceof Error ? err.message : "載入資料時發生錯誤");
      } else {
        toast(err instanceof Error ? err.message : "載入資料失敗", "error");
      }
      throw err;
    } finally {
      if (!background) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchForms().catch(() => {
      // Error state is handled in fetchForms.
    });
  }, [fetchForms]);

  const filtered = forms.filter((f) => {
    if (activeTab !== "all" && f.status !== activeTab) return false;
    if (search && !f.title.includes(search)) return false;
    return true;
  });

  /* ── Template handler ── */
  function handleTemplateSelect(template: FormTemplate) {
    const fieldsWithOrder: FormFieldType[] = template.fields.map((f, idx) => ({
      ...f,
      order: idx,
    }));

    setDraft({
      title: "",
      description: template.description,
      form_type: template.form_type as Form["form_type"],
      status: "draft",
      deposit_required: template.deposit_required,
      deposit_amount: template.deposit_amount?.toString() ?? "",
      deposit_binding_mode: template.binding_mode,
      closes_at: "",
      fields: fieldsWithOrder,
    });

    setShowTemplatePicker(false);
    setModalOpen(true);
    setFormModalTab("questions");
    setTitleMissing(false);
  }

  function handleTemplateSkip() {
    setDraft(EMPTY_DRAFT);
    setShowTemplatePicker(false);
    setModalOpen(true);
    setFormModalTab("questions");
    setTitleMissing(false);
  }

  /* ── Create modal ── */
  function openCreateModal() {
    setEditingForm(null);
    setDraft(EMPTY_DRAFT);
    setModalError(null);
    setFormModalTab("questions");
    setTitleMissing(false);
    // Show template picker for new forms
    setShowTemplatePicker(true);
  }

  const openEditModal = useCallback(async (form: Form) => {
    setModalError(null);
    setFormModalTab("questions");
    setTitleMissing(false);
    setShowTemplatePicker(false);
    setModalOpen(true);
    setFormFetching(true);
    try {
      const full = (await getAdminFormById(form.id)) as unknown as Form;
      if (!full) throw new Error("表單不存在或已被刪除");
      setEditingForm(full);

      const rawFields = (full.fields || []) as unknown as Record<string, unknown>[];
      const typedFields: FormFieldType[] = rawFields.map(
        (f: Record<string, unknown>, idx: number) => ({
          id: (f.id as string) ?? `field_${idx}`,
          type: (f.type as FormFieldType["type"]) ?? "text",
          label: (f.label as string) ?? "",
          placeholder: f.placeholder as string | undefined,
          required: (f.required as boolean) ?? false,
          options: f.options as string[] | undefined,
          validation: f.validation as FormFieldType["validation"],
          depends_on: f.depends_on as FormFieldType["depends_on"],
          default_from_user: f.default_from_user as string | undefined,
          read_only_if_prefilled: f.read_only_if_prefilled as boolean | undefined,
          order: typeof f.order === "number" ? f.order : idx,
        }),
      );

      setDraft({
        title: full.title,
        description: full.description ?? "",
        form_type: full.form_type,
        status: full.status,
        deposit_required: full.deposit_policy?.required ?? false,
        deposit_amount: full.deposit_policy?.amount?.toString() ?? "",
        deposit_binding_mode: full.deposit_policy?.binding_mode ?? "independent",
        closes_at: closesAtToInput(full.closes_at),
        fields: typedFields,
      });
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "載入表單資料失敗");
    } finally {
      setFormFetching(false);
    }
  }, []);

  function closesAtToInput(ts: unknown): string {
    if (!ts) return "";
    if (typeof ts === "string") {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return "";
      return d.toISOString().slice(0, 16);
    }
    if (
      typeof ts === "object" &&
      ts !== null &&
      "_seconds" in (ts as Record<string, unknown>)
    ) {
      const d = new Date(
        (ts as { _seconds: number })._seconds * 1000,
      );
      return d.toISOString().slice(0, 16);
    }
    return "";
  }

  async function handleSubmit() {
    if (!draft.title.trim()) {
      setTitleMissing(true);
      setFormModalTab("questions");
      setModalError("請輸入表單名稱");
      return;
    }
    setModalLoading(true);
    setModalError(null);
    try {
      // Sort and clean fields
      const cleanFields = [...draft.fields]
        .sort((a, b) => a.order - b.order)
        .map((f, idx) => ({
          ...f,
          order: idx,
        }));

      const body: Record<string, unknown> = {
        title: draft.title.trim(),
        description: draft.description.trim(),
        form_type: draft.form_type,
        status: draft.status,
        deposit_policy: {
          required: draft.deposit_required,
          ...(draft.deposit_required && draft.deposit_amount
            ? { amount: Number(draft.deposit_amount) }
            : {}),
          binding_mode: draft.deposit_binding_mode,
        },
        fields: cleanFields,
        ...(draft.closes_at ? { closes_at: draft.closes_at } : {}),
      };

      if (editingForm) {
        await adminFetch(`/api/admin/forms/${editingForm.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        await adminFetch<{ id: string }>("/api/admin/forms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }

      await fetchForms(true);

      setModalOpen(false);
      setEditingForm(null);
      toast(editingForm ? "表單已更新，列表已同步" : "表單已建立，列表已同步", "success");
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "操作失敗");
    } finally {
      setModalLoading(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleteLoading(true);
    try {
      await adminFetch(`/api/admin/forms/${deleteTarget.id}`, {
        method: "DELETE",
      });
      setDeleteTarget(null);
      toast("表單已刪除", "success");
      await fetchForms(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : "刪除失敗", "error");
    } finally {
      setDeleteLoading(false);
    }
  }

  function updateDraft(patch: Partial<FormDraft>) {
    if (patch.title?.trim()) setTitleMissing(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  const formColumns = useMemo<ColumnDef<Form>[]>(
    () => [
      {
        accessorKey: "title",
        header: ({ column }) => adminSortableHeader(column, "表單名稱"),
        sortingFn: (rowA, rowB) =>
          compareZh(
            String(rowA.original.title),
            String(rowB.original.title),
          ),
        cell: ({ row }) => (
          <span className="font-medium text-neutral-950">{row.original.title}</span>
        ),
        meta: { thClassName: "px-5", tdClassName: "px-5" },
      },
      {
        accessorKey: "form_type",
        header: ({ column }) => adminSortableHeader(column, "類型"),
        sortingFn: (rowA, rowB) =>
          compareZh(
            formTypeLabels[rowA.original.form_type] ?? rowA.original.form_type,
            formTypeLabels[rowB.original.form_type] ?? rowB.original.form_type,
          ),
        cell: ({ row }) => (
          <span className="text-neutral-600">
            {formTypeLabels[row.original.form_type] ?? row.original.form_type}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: ({ column }) => adminSortableHeader(column, "狀態"),
        sortingFn: (rowA, rowB) =>
          compareZh(rowA.original.status, rowB.original.status),
        cell: ({ row }) => {
          const badge = statusConfig[row.original.status];
          return <Badge variant={badge.variant}>{badge.label}</Badge>;
        },
      },
      {
        id: "fieldCount",
        header: ({ column }) => adminSortableHeader(column, "欄位數"),
        accessorFn: (row) => row.fields?.length ?? 0,
        sortingFn: "basic",
        cell: ({ row }) => (
          <span className="font-mono text-neutral-600">
            {row.original.fields?.length ?? 0}
          </span>
        ),
      },
      {
        accessorKey: "responseCount",
        header: ({ column }) => adminSortableHeader(column, "回覆數"),
        sortingFn: "basic",
        cell: ({ row }) => (
          <span className="font-mono text-neutral-600">
            {row.original.responseCount ?? 0}
          </span>
        ),
      },
      {
        id: "closes_at",
        accessorFn: (row) => timestampToMs(row.closes_at),
        header: ({ column }) => adminSortableHeader(column, "截止日期"),
        sortingFn: "basic",
        cell: ({ row }) => (
          <span className="text-neutral-400">
            {formatTimestamp(
              row.original.closes_at as Parameters<typeof formatTimestamp>[0],
            )}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const form = row.original;
          return (
            <div className="inline-flex items-center gap-1">
              <Link
                href={`/admin/forms/${form.id}`}
                title="檢視"
                className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-primary/10 hover:text-primary"
              >
                <EyeIcon className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={() => openEditModal(form)}
                title="編輯"
                className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-primary/10 hover:text-primary"
              >
                <PencilSquareIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(form)}
                title="刪除"
                className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-500"
              >
                <TrashIcon className="h-4 w-4" />
              </button>
            </div>
          );
        },
        meta: { thClassName: "px-5 text-right", tdClassName: "px-5 text-right" },
      },
    ],
    [openEditModal],
  );

  return (
    <>
      <AdminPageHeader
        title="表單管理"
        count={loading ? undefined : forms.length}
        action={
          <Button onClick={openCreateModal}>
            <PlusIcon className="h-4 w-4" />
            建立表單
          </Button>
        }
      />

      {error && !loading && <AdminErrorBanner message={error} />}

      <Card className="mt-6">
        <AdminFilterBar<FormStatus>
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="搜尋表單..."
        />

        {loading ? (
          <div className="overflow-hidden">
            <AdminTableSkeleton rows={5} columns={[192, 80, 56, 48, 48, 80, 64]} />
          </div>
        ) : error ? (
          <AdminErrorState message={error} onRetry={fetchForms} />
        ) : (
          <AdminDataTable
            data={filtered}
            columns={formColumns}
            getRowId={(row) => row.id}
            emptyMessage="沒有找到符合條件的表單"
            emptyColSpan={7}
          />
        )}
      </Card>

      {/* ── Template Picker (shown before Create modal) ── */}
      {showTemplatePicker && (
        <>
          <div className="fixed inset-0 z-50 bg-black/40" />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 md:p-10">
            <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-[0_0_0_1px_rgba(10,10,10,0.10),0_8px_40px_rgba(10,10,10,0.12)]">
              <FormTemplatePicker
                onSelect={handleTemplateSelect}
                onSkip={handleTemplateSkip}
              />
            </div>
          </div>
        </>
      )}

      {/* ── Create / Edit Modal ── */}
      <FullPageFormModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingForm(null);
        }}
        onSubmit={handleSubmit}
        title={editingForm ? "編輯表單" : "建立表單"}
        submitLabel={editingForm ? "更新" : "建立"}
        loading={modalLoading}
        isFetching={formFetching}
        wide
      >
        {modalError && <AdminErrorBanner message={modalError} />}

        {/* Google 表單式的兩個分頁：題目 / 設定 */}
        <div className="-mt-1 mb-2 flex items-center justify-center gap-6 border-b border-border">
          {(
            [
              { key: "questions", label: "問題", count: draft.fields.length },
              { key: "settings", label: "設定" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFormModalTab(tab.key)}
              className={`-mb-px border-b-2 px-2 pb-2.5 pt-1 text-[14px] font-medium transition-colors ${formModalTab === tab.key
                ? "border-primary text-primary"
                : "border-transparent text-neutral-500 hover:text-neutral-800"
                }`}
            >
              {tab.label}
              {"count" in tab && tab.count > 0 && (
                <span className="ml-1.5 text-[12px] font-normal text-neutral-400">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {formModalTab === "questions" ? (
          <div className="mx-auto max-w-3xl space-y-3">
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
                    onOpenSettings={() => setFormModalTab("settings")}
                  />
                </div>
              </div>
            </div>

            <FormFieldEditor
              fields={draft.fields}
              onChange={(fields) => updateDraft({ fields })}
            />
          </div>
        ) : (
          <div className="mx-auto max-w-3xl">
            <FormSettingsPanel
              value={draft}
              onChange={(patch) => updateDraft(patch as Partial<FormDraft>)}
              formTypeOptions={formTypeOptions}
            />
          </div>
        )}
      </FullPageFormModal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={`確定要刪除「${deleteTarget?.title}」嗎？`}
        description="此操作無法復原，表單及其所有回覆資料將被永久刪除。"
        confirmLabel="刪除"
        variant="danger"
        loading={deleteLoading}
      />
    </>
  );
}
