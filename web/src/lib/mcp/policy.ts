import { hasScope, type McpScope } from "@/lib/mcp/scopes";

/**
 * MCP 工具的權限判斷（純函式，方便測試）。
 *
 * 原則：
 * - 「寫入」權限只能動草稿；會影響公開網站的變更都需要對應的 publish 權限。
 * - 刪除只限草稿，已公開的內容一律留給人在後台處理。
 */
export type PolicyDecision = { allowed: true } | { allowed: false; reason: string };

const ALLOW: PolicyDecision = { allowed: true };

function deny(reason: string): PolicyDecision {
  return { allowed: false, reason };
}

function need(scopes: readonly string[], scope: McpScope, reason: string): PolicyDecision {
  return hasScope(scopes, scope) ? ALLOW : deny(reason);
}

export function canEditPost(scopes: readonly string[], status: string | undefined): PolicyDecision {
  if (status === "draft") {
    return need(scopes, "posts:write", "需要 posts:write 權限才能修改草稿文章");
  }
  return need(scopes, "posts:publish", "這篇文章已發布，修改需要 posts:publish 權限");
}

export function canChangePostVisibility(scopes: readonly string[]): PolicyDecision {
  return need(scopes, "posts:publish", "需要 posts:publish 權限才能發布或下架文章");
}

export function canDeletePost(scopes: readonly string[], status: string | undefined): PolicyDecision {
  if (!hasScope(scopes, "delete")) return deny("需要 delete 權限才能刪除文章");
  if (status !== "draft") return deny("只能刪除草稿文章；已發布的文章請先下架，或到後台手動刪除");
  return ALLOW;
}

export function canEditForm(scopes: readonly string[], status: string | undefined): PolicyDecision {
  if (status === "draft") {
    return need(scopes, "forms:write", "需要 forms:write 權限才能修改草稿表單");
  }
  return need(scopes, "forms:publish", "這份表單已開放或截止，修改需要 forms:publish 權限");
}

export function canChangeFormStatus(scopes: readonly string[]): PolicyDecision {
  return need(scopes, "forms:publish", "需要 forms:publish 權限才能開放或關閉表單");
}

export function canDeleteForm(
  scopes: readonly string[],
  status: string | undefined,
  responseCount: number,
): PolicyDecision {
  if (!hasScope(scopes, "delete")) return deny("需要 delete 權限才能刪除表單");
  if (status !== "draft") return deny("只能刪除草稿表單；已開放過的表單請到後台處理");
  if (responseCount > 0) return deny("這份表單已有回覆，不能透過 MCP 刪除");
  return ALLOW;
}
