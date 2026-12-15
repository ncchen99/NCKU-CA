/**
 * 將 Firestore Timestamp、Admin SDK Timestamp、JSON 序列化格式轉成 Date。
 * JSON 可能為 `{ _seconds }` 或 `{ seconds }`（版本差異）。
 */
export function anyTimestampToDate(
  val: unknown,
): Date | null {
  if (val == null) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }
  if (typeof val === "object" && val !== null && "toDate" in val) {
    try {
      const d = (val as { toDate: () => Date }).toDate();
      return isNaN(d.getTime()) ? null : d;
    } catch {
      /* fall through */
    }
  }
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === "object" && val !== null) {
    const o = val as Record<string, unknown>;
    const sec =
      typeof o._seconds === "number"
        ? o._seconds
        : typeof o.seconds === "number"
          ? o.seconds
          : null;
    if (sec != null) {
      const d = new Date(sec * 1000);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

/** 表單截止時間以台灣時間為準 */
export const TAIPEI_TIME_ZONE = "Asia/Taipei";
const TAIPEI_OFFSET = "+08:00";

/** 沒有時區的「YYYY-MM-DDTHH:mm」或「YYYY-MM-DDTHH:mm:ss」 */
const NAIVE_LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * 表單截止時間轉成 Date。
 * 早期後台存的是沒有時區的字串（例如 "2026-12-31T23:59"），當時管理員輸入的是台灣時間，
 * 所以一律當台灣時間解讀；含時區的字串與 Timestamp 照原本方式處理。
 */
export function formDeadlineToDate(val: unknown): Date | null {
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (NAIVE_LOCAL_DATETIME.test(trimmed)) {
      const d = new Date(`${trimmed}${trimmed.length === 16 ? ":00" : ""}${TAIPEI_OFFSET}`);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  return anyTimestampToDate(val);
}

/** Date 轉成台灣時間的 datetime-local 字串（YYYY-MM-DDTHH:mm），給後台輸入框用 */
export function toTaipeiDateTimeInput(date: Date | null): string {
  if (!date || isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TAIPEI_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** 後台輸入框的台灣時間（YYYY-MM-DDTHH:mm）轉成含時區的 ISO 字串，與 AI 代理人寫入的格式一致 */
export function taipeiDateTimeInputToIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return NAIVE_LOCAL_DATETIME.test(trimmed)
    ? `${trimmed.slice(0, 16)}:00${TAIPEI_OFFSET}`
    : trimmed;
}

/** 點名／公告用：民國年習慣之日期時間字串 */
export function formatDateTimeZhTW(date: Date | null): string {
  if (!date) return "—";
  const d = date.toLocaleDateString("zh-TW", {
    timeZone: TAIPEI_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const t = date.toLocaleTimeString("zh-TW", {
    timeZone: TAIPEI_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${d} ${t}`;
}

export function formatDateTimeZhTWFromUnknown(val: unknown): string {
  return formatDateTimeZhTW(anyTimestampToDate(val));
}
