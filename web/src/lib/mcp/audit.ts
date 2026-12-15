import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import type { McpAuthContext } from "@/lib/mcp/tokens";

/**
 * MCP 操作稽核紀錄。每次工具呼叫（成功、失敗、被拒）都寫一筆。
 * `mcp_audit_logs` 沒有任何 Firestore Rules 開放，只能經由 Admin SDK 讀寫。
 */
export const MCP_AUDIT_COLLECTION = "mcp_audit_logs";

const MAX_STRING_LENGTH = 160;
const MAX_ARRAY_ITEMS = 20;
const MAX_DEPTH = 4;

/**
 * 把工具參數縮成適合存進稽核紀錄的摘要：長字串只留長度與開頭，
 * 避免整篇文章內容或大量欄位塞進紀錄。
 */
export function summarizeArgs(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") {
    if (value.length <= MAX_STRING_LENGTH) return value;
    return `${value.slice(0, 60)}…（共 ${value.length} 字）`;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= MAX_DEPTH) return "[…]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((v) => summarizeArgs(v, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) items.push(`…另有 ${value.length - MAX_ARRAY_ITEMS} 項`);
    return items;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = summarizeArgs(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export type McpAuditOutcome = "ok" | "error" | "denied";

export async function writeMcpAuditLog(entry: {
  context: McpAuthContext;
  tool: string;
  args: unknown;
  outcome: McpAuditOutcome;
  targetId?: string | null;
  message?: string | null;
}): Promise<void> {
  try {
    await getAdminDb()
      .collection(MCP_AUDIT_COLLECTION)
      .add({
        token_id: entry.context.tokenId,
        grant_id: entry.context.grantId ?? null,
        token_name: entry.context.tokenName,
        token_hint: entry.context.tokenHint,
        owner_uid: entry.context.ownerUid,
        tool: entry.tool,
        args: summarizeArgs(entry.args),
        outcome: entry.outcome,
        target_id: entry.targetId ?? null,
        message: entry.message ? String(entry.message).slice(0, 500) : null,
        at: FieldValue.serverTimestamp(),
      });
  } catch (error) {
    // 稽核寫入失敗不應讓工具呼叫崩潰，但要留下伺服器端紀錄
    console.error("[mcp] failed to write audit log", error);
  }
}

export interface McpAuditLogRecord {
  id: string;
  token_name: string;
  token_hint: string;
  owner_uid: string;
  tool: string;
  args: unknown;
  outcome: McpAuditOutcome;
  target_id: string | null;
  message: string | null;
  at: string | null;
}

export async function listMcpAuditLogs(limit = 100): Promise<McpAuditLogRecord[]> {
  const snapshot = await getAdminDb()
    .collection(MCP_AUDIT_COLLECTION)
    .orderBy("at", "desc")
    .limit(Math.min(Math.max(1, limit), 500))
    .get();
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      token_name: String(data.token_name ?? ""),
      token_hint: String(data.token_hint ?? ""),
      owner_uid: String(data.owner_uid ?? ""),
      tool: String(data.tool ?? ""),
      args: data.args ?? null,
      outcome: (data.outcome as McpAuditOutcome) ?? "error",
      target_id: (data.target_id as string | null) ?? null,
      message: (data.message as string | null) ?? null,
      at: data.at instanceof Timestamp ? data.at.toDate().toISOString() : null,
    };
  });
}
