import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { isActiveAdmin } from "@/lib/admin-auth";
import { DEFAULT_MCP_SCOPES, MCP_SCOPES, isMcpScope, type McpScope } from "@/lib/mcp/scopes";
import {
  MCP_OAUTH_ACCESS_TOKENS_COLLECTION,
  MCP_OAUTH_GRANTS_COLLECTION,
  generateOAuthAccessToken,
  hashMcpToken,
  isWellFormedOAuthAccessToken,
  mcpTokenHint,
} from "@/lib/mcp/tokens";

/**
 * MCP 規格的 OAuth 2.1 授權（authorization code + PKCE、動態註冊、refresh token 輪替）。
 *
 * 流程：AI 工具向 /api/oauth/register 註冊 → 開瀏覽器到 /oauth/authorize，
 * 管理員用原本的帳號登入並勾選權限 → 工具用授權碼和 PKCE 換 token → 存取 token
 * 1 小時到期，用 refresh token 換新（每次換新都輪替，舊的被重用時整個授權撤銷）。
 *
 * 只支援 public client（沒有 client secret），安全性來自 PKCE、精確比對 redirect_uri
 * 和管理員的同意。集合都沒有 Firestore Rules 開放，只能經由 Admin SDK 存取。
 */
export const MCP_OAUTH_CLIENTS_COLLECTION = "mcp_oauth_clients";
export const MCP_OAUTH_CODES_COLLECTION = "mcp_oauth_codes";

export const OAUTH_CODE_TTL_MS = 10 * 60 * 1000;
export const OAUTH_ACCESS_TOKEN_TTL_SEC = 60 * 60;
export const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 一次授權最長有效期，到期後需重新登入同意（與手動金鑰上限一致） */
export const OAUTH_GRANT_MAX_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export const OAUTH_REFRESH_TOKEN_PREFIX = "nckuca_mcpr_";
const REFRESH_TOKEN_PATTERN = /^nckuca_mcpr_([A-Za-z0-9]{20})_([A-Za-z0-9_-]{43})$/;
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const MAX_REDIRECT_URIS = 10;
const MAX_REDIRECT_URI_LENGTH = 512;
const BLOCKED_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "vbscript:",
  "blob:",
  "about:",
  "filesystem:",
  "ftp:",
  "ws:",
  "wss:",
  // 會啟動作業系統內建程式的 scheme，曾被用來攻擊，不能當成回傳網址
  "search-ms:",
  "search:",
  "shell:",
  "mk:",
  "its:",
  "hcp:",
  "res:",
  "mhtml:",
  "jar:",
  "view-source:",
  "intent:",
  "smb:",
  "nfs:",
  "afp:",
  "ssh:",
  "sftp:",
  "telnet:",
  "ldap:",
  "mailto:",
  "tel:",
  "sms:",
  "itms-services:",
  "chrome:",
  "edge:",
]);
/** ms-msdt:、ms-officecmd: 等 Windows 系統 scheme 一律拒絕 */
const BLOCKED_SCHEME_PREFIXES = ["ms-", "x-apple-"];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class OAuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

/* ─── 小工具 ─── */

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value, "ascii").digest("base64url");
}

export function verifyPkce(codeVerifier: string, codeChallenge: string): boolean {
  if (!CODE_VERIFIER_PATTERN.test(codeVerifier)) return false;
  return sha256Base64Url(codeVerifier) === codeChallenge;
}

export function generateAuthorizationCode(): string {
  return randomBytes(32).toString("base64url");
}

export function generateRefreshToken(grantId: string): string {
  return `${OAUTH_REFRESH_TOKEN_PREFIX}${grantId}_${randomBytes(32).toString("base64url")}`;
}

export function parseRefreshToken(token: string): { grantId: string } | null {
  const match = REFRESH_TOKEN_PATTERN.exec(token);
  return match ? { grantId: match[1] } : null;
}

/** MCP 端點的完整網址，同時是 OAuth 的 resource 識別 */
export function mcpResourceUrl(origin: string): string {
  return `${origin}/api/mcp`;
}

function sameResource(a: string, b: string): boolean {
  const trim = (value: string) => value.replace(/\/+$/, "");
  return trim(a) === trim(b);
}

