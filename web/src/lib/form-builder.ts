import type { FormField } from "@/types";

/**
 * 後台表單編輯器的純函式工具。
 *
 * 只處理欄位陣列的增刪、排序、複製與改名，不碰 UI，方便單元測試。
 * 所有函式都回傳新陣列，並把 order 重新編成 0..n-1。
 */

export const CHOICE_FIELD_TYPES: FormField["type"][] = [
  "select",
  "radio",
  "checkbox",
];

export function hasChoiceOptions(type: FormField["type"]): boolean {
  return CHOICE_FIELD_TYPES.includes(type);
}

export function sortFields(fields: FormField[]): FormField[] {
  return [...fields].sort((a, b) => a.order - b.order);
}

function reindex(fields: FormField[]): FormField[] {
  return fields.map((f, i) => (f.order === i ? f : { ...f, order: i }));
}

export function generateFieldId(
  existingIds: string[],
  type: FormField["type"],
): string {
  const base = `field_${type}`;
  let num = 1;
  while (existingIds.includes(`${base}_${num}`)) num++;
  return `${base}_${num}`;
}

export function createField(
  existingIds: string[],
  type: FormField["type"] = "text",
): FormField {
  const field: FormField = {
    id: generateFieldId(existingIds, type),
    type,
    label: "",
    required: false,
    order: 0,
  };
  if (hasChoiceOptions(type)) field.options = ["選項 1"];
  return field;
}

/** 在 afterId 之後插入欄位；afterId 為 null 或找不到時放在最後。 */
export function insertFieldAfter(
  fields: FormField[],
  field: FormField,
  afterId: string | null,
): FormField[] {
  const sorted = sortFields(fields);
  const idx = afterId ? sorted.findIndex((f) => f.id === afterId) : -1;
  const at = idx === -1 ? sorted.length : idx + 1;
  sorted.splice(at, 0, field);
  return reindex(sorted);
}

export function removeField(fields: FormField[], id: string): FormField[] {
  return reindex(sortFields(fields).filter((f) => f.id !== id));
}

export function moveField(
  fields: FormField[],
  id: string,
  direction: -1 | 1,
): FormField[] {
  const sorted = sortFields(fields);
  const idx = sorted.findIndex((f) => f.id === id);
  const target = idx + direction;
  if (idx === -1 || target < 0 || target >= sorted.length) return reindex(sorted);
  [sorted[idx], sorted[target]] = [sorted[target], sorted[idx]];
  return reindex(sorted);
}

/** 複製欄位並放在原欄位下方，回傳新陣列與新欄位的 id。 */
export function duplicateField(
  fields: FormField[],
  id: string,
): { fields: FormField[]; newId: string | null } {
  const source = fields.find((f) => f.id === id);
  if (!source) return { fields: reindex(sortFields(fields)), newId: null };
  const newId = generateFieldId(
    fields.map((f) => f.id),
    source.type,
  );
  const copy: FormField = {
    ...source,
    id: newId,
    options: source.options ? [...source.options] : undefined,
    validation: source.validation ? { ...source.validation } : undefined,
    depends_on: source.depends_on ? { ...source.depends_on } : undefined,
  };
  return { fields: insertFieldAfter(fields, copy, id), newId };
}

/** 更新單一欄位；若欄位 id 改了，一併更新其他欄位條件顯示的參照。 */
export function replaceField(
  fields: FormField[],
  previousId: string,
  next: FormField,
): FormField[] {
  const renamed = previousId !== next.id;
  return fields.map((f) => {
    if (f.id === previousId) return next;
    if (renamed && f.depends_on?.field_id === previousId) {
      return { ...f, depends_on: { ...f.depends_on, field_id: next.id } };
    }
    return f;
  });
}

/** 切換欄位類型時，清掉新類型用不到的設定。 */
export function changeFieldType(
  field: FormField,
  type: FormField["type"],
): FormField {
  const next: FormField = { ...field, type };
  if (!hasChoiceOptions(type)) {
    next.options = undefined;
  } else if (!field.options?.length) {
    next.options = ["選項 1"];
  }
  if (type === "section_header") {
    next.required = false;
    next.placeholder = undefined;
    next.validation = undefined;
    next.default_from_user = undefined;
  }
  return next;
}
