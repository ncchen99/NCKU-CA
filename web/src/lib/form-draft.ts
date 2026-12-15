import type { FormField } from "@/types";
import type { FormTemplate } from "@/lib/form-templates";

/**
 * 後台表單編輯器使用的草稿格式，以及草稿和 Firestore 表單資料之間的轉換。
 * 送出的資料格式與改版前的彈出視窗完全相同。
 */

export type FormType =
  | "expo_registration"
  | "winter_association_registration"
  | "general_registration"
  | "attendance_survey"
  | "custom";

export type FormStatus = "draft" | "open" | "closed";

export interface FormDraft {
  title: string;
  description: string;
  form_type: FormType;
  status: FormStatus;
  deposit_required: boolean;
  deposit_amount: string;
  deposit_binding_mode: "linked_to_response" | "independent";
  /** 編輯器沒有提供修改，但既有表單（例如 AI 代理人建立的）可能有，存檔時原樣保留 */
  deposit_refund_rule?: string;
  closes_at: string;
  fields: FormField[];
}

export const EMPTY_DRAFT: FormDraft = {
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

export const FORM_TYPE_LABELS: Record<string, string> = {
  expo_registration: "社團博覽會報名",
  winter_association_registration: "寒假場協報名",
  general_registration: "一般報名",
  attendance_survey: "出席調查",
  custom: "自訂表單",
};

export const FORM_TYPE_OPTIONS = Object.entries(FORM_TYPE_LABELS).map(
  ([value, label]) => ({ value, label }),
);

export const FORM_STATUS_LABELS: Record<
  FormStatus,
  { variant: "success" | "neutral" | "warning"; label: string }
> = {
  open: { variant: "success", label: "開放中" },
  closed: { variant: "neutral", label: "已關閉" },
  draft: { variant: "warning", label: "草稿" },
};

export function draftFromTemplate(template: FormTemplate): FormDraft {
  return {
    title: "",
    description: template.description,
    form_type: template.form_type as FormType,
    status: "draft",
    deposit_required: template.deposit_required,
    deposit_amount: template.deposit_amount?.toString() ?? "",
    deposit_binding_mode: template.binding_mode,
    closes_at: "",
    fields: template.fields.map((f, idx) => ({ ...f, order: idx })),
  };
}

export function closesAtToInput(ts: unknown): string {
  if (!ts) return "";
  if (typeof ts === "string") {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    return d.toISOString().slice(0, 16);
  }
  if (typeof ts === "object" && ts !== null) {
    // 伺服器 API 回傳的是 { _seconds }，用戶端 Firestore 直接讀到的是 Timestamp（{ seconds }）
    const raw = ts as { _seconds?: unknown; seconds?: unknown };
    const seconds =
      typeof raw._seconds === "number"
        ? raw._seconds
        : typeof raw.seconds === "number"
          ? raw.seconds
          : null;
    if (seconds !== null) {
      return new Date(seconds * 1000).toISOString().slice(0, 16);
    }
  }
  return "";
}

/** 把從 Firestore 讀到的表單轉成編輯草稿 */
export function draftFromForm(form: Record<string, unknown>): FormDraft {
  const rawFields = (form.fields || []) as Record<string, unknown>[];
  const fields: FormField[] = rawFields.map((f, idx) => ({
    id: (f.id as string) ?? `field_${idx}`,
    type: (f.type as FormField["type"]) ?? "text",
    label: (f.label as string) ?? "",
    placeholder: f.placeholder as string | undefined,
    required: (f.required as boolean) ?? false,
    options: f.options as string[] | undefined,
    validation: f.validation as FormField["validation"],
    depends_on: f.depends_on as FormField["depends_on"],
    default_from_user: f.default_from_user as string | undefined,
    read_only_if_prefilled: f.read_only_if_prefilled as boolean | undefined,
    order: typeof f.order === "number" ? f.order : idx,
  }));

  const deposit = (form.deposit_policy ?? {}) as {
    required?: boolean;
    amount?: number;
    binding_mode?: FormDraft["deposit_binding_mode"];
    refund_rule?: string;
  };

  return {
    title: (form.title as string) ?? "",
    description: (form.description as string) ?? "",
    form_type: (form.form_type as FormType) ?? "general_registration",
    status: (form.status as FormStatus) ?? "draft",
    deposit_required: deposit.required ?? false,
    deposit_amount: deposit.amount?.toString() ?? "",
    deposit_binding_mode: deposit.binding_mode ?? "independent",
    ...(deposit.refund_rule ? { deposit_refund_rule: deposit.refund_rule } : {}),
    closes_at: closesAtToInput(form.closes_at),
    fields,
  };
}

/** 建立或更新表單時送給 API 的內容 */
export function draftToRequestBody(draft: FormDraft): Record<string, unknown> {
  const cleanFields = [...draft.fields]
    .sort((a, b) => a.order - b.order)
    .map((f, idx) => ({ ...f, order: idx }));

  return {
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
      ...(draft.deposit_required && draft.deposit_refund_rule
        ? { refund_rule: draft.deposit_refund_rule }
        : {}),
    },
    fields: cleanFields,
    ...(draft.closes_at ? { closes_at: draft.closes_at } : {}),
  };
}
