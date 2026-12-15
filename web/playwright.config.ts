import { defineConfig, devices } from "@playwright/test";
import { EMULATOR_PROJECT_ID, fakeServiceAccountBase64 } from "./tests/emulator/seed";

/**
 * 瀏覽器端到端測試：本機 Next.js（開發模式）+ Firebase Emulator。
 *
 *   cd web && npm run test:e2e
 *
 * 會自動啟動 Auth / Firestore emulator 與 next dev（port 3100），
 * 寫入 tests/emulator/seed.ts 的測試資料後用 Chromium 實際點過後台。
 * 第一次執行前需要：npx playwright install chromium（以及 Java，emulator 需要）。
 *
 * 伺服器固定用 UTC（和 Vercel 一樣）、瀏覽器用紐約時區，
 * 用來確認截止時間不論伺服器或使用者在哪個時區都以台灣時間顯示。
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080";
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "127.0.0.1:9099";

// 測試程式本身（寫入測試資料、檢查資料庫）也連 emulator
process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
process.env.GCLOUD_PROJECT ??= EMULATOR_PROJECT_ID;

// 沒辦法用 playwright install 的環境可以指定自己的 Chromium
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
const extraArgs = process.env.PLAYWRIGHT_CHROMIUM_ARGS
  ? (JSON.parse(process.env.PLAYWRIGHT_CHROMIUM_ARGS) as string[])
  : [];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    timezoneId: "America/New_York",
    locale: "zh-TW",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
        launchOptions: { executablePath, args: extraArgs },
      },
    },
  ],
  webServer: {
    // 先清掉開發模式的資料快取，避免上一次測試改過的表單內容留在公開頁
    command: `node -e "require('node:fs').rmSync('.next/dev/cache/fetch-cache',{recursive:true,force:true})" && npx next dev --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      TZ: "UTC",
      NEXT_PUBLIC_USE_EMULATORS: "1",
      NEXT_PUBLIC_FIREBASE_API_KEY: "fake-api-key",
      NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: `${EMULATOR_PROJECT_ID}.firebaseapp.com`,
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
      NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: `${EMULATOR_PROJECT_ID}.appspot.com`,
      NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "0",
      NEXT_PUBLIC_FIREBASE_APP_ID: "1:0:web:emulator",
      NEXT_PUBLIC_BASE_URL: `http://localhost:${PORT}`,
      FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
      FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
      FIREBASE_ADMIN_SERVICE_ACCOUNT_BASE64: fakeServiceAccountBase64(),
      MCP_ENABLED: "false",
    },
  },
});
