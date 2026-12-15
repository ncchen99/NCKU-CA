import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closesAtToInput,
  EMPTY_DRAFT,
  draftFromForm,
  draftFromTemplate,
  draftToRequestBody,
} from "../src/lib/form-draft";
import { FORM_TEMPLATES } from "../src/lib/form-templates";

test("draftToRequestBody 送出的格式和原本的彈出視窗相同", () => {
  const body = draftToRequestBody({
    ...EMPTY_DRAFT,
    title: "  社博報名 ",
    description: " 說明 ",
    deposit_required: true,
    deposit_amount: "500",
    deposit_binding_mode: "linked_to_response",
    closes_at: "2026-12-20T10:00",
    fields: [
      { id: "b", type: "text", label: "B", required: false, order: 5 },
      { id: "a", type: "text", label: "A", required: true, order: 1 },
    ],
  });
  assert.equal(body.title, "社博報名");
  assert.equal(body.description, "說明");
  assert.deepEqual(body.deposit_policy, {
    required: true,
    amount: 500,
    binding_mode: "linked_to_response",
  });
  // 輸入框是台灣時間，送出時帶上 +08:00，和 AI 代理人寫入的格式一致
  assert.equal(body.closes_at, "2026-12-20T10:00:00+08:00");
  const fields = body.fields as { id: string; order: number }[];
  assert.deepEqual(fields.map((f) => [f.id, f.order]), [["a", 0], ["b", 1]]);
});

test("沒有截止時間、不收保證金時不送多餘欄位", () => {
  const body = draftToRequestBody({ ...EMPTY_DRAFT, title: "x", deposit_amount: "300" });
  assert.equal("closes_at" in body, false);
  assert.deepEqual(body.deposit_policy, { required: false, binding_mode: "independent" });
});

test("draftFromForm 讀回既有表單，存回去內容不變", () => {
  const stored = {
    title: "出席調查",
    description: "",
    form_type: "attendance_survey",
    status: "open",
    deposit_policy: { required: false, binding_mode: "independent" },
    fields: [
      { id: "q1", type: "radio", label: "會出席嗎", required: true, options: ["會", "不會"], order: 0 },
      { id: "q2", type: "text", label: "原因", required: false, order: 1, depends_on: { field_id: "q1", operator: "equals", value: "不會" } },
    ],
  };
  const draft = draftFromForm(stored);
  assert.equal(draft.status, "open");
  const body = draftToRequestBody(draft);
  const fields = body.fields as Record<string, unknown>[];
  assert.equal(fields[1].depends_on && (fields[1].depends_on as { field_id: string }).field_id, "q1");
  assert.deepEqual(fields[0].options, ["會", "不會"]);
});

test("套用模板時題目依序編號、標題留空", () => {
  const tpl = FORM_TEMPLATES[0];
  const draft = draftFromTemplate(tpl);
  assert.equal(draft.title, "");
  assert.equal(draft.status, "draft");
  assert.deepEqual(draft.fields.map((f) => f.order), tpl.fields.map((_, i) => i));
});

test("截止時間一律用台灣時間顯示，各種存法都讀得懂", () => {
  // 2026-12-31 23:59 台灣時間 = 15:59 UTC
  const instant = Date.UTC(2026, 11, 31, 15, 59) / 1000;
  assert.equal(closesAtToInput({ _seconds: instant, _nanoseconds: 0 }), "2026-12-31T23:59");
  assert.equal(closesAtToInput({ seconds: instant, nanoseconds: 0 }), "2026-12-31T23:59");
  assert.equal(closesAtToInput("2026-12-31T23:59:00+08:00"), "2026-12-31T23:59");
  assert.equal(closesAtToInput("2026-12-31T15:59:00.000Z"), "2026-12-31T23:59");
  // 早期後台存的沒有時區字串，當時輸入的就是台灣時間
  assert.equal(closesAtToInput("2026-12-31T23:59"), "2026-12-31T23:59");
  assert.equal(closesAtToInput(undefined), "");
  // 跨日也正確
  assert.equal(closesAtToInput("2027-01-01T07:30:00Z"), "2027-01-01T15:30");
});

test("保證金的退款說明存回去時保留", () => {
  const draft = draftFromForm({
    title: "t",
    deposit_policy: { required: true, amount: 500, binding_mode: "independent", refund_rule: "活動結束後退還" },
    fields: [],
  });
  const body = draftToRequestBody(draft) as { deposit_policy: Record<string, unknown> };
  assert.deepEqual(body.deposit_policy, {
    required: true,
    amount: 500,
    binding_mode: "independent",
    refund_rule: "活動結束後退還",
  });
});
