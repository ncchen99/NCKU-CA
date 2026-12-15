# 後台 MCP Server 設計

讓 AI 代理人（Claude、Cursor 等支援 MCP 的工具）連進後台。支援 OAuth 的工具會自動開啟登入頁，由管理員登入並勾選權限；不支援的工具則用管理員核發的金鑰，幫忙撰寫文章、建立表單草稿。設計原則是「代理人預設只能寫草稿，公開與刪除要另外授權，而且每一步都留紀錄」。

## 架構

- 端點：`POST /api/mcp`（Streamable HTTP，無狀態，JSON 回應），程式在 `web/src/app/api/mcp/route.ts`。
- 工具定義：`web/src/lib/mcp/server.ts`，直接呼叫既有的 `@/lib/firestore` 函式與 ISR 快取刷新，和後台 API 走同一套資料邏輯。
- 金鑰管理：後台側欄「AI 代理人」（`/admin/mcp`），API 在 `/api/admin/mcp-tokens`，只有管理員能用（`verifyAdmin`）。
- 總開關：環境變數 `MCP_ENABLED=true` 才會開放端點，否則一律回 404。

## 金鑰

- 格式 `nckuca_mcp_` + 32 bytes 隨機值（base64url）。明碼只在建立時顯示一次。
- Firestore `mcp_tokens/{sha256(token)}` 只存雜湊、名稱、擁有者、權限、到期日、`token_hint`（前幾碼，方便辨識）。
- 預設 30 天到期，最長 90 天。可隨時撤銷（保留紀錄，不刪文件）。
- 每次呼叫都重新確認擁有者仍是有效管理員（Auth custom claim 與 `users/{uid}.role` 都要是 admin、帳號未停用）。管理員被降級或停用後，他發的金鑰立即失效。
- 頻率限制：每把金鑰每分鐘 60 次，超過回 429 與 `Retry-After`。
- `mcp_tokens`、`mcp_audit_logs` 受 Firestore rules 的預設拒絕規則保護，前端讀不到，只有 Admin SDK 能存取。

## 權限（scopes）

| scope | 允許的事 | 預設 |
|---|---|---|
| `read` | 讀文章、表單、表單模板、網站頁面內容、社團名單（不含聯絡資料） | ✅ |
| `posts:write` | 建立文章草稿、修改**草稿**文章 | ✅ |
| `forms:write` | 建立表單草稿、修改**草稿**表單 | ✅ |
| `posts:publish` | 發布／下架文章、修改已發布文章 | |
| `forms:publish` | 開放／關閉表單、修改非草稿表單 | |
| `content:write` | 修改網站頁面（章程等）內容，會直接公開 | |
| `uploads:write` | 取得圖片上傳網址（R2，4MB 內的 webp/jpeg/png/gif） | |
| `responses:read` | 讀表單填答（含個資） | |
| `delete` | 刪除**草稿**文章、刪除**草稿且無人填答**的表單，需再輸入 slug／表單名稱確認 | |

沒有的權限，工具根本不會出現在代理人的工具清單中；修改工具內部再依文件狀態檢查一次（例如有 `posts:write` 但沒有 `posts:publish`，就改不到已發布文章）。

刻意**不開放**給代理人的功能：使用者與角色管理、保證金與點名、社團匯入、刪除已發布內容、建立或撤銷 MCP 金鑰。

## 工具

| 工具 | 需要的 scope |
|---|---|
| `whoami` | 任何 |
| `list_posts`、`get_post`、`list_forms`、`get_form`、`list_form_templates`、`list_site_content`、`get_site_content`、`list_clubs` | `read` |
| `list_form_responses` | `responses:read` |
| `create_post_draft` | `posts:write` |
| `update_post` | `posts:write`（草稿）或 `posts:publish`（已發布） |
| `publish_post`、`unpublish_post` | `posts:publish` |
| `create_form_draft`（可從模板建立） | `forms:write` |
| `update_form` | `forms:write`（草稿）或 `forms:publish` |
| `set_form_status` | `forms:publish` |
| `update_site_content` | `content:write` |
| `create_image_upload_url` | `uploads:write` |
| `delete_post`、`delete_form` | `delete` |

