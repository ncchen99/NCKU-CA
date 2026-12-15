import { z } from "zod";

/**
 * MCP 工具的輸入驗證。
 * 後台既有 API 大多直接信任前端送來的 body；AI agent 的輸入比較難預期，
 * 所以這裡把欄位、長度、格式都收緊後才交給 Firestore 層。
 */

export const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "ID 只能包含英數字、底線與連字號");

export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9-]+$/, "Slug 只能包含英文字母、數字及連字號 (-)");

export const postCategorySchema = z.enum(["news", "activity_review"]);

const httpsUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => value.startsWith("https://"), "網址必須是 https://");

const tagsSchema = z.array(z.string().trim().min(1).max(40)).max(20);

export const createPostInput = {
  title: z.string().trim().min(1).max(200).describe("文章標題"),
  slug: slugSchema.describe("網址代稱，例如 2026-winter-expo；只能用英數字與連字號，需全站唯一"),
  category: postCategorySchema.describe("news（最新消息）或 activity_review（活動回顧）"),
  content_markdown: z.string().max(100_000).describe("文章內文（Markdown）"),
  tags: tagsSchema.default([]).describe("標籤，第一個會作為主要標籤"),
  cover_image_url: httpsUrlSchema.nullable().optional().describe("封面圖片網址（https）"),
};

export const updatePostInput = {
  post_id: idSchema.describe("文章 ID"),
  title: z.string().trim().min(1).max(200).optional(),
  slug: slugSchema.optional(),
  category: postCategorySchema.optional(),
  content_markdown: z.string().max(100_000).optional(),
  tags: tagsSchema.optional(),
  cover_image_url: httpsUrlSchema.nullable().optional(),
};

/* ─── Forms ─── */

export const formFieldTypeSchema = z.enum([
  "text",
  "textarea",
  "number",
  "email",
  "phone",
  "select",
  "radio",
  "checkbox",
  "date",
  "file",
  "club_picker",
  "section_header",
]);

const OPTION_TYPES = new Set(["select", "radio", "checkbox"]);

export const formFieldSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_]+$/, "欄位 ID 只能包含英數字與底線"),
    type: formFieldTypeSchema,
    label: z.string().trim().min(1).max(200),
    placeholder: z.string().max(200).optional(),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
    validation: z
      .object({
        min: z.number().optional(),
        max: z.number().optional(),
        pattern: z.string().max(200).optional(),
        custom_message: z.string().max(200).optional(),
      })
      .optional(),
    depends_on: z
      .object({
        field_id: z.string().min(1).max(64),
        operator: z.enum(["equals", "not_equals", "contains", "is_empty", "is_not_empty"]),
        value: z.union([z.string().max(200), z.number(), z.boolean(), z.null()]).optional(),
        action: z.enum(["show", "hide"]),
      })
      .optional(),
    default_from_user: z.string().max(64).optional(),
    read_only_if_prefilled: z.boolean().optional(),
  })
  .superRefine((field, ctx) => {
    if (OPTION_TYPES.has(field.type) && !field.options?.length) {
      ctx.addIssue({ code: "custom", message: `欄位「${field.label}」是選擇題，需要提供 options` });
    }
    if (field.validation?.pattern) {
      try {
        new RegExp(field.validation.pattern);
      } catch {
        ctx.addIssue({ code: "custom", message: `欄位「${field.label}」的 pattern 不是有效的正規表示式` });
      }
    }
  });

export type McpFormFieldInput = z.infer<typeof formFieldSchema>;

export const formFieldsSchema = z
  .array(formFieldSchema)
  .max(100)
  .superRefine((fields, ctx) => {
    const ids = new Set<string>();
    for (const field of fields) {
      if (ids.has(field.id)) {
        ctx.addIssue({ code: "custom", message: `欄位 ID 重複：${field.id}` });
      }
      ids.add(field.id);
    }
    for (const field of fields) {
      if (field.depends_on && !ids.has(field.depends_on.field_id)) {
        ctx.addIssue({
          code: "custom",
          message: `欄位「${field.label}」的 depends_on 指向不存在的欄位：${field.depends_on.field_id}`,
        });
      }
    }
  });

export const formTypeSchema = z.enum([
  "expo_registration",
  "winter_association_registration",
  "general_registration",
  "attendance_survey",
  "custom",
]);

/** 必須帶時區，例如 2026-12-20T23:59:00+08:00，避免伺服器以 UTC 解讀 */
export const closesAtSchema = z
  .string()
  .trim()
  .regex(/(Z|[+-]\d{2}:\d{2})$/, "請使用含時區的 ISO 時間，例如 2026-12-20T23:59:00+08:00")
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "時間格式錯誤");

export const depositPolicySchema = z.object({
  required: z.boolean(),
  amount: z.number().int().min(0).max(100_000).optional(),
  binding_mode: z.enum(["linked_to_response", "independent"]).default("linked_to_response"),
  refund_rule: z.string().max(500).optional(),
});

export const createFormInput = {
  title: z.string().trim().min(1).max(200).describe("表單名稱"),
  description: z.string().max(5_000).default("").describe("表單說明（Markdown）"),
  template_key: z
    .string()
    .max(64)
    .optional()
    .describe("從模板建立，可用 list_form_templates 查詢；有給 fields 時以 fields 為準"),
  form_type: formTypeSchema.optional().describe("表單類型；未給時沿用模板，否則為 custom"),
  fields: formFieldsSchema.optional().describe("表單欄位；順序即顯示順序"),
  deposit_policy: depositPolicySchema.optional().describe("保證金設定；未給時沿用模板，否則不收"),
  closes_at: closesAtSchema.optional().describe("截止時間，含時區"),
};

export const updateFormInput = {
  form_id: idSchema.describe("表單 ID"),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5_000).optional(),
  form_type: formTypeSchema.optional(),
  fields: formFieldsSchema.optional(),
  deposit_policy: depositPolicySchema.optional(),
  closes_at: closesAtSchema.nullable().optional().describe("截止時間；傳 null 代表取消截止時間"),
};

/** 依陣列順序重新編號 order，與後台表單編輯器一致 */
export function withFieldOrder<T extends object>(fields: T[]): (T & { order: number })[] {
  return fields.map((field, index) => ({ ...field, order: index }));
}

/** Firestore 不接受 undefined，寫入前先移除 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripUndefined(v)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[key] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}
