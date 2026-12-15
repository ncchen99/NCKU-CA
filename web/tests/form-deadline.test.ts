import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formDeadlineToDate,
  formatDateTimeZhTW,
  taipeiDateTimeInputToIso,
  toTaipeiDateTimeInput,
} from "../src/lib/datetime";

const DEADLINE_UTC = Date.UTC(2026, 11, 31, 15, 59); // 台灣 2026-12-31 23:59

test("表單截止時間：各種存法都換算成同一個時間點", () => {
  const cases: unknown[] = [
    "2026-12-31T23:59", // 早期後台存的，沒有時區，視為台灣時間
    "2026-12-31T23:59:00", // 同上，含秒
    "2026-12-31T23:59:00+08:00", // 新後台與 AI 代理人
    "2026-12-31T15:59:00.000Z",
    { seconds: DEADLINE_UTC / 1000, nanoseconds: 0 },
    { _seconds: DEADLINE_UTC / 1000, _nanoseconds: 0 },
    new Date(DEADLINE_UTC),
  ];
  for (const value of cases) {
    assert.equal(formDeadlineToDate(value)?.getTime(), DEADLINE_UTC, JSON.stringify(value));
  }
  assert.equal(formDeadlineToDate(undefined), null);
  assert.equal(formDeadlineToDate("not a date"), null);
});

test("台灣時間輸入框與 ISO 字串互轉", () => {
  assert.equal(toTaipeiDateTimeInput(new Date(DEADLINE_UTC)), "2026-12-31T23:59");
  assert.equal(taipeiDateTimeInputToIso("2026-12-31T23:59"), "2026-12-31T23:59:00+08:00");
  assert.equal(taipeiDateTimeInputToIso(""), "");
  assert.equal(new Date(taipeiDateTimeInputToIso("2026-12-31T23:59")).getTime(), DEADLINE_UTC);
  assert.equal(toTaipeiDateTimeInput(null), "");
});

test("公開頁的截止時間不受伺服器時區影響，固定顯示台灣時間", () => {
  const text = formatDateTimeZhTW(new Date(DEADLINE_UTC));
  assert.match(text, /2026\/12\/31/);
  assert.match(text, /23:59/);
});
