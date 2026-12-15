import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { isActiveAdmin } from "@/lib/admin-auth";
import { consumeMcpRate, type McpRateState } from "@/lib/mcp/rate-limit";
import { DEFAULT_MCP_SCOPES, normalizeScopes, type McpScope } from "@/lib/mcp/scopes";

/**
 * MCP 金鑰。
 *
 * - 明文金鑰只在建立當下回傳一次，資料庫只存 SHA-256 雜湊（文件 ID 即雜湊）。
 * - 每次呼叫都重新確認：未撤銷、未過期、擁有者仍是管理員。
 * - `mcp_tokens` 集合沒有任何 Firestore Rules 開放，只能經由 Admin SDK 存取。
 */
export const MCP_TOKENS_COLLECTION = "mcp_tokens";
export const MCP_TOKEN_PREFIX = "nckuca_mcp_";
export const MCP_TOKEN_DEFAULT_TTL_DAYS = 30;
export const MCP_TOKEN_MAX_TTL_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const TOKEN_PATTERN = /^nckuca_mcp_[A-Za-z0-9_-]{43}$/;

/**
 * OAuth 登入流程發出的存取 token（1 小時有效），和手動金鑰分開存放，
 * 但驗證方式相同：只存雜湊、檢查到期與撤銷、計算頻率、確認擁有者仍是管理員。
 * 授權（grant）被撤銷時，底下的存取 token 一併失效。
 */
export const MCP_OAUTH_ACCESS_TOKENS_COLLECTION = "mcp_oauth_access_tokens";
export const MCP_OAUTH_GRANTS_COLLECTION = "mcp_oauth_grants";
export const MCP_OAUTH_ACCESS_TOKEN_PREFIX = "nckuca_mcpa_";
const OAUTH_ACCESS_TOKEN_PATTERN = /^nckuca_mcpa_[A-Za-z0-9_-]{43}$/;

export function generateOAuthAccessToken(): string {
  return `${MCP_OAUTH_ACCESS_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function isWellFormedOAuthAccessToken(token: string): boolean {
  return OAUTH_ACCESS_TOKEN_PATTERN.test(token);
}

export function generateMcpToken(): string {
  return `${MCP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedMcpToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

/** 從 Authorization header 取出 Bearer 金鑰；格式不對就回傳 null */
export function parseBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return null;
  const token = match[1];
  return isWellFormedMcpToken(token) || isWellFormedOAuthAccessToken(token) ? token : null;
}

/** 金鑰顯示用的辨識碼，例如 `nckuca_mcp_Ab3x…` */
export function mcpTokenHint(token: string): string {
  const prefix = token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX)
    ? MCP_OAUTH_ACCESS_TOKEN_PREFIX
    : MCP_TOKEN_PREFIX;
  return `${token.slice(0, prefix.length + 4)}…`;
}

export function clampTtlDays(days: unknown): number {
  const n = typeof days === "number" ? days : Number(days);
  if (!Number.isFinite(n) || n <= 0) return MCP_TOKEN_DEFAULT_TTL_DAYS;
  return Math.min(MCP_TOKEN_MAX_TTL_DAYS, Math.max(1, Math.floor(n)));
}

export interface McpTokenRecord {
  id: string;
  name: string;
  owner_uid: string;
  owner_email: string;
  scopes: McpScope[];
  token_hint: string;
  created_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

function toIso(value: unknown): string | null {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  return null;
}

function toRecord(id: string, data: FirebaseFirestore.DocumentData): McpTokenRecord {
  return {
    id,
    name: String(data.name ?? ""),
    owner_uid: String(data.owner_uid ?? ""),
    owner_email: String(data.owner_email ?? ""),
    scopes: normalizeScopes(data.scopes),
    token_hint: String(data.token_hint ?? ""),
    created_at: toIso(data.created_at),
    expires_at: toIso(data.expires_at),
    revoked_at: toIso(data.revoked_at),
    last_used_at: toIso(data.last_used_at),
  };
}

export async function createMcpToken(input: {
  name: string;
  ownerUid: string;
  ownerEmail: string;
  scopes?: unknown;
  ttlDays?: unknown;
}): Promise<{ token: string; record: McpTokenRecord }> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("請為金鑰命名，方便日後辨識與撤銷");

  const scopes =
    input.scopes === undefined ? DEFAULT_MCP_SCOPES : normalizeScopes(input.scopes);
  if (scopes.length === 0) throw new Error("請至少選擇一個權限");

  const ttlDays = clampTtlDays(input.ttlDays);
  const token = generateMcpToken();
  const id = hashMcpToken(token);
  const expiresAt = Timestamp.fromMillis(Date.now() + ttlDays * DAY_MS);

  const db = getAdminDb();
  await db.collection(MCP_TOKENS_COLLECTION).doc(id).create({
    name,
    owner_uid: input.ownerUid,
    owner_email: input.ownerEmail,
    scopes,
    token_hint: mcpTokenHint(token),
    created_at: FieldValue.serverTimestamp(),
    expires_at: expiresAt,
    revoked_at: null,
    last_used_at: null,
    rate: null,
  });