輸入一律用 zod 驗證：slug 格式與唯一性、封面圖只收 https、表單欄位 id 不重複、條件顯示要指向存在的欄位、截止時間必須帶時區等。

## OAuth 登入授權

依 MCP 授權規範實作，讓工具不必手動貼金鑰：

1. 工具呼叫 `/api/mcp` 沒帶 token，收到 401，`WWW-Authenticate` 指向 `/.well-known/oauth-protected-resource/api/mcp`（RFC 9728）。
2. 工具讀 `/.well-known/oauth-authorization-server`（RFC 8414），用 `/api/oauth/register` 自動註冊（RFC 7591，只發公開 client，不發 client secret）。
3. 工具開瀏覽器到 `/oauth/authorize`。沒登入會先導到既有的 `/login`，登入後回到同意頁。同意頁顯示工具名稱（工具自填，僅供參考）、回傳網址的主機、登入的管理員，以及和手動金鑰相同的權限勾選（預設「讀取」與「寫草稿」）。只有有效管理員能允許。
4. 同意後回傳一次性授權碼（10 分鐘內有效），工具帶 PKCE verifier 到 `/api/oauth/token` 換取 access token 與 refresh token。
5. 工具以 `Authorization: Bearer` 呼叫 `/api/mcp`，權限、頻率限制、稽核和手動金鑰完全相同。

安全設計：

- 只接受授權碼流程搭配 PKCE S256，不支援 implicit、密碼或 client credentials。
- 回傳網址必須和註冊時完全一致（本機 `localhost`／`127.0.0.1` 可換埠，依 RFC 8252）。只允許 https、本機 http 和桌面 App 的自訂 scheme；`javascript:`、`data:` 等一律拒絕，也不允許帶 `#` 或帳密。
- 授權要求有任何錯誤，一律在本站顯示錯誤頁，不會在管理員看過同意頁之前導到外部網址（避免變成 open redirect）。會啟動系統程式的 scheme（`ms-*`、`search-ms:`、`smb:` 等）不能當回傳網址。
- 同意頁只會預先勾選低風險權限；發布、刪除、讀取表單回覆一定要管理員自己勾。同意頁會顯示完整回傳網址，外部網站或 App 會加上提醒。
- `resource` 參數若有帶，必須是本站的 `/api/mcp`（RFC 8707）。
- 同意頁的 API（`/api/oauth/authorize`）需要管理員 cookie，並且受原本的同源（CSRF）檢查保護；頁面不能被別站嵌入（CSP `frame-ancestors 'none'`）。
- Access token：`nckuca_mcpa_` 開頭，1 小時到期，Firestore 只存雜湊（`mcp_oauth_access_tokens`）。
- 授權時有帶 `redirect_uri`，換 token 時就必須帶同一個。
- 頻率限制記在授權上（每分鐘 60 次），換發 token 不會重置。
- Refresh token：30 天到期，每次使用都換新；舊的 refresh token 被重複使用時，視為外洩，整個授權立即撤銷。只能縮小權限，不能擴大。
- 一次授權最長 90 天，之後要重新登入同意。
- 每次呼叫與每次換發都重新確認授權者仍是有效管理員，降級或停用後立即失效。
- 後台「AI 代理人」頁面列出所有已授權的工具（名稱、回傳網址主機、權限、授權者、最後使用時間），可一鍵撤銷。工具也可用 `/api/oauth/revoke`（RFC 7009）自行登出。
- `/api/mcp` 與 `/api/oauth/{register,token,revoke}` 給外部工具呼叫，所以開放 CORS、略過同源檢查；它們只認 Bearer token 或 PKCE，不讀 cookie。

