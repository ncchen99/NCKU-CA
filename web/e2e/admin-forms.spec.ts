import { test, expect, type Browser, type Page } from "@playwright/test";
import {
  EMULATOR_PASSWORD,
  FORMS,
  LEGACY_DEADLINE_MS,
  LEGACY_FIELDS,
  USERS,
  seedAdminDb,
  seedEmulator,
} from "../tests/emulator/seed";

/**
 * 後台表單的端到端測試（Firebase Emulator + 本機 Next.js）。
 * 測試會依序執行，共用同一份 seed 資料。
 */
test.describe.configure({ mode: "serial" });

type Persona = keyof typeof USERS;

const db = () => seedAdminDb();

async function getForm(id: string) {
  const snap = await db().doc(`forms/${id}`).get();
  return snap.data() as Record<string, unknown> & {
    fields: unknown[];
    deposit_policy: Record<string, unknown>;
    settings?: Record<string, unknown>;
  };
}

function deadlineMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === "object" && "toDate" in (val as object)) return (val as { toDate(): Date }).toDate().getTime();
  return new Date(String(val)).getTime();
}

/** 用 emulator 的測試帳號登入，等伺服器發下 __session cookie */
async function signIn(page: Page, persona: Persona) {
  await page.goto("/login", { waitUntil: "load" });
  await page.waitForFunction(() => typeof (window as { __emulatorSignIn?: unknown }).__emulatorSignIn === "function");
  await page.evaluate(
    async ([email, password]) => {
      const fn = (window as unknown as { __emulatorSignIn: (e: string, p: string) => Promise<unknown> }).__emulatorSignIn;
      await fn(email, password);
    },
    [USERS[persona].email, EMULATOR_PASSWORD] as const,
  );
  await expect
    .poll(async () => (await page.context().cookies()).some((c) => c.name === "__session"), { timeout: 20_000 })
    .toBe(true);
}

async function newPage(browser: Browser, persona?: Persona) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (persona) await signIn(page, persona);
  return { page, errors, close: () => context.close() };
}

const unsaved = (page: Page) => page.getByText("尚未儲存");

test.beforeAll(async () => {
  await seedEmulator();
});

test("未登入、一般社員、被降級的管理員都進不了後台", async ({ browser }) => {
  const anon = await newPage(browser);
  await anon.page.goto("/admin/forms", { waitUntil: "load" });
  await expect(anon.page).not.toHaveURL(/\/admin/);
  await anon.close();

  for (const persona of ["member", "demoted"] as const) {
    const s = await newPage(browser, persona);
    await s.page.goto(`/admin/forms/${FORMS.legacyOpen}/edit`, { waitUntil: "load" });
    await expect(s.page, `${persona} 應被導回首頁`).not.toHaveURL(/\/admin/);
    await s.close();
  }
});

test("公開表單頁以台灣時間顯示截止時間（伺服器是 UTC）", async ({ page }) => {
  await page.goto(`/forms/${FORMS.legacyOpen}`, { waitUntil: "load" });
  await expect(page.getByText("截止：2099/12/31 23:59")).toBeVisible();

  await page.goto(`/forms/${FORMS.agentOpen}`, { waitUntil: "load" });
  await expect(page.getByText("截止：2099/12/31 23:59")).toBeVisible();

  await page.goto(`/forms/${FORMS.legacyClosed}`, { waitUntil: "load" });
  await expect(page.getByText("已截止")).toBeVisible();
  await expect(page.getByText("截止時間：2025/12/31 23:59")).toBeVisible();
});

