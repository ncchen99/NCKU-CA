/**
 * MCP 金鑰的權限範圍（scope）。
 *
 * 設計原則：最小權限。預設只給「讀取 + 寫草稿」，任何會讓內容直接對外公開、
 * 讀到個資或刪除資料的能力，都必須在建立金鑰時明確勾選。
 */
export const MCP_SCOPES = [
  "read",
  "responses:read",
  "posts:write",
  "posts:publish",
  "forms:write",
  "forms:publish",
  "content:write",
  "uploads:write",
  "delete",
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

/** 建立金鑰時未指定 scope 的預設值：只能讀取和寫草稿，不會影響公開網站 */
export const DEFAULT_MCP_SCOPES: McpScope[] = ["read", "posts:write", "forms:write"];

export const MCP_SCOPE_DESCRIPTIONS: Record<McpScope, { label: string; description: string; risky: boolean }> = {
  read: {
    label: "讀取",
    description: "讀取文章、表單、網站內容與社團列表（不含表單回覆）",
    risky: false,
  },
  "responses:read": {
    label: "讀取表單回覆",
    description: "讀取表單回覆內容，可能包含姓名、電話等個資",
    risky: true,
  },
  "posts:write": {
    label: "撰寫文章草稿",
    description: "建立與修改「草稿」狀態的文章，不會出現在公開網站",
    risky: false,
  },
  "posts:publish": {
    label: "發布文章",
    description: "發布、下架文章，以及修改已發布的文章",
    risky: true,
  },
  "forms:write": {
    label: "建立表單草稿",
    description: "建立與修改「草稿」狀態的表單，不會對外開放填寫",
    risky: false,
  },
  "forms:publish": {
    label: "開放／關閉表單",
    description: "切換表單狀態（開放、截止、退回草稿），以及修改非草稿表單",
    risky: true,
  },
  "content:write": {
    label: "修改網站頁面",
    description: "修改關於我們、法規等既有頁面，儲存後立即公開",
    risky: true,
  },
  "uploads:write": {
    label: "上傳圖片",
    description: "取得圖片上傳網址，供文章封面或內文使用",
    risky: false,
  },
  delete: {
    label: "刪除草稿",
    description: "刪除草稿文章，以及沒有任何回覆的草稿表單",
    risky: true,
  },
};

export function isMcpScope(value: unknown): value is McpScope {
  return typeof value === "string" && (MCP_SCOPES as readonly string[]).includes(value);
}

/** 過濾並去重 scope；未知的值直接丟掉 */
export function normalizeScopes(values: unknown): McpScope[] {
  if (!Array.isArray(values)) return [];
  const set = new Set<McpScope>();
  for (const value of values) {
    if (isMcpScope(value)) set.add(value);
  }
  return MCP_SCOPES.filter((scope) => set.has(scope));
}

export function hasScope(scopes: readonly string[], scope: McpScope): boolean {
  return scopes.includes(scope);
}