/** 只接受 https、本機 http（loopback），或 App 自訂 scheme（例如 cursor://） */
export function validateRedirectUri(uri: unknown): string | null {
  if (typeof uri !== "string" || !uri) return "redirect_uri 必須是字串";
  if (uri.length > MAX_REDIRECT_URI_LENGTH) return "redirect_uri 太長";
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return "redirect_uri 不是合法網址";
  }
  if (url.hash) return "redirect_uri 不能包含 #";
  if (url.username || url.password) return "redirect_uri 不能包含帳密";
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:") {
    return LOOPBACK_HOSTS.has(url.hostname) ? null : "http 只允許本機（localhost）";
  }
  if (BLOCKED_SCHEMES.has(url.protocol) || BLOCKED_SCHEME_PREFIXES.some((p) => url.protocol.startsWith(p))) {
    return "不允許這種 redirect_uri";
  }
  if (!/^[a-z][a-z0-9+.-]*:$/.test(url.protocol)) return "redirect_uri scheme 格式錯誤";
  return null;
}

/**
 * redirect_uri 必須和註冊時完全相同；本機 loopback 依 RFC 8252 允許埠號不同。
 */
export function redirectUriMatches(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let target: URL;
  try {
    target = new URL(requested);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" || !LOOPBACK_HOSTS.has(target.hostname)) return false;
  return registered.some((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "http:" &&
        url.hostname === target.hostname &&
        url.pathname === target.pathname &&
        url.search === target.search
      );
    } catch {
      return false;
    }
  });
}

/** OAuth scope 字串（空白分隔）→ 已知 scope；沒有可用的就給預設（讀取＋草稿） */
export function parseScopeParam(value: unknown): McpScope[] {
  if (typeof value !== "string" || !value.trim()) return [...DEFAULT_MCP_SCOPES];
  const scopes = value
    .split(/\s+/)
    .filter(isMcpScope)
    .filter((scope, index, all) => all.indexOf(scope) === index);
  return scopes.length > 0 ? scopes : [...DEFAULT_MCP_SCOPES];
}

/** 把同意頁勾選的 scope 依固定順序整理 */
export function sortScopes(scopes: readonly McpScope[]): McpScope[] {
  return MCP_SCOPES.filter((scope) => scopes.includes(scope));
}

export function appendQuery(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

function toIso(value: unknown): string | null {
  return value instanceof Timestamp ? value.toDate().toISOString() : null;
}

/* ─── 動態註冊（RFC 7591） ─── */

export interface OAuthClient {
  id: string;
  client_name: string;
  redirect_uris: string[];
  client_uri: string | null;
}

export interface ClientRegistrationInput {
  client_name: string;
  redirect_uris: string[];
  client_uri: string | null;
}

export function parseClientRegistration(body: unknown): ClientRegistrationInput {
  if (!body || typeof body !== "object") {
    throw new OAuthError("invalid_client_metadata", "請以 JSON 傳送 client metadata");
  }
  const data = body as Record<string, unknown>;

  const uris = data.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    throw new OAuthError("invalid_redirect_uri", `redirect_uris 需為 1 到 ${MAX_REDIRECT_URIS} 個網址`);
  }
  for (const uri of uris) {
    const error = validateRedirectUri(uri);
    if (error) throw new OAuthError("invalid_redirect_uri", error);
  }

  if (data.grant_types !== undefined) {
    if (!Array.isArray(data.grant_types) || !data.grant_types.includes("authorization_code")) {
      throw new OAuthError("invalid_client_metadata", "grant_types 必須包含 authorization_code");
    }
  }
  if (data.response_types !== undefined) {
    if (!Array.isArray(data.response_types) || !data.response_types.includes("code")) {
      throw new OAuthError("invalid_client_metadata", "response_types 必須包含 code");
    }
  }

  const rawName = typeof data.client_name === "string" ? data.client_name.trim() : "";
  const clientName = rawName.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").slice(0, 100) || "未命名的 AI 工具";

  let clientUri: string | null = null;
  if (typeof data.client_uri === "string" && data.client_uri.length <= 512) {
    try {
      const url = new URL(data.client_uri);
      if (url.protocol === "https:") clientUri = url.toString();
    } catch {
      clientUri = null;
    }
  }

  return {
    client_name: clientName,
    redirect_uris: [...new Set(uris as string[])],
    client_uri: clientUri,
  };
}

export async function registerOAuthClient(input: ClientRegistrationInput) {
  const db = getAdminDb();
  const ref = db.collection(MCP_OAUTH_CLIENTS_COLLECTION).doc();
  const issuedAt = Math.floor(Date.now() / 1000);
  await ref.set({ ...input, created_at: FieldValue.serverTimestamp() });
  return {
    client_id: ref.id,
    client_id_issued_at: issuedAt,
    client_name: input.client_name,
    redirect_uris: input.redirect_uris,
    ...(input.client_uri ? { client_uri: input.client_uri } : {}),
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: MCP_SCOPES.join(" "),
  };
}