test("管理員編輯舊表單：內容完整保留，截止時間以台灣時間顯示並存回同一個時間點", async ({ browser }) => {
  const { page, errors, close } = await newPage(browser, "admin");

  await page.goto("/admin/forms", { waitUntil: "load" });
  await expect(page.getByText("114 學年度期末社代大會出席調查").first()).toBeVisible({ timeout: 30_000 });
  await page.locator(`a[href="/admin/forms/${FORMS.legacyOpen}/edit"]`).first().click();
  await page.waitForURL(`**/admin/forms/${FORMS.legacyOpen}/edit`);

  const titleBox = page.getByRole("textbox", { name: "表單名稱" });
  await expect(titleBox).toHaveValue("114 學年度期末社代大會出席調查", { timeout: 30_000 });
  await expect(unsaved(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "儲存", exact: true })).toBeDisabled();
  await expect(page.locator("svg title", { hasText: "有條件顯示" }).first()).toBeAttached();

  // 設定分頁：舊的截止時間（當年輸入的台灣時間）原樣顯示，瀏覽器在紐約也一樣
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2099-12-31T23:59");
  await expect(page.getByText("台灣時間")).toBeVisible();
  await page.getByRole("button", { name: /問題/ }).first().click();

  // 修改說明 → 點側欄會提醒 → 繼續編輯 → Ctrl+S
  const desc = page.getByRole("textbox", { name: "表單說明" });
  await desc.fill("舊表單（已用新編輯器修改）");
  await expect(unsaved(page).first()).toBeVisible();
  await page.getByRole("link", { name: "文章管理" }).click();
  await expect(page.getByText("確定要離開嗎？")).toBeVisible();
  await page.getByRole("button", { name: "繼續編輯" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/forms/${FORMS.legacyOpen}/edit$`));
  await expect(desc).toHaveValue("舊表單（已用新編輯器修改）");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("表單已儲存").first()).toBeVisible();
  await expect(unsaved(page)).toHaveCount(0);

  const after = await getForm(FORMS.legacyOpen);
  expect(JSON.parse(JSON.stringify(after.fields))).toEqual(LEGACY_FIELDS);
  expect(after.description).toBe("舊表單（已用新編輯器修改）");
  expect(after.status).toBe("open");
  expect(after.form_type).toBe("attendance_survey");
  expect(after.deposit_policy).toMatchObject({
    required: true,
    amount: 500,
    binding_mode: "linked_to_response",
    refund_rule: "活動結束後退還",
  });
  expect(after.settings).toEqual({ note: "keep-me" });
  expect(after.created_by).toBe("someone");
  expect(after.created_at).toBeTruthy();
  expect(after.revalidate_path).toBe(`/forms/${FORMS.legacyOpen}`);
  // 存回去時寫成帶 +08:00 的明確時間，仍是同一個時間點
  expect(after.closes_at).toBe("2099-12-31T23:59:00+08:00");
  expect(deadlineMs(after.closes_at)).toBe(LEGACY_DEADLINE_MS);

  // 重新整理：內容是存過的版本，不算改動
  await page.reload({ waitUntil: "load" });
  await expect(desc).toHaveValue("舊表單（已用新編輯器修改）", { timeout: 30_000 });
  await expect(unsaved(page)).toHaveCount(0);

  // 放棄修改離開，資料庫不變
  await desc.fill("這段不會存");
  await page.getByRole("link", { name: "文章管理" }).click();
  await page.getByRole("button", { name: "不儲存並離開" }).click();
  await expect(page).not.toHaveURL(/\/edit$/);
  expect((await getForm(FORMS.legacyOpen)).description).toBe("舊表單（已用新編輯器修改）");

  expect(errors).toEqual([]);
  await close();
});

test("管理員設定、關閉截止時間：以台灣時間存入，關掉就真的移除", async ({ browser }) => {
  const { page, errors, close } = await newPage(browser, "admin");
  await page.goto(`/admin/forms/${FORMS.agentOpen}/edit`, { waitUntil: "load" });
  await expect(page.getByRole("textbox", { name: "表單名稱" })).toHaveValue("AI 代理人建立的報名表", { timeout: 30_000 });

  await page.getByRole("button", { name: "設定", exact: true }).click();
  const deadline = page.locator('input[type="datetime-local"]');
  await expect(deadline).toHaveValue("2099-12-31T23:59");

  const saveBtn = page.getByRole("button", { name: "儲存", exact: true });
  await deadline.fill("2099-06-30T18:00");
  await saveBtn.click();
  // 等資料庫真的寫入（畫面上的「已儲存」提示會停留一陣子，不能當作下一次儲存完成的依據）
  await expect.poll(async () => (await getForm(FORMS.agentOpen)).closes_at).toBe("2099-06-30T18:00:00+08:00");
  expect(deadlineMs((await getForm(FORMS.agentOpen)).closes_at)).toBe(Date.UTC(2099, 5, 30, 10, 0));
  await expect(unsaved(page)).toHaveCount(0);

  await page.getByRole("switch", { name: "設定截止時間" }).click();
  await expect(deadline).toHaveCount(0);
  await expect(unsaved(page).first()).toBeVisible();
  await saveBtn.click();
  await expect.poll(async () => "closes_at" in (await getForm(FORMS.agentOpen))).toBe(false);
  await expect(unsaved(page)).toHaveCount(0);

  // 公開頁不再顯示截止時間
  await page.goto(`/forms/${FORMS.agentOpen}`, { waitUntil: "load" });
  await expect(page.getByText("開放中")).toBeVisible();
  await expect(page.getByText(/截止：/)).toHaveCount(0);

  expect(errors).toEqual([]);
  await close();
});

test("管理員從模板建立新表單、再編輯、從回覆頁回到編輯頁", async ({ browser }) => {
  const { page, errors, close } = await newPage(browser, "admin");
  const titleBox = page.getByRole("textbox", { name: "表單名稱" });

  await page.goto("/admin/forms", { waitUntil: "load" });
  await page.getByRole("button", { name: /建立表單/ }).first().click();
  await page.getByText("普通報名問卷").first().click();
  await page.getByRole("button", { name: "使用此模板" }).click();
  await page.waitForURL("**/admin/forms/new?template=*");
  await expect(titleBox).toBeVisible({ timeout: 30_000 });
  await expect(unsaved(page).first()).toBeVisible();

  await titleBox.fill("");
  await page.getByRole("button", { name: "建立表單" }).click();
  await expect(page.getByText("請輸入表單名稱").first()).toBeVisible();
  await expect(page).toHaveURL(/\/new/);

  await titleBox.fill("E2E 測試報名表");
  await page.getByRole("button", { name: "建立表單" }).click();
  await page.waitForURL(/\/admin\/forms\/[^/]+\/edit$/, { timeout: 20_000 });
  const newId = page.url().split("/").at(-2)!;
  await expect(unsaved(page)).toHaveCount(0);

  let created = await getForm(newId);
  expect(created.status).toBe("draft");
  expect(created.title).toBe("E2E 測試報名表");
  expect(created.fields.length).toBeGreaterThan(0);
  expect(created).not.toHaveProperty("closes_at");

  await page.getByTitle("新增問題").first().click();
  await titleBox.fill("E2E 測試報名表（第二版）");
  await page.getByRole("button", { name: "儲存", exact: true }).click();
  await expect.poll(async () => (await getForm(newId)).title).toBe("E2E 測試報名表（第二版）");
  created = await getForm(newId);
  (created.fields as { order: number }[]).forEach((f, i) => expect(f.order).toBe(i));

  await page.getByRole("link", { name: /預覽與回覆/ }).click();
  await page.waitForURL(`**/admin/forms/${newId}`);
  await page.getByRole("link", { name: /編輯表單/ }).first().click();
  await page.waitForURL(`**/admin/forms/${newId}/edit`);

  // 空白表單一進來不算改動
  await page.goto("/admin/forms", { waitUntil: "load" });
  await page.getByRole("button", { name: /建立表單/ }).first().click();
  await page.getByText("空白表單（不套用模板）").click();
  await page.waitForURL("**/admin/forms/new");
  await expect(titleBox).toBeVisible({ timeout: 30_000 });
  await expect(unsaved(page)).toHaveCount(0);

  expect(errors).toEqual([]);
  await close();
});
