"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  ConfirmDialog,
  AdminDataTable,
  adminSortableHeader,
  compareZh,
  type TabItem,
} from "@/components/admin/shared";
import { FormTemplatePicker } from "@/components/admin/form-template-picker";
import { formatTimestamp, adminFetch, timestampToMs } from "@/lib/admin-utils";
import {
  getAdminForms,
  getAdminFormResponseCount,
} from "@/lib/client-firestore";
import { toast } from "@/components/ui/use-toast";
import type { FormTemplate } from "@/lib/form-templates";
import {
  FORM_STATUS_LABELS as statusConfig,
  FORM_TYPE_LABELS as formTypeLabels,
} from "@/lib/form-draft";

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

const tabs: TabItem<FormStatus>[] = [
  { key: "all", label: "全部" },
  { key: "open", label: "開放中" },
  { key: "closed", label: "已關閉" },
  { key: "draft", label: "草稿" },
];

export default function FormsPage() {
  const [activeTab, setActiveTab] = useState<FormStatus>("all");
  const [search, setSearch] = useState("");
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const router = useRouter();

  /* ── Template Picker Step ── */
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);

  /* ── Delete ── */
  const [deleteTarget, setDeleteTarget] = useState<Form | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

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

  /* ── 建立表單：先選模板，再到獨立的編輯頁 ── */
  function handleTemplateSelect(template: FormTemplate) {
    setShowTemplatePicker(false);
    router.push(`/admin/forms/new?template=${encodeURIComponent(template.key)}`);
  }

  function handleTemplateSkip() {
    setShowTemplatePicker(false);
    router.push("/admin/forms/new");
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
              <Link
                href={`/admin/forms/${form.id}/edit`}
                title="編輯"
                className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-primary/10 hover:text-primary"
              >
                <PencilSquareIcon className="h-4 w-4" />
              </Link>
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
    [],
  );

  return (
    <>
      <AdminPageHeader
        title="表單管理"
        count={loading ? undefined : forms.length}
        action={
          <Button onClick={() => setShowTemplatePicker(true)}>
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

      {/* ── 建立表單前先選模板 ── */}
      {showTemplatePicker && (
        <>
          <div className="fixed inset-0 z-50 bg-black/40" />
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 md:p-10"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowTemplatePicker(false);
            }}
          >
            <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-[0_0_0_1px_rgba(10,10,10,0.10),0_8px_40px_rgba(10,10,10,0.12)]">
              <FormTemplatePicker
                onSelect={handleTemplateSelect}
                onSkip={handleTemplateSkip}
              />
            </div>
          </div>
        </>
      )}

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