export async function getOAuthClient(clientId: unknown): Promise<OAuthClient | null> {
  if (typeof clientId !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(clientId)) return null;
  const snapshot = await getAdminDb().collection(MCP_OAUTH_CLIENTS_COLLECTION).doc(clientId).get();
  if (!snapshot.exists) return null;
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    client_name: String(data.client_name ?? "未命名的 AI 工具"),
    redirect_uris: Array.isArray(data.redirect_uris) ? data.redirect_uris.map(String) : [],
    client_uri: typeof data.client_uri === "string" ? data.client_uri : null,
  };
}

/* ─── 授權請求 ─── */

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  /** 授權請求是否明確帶了 redirect_uri（決定換 token 時是否必須帶） */
  redirectUriExplicit: boolean;
  codeChallenge: string;
  state: string | undefined;
  scopes: McpScope[];
  resource: string;
}

export type AuthorizeValidation =
  | { ok: true; client: OAuthClient; request: AuthorizeRequest }
  /** client 或 redirect_uri 有問題：不能導回去，只能在頁面上顯示錯誤 */
  | { ok: false; kind: "fatal"; message: string }
  /** 其他錯誤：依規格導回 redirect_uri 並帶上 error */
  | { ok: false; kind: "redirect"; redirectTo: string; message: string };

type ParamSource = Record<string, string | string[] | undefined>;

function single(params: ParamSource, key: string): string | undefined {
  const value = params[key];
  if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
  return value;
}

export async function validateAuthorizeRequest(
  params: ParamSource,
  resourceUrl: string,
): Promise<AuthorizeValidation> {
  const client = await getOAuthClient(single(params, "client_id"));
  if (!client) {
    return { ok: false, kind: "fatal", message: "找不到這個 AI 工具的註冊資料，請回到工具重新連線。" };
  }
  const explicitRedirectUri = single(params, "redirect_uri");
  const redirectUri = explicitRedirectUri ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : undefined);
  if (!redirectUri || !redirectUriMatches(client.redirect_uris, redirectUri)) {
    return { ok: false, kind: "fatal", message: "回傳網址和工具註冊時不同，為了安全已停止。" };
  }

  const state = single(params, "state");
  const fail = (error: string, description: string): AuthorizeValidation => ({
    ok: false,
    kind: "redirect",
    redirectTo: appendQuery(redirectUri, { error, error_description: description, state }),
    message: description,
  });

  if (single(params, "response_type") !== "code") {
    return fail("unsupported_response_type", "only response_type=code is supported");
  }
  const codeChallenge = single(params, "code_challenge");
  if (!codeChallenge || !CODE_CHALLENGE_PATTERN.test(codeChallenge)) {
    return fail("invalid_request", "code_challenge is required (PKCE)");
  }
  if (single(params, "code_challenge_method") !== "S256") {
    return fail("invalid_request", "code_challenge_method must be S256");
  }
  if (state !== undefined && state.length > 1024) {
    return fail("invalid_request", "state is too long");
  }
  const resource = single(params, "resource");
  if (resource !== undefined && !sameResource(resource, resourceUrl)) {
    return fail("invalid_target", "unknown resource");
  }

  return {
    ok: true,
    client,
    request: {
      clientId: client.id,
      redirectUri,
      redirectUriExplicit: explicitRedirectUri !== undefined,
      codeChallenge,
      state,
      scopes: parseScopeParam(single(params, "scope")),
      resource: resourceUrl,
    },
  };
}

export async function createAuthorizationCode(input: {
  request: AuthorizeRequest;
  scopes: McpScope[];
  ownerUid: string;
  ownerEmail: string;
}): Promise<string> {
  const code = generateAuthorizationCode();
  await getAdminDb()
    .collection(MCP_OAUTH_CODES_COLLECTION)
    .doc(hashMcpToken(code))
    .create({
      client_id: input.request.clientId,
      redirect_uri: input.request.redirectUri,
      redirect_uri_explicit: input.request.redirectUriExplicit,
      code_challenge: input.request.codeChallenge,
      resource: input.request.resource,
      scopes: sortScopes(input.scopes),
      owner_uid: input.ownerUid,
      owner_email: input.ownerEmail,
      created_at: FieldValue.serverTimestamp(),
      expires_at: Timestamp.fromMillis(Date.now() + OAUTH_CODE_TTL_MS),
    });
  return code;
}

