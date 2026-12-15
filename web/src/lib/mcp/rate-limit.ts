/**
 * MCP 金鑰的呼叫頻率限制（純函式，方便測試）。
 *
 * 每把金鑰各自計算：固定 1 分鐘視窗內最多 MCP_RATE_LIMIT_PER_WINDOW 次請求。
 * 計數存在金鑰文件上（Serverless 環境沒有可靠的共用記憶體）。
 */
export const MCP_RATE_LIMIT_PER_WINDOW = 60;
export const MCP_RATE_WINDOW_MS = 60 * 1000;

export type McpRateState = {
  count: number;
  window_started_at_ms: number;
};

export type McpRateDecision =
  | { allowed: true; next: McpRateState }
  | { allowed: false; retryAfterSec: number; next: McpRateState };

export function consumeMcpRate(
  state: McpRateState | null | undefined,
  nowMs: number,
  limit = MCP_RATE_LIMIT_PER_WINDOW,
  windowMs = MCP_RATE_WINDOW_MS,
): McpRateDecision {
  const active =
    state != null &&
    Number.isFinite(state.window_started_at_ms) &&
    nowMs - state.window_started_at_ms < windowMs &&
    nowMs >= state.window_started_at_ms;

  if (!active) {
    return { allowed: true, next: { count: 1, window_started_at_ms: nowMs } };
  }

  if (state.count >= limit) {
    const remainingMs = state.window_started_at_ms + windowMs - nowMs;
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(remainingMs / 1000)),
      next: state,
    };
  }

  return {
    allowed: true,
    next: { count: state.count + 1, window_started_at_ms: state.window_started_at_ms },
  };
}
