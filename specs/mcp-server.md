# 後台 MCP Server 設計

讓 AI 代理人（Claude、Cursor 等支援 MCP 的工具）以管理員核發的金鑰連進後台，幫忙撰寫文章、建立表單草稿。設計原則是「代理人預設只能寫草稿，公開與刪除要另外授權，而且每一步都留紀錄」。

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

## 稽核

每次工具呼叫都寫一筆 `mcp_audit_logs`：時間、金鑰、擁有者、工具名稱、目標 ID、結果（ok／denied／error）、參數摘要（長文字只留前 60 字）。金鑰明碼不會寫進紀錄。後台「AI 代理人」頁面可以看最近 50 筆。

## 啟用步驟

1. 在 Vercel 專案的環境變數加上 `MCP_ENABLED=true`，重新部署。
2. 以管理員登入後台 →「AI 代理人」→「建立金鑰」，選權限與有效天數，複製只顯示一次的金鑰。
3. 在 AI 工具中加入 MCP server，例如 Claude Code：

   ```bash
   claude mcp add --transport http nckuca https://<網站網域>/api/mcp \
     --header "Authorization: Bearer <金鑰>"
   ```

4. 不再使用時到同一頁撤銷金鑰；要整個關閉就把 `MCP_ENABLED` 移除並重新部署。

## 測試

- `npx tsx --test tests/mcp-server.test.ts`：金鑰格式、權限、頻率限制、輸入驗證、各權限組合的工具清單。
- `firebase emulators:exec --only firestore,auth "npx tsx --test tests/mcp-emulator.test.ts"`：在 emulator 上驗證金鑰驗證、只能寫草稿、撤銷與降級後失效、頻率限制、稽核紀錄。