/* ─── 換發 token ─── */

export interface OAuthTokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

type GrantData = FirebaseFirestore.DocumentData;

/**
 * 在 transaction 中發新的存取 token 與 refresh token，並刪掉這個授權上一把存取 token。
 * 呼叫前必須已在同一個 transaction 讀過 grant（Firestore 要求先讀後寫）。
 */
function issueTokens(
  tx: FirebaseFirestore.Transaction,
  grantRef: FirebaseFirestore.DocumentReference,
  grant: GrantData,
  nowMs: number,
  scopes: McpScope[],
): OAuthTokenResponse {
  const db = getAdminDb();
  const accessToken = generateOAuthAccessToken();
  const accessId = hashMcpToken(accessToken);
  const refreshToken = generateRefreshToken(grantRef.id);

  const grantExpiresMs =
    grant.expires_at instanceof Timestamp ? grant.expires_at.toMillis() : nowMs + OAUTH_GRANT_MAX_TTL_MS;
  const accessExpiresMs = Math.min(nowMs + OAUTH_ACCESS_TOKEN_TTL_SEC * 1000, grantExpiresMs);
  const refreshExpiresMs = Math.min(nowMs + OAUTH_REFRESH_TOKEN_TTL_MS, grantExpiresMs);

  if (typeof grant.access_token_id === "string" && grant.access_token_id) {
    tx.delete(db.collection(MCP_OAUTH_ACCESS_TOKENS_COLLECTION).doc(grant.access_token_id));
  }

  tx.set(db.collection(MCP_OAUTH_ACCESS_TOKENS_COLLECTION).doc(accessId), {
    grant_id: grantRef.id,
    client_id: grant.client_id,
    name: grant.client_name,
    owner_uid: grant.owner_uid,
    owner_email: grant.owner_email,
    scopes,
    token_hint: mcpTokenHint(accessToken),
    created_at: FieldValue.serverTimestamp(),
    expires_at: Timestamp.fromMillis(accessExpiresMs),
    revoked_at: null,
    last_used_at: null,
    rate: null,
  });

  tx.set(
    grantRef,
    {
      refresh_hash: hashMcpToken(refreshToken),
      previous_refresh_hash: typeof grant.refresh_hash === "string" ? grant.refresh_hash : null,
      refresh_expires_at: Timestamp.fromMillis(refreshExpiresMs),
      access_token_id: accessId,
      last_refreshed_at: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.max(1, Math.floor((accessExpiresMs - nowMs) / 1000)),
    refresh_token: refreshToken,
    scope: scopes.join(" "),
  };
}

export async function exchangeAuthorizationCode(input: {
  code: unknown;
  clientId: unknown;
  redirectUri: unknown;
  codeVerifier: unknown;
  resource?: unknown;
  nowMs?: number;
}): Promise<OAuthTokenResponse> {
  const nowMs = input.nowMs ?? Date.now();
  if (typeof input.code !== "string" || !input.code || input.code.length > 128) {
    throw new OAuthError("invalid_request", "missing code");
  }
  if (typeof input.clientId !== "string" || typeof input.codeVerifier !== "string") {
    throw new OAuthError("invalid_request", "missing client_id or code_verifier");
  }

  const db = getAdminDb();
  const codeRef = db.collection(MCP_OAUTH_CODES_COLLECTION).doc(hashMcpToken(input.code));

  // 授權碼只能用一次：不論成功與否都先刪掉
  const code = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(codeRef);
    if (!snapshot.exists) return null;
    tx.delete(codeRef);
    return snapshot.data() ?? null;
  });
  if (!code) throw new OAuthError("invalid_grant", "authorization code is invalid or already used");

  const expiresMs = code.expires_at instanceof Timestamp ? code.expires_at.toMillis() : 0;
  if (expiresMs <= nowMs) throw new OAuthError("invalid_grant", "authorization code expired");
  if (code.client_id !== input.clientId) throw new OAuthError("invalid_grant", "client_id mismatch");
  // OAuth 2.1：授權時有帶 redirect_uri，換 token 時就必須帶一樣的
  const redirectRequired = code.redirect_uri_explicit !== false;
  if (
    (redirectRequired && typeof input.redirectUri !== "string") ||
    (typeof input.redirectUri === "string" && input.redirectUri !== code.redirect_uri)
  ) {
    throw new OAuthError("invalid_grant", "redirect_uri mismatch");
  }
  if (!verifyPkce(input.codeVerifier, String(code.code_challenge))) {
    throw new OAuthError("invalid_grant", "PKCE verification failed");
  }
  if (typeof input.resource === "string" && !sameResource(input.resource, String(code.resource))) {
    throw new OAuthError("invalid_target", "resource mismatch");
  }
  if (!(await isActiveAdmin(String(code.owner_uid)))) {
    throw new OAuthError("invalid_grant", "the approving user is no longer an admin");
  }

  const client = await getOAuthClient(input.clientId);
  if (!client) throw new OAuthError("invalid_grant", "client no longer exists");

  const scopes = sortScopes(Array.isArray(code.scopes) ? code.scopes.filter(isMcpScope) : []);
  if (scopes.length === 0) throw new OAuthError("invalid_scope", "no scopes granted");

  const grantRef = db.collection(MCP_OAUTH_GRANTS_COLLECTION).doc();
  const grant: GrantData = {
    client_id: client.id,
    client_name: client.client_name,
    redirect_uri: code.redirect_uri,
    owner_uid: code.owner_uid,
    owner_email: code.owner_email,
    scopes,
    created_at: FieldValue.serverTimestamp(),
    expires_at: Timestamp.fromMillis(nowMs + OAUTH_GRANT_MAX_TTL_MS),
    revoked_at: null,
    last_used_at: null,
    refresh_hash: null,
    access_token_id: null,
  };

  return db.runTransaction(async (tx) => {
    tx.set(grantRef, grant);
    return issueTokens(tx, grantRef, grant, nowMs, scopes);
  });
}