  const snapshot = await db.collection(MCP_TOKENS_COLLECTION).doc(id).get();
  return { token, record: toRecord(id, snapshot.data() ?? {}) };
}

export async function listMcpTokens(): Promise<McpTokenRecord[]> {
  const snapshot = await getAdminDb()
    .collection(MCP_TOKENS_COLLECTION)
    .orderBy("created_at", "desc")
    .limit(200)
    .get();
  return snapshot.docs.map((doc) => toRecord(doc.id, doc.data()));
}

export async function revokeMcpToken(id: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(id)) return false;
  const ref = getAdminDb().collection(MCP_TOKENS_COLLECTION).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) return false;
  if (snapshot.data()?.revoked_at) return true;
  await ref.update({ revoked_at: FieldValue.serverTimestamp() });
  return true;
}

export interface McpAuthContext {
  /** key：後台手動建立的金鑰；oauth：AI 工具經登入同意取得的 token */
  kind: "key" | "oauth";
  /** OAuth 授權 ID（kind 為 oauth 時才有） */
  grantId: string | null;
  tokenId: string;
  tokenName: string;
  tokenHint: string;
  ownerUid: string;
  ownerEmail: string;
  scopes: McpScope[];
}

export type McpAuthResult =
  | { ok: true; context: McpAuthContext }
  | { ok: false; status: 401 | 403 | 429; error: string; retryAfterSec?: number };

/**
 * 驗證 MCP 請求的 Bearer 金鑰，並在同一個 transaction 裡扣除頻率額度。
 */
export async function authenticateMcpRequest(
  authorizationHeader: string | null,
  nowMs = Date.now(),
): Promise<McpAuthResult> {
  const token = parseBearerToken(authorizationHeader);
  if (!token) return { ok: false, status: 401, error: "缺少或格式錯誤的 MCP 金鑰" };

  const isOAuth = isWellFormedOAuthAccessToken(token);
  const id = hashMcpToken(token);
  const db = getAdminDb();
  const ref = db
    .collection(isOAuth ? MCP_OAUTH_ACCESS_TOKENS_COLLECTION : MCP_TOKENS_COLLECTION)
    .doc(id);

  const result = await db.runTransaction(async (tx): Promise<McpAuthResult> => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return { ok: false, status: 401, error: "MCP 金鑰無效" };
    const data = snapshot.data() ?? {};

    let grantRef: FirebaseFirestore.DocumentReference | null = null;
    let rateState = data.rate as McpRateState | null;
    if (isOAuth) {
      const grantId = typeof data.grant_id === "string" ? data.grant_id : "";
      if (!grantId) return { ok: false, status: 401, error: "MCP 金鑰無效" };
      grantRef = db.collection(MCP_OAUTH_GRANTS_COLLECTION).doc(grantId);
      const grant = await tx.get(grantRef);
      if (!grant.exists || grant.data()?.revoked_at) {
        return { ok: false, status: 401, error: "這個 AI 工具的授權已撤銷" };
      }
      // OAuth 的頻率額度記在授權上，換發新 token 也不會重置
      rateState = (grant.data()?.rate as McpRateState | null) ?? null;
    }

    if (data.revoked_at) return { ok: false, status: 401, error: "MCP 金鑰已撤銷" };
    const expiresAt = data.expires_at instanceof Timestamp ? data.expires_at.toMillis() : 0;
    if (!expiresAt || expiresAt <= nowMs) {
      return { ok: false, status: 401, error: "MCP 金鑰已過期" };
    }

    const decision = consumeMcpRate(rateState, nowMs);
    if (!decision.allowed) {
      return {
        ok: false,
        status: 429,
        error: "呼叫太頻繁，請稍後再試",
        retryAfterSec: decision.retryAfterSec,
      };
    }

    if (grantRef) {
      tx.update(ref, { last_used_at: FieldValue.serverTimestamp() });
      tx.update(grantRef, { rate: decision.next, last_used_at: FieldValue.serverTimestamp() });
    } else {
      tx.update(ref, { rate: decision.next, last_used_at: FieldValue.serverTimestamp() });
    }

    const record = toRecord(snapshot.id, data);
    return {
      ok: true,
      context: {
        kind: isOAuth ? "oauth" : "key",
        grantId: grantRef?.id ?? null,
        tokenId: snapshot.id,
        tokenName: record.name,
        tokenHint: record.token_hint,
        ownerUid: record.owner_uid,
        ownerEmail: record.owner_email,
        scopes: record.scopes,
      },
    };
  });

  if (!result.ok) return result;

  // 擁有者被降級或停用後，所有金鑰立即失效
  if (!(await isActiveAdmin(result.context.ownerUid))) {
    return { ok: false, status: 403, error: "金鑰擁有者已不具管理員權限" };
  }

  return result;
}
