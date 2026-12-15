"use client";

import { useState, type ReactNode } from "react";
import { AppSelect } from "@/components/ui/app-select";

export type FormStatusValue = "draft" | "open" | "closed";
export type DepositBindingMode = "linked_to_response" | "independent";

/** 「設定」分頁會用到的表單屬性（題目以外的部分）。 */
export interface FormSettingsValue {
  form_type: string;
  status: FormStatusValue;
  deposit_required: boolean;
  deposit_amount: string;
  deposit_binding_mode: DepositBindingMode;
  closes_at: string;
}

const STATUS_OPTIONS: { value: FormStatusValue; label: string; hint: string }[] = [
  { value: "draft", label: "草稿", hint: "還在準備，前台看不到" },
  { value: "open", label: "開放填寫", hint: "前台可以填寫並送出" },
  { value: "closed", label: "停止收件", hint: "保留表單，但不再收回覆" },
];

const BINDING_OPTIONS: { value: DepositBindingMode; label: string; hint: string }[] = [
  {
    value: "linked_to_response",
    label: "每份回覆自動建立保證金紀錄",
    hint: "適合社團博覽會、寒假場協",
  },
  {
    value: "independent",
    label: "保證金另外手動管理",
    hint: "適合其他活動",
  },
];

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${checked ? "bg-primary" : "bg-neutral-300"}`}
    >
      <span
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[22px]" : "translate-x-0.5"}`}
      />
    </button>
  );
}

function SettingRow({
  title,
  description,
  control,
  children,
}: {
  title: string;
  description: string;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-neutral-950">{title}</p>
          <p className="mt-0.5 text-[12px] text-neutral-500">{description}</p>
        </div>
        {control}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

const inputBase =
  "block w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-neutral-950 outline-none transition-colors placeholder:text-neutral-400 focus:border-primary focus:ring-1 focus:ring-primary/30";

export function FormSettingsPanel({
  value,
  onChange,
  formTypeOptions,
}: {
  value: FormSettingsValue;
  onChange: (patch: Partial<FormSettingsValue>) => void;
  formTypeOptions: { value: string; label: string }[];
}) {
  const [deadlineOn, setDeadlineOn] = useState(!!value.closes_at);

  return (
    <div className="space-y-4">
      <div className="divide-y divide-border rounded-xl border border-border bg-white">
        <SettingRow
          title="收件狀態"
          description="決定前台能不能填寫這份表單"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {STATUS_OPTIONS.map((opt) => {
              const active = value.status === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ status: opt.value })}
                  aria-pressed={active}
                  className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${active ? "border-primary bg-primary/[0.04] ring-1 ring-primary/20" : "border-border hover:bg-neutral-50"}`}
                >
                  <span
                    className={`block text-[13px] font-medium ${active ? "text-primary" : "text-neutral-900"}`}
                  >
                    {opt.label}
                  </span>
                  <span className="block text-[11px] text-neutral-500">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </SettingRow>

        <SettingRow
          title="截止時間"
          description="時間到就自動停止收件（台灣時間）"
          control={
            <Toggle
              label="設定截止時間"
              checked={deadlineOn}
              onChange={(on) => {
                setDeadlineOn(on);
                if (!on) onChange({ closes_at: "" });
              }}
            />
          }
        >
          {deadlineOn && (
            <input
              type="datetime-local"
              className={`${inputBase} sm:!w-72`}
              value={value.closes_at}
              onChange={(e) => onChange({ closes_at: e.target.value })}
            />
          )}
        </SettingRow>

        <SettingRow
          title="收取保證金"
          description="填寫者需要繳交保證金"
          control={
            <Toggle
              label="收取保證金"
              checked={value.deposit_required}
              onChange={(on) => onChange({ deposit_required: on })}
            />
          }
        >
          {value.deposit_required && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-neutral-600">NT$</span>
                <input
                  type="number"
                  min={0}
                  className={`${inputBase} !w-40`}
                  value={value.deposit_amount}
                  onChange={(e) => onChange({ deposit_amount: e.target.value })}
                  placeholder="金額"
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {BINDING_OPTIONS.map((opt) => {
                  const active = value.deposit_binding_mode === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 transition-colors ${active ? "border-primary bg-primary/[0.04]" : "border-border hover:bg-neutral-50"}`}
                    >
                      <input
                        type="radio"
                        name="deposit_binding_mode"
                        checked={active}
                        onChange={() => onChange({ deposit_binding_mode: opt.value })}
                        className="mt-0.5 accent-primary"
                      />
                      <span>
                        <span className="block text-[13px] text-neutral-900">{opt.label}</span>
                        <span className="block text-[11px] text-neutral-500">{opt.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </SettingRow>
      </div>

      <div className="rounded-xl border border-border bg-white">
        <SettingRow
          title="表單分類"
          description="用於後台列表的分類與篩選；套用模板時已自動選好，通常不用改"
          control={
            <div className="w-48 shrink-0">
              <AppSelect
                value={value.form_type}
                onChange={(v) => onChange({ form_type: v })}
                options={formTypeOptions}
              />
            </div>
          }
        />
      </div>
    </div>
  );
}

/** 題目分頁頂端的一行摘要，點了會切到「設定」分頁。 */
export function FormSettingsSummary({
  value,
  onOpenSettings,
}: {
  value: FormSettingsValue;
  onOpenSettings: () => void;
}) {
  const status = STATUS_OPTIONS.find((s) => s.value === value.status);
  const chips: string[] = [];
  chips.push(
    value.closes_at
      ? `截止：${value.closes_at.replace("T", " ")}`
      : "沒有截止時間",
  );
  chips.push(
    value.deposit_required
      ? `保證金 NT$${value.deposit_amount || "未填"}`
      : "不收保證金",
  );

  const statusTone =
    value.status === "open"
      ? "bg-emerald-50 text-emerald-700"
      : value.status === "closed"
        ? "bg-neutral-100 text-neutral-600"
        : "bg-amber-50 text-amber-700";

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      className="flex flex-wrap items-center gap-1.5 text-left text-[12px] text-neutral-500 transition-colors hover:text-primary"
      title="修改設定"
    >
      <span className={`rounded-full px-2 py-0.5 font-medium ${statusTone}`}>
        {status?.label ?? value.status}
      </span>
      {chips.map((c) => (
        <span key={c} className="rounded-full bg-neutral-100 px-2 py-0.5">
          {c}
        </span>
      ))}
      <span className="ml-1 underline underline-offset-2">修改設定</span>
    </button>
  );
}
