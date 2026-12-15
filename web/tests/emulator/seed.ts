/**
 * Firebase Emulator 測試資料
 *
 * 建立固定的測試帳號（管理員、一般社員、被降級的管理員）與幾種「舊表單」，
 * 讓權限規則測試與瀏覽器端到端測試都從同一份資料開始。
 *
 * 只會寫入本機 Emulator：沒有設定 FIRESTORE_EMULATOR_HOST 與
 * FIREBASE_AUTH_EMULATOR_HOST 指向 localhost 時會直接中止，不會碰到正式資料。
 *
 * 單獨執行（需先啟動 emulator）：
 *   cd web && npm run seed:emulator（見 seed-cli.ts）
 */
import { generateKeyPairSync } from "node:crypto";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

export const EMULATOR_PROJECT_ID = "demo-ncku";
export const EMULATOR_PASSWORD = "emulator-only-password";

export const USERS = {
  admin: { uid: "emu-admin", email: "admin@gs.ncku.edu.tw", name: "測試管理員", role: "admin" },
  member: { uid: "emu-member", email: "member@gs.ncku.edu.tw", name: "測試社員", role: "club_member" },
  /** Custom Claims 還是 admin，但 users 文件已被降為 club_member */
  demoted: { uid: "emu-demoted", email: "demoted@gs.ncku.edu.tw", name: "已降級管理員", role: "club_member" },
} as const;

export const CLUB_ID = "club-emu";

/** 2099-12-31 23:59 台灣時間 = 15:59 UTC */
export const LEGACY_DEADLINE_INPUT = "2099-12-31T23:59";
export const LEGACY_DEADLINE_MS = Date.UTC(2099, 11, 31, 15, 59);

export const LEGACY_FIELDS = [
  { id: "club", type: "club_picker", label: "社團名稱", required: true, order: 0, default_from_user: "club_id", read_only_if_prefilled: true },
  { id: "sec1", type: "section_header", label: "活動資訊", required: false, order: 1 },
  { id: "attend", type: "radio", label: "是否出席", required: true, options: ["出席", "請假"], order: 2 },
  {
    id: "reason", type: "textarea", label: "請假原因", required: true, placeholder: "請簡述原因", order: 3,
    depends_on: { field_id: "attend", operator: "equals", value: "請假", action: "show" },
  },
  { id: "people", type: "number", label: "出席人數", required: false, order: 4, validation: { min: 1, max: 5, custom_message: "1 到 5 人" } },
  { id: "contact", type: "email", label: "聯絡信箱", required: true, order: 5, default_from_user: "email" },
];

export const FORMS = {
  /** 舊後台建立：截止時間是沒有時區的字串（當時輸入的是台灣時間），有退款說明 */
  legacyOpen: "legacy-open",
  /** 已關閉，截止時間是 Firestore Timestamp */
  legacyClosed: "legacy-closed",
  /** 草稿，沒有截止時間 */
  legacyDraft: "legacy-draft",
  /** AI 代理人建立：截止時間是含 +08:00 的字串 */
  agentOpen: "agent-open",
} as const;

export function assertEmulatorEnv(): void {
  const local = /^(localhost|127\.0\.0\.1):\d+$/;
  if (
    !local.test(process.env.FIRESTORE_EMULATOR_HOST ?? "") ||
    !local.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "")
  ) {
    throw new Error(
      "只能對本機 Firebase Emulator 執行：請設定 FIRESTORE_EMULATOR_HOST 與 FIREBASE_AUTH_EMULATOR_HOST（例如 127.0.0.1:8080、127.0.0.1:9099）",
    );
  }
}

/** 給伺服器端 firebase-admin 用的假 service account（Emulator 不驗證簽章） */
export function fakeServiceAccountBase64(projectId = EMULATOR_PROJECT_ID): string {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return Buffer.from(
    JSON.stringify({
      project_id: projectId,
      client_email: `emulator@${projectId}.iam.gserviceaccount.com`,
      private_key: privateKey,
    }),
  ).toString("base64");
}

function adminApp(): App {
  assertEmulatorEnv();
  process.env.GCLOUD_PROJECT ??= EMULATOR_PROJECT_ID;
  return getApps().find((a) => a.name === "emulator-seed")
    ?? initializeApp({ projectId: process.env.GCLOUD_PROJECT }, "emulator-seed");
}

export function seedAdminDb() {
  return getFirestore(adminApp());
}

