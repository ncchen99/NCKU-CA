/**
 * 點名密碼的錯誤次數限制（純函式，方便測試）。
 *
 * 每位使用者、每個點名活動各自計算：從第一次輸錯開始的 10 分鐘內，
 * 最多輸錯 5 次；超過就鎖到這 10 分鐘結束為止。
 * 計數存在 Firestore（Serverless 環境沒有可靠的共用記憶體）。
 */
export const PASSCODE_MAX_FAILURES = 5;
export const PASSCODE_WINDOW_MS = 10 * 60 * 1000;

export type PasscodeAttemptState = {
  failures: number;
  window_started_at_ms: number;
};

function isWindowActive(state: PasscodeAttemptState | null, nowMs: number) {
  return state != null && nowMs - state.window_started_at_ms < PASSCODE_WINDOW_MS;
}

/** 目前是否被鎖住，若是則回傳還要等幾秒。 */
export function getPasscodeLock(
  state: PasscodeAttemptState | null,
  nowMs: number,
): { locked: false } | { locked: true; retryAfterSec: number } {
  if (!state || !isWindowActive(state, nowMs) || state.failures < PASSCODE_MAX_FAILURES) {
    return { locked: false };
  }
  const remainingMs = state.window_started_at_ms + PASSCODE_WINDOW_MS - nowMs;
  return { locked: true, retryAfterSec: Math.max(1, Math.ceil(remainingMs / 1000)) };
}

/** 輸錯一次之後的新狀態；舊的計數若已過期就重新開始。 */
export function nextPasscodeFailureState(
  state: PasscodeAttemptState | null,
  nowMs: number,
): PasscodeAttemptState {
  if (!state || !isWindowActive(state, nowMs)) {
    return { failures: 1, window_started_at_ms: nowMs };
  }
  return { failures: state.failures + 1, window_started_at_ms: state.window_started_at_ms };
}

export function remainingPasscodeAttempts(state: PasscodeAttemptState): number {
  return Math.max(0, PASSCODE_MAX_FAILURES - state.failures);
}

export function formatRetryAfter(retryAfterSec: number): string {
  const minutes = Math.ceil(retryAfterSec / 60);
  return minutes <= 1 ? "1 分鐘" : `${minutes} 分鐘`;
}