新增的 Firestore collection（同樣只有 Admin SDK 能存取）：`mcp_oauth_clients`、`mcp_oauth_codes`、`mcp_oauth_grants`、`mcp_oauth_access_tokens`。稽核紀錄多了 `grant_id` 欄位。

OAuth 不需要額外的環境變數或密鑰，只要 `MCP_ENABLED=true`。關掉時所有 OAuth 端點與 metadata 也一起回 404。

## 安全審查（2026-12）

另請一位沒寫這段程式的審查者檢查整個 MCP 與 OAuth 的改動，沒有高風險問題。已修正：同意頁預先勾選高風險權限、授權錯誤會先導到外部網址、OAuth 換發 token 會重置頻率限制、草稿權限在「讀取後剛好被發布」時可能改到公開內容（改成 transaction 內再檢查狀態）、換 token 時 `redirect_uri` 可省略、工具名稱可用不可見字元偽裝、chunked 請求繞過大小限制。

尚未處理、需要判斷的事：

- 動態註冊對所有人開放，任何人都能註冊工具並把連結傳給管理員（同意頁已有提醒，但無法完全避免釣魚）。
- `/api/oauth/*` 沒有以 IP 為單位的頻率限制，`mcp_oauth_clients`、`mcp_oauth_codes` 也不會自動清除。建議在 Vercel Firewall 對 `/api/oauth/register` 加限流，並在 Firestore 對 `mcp_oauth_codes.expires_at` 設 TTL。
- Refresh token 網路錯誤後重送會被當成重複使用而撤銷整個授權（安全優先的取捨）。
- 管理員降級後再升回來，他之前的金鑰與授權會恢復有效。
- 「上傳圖片」不算高風險，但上傳後圖片會直接出現在公開的 R2 網址。
- 「讀取表單回覆」會回傳完整回覆（最多 500 筆），不能只選部分欄位。
- 任何管理員都能看到並撤銷其他管理員的金鑰與授權。

## 稽核

每次工具呼叫都寫一筆 `mcp_audit_logs`：時間、金鑰、擁有者、工具名稱、目標 ID、結果（ok／denied／error）、參數摘要（長文字只留前 60 字）。金鑰明碼不會寫進紀錄。後台「AI 代理人」頁面可以看最近 50 筆。

## 啟用步驟

1. 在 Vercel 專案的環境變數加上 `MCP_ENABLED=true`，重新部署。
2. 支援 OAuth 的工具（例如 Claude Code、Claude Desktop）只要加入網址，第一次使用時會開瀏覽器請你登入並勾選權限：

   ```bash
   claude mcp add --transport http nckuca https://<網站網域>/api/mcp
   ```

3. 不支援 OAuth 的工具：以管理員登入後台 →「AI 代理人」→「建立金鑰」，選權限與有效天數，複製只顯示一次的金鑰，再加上 header：

   ```bash
   claude mcp add --transport http nckuca https://<網站網域>/api/mcp \
     --header "Authorization: Bearer <金鑰>"
   ```

4. 不再使用時到同一頁撤銷授權或金鑰；要整個關閉就把 `MCP_ENABLED` 移除並重新部署。

## 測試

- `npx tsx --test tests/mcp-oauth.test.ts`：回傳網址驗證、PKCE、註冊參數、token 格式、metadata。
- `npx tsx --test tests/mcp-server.test.ts`：金鑰格式、權限、頻率限制、輸入驗證、各權限組合的工具清單。
- `firebase emulators:exec --only firestore,auth "npx tsx --test tests/mcp-emulator.test.ts"`：在 emulator 上驗證金鑰驗證、只能寫草稿、撤銷與降級後失效、頻率限制、稽核紀錄，以及 OAuth 完整流程（註冊、授權碼一次性、PKCE、refresh 換新與重複使用偵測、撤銷、降級後失效）。