async function clearEmulator(projectId: string): Promise<void> {
  const fs = process.env.FIRESTORE_EMULATOR_HOST;
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const headers = { Authorization: "Bearer owner" };
  await fetch(`http://${fs}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: "DELETE", headers });
  await fetch(`http://${auth}/emulator/v1/projects/${projectId}/accounts`, { method: "DELETE", headers });
}

/** 清空 emulator 後重新寫入全部測試資料 */
export async function seedEmulator(): Promise<void> {
  const app = adminApp();
  const projectId = process.env.GCLOUD_PROJECT ?? EMULATOR_PROJECT_ID;
  await clearEmulator(projectId);

  const auth = getAuth(app);
  const db = getFirestore(app);

  for (const user of Object.values(USERS)) {
    await auth.createUser({
      uid: user.uid,
      email: user.email,
      password: EMULATOR_PASSWORD,
      displayName: user.name,
      emailVerified: true,
    });
    const claimRole = user.uid === USERS.demoted.uid ? "admin" : user.role;
    await auth.setCustomUserClaims(user.uid, { role: claimRole });
    await db.doc(`users/${user.uid}`).set({
      uid: user.uid,
      email: user.email,
      display_name: user.name,
      role: user.role,
      club_id: user.role === "club_member" ? CLUB_ID : "",
      profile_completed: true,
      created_at: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")),
    });
  }

  await db.doc(`clubs/${CLUB_ID}`).set({
    name: "模擬器測試社",
    category: "學術性",
    category_code: "A",
    is_active: true,
    import_source: "manual",
  });

  const createdAt = Timestamp.fromDate(new Date("2026-06-01T08:00:00Z"));
  await db.doc(`forms/${FORMS.legacyOpen}`).set({
    title: "114 學年度期末社代大會出席調查",
    description: "舊表單（模擬器測試用）",
    form_type: "attendance_survey",
    status: "open",
    settings: { note: "keep-me" },
    deposit_policy: {
      required: true,
      amount: 500,
      binding_mode: "linked_to_response",
      refund_rule: "活動結束後退還",
    },
    fields: LEGACY_FIELDS,
    created_by: "someone",
    created_at: createdAt,
    closes_at: LEGACY_DEADLINE_INPUT,
    revalidate_path: `/forms/${FORMS.legacyOpen}`,
  });
  await db.doc(`forms/${FORMS.legacyClosed}`).set({
    title: "113 學年度社團評鑑報名",
    description: "已關閉的舊表單",
    form_type: "general_registration",
    status: "closed",
    settings: {},
    deposit_policy: { required: false, binding_mode: "independent" },
    fields: [{ id: "name", type: "text", label: "姓名", required: true, order: 0 }],
    created_by: "someone",
    created_at: createdAt,
    closes_at: Timestamp.fromDate(new Date("2025-12-31T15:59:00Z")),
  });
  await db.doc(`forms/${FORMS.legacyDraft}`).set({
    title: "尚未公開的草稿",
    description: "",
    form_type: "custom",
    status: "draft",
    settings: {},
    deposit_policy: { required: false, binding_mode: "independent" },
    fields: [{ id: "q1", type: "text", label: "問題一", required: false, order: 0 }],
    created_by: "someone",
    created_at: createdAt,
  });
  await db.doc(`forms/${FORMS.agentOpen}`).set({
    title: "AI 代理人建立的報名表",
    description: "",
    form_type: "general_registration",
    status: "open",
    settings: {},
    deposit_policy: { required: false, binding_mode: "independent" },
    fields: [{ id: "q1", type: "text", label: "姓名", required: true, order: 0 }],
    created_by: "agent",
    created_at: createdAt,
    closes_at: "2099-12-31T23:59:00+08:00",
  });

  const submittedAt = Timestamp.fromDate(new Date("2026-06-02T08:00:00Z"));
  await db.doc(`forms/${FORMS.legacyOpen}/responses/resp-member`).set({
    form_id: FORMS.legacyOpen,
    club_id: CLUB_ID,
    submitted_by_uid: USERS.member.uid,
    answers: { club: CLUB_ID, attend: "出席", contact: USERS.member.email },
    submitted_at: submittedAt,
    is_duplicate_attempt: false,
  });
  await db.doc(`forms/${FORMS.legacyOpen}/responses/resp-someone-else`).set({
    form_id: FORMS.legacyOpen,
    club_id: "",
    club_name_custom: "別的社團",
    submitted_by_uid: "someone-else",
    answers: { attend: "請假", reason: "考試" },
    submitted_at: submittedAt,
    is_duplicate_attempt: false,
  });
}