export async function refreshAccessToken(input: {
  refreshToken: unknown;
  clientId: unknown;
  scope?: unknown;
  nowMs?: number;
}): Promise<OAuthTokenResponse> {
  const nowMs = input.nowMs ?? Date.now();
  if (typeof input.refreshToken !== "string") throw new OAuthError("invalid_request", "missing refresh_token");
  const parsed = parseRefreshToken(input.refreshToken);
  if (!parsed) throw new OAuthError("invalid_grant", "refresh token is invalid");

  const db = getAdminDb();
  const grantRef = db.collection(MCP_OAUTH_GRANTS_COLLECTION).doc(parsed.grantId);
  const presentedHash = hashMcpToken(input.refreshToken);

  const preview = await grantRef.get();
  if (!preview.exists) throw new OAuthError("invalid_grant", "refresh token is invalid");
  if (!(await isActiveAdmin(String(preview.data()?.owner_uid ?? "")))) {
    throw new OAuthError("invalid_grant", "the approving user is no longer an admin");
  }

  type Outcome = { ok: true; tokens: OAuthTokenResponse } | { ok: false; error: OAuthError };
  const outcome = await db.runTransaction(async (tx): Promise<Outcome> => {
    const snapshot = await tx.get(grantRef);
    const grant = snapshot.data();
    if (!snapshot.exists || !grant) {
      return { ok: false, error: new OAuthError("invalid_grant", "refresh token is invalid") };
    }
    if (grant.revoked_at) {
      return { ok: false, error: new OAuthError("invalid_grant", "authorization was revoked") };
    }
    if (typeof input.clientId === "string" && input.clientId !== grant.client_id) {
      return { ok: false, error: new OAuthError("invalid_grant", "client_id mismatch") };
    }

    if (presentedHash !== grant.refresh_hash) {
      if (presentedHash === grant.previous_refresh_hash) {
        // 舊的 refresh token 被重用：可能已外洩，整個授權撤銷
        tx.update(grantRef, { revoked_at: FieldValue.serverTimestamp(), revoked_reason: "refresh_token_reuse" });
        if (typeof grant.access_token_id === "string" && grant.access_token_id) {
          tx.delete(db.collection(MCP_OAUTH_ACCESS_TOKENS_COLLECTION).doc(grant.access_token_id));
        }
        return {
          ok: false,
          error: new OAuthError("invalid_grant", "refresh token was already used; authorization revoked"),
        };
      }
      return { ok: false, error: new OAuthError("invalid_grant", "refresh token is invalid") };
    }

    const refreshExpires =
      grant.refresh_expires_at instanceof Timestamp ? grant.refresh_expires_at.toMillis() : 0;
    const grantExpires = grant.expires_at instanceof Timestamp ? grant.expires_at.toMillis() : 0;
    if (refreshExpires <= nowMs || grantExpires <= nowMs) {
      return { ok: false, error: new OAuthError("invalid_grant", "authorization expired; please sign in again") };
    }

    const granted = sortScopes(Array.isArray(grant.scopes) ? grant.scopes.filter(isMcpScope) : []);
    let scopes = granted;
    if (typeof input.scope === "string" && input.scope.trim()) {
      const requested = input.scope.split(/\s+/);
      if (requested.some((scope) => !granted.includes(scope as McpScope))) {
        return { ok: false, error: new OAuthError("invalid_scope", "requested scope exceeds the grant") };
      }
      scopes = sortScopes(requested.filter(isMcpScope));
    }

    return { ok: true, tokens: issueTokens(tx, grantRef, grant, nowMs, scopes) };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.tokens;
}

/* ─── 撤銷 ─── */

export async function revokeOAuthGrant(grantId: string, reason = "admin"): Promise<boolean> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(grantId)) return false;
  const db = getAdminDb();
  const grantRef = db.collection(MCP_OAUTH_GRANTS_COLLECTION).doc(grantId);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(grantRef);
    if (!snapshot.exists) return false;
    const grant = snapshot.data() ?? {};
    if (!grant.revoked_at) {
      tx.update(grantRef, { revoked_at: FieldValue.serverTimestamp(), revoked_reason: reason });
    }
    if (typeof grant.access_token_id === "string" && grant.access_token_id) {
      tx.delete(db.collection(MCP_OAUTH_ACCESS_TOKENS_COLLECTION).doc(grant.access_token_id));
    }
    return true;
  });
}

