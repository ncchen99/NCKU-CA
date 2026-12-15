"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  PlusIcon,
  TrashIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  DocumentDuplicateIcon,
  EllipsisVerticalIcon,
  XMarkIcon,
  PlusCircleIcon,
  Bars3BottomLeftIcon,
  EyeSlashIcon,
  UserCircleIcon,
  CheckIcon,
} from "@heroicons/react/24/outline";
import { AppSelect } from "@/components/ui/app-select";
import type { FormField as FormFieldType, DependsOn } from "@/types";
import {
  changeFieldType,
  createField,
  duplicateField,
  hasChoiceOptions,
  insertFieldAfter,
  moveField,
  removeField,
  replaceField,
  sortFields,
} from "@/lib/form-builder";
import { NO_CLUB_ID, NO_CLUB_LABEL } from "@/lib/club-name";

/* ─── Constants ─── */

const FIELD_TYPES: { value: FormFieldType["type"]; label: string }[] = [
  { value: "text", label: "簡答" },
  { value: "textarea", label: "段落" },
  { value: "radio", label: "單選題" },
  { value: "checkbox", label: "核取方塊（多選）" },
  { value: "select", label: "下拉式選單" },
  { value: "number", label: "數字" },
  { value: "email", label: "電子信箱" },
  { value: "phone", label: "電話號碼" },
  { value: "date", label: "日期" },
  { value: "file", label: "檔案上傳" },
  { value: "club_picker", label: "社團選擇" },
  { value: "section_header", label: "區段標題" },
];

/** 問題類型選單裡不列出區段標題，區段改由「新增區段」按鈕建立。 */
const QUESTION_TYPES = FIELD_TYPES.filter((t) => t.value !== "section_header");

const ANSWER_PREVIEW: Partial<Record<FormFieldType["type"], string>> = {
  text: "簡答文字",
  textarea: "詳答文字",
  number: "數字",
  email: "name@example.com",
  phone: "09xx-xxx-xxx",
  date: "年 / 月 / 日",
  file: "上傳檔案",
  club_picker: "從社團名單中選擇",
};

const PREFILL_OPTIONS: { value: string; label: string }[] = [
  { value: "display_name", label: "使用者姓名" },
  { value: "email", label: "使用者 Email" },
  { value: "club_name", label: "社團名稱" },
  { value: "club_category", label: "社團類別" },
];

const OPERATOR_OPTIONS: { value: DependsOn["operator"]; label: string }[] = [
  { value: "equals", label: "等於" },
  { value: "not_equals", label: "不等於" },
  { value: "contains", label: "包含" },
  { value: "is_empty", label: "沒有填寫" },
  { value: "is_not_empty", label: "有填寫" },
];

type ExtraSection = "placeholder" | "prefill" | "validation" | "logic" | "id";

const EXTRA_LABELS: Record<ExtraSection, { label: string; hint: string }> = {
  placeholder: { label: "輸入提示", hint: "在作答框裡顯示的灰色提示字" },
  prefill: { label: "自動帶入使用者資料", hint: "例如自動填入姓名、信箱" },
  validation: { label: "回答驗證", hint: "限制字數或數值範圍" },
  logic: { label: "條件顯示", hint: "依其他題目的答案顯示或隱藏" },
  id: { label: "欄位 ID", hint: "匯出資料與條件顯示使用的代號" },
};

/* ─── Shared CSS ─── */

const inputBase =
  "block w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-neutral-50 disabled:text-neutral-500";

const underlineInput =
  "block w-full border-0 border-b border-transparent bg-transparent px-0 py-1.5 text-sm text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-neutral-200 focus:border-primary";

const iconButton =
  "rounded-full p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-800 disabled:pointer-events-none disabled:opacity-30";

/* ─── Helpers ─── */

function availableExtras(
  field: FormFieldType,
  hasOtherFields: boolean,
): ExtraSection[] {
  if (field.type === "section_header") return ["id"];
  const list: ExtraSection[] = ["placeholder", "prefill"];
  if (field.type !== "file" && field.type !== "club_picker") list.push("validation");
  if (hasOtherFields || field.depends_on) list.push("logic");
  list.push("id");
  return list;
}

function extrasInUse(field: FormFieldType): ExtraSection[] {
  const used: ExtraSection[] = [];
  if (field.placeholder) used.push("placeholder");
  if (field.default_from_user || field.read_only_if_prefilled) used.push("prefill");
  const v = field.validation;
  if (v && (v.min !== undefined || v.max !== undefined || v.custom_message || v.pattern)) {
    used.push("validation");
  }
  if (field.depends_on) used.push("logic");
  return used;
}

function questionTitle(field: FormFieldType): string {
  if (field.label.trim()) return field.label;
  return field.type === "section_header" ? "未命名區段" : "未命名問題";
}

/* ─── Small pieces ─── */

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2 text-[13px] text-neutral-700">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? "bg-primary" : "bg-neutral-300"}`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[18px]" : "translate-x-0.5"}`}
        />
      </button>
    </label>
  );
}

function ExtraBlock({
  title,
  onRemove,
  children,
}: {
  title: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg bg-neutral-50 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-neutral-600">{title}</span>
        <button
          type="button"
          onClick={onRemove}
          title={`移除${title}`}
          className="rounded p-0.5 text-neutral-400 transition-colors hover:bg-neutral-200 hover:text-neutral-600"
        >
          <XMarkIcon className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  );
}

function MoreMenu({
  extras,
  shown,
  onToggle,
}: {
  extras: ExtraSection[];
  shown: Set<ExtraSection>;
  onToggle: (section: ExtraSection) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={iconButton}
        title="更多設定"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <EllipsisVerticalIcon className="h-5 w-5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div
            role="menu"
            className="absolute bottom-full right-0 z-20 mb-1 w-64 rounded-xl border border-border bg-white py-1.5 shadow-lg"
          >
            <p className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-neutral-400">
              顯示更多設定
            </p>
            {extras.map((key) => {
              const active = shown.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={active}
                  onClick={() => {
                    onToggle(key);
                    setOpen(false);
                  }}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-neutral-50"
                >
                  <CheckIcon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${active ? "text-primary" : "text-transparent"}`}
                  />
                  <span>
                    <span className="block text-[13px] text-neutral-900">
                      {EXTRA_LABELS[key].label}
                    </span>
                    <span className="block text-[11px] text-neutral-400">
                      {EXTRA_LABELS[key].hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/* ─── Collapsed card ─── */

function CollapsedCard({
  field,
  number,
  onActivate,
}: {
  field: FormFieldType;
  number: number | null;
  onActivate: () => void;
}) {
  const isSection = field.type === "section_header";
  const typeLabel =
    FIELD_TYPES.find((t) => t.value === field.type)?.label ?? field.type;
  const options = field.options ?? [];

  return (
    <button
      type="button"
      onClick={onActivate}
      className={`group block w-full rounded-xl border border-border bg-white px-5 py-4 text-left shadow-[0_1px_3px_rgba(10,10,10,0.04)] transition-colors hover:border-neutral-300 ${isSection ? "border-l-4 border-l-neutral-400" : ""}`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p
            className={`text-[14px] ${isSection ? "font-semibold text-neutral-950" : "text-neutral-900"} ${field.label.trim() ? "" : "text-neutral-400"}`}
          >
            {number !== null && (
              <span className="mr-1.5 text-neutral-400">{number}.</span>
            )}
            {questionTitle(field)}
            {field.required && <span className="ml-1 text-red-500">*</span>}
          </p>
          {!isSection && (
            <div className="mt-2 text-[12px] text-neutral-400">
              {hasChoiceOptions(field.type) ? (
                <ul className="space-y-1">
                  {options.slice(0, 3).map((opt, i) => (
                    <li key={i} className="flex items-center gap-2">
                      {field.type === "select" ? (
                        <span className="w-3 shrink-0 text-right">{i + 1}.</span>
                      ) : (
                        <span
                          className={`inline-block h-3 w-3 shrink-0 border border-neutral-300 ${field.type === "checkbox" ? "rounded-sm" : "rounded-full"}`}
                        />
                      )}
                      <span className="truncate text-neutral-500">{opt}</span>
                    </li>
                  ))}
                  {options.length > 3 && <li>⋯ 另外 {options.length - 3} 個選項</li>}
                </ul>
              ) : (
                <span className="inline-block min-w-[40%] border-b border-dotted border-neutral-300 pb-1">
                  {ANSWER_PREVIEW[field.type] ?? ""}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {field.depends_on && (
            <EyeSlashIcon className="h-4 w-4 text-amber-500" title="有條件顯示" />
          )}
          {field.default_from_user && (
            <UserCircleIcon className="h-4 w-4 text-sky-500" title="自動帶入使用者資料" />
          )}
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-500">
            {typeLabel}
          </span>
        </div>
      </div>
    </button>
  );
}

/* ─── Active (expanded) card ─── */

function ActiveCard({
  field,
  index,
  total,
  otherFields,
  shown,
  onToggleExtra,
  onUpdate,
  onDelete,
  onDuplicate,
  onMove,
}: {
  field: FormFieldType;
  index: number;
  total: number;
  otherFields: { field: FormFieldType; number: number }[];
  shown: Set<ExtraSection>;
  onToggleExtra: (section: ExtraSection) => void;
  onUpdate: (field: FormFieldType) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const isSection = field.type === "section_header";
  const hasOptions = hasChoiceOptions(field.type);
  const labelRef = useRef<HTMLInputElement>(null);
  const extras = availableExtras(field, otherFields.length > 0);

  useEffect(() => {
    // 新增的題目直接把游標放在題目上
    if (!field.label) labelRef.current?.focus();
    // 只在卡片展開時執行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function patch(updates: Partial<FormFieldType>) {
    onUpdate({ ...field, ...updates } as FormFieldType);
  }

  /* ── Options ── */
  function setOption(idx: number, value: string) {
    const opts = [...(field.options ?? [])];
    opts[idx] = value;
    patch({ options: opts });
  }
  function addOption() {
    const opts = [...(field.options ?? [])];
    opts.push(`選項 ${opts.length + 1}`);
    patch({ options: opts });
  }
  function removeOption(idx: number) {
    patch({ options: (field.options ?? []).filter((_, i) => i !== idx) });
  }

  /* ── Conditional logic ── */
  function updateDep(dp: Partial<DependsOn>) {
    patch({ depends_on: { ...field.depends_on!, ...dp } });
  }
  const depTarget = field.depends_on
    ? otherFields.find((o) => o.field.id === field.depends_on!.field_id)?.field
    : undefined;
  const depNeedsValue =
    field.depends_on &&
    field.depends_on.operator !== "is_empty" &&
    field.depends_on.operator !== "is_not_empty";
  const depFieldOptions = otherFields.map(({ field: f, number }) => ({
    value: f.id,
    label: `${number}. ${questionTitle(f)}`,
  }));
  // 可以直接從清單挑答案的題目：選擇題用選項，社團選擇用「無」
  const depValueChoices: string[] | null = depTarget
    ? depTarget.type === "club_picker"
      ? [NO_CLUB_ID]
      : depTarget.options?.length
        ? depTarget.options
        : null
    : null;
  const depCurrentValue = String(field.depends_on?.value ?? "");
  const choiceLabel = (v: string) =>
    depTarget?.type === "club_picker" && v === NO_CLUB_ID
      ? `${NO_CLUB_LABEL}（不在社團名單中）`
      : v;

  if (field.depends_on && !depTarget && field.depends_on.field_id) {
    depFieldOptions.push({
      value: field.depends_on.field_id,
      label: `${field.depends_on.field_id}（找不到此欄位）`,
    });
  }

  return (
    <div
      className="relative rounded-xl border border-border bg-white shadow-[0_2px_10px_rgba(10,10,10,0.08)]"
    >
      <div className="absolute inset-y-0 left-0 w-1 rounded-l-xl bg-primary" />
      <div className="px-5 pb-2 pt-4 sm:pl-6">
        {/* Question + type */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <input
            ref={labelRef}
            type="text"
            value={field.label}
            onChange={(e) => patch({ label: e.target.value })}
            placeholder={isSection ? "區段標題" : "問題"}
            className={`block w-full flex-1 rounded-t-md border-0 border-b-2 border-neutral-200 bg-neutral-50 px-3 py-3 text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 focus:border-primary ${isSection ? "text-[16px] font-semibold" : "text-[15px]"}`}
          />
          {!isSection && (
            <div className="shrink-0 sm:w-52">
              <AppSelect
                value={field.type}
                onChange={(v) =>
                  onUpdate(changeFieldType(field, v as FormFieldType["type"]))
                }
                options={QUESTION_TYPES}
              />
            </div>
          )}
        </div>

        {/* Answer area */}
        {!isSection && (
          <div className="mt-4">
            {hasOptions ? (
              <div className="flex flex-col gap-1">
                {(field.options ?? []).map((opt, idx) => (
                  <div key={idx} className="group/opt flex items-center gap-3">
                    {field.type === "select" ? (
                      <span className="w-4 shrink-0 text-right text-[13px] text-neutral-400">
                        {idx + 1}.
                      </span>
                    ) : (
                      <span
                        className={`inline-block h-4 w-4 shrink-0 border-2 border-neutral-300 ${field.type === "checkbox" ? "rounded-sm" : "rounded-full"}`}
                      />
                    )}
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => setOption(idx, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addOption();
                        }
                      }}
                      placeholder={`選項 ${idx + 1}`}
                      className={underlineInput}
                    />
                    <button
                      type="button"
                      onClick={() => removeOption(idx)}
                      title="移除選項"
                      className="rounded-full p-1 text-neutral-400 opacity-60 transition hover:bg-neutral-100 hover:text-neutral-700 group-hover/opt:opacity-100"
                    >
                      <XMarkIcon className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={addOption}
                  className="mt-1 flex items-center gap-3 self-start py-1.5 text-[13px] text-neutral-500 transition-colors hover:text-primary"
                >
                  <PlusIcon className="h-4 w-4" />
                  新增選項
                </button>
              </div>
            ) : (
              <p className="w-full border-b border-dotted border-neutral-300 pb-1.5 text-[13px] text-neutral-400 sm:w-1/2">
                {field.placeholder || ANSWER_PREVIEW[field.type]}
              </p>
            )}
          </div>
        )}

        {/* Extra sections (only those turned on) */}
        {shown.size > 0 && (
          <div className="mt-4 flex flex-col gap-2">
            {shown.has("placeholder") && (
              <ExtraBlock
                title={EXTRA_LABELS.placeholder.label}
                onRemove={() => onToggleExtra("placeholder")}
              >
                <input
                  type="text"
                  className={inputBase}
                  value={field.placeholder ?? ""}
                  onChange={(e) =>
                    patch({ placeholder: e.target.value || undefined })
                  }
                  placeholder="例如：請輸入學號"
                />
              </ExtraBlock>
            )}

            {shown.has("prefill") && (
              <ExtraBlock
                title={EXTRA_LABELS.prefill.label}
                onRemove={() => onToggleExtra("prefill")}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="sm:w-56">
                    <AppSelect
                      value={field.default_from_user ?? ""}
                      onChange={(v) => patch({ default_from_user: v || undefined })}
                      options={PREFILL_OPTIONS}
                      placeholder="選擇要帶入的資料"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[13px] text-neutral-700">
                    <input
                      type="checkbox"
                      checked={field.read_only_if_prefilled ?? false}
                      onChange={(e) =>
                        patch({
                          read_only_if_prefilled: e.target.checked || undefined,
                        })
                      }
                      className="h-4 w-4 rounded border-border accent-primary"
                    />
                    帶入後不能修改
                  </label>
                </div>
              </ExtraBlock>
            )}

            {shown.has("validation") && (
              <ExtraBlock
                title={EXTRA_LABELS.validation.label}
                onRemove={() => onToggleExtra("validation")}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(field.type === "number" ||
                    field.type === "text" ||
                    field.type === "textarea") && (
                    <>
                      <div>
                        <label className="mb-1 block text-[11px] text-neutral-500">
                          {field.type === "number" ? "最小值" : "最少字數"}
                        </label>
                        <input
                          type="number"
                          className={inputBase}
                          value={field.validation?.min ?? ""}
                          onChange={(e) =>
                            patch({
                              validation: {
                                ...field.validation,
                                min: e.target.value ? Number(e.target.value) : undefined,
                              },
                            })
                          }
                          placeholder="不限"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-neutral-500">
                          {field.type === "number" ? "最大值" : "最多字數"}
                        </label>
                        <input
                          type="number"
                          className={inputBase}
                          value={field.validation?.max ?? ""}
                          onChange={(e) =>
                            patch({
                              validation: {
                                ...field.validation,
                                max: e.target.value ? Number(e.target.value) : undefined,
                              },
                            })
                          }
                          placeholder="不限"
                        />
                      </div>
                    </>
                  )}
                  <div className="sm:col-span-1">
                    <label className="mb-1 block text-[11px] text-neutral-500">
                      錯誤時顯示的訊息
                    </label>
                    <input
                      type="text"
                      className={inputBase}
                      value={field.validation?.custom_message ?? ""}
                      onChange={(e) =>
                        patch({
                          validation: {
                            ...field.validation,
                            custom_message: e.target.value || undefined,
                          },
                        })
                      }
                      placeholder="選填"
                    />
                  </div>
                </div>
              </ExtraBlock>
            )}

            {shown.has("logic") && field.depends_on && (
              <ExtraBlock
                title={EXTRA_LABELS.logic.label}
                onRemove={() => onToggleExtra("logic")}
              >
                <div className="space-y-2 text-[13px] text-neutral-700">
                  <div className="flex items-center gap-2">
                    <span className="w-6 shrink-0">當</span>
                    <div className="min-w-0 flex-1">
                      <AppSelect
                        value={field.depends_on.field_id}
                        onChange={(v) => updateDep({ field_id: v, value: "" })}
                        options={depFieldOptions}
                        placeholder="選擇題目"
                      />
                    </div>
                    <div className="w-32 shrink-0">
                      <AppSelect
                        value={field.depends_on.operator}
                        onChange={(v) =>
                          updateDep({ operator: v as DependsOn["operator"] })
                        }
                        options={OPERATOR_OPTIONS}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-6 shrink-0" />
                    {depNeedsValue && (
                      <div className="min-w-0 flex-1">
                        {depValueChoices ? (
                          <AppSelect
                            value={depCurrentValue}
                            onChange={(v) => updateDep({ value: v })}
                            options={[
                              ...depValueChoices.map((o) => ({ value: o, label: choiceLabel(o) })),
                              ...(depCurrentValue && !depValueChoices.includes(depCurrentValue)
                                ? [{ value: depCurrentValue, label: depCurrentValue }]
                                : []),
                            ]}
                            placeholder="選擇答案"
                          />
                        ) : (
                          <input
                            type="text"
                            className={inputBase}
                            value={depCurrentValue}
                            onChange={(e) => updateDep({ value: e.target.value })}
                            placeholder="答案"
                          />
                        )}
                      </div>
                    )}
                    <span className="shrink-0">時</span>
                    <div className="w-32 shrink-0">
                      <AppSelect
                        value={field.depends_on.action}
                        onChange={(v) => updateDep({ action: v as DependsOn["action"] })}
                        options={[
                          { value: "show", label: "才顯示" },
                          { value: "hide", label: "隱藏" },
                        ]}
                      />
                    </div>
                    <span className="shrink-0">這一題</span>
                  </div>
                </div>
              </ExtraBlock>
            )}

            {shown.has("id") && (
              <ExtraBlock
                title={EXTRA_LABELS.id.label}
                onRemove={() => onToggleExtra("id")}
              >
                <input
                  type="text"
                  className={`${inputBase} font-mono text-xs`}
                  value={field.id}
                  onChange={(e) =>
                    patch({ id: e.target.value.replace(/\s+/g, "_") })
                  }
                  placeholder="field_id"
                />
                <p className="mt-1 text-[11px] text-neutral-400">
                  已有回覆的表單請勿修改，否則舊回覆會對不上這一題。
                </p>
              </ExtraBlock>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border px-3 py-1.5 sm:pl-4">
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            className={iconButton}
            title="上移"
          >
            <ChevronUpIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            className={iconButton}
            title="下移"
          >
            <ChevronDownIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onDuplicate}
            className={iconButton}
            title="複製"
          >
            <DocumentDuplicateIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className={`${iconButton} hover:!bg-red-50 hover:!text-red-500`}
            title="刪除"
          >
            <TrashIcon className="h-5 w-5" />
          </button>
          {!isSection && (
            <>
              <span className="mx-2 h-6 w-px bg-border" />
              <Switch
                label="必填"
                checked={field.required}
                onChange={(required) => patch({ required })}
              />
            </>
          )}
          <span className="mx-1" />
          <MoreMenu extras={extras} shown={shown} onToggle={onToggleExtra} />
        </div>
      </div>
    </div>
  );
}

/* ─── Main Editor ─── */

interface FormFieldEditorProps {
  fields: FormFieldType[];
  onChange: (fields: FormFieldType[]) => void;
  /** 浮動工具列黏住的位置（頁面上方有固定列時往下推） */
  stickyTopClass?: string;
}

/**
 * Google 表單風格的題目編輯器：
 * 一次只展開一題，其他題目收合成預覽；少用的設定收在每題的「⋮」選單。
 */
export function FormFieldEditor({
  fields,
  onChange,
  stickyTopClass = "top-0",
}: FormFieldEditorProps) {
  const sortedFields = sortFields(fields);

  // 欄位 id 可以被改名，所以另外配一個穩定的 key，避免改名時卡片重建、游標跳掉
  const keyMap = useRef(new Map<string, string>());
  const keyCounter = useRef(0);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // 每題額外展開的設定區塊（依穩定 key 記錄）
  const [extraShown, setExtraShown] = useState<Record<string, ExtraSection[]>>({});

  useEffect(() => {
    const map = keyMap.current;
    let changed = false;
    for (const f of fields) {
      if (!map.has(f.id)) {
        keyCounter.current += 1;
        map.set(f.id, `q${keyCounter.current}`);
        changed = true;
      }
    }
    if (changed) setKeys(Object.fromEntries(map));
  }, [fields]);

  const keyOf = (id: string) => keys[id] ?? `pending-${id}`;

  function registerKey(id: string): string {
    const map = keyMap.current;
    if (!map.has(id)) {
      keyCounter.current += 1;
      map.set(id, `q${keyCounter.current}`);
    }
    setKeys(Object.fromEntries(map));
    return map.get(id)!;
  }

  function renameKey(oldId: string, newId: string) {
    const map = keyMap.current;
    const k = map.get(oldId);
    if (!k || oldId === newId) return;
    map.delete(oldId);
    map.set(newId, k);
    setKeys(Object.fromEntries(map));
  }

  function shownFor(field: FormFieldType): Set<ExtraSection> {
    const set = new Set<ExtraSection>(extrasInUse(field));
    for (const s of extraShown[keyOf(field.id)] ?? []) set.add(s);
    return set;
  }

  // 題號：區段標題不編號
  const numbers = new Map<string, number>();
  let n = 0;
  for (const f of sortedFields) {
    if (f.type !== "section_header") numbers.set(f.id, ++n);
  }

  const activeField = sortedFields.find((f) => keyOf(f.id) === activeKey) ?? null;

  function handleUpdate(previousId: string, next: FormFieldType) {
    if (previousId !== next.id) renameKey(previousId, next.id);
    onChange(replaceField(fields, previousId, next));
  }

  function handleAdd(type: FormFieldType["type"]) {
    const newField = createField(
      fields.map((f) => f.id),
      type,
    );
    const next = insertFieldAfter(fields, newField, activeField?.id ?? null);
    setActiveKey(registerKey(newField.id));
    onChange(next);
  }

  function handleDuplicate(id: string) {
    const { fields: next, newId } = duplicateField(fields, id);
    if (newId) setActiveKey(registerKey(newId));
    onChange(next);
  }

  function handleDelete(id: string) {
    const idx = sortedFields.findIndex((f) => f.id === id);
    const neighbour = sortedFields[idx - 1] ?? sortedFields[idx + 1] ?? null;
    setActiveKey(neighbour ? keyOf(neighbour.id) : null);
    onChange(removeField(fields, id));
  }

  function toggleExtra(field: FormFieldType, section: ExtraSection) {
    const k = keyOf(field.id);
    const isShown = shownFor(field).has(section);
    if (isShown) {
      // 關掉區塊時一併清除該設定，避免留下看不到的規則
      const cleared: Partial<FormFieldType> = {};
      if (section === "placeholder") cleared.placeholder = undefined;
      if (section === "prefill") {
        cleared.default_from_user = undefined;
        cleared.read_only_if_prefilled = undefined;
      }
      if (section === "validation") cleared.validation = undefined;
      if (section === "logic") cleared.depends_on = undefined;
      setExtraShown((prev) => ({
        ...prev,
        [k]: (prev[k] ?? []).filter((s) => s !== section),
      }));
      if (Object.keys(cleared).length > 0) {
        handleUpdate(field.id, { ...field, ...cleared });
      }
      return;
    }
    setExtraShown((prev) => ({ ...prev, [k]: [...(prev[k] ?? []), section] }));
    if (section === "logic" && !field.depends_on) {
      const firstOther = sortedFields.find(
        (f) => f.id !== field.id && f.type !== "section_header",
      );
      handleUpdate(field.id, {
        ...field,
        depends_on: {
          field_id: firstOther?.id ?? "",
          operator: "equals",
          value: "",
          action: "show",
        },
      });
    }
  }

  const otherFieldsFor = (id: string) =>
    sortedFields
      .filter((f) => f.id !== id && f.type !== "section_header")
      .map((f) => ({ field: f, number: numbers.get(f.id) ?? 0 }));

  const toolbar = (
    <div className="flex flex-col gap-1 rounded-xl border border-border bg-white p-1 shadow-[0_1px_3px_rgba(10,10,10,0.06)]">
      <button
        type="button"
        onClick={() => handleAdd(activeField && activeField.type !== "section_header" ? activeField.type : "text")}
        className={iconButton}
        title="新增問題"
      >
        <PlusCircleIcon className="h-5 w-5" />
      </button>
      <button
        type="button"
        onClick={() => handleAdd("section_header")}
        className={iconButton}
        title="新增區段標題"
      >
        <Bars3BottomLeftIcon className="h-5 w-5" />
      </button>
    </div>
  );

  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1 space-y-3">
        {sortedFields.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-neutral-50 px-4 py-10 text-center">
            <p className="text-[13px] text-neutral-500">還沒有任何問題。</p>
          </div>
        ) : (
          sortedFields.map((field, idx) => {
            const k = keyOf(field.id);
            return k === activeKey ? (
              <ActiveCard
                key={k}
                field={field}
                index={idx}
                total={sortedFields.length}
                otherFields={otherFieldsFor(field.id)}
                shown={shownFor(field)}
                onToggleExtra={(s) => toggleExtra(field, s)}
                onUpdate={(next) => handleUpdate(field.id, next)}
                onDelete={() => handleDelete(field.id)}
                onDuplicate={() => handleDuplicate(field.id)}
                onMove={(dir) => onChange(moveField(fields, field.id, dir))}
              />
            ) : (
              <CollapsedCard
                key={k}
                field={field}
                number={numbers.get(field.id) ?? null}
                onActivate={() => setActiveKey(k)}
              />
            );
          })
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => handleAdd(activeField && activeField.type !== "section_header" ? activeField.type : "text")}
            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-neutral-300 bg-white px-4 py-2 text-[13px] font-medium text-neutral-700 transition-colors hover:border-primary hover:text-primary"
          >
            <PlusIcon className="h-4 w-4" />
            新增問題
          </button>
          <button
            type="button"
            onClick={() => handleAdd("section_header")}
            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-neutral-300 bg-white px-4 py-2 text-[13px] font-medium text-neutral-500 transition-colors hover:border-primary hover:text-primary"
          >
            <Bars3BottomLeftIcon className="h-4 w-4" />
            新增區段標題
          </button>
        </div>
      </div>

      {/* 浮動工具列：跟著畫面捲動，新題目插在目前選取的題目下方 */}
      {sortedFields.length > 0 && (
        <div className={`sticky ${stickyTopClass} hidden shrink-0 md:block`}>{toolbar}</div>
      )}
    </div>
  );
}