/**
 * RFC 7009：撤銷 refresh token 會撤銷整個授權；撤銷存取 token 只讓那一把失效。
 * 不論 token 是否存在都回成功，避免被拿來探測。
 */
export async function revokeOAuthToken(token: unknown, clientId?: unknown): Promise<void> {
  if (typeof token !== "string") return;
  const db = getAdminDb();

  const refresh = parseRefreshToken(token);
  if (refresh) {
    const snapshot = await db.collection(MCP_OAUTH_GRANTS_COLLECTION).doc(refresh.grantId).get();
    const grant = snapshot.data();
    if (!grant) return;
    if (typeof clientId === "string" && clientId !== grant.client_id) return;
    const hash = hashMcpToken(token);
    if (hash === grant.refresh_hash || hash === grant.previous_refresh_hash) {
      await revokeOAuthGrant(refresh.grantId, "client");
    }
    return;
  }

  if (isWellFormedOAuthAccessToken(token)) {
    const ref = db.collection(MCP_OAUTH_ACCESS_TOKENS_COLLECTION).doc(hashMcpToken(token));
    const snapshot = await ref.get();
    const data = snapshot.data();
    if (!data) return;
    if (typeof clientId === "string" && clientId !== data.client_id) return;
    await ref.delete();
  }
}

/* ─── 後台列表 ─── */

export interface OAuthGrantRecord {
  id: string;
  client_id: string;
  client_name: string;
  redirect_host: string;
  owner_uid: string;
  owner_email: string;
  scopes: McpScope[];
  created_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

function redirectHost(uri: unknown): string {
  try {
    const url = new URL(String(uri));
    return url.host || url.protocol.replace(/:$/, "");
  } catch {
    return "";
  }
}

export async function listOAuthGrants(): Promise<OAuthGrantRecord[]> {
  const snapshot = await getAdminDb()
    .collection(MCP_OAUTH_GRANTS_COLLECTION)
    .orderBy("created_at", "desc")
    .limit(200)
    .get();
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      client_id: String(data.client_id ?? ""),
      client_name: String(data.client_name ?? ""),
      redirect_host: redirectHost(data.redirect_uri),
      owner_uid: String(data.owner_uid ?? ""),
      owner_email: String(data.owner_email ?? ""),
      scopes: sortScopes(Array.isArray(data.scopes) ? data.scopes.filter(isMcpScope) : []),
      created_at: toIso(data.created_at),
      expires_at: toIso(data.expires_at),
      revoked_at: toIso(data.revoked_at),
      last_used_at: toIso(data.last_used_at),
    };
  });
}

/* ─── Metadata（RFC 9728 / RFC 8414） ─── */

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "成大社聯會後台 MCP",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...MCP_SCOPES],
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadataUrl(origin: string): string {
  return `${origin}/.well-known/oauth-protected-resource/api/mcp`;
}
