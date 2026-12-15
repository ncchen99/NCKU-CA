import { test, after } from "node:test";
import assert from "node:assert/strict";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  setDoc,
  setLogLevel,
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import {
  CLUB_ID,
  EMULATOR_PASSWORD,
  EMULATOR_PROJECT_ID,
  FORMS,
  USERS,
  seedEmulator,
} from "./emulator/seed";

/**
 * 用 Firebase Emulator 跑 firebase/firestore.rules，從用戶端 SDK 的角度驗證權限：
 * 未登入、一般社員、被降級的管理員、管理員各能讀寫什麼。
 *
 * 執行：cd web && npm run test:rules（會自動啟動 emulator）
 * 沒有 emulator 時自動略過。
 */
const hasEmulators =
  /^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "") &&
  /^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "");

type Persona = "anon" | "member" | "demoted" | "admin";
const apps: FirebaseApp[] = [];
// 被拒絕的寫入是預期結果，關掉 SDK 的錯誤記錄避免洗版
setLogLevel("silent");
const dbs = {} as Record<Persona, Firestore>;

async function client(persona: Persona): Promise<Firestore> {
  const app = initializeApp(
    { apiKey: "fake-api-key", projectId: process.env.GCLOUD_PROJECT ?? EMULATOR_PROJECT_ID },
    `rules-${persona}`,
  );
  apps.push(app);
  const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST!.split(":");
  const db = getFirestore(app);
  connectFirestoreEmulator(db, fsHost, Number(fsPort));
  if (persona !== "anon") {
    const auth = getAuth(app);
    connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
    await signInWithEmailAndPassword(auth, USERS[persona].email, EMULATOR_PASSWORD);
  }
  return db;
}

async function allowed(op: Promise<unknown>): Promise<boolean> {
  try {
    await op;
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === "permission-denied") return false;
    throw err;
  }
}

const newForm = {
  title: "權限測試表單",
  description: "",
  form_type: "custom",
  status: "draft",
  settings: {},
  deposit_policy: { required: false, binding_mode: "independent" },
  fields: [],
  created_by: "rules-test",
};

test("Firestore 權限規則（表單、回覆、使用者）", { skip: !hasEmulators }, async (t) => {
  await seedEmulator();
  for (const p of ["anon", "member", "demoted", "admin"] as Persona[]) dbs[p] = await client(p);

  await t.test("表單讀取：開放中任何人可讀，已關閉要登入，草稿只限管理員", async () => {
    const read = (p: Persona, id: string) => allowed(getDoc(doc(dbs[p], "forms", id)));
    assert.equal(await read("anon", FORMS.legacyOpen), true);
    assert.equal(await read("anon", FORMS.legacyClosed), false);
    assert.equal(await read("anon", FORMS.legacyDraft), false);
    assert.equal(await read("member", FORMS.legacyClosed), true);
    assert.equal(await read("member", FORMS.legacyDraft), false);
    assert.equal(await read("demoted", FORMS.legacyDraft), false);
    assert.equal(await read("admin", FORMS.legacyDraft), true);
  });

  await t.test("表單寫入：只有管理員可以新增、修改、刪除", async () => {
    for (const p of ["anon", "member", "demoted"] as Persona[]) {
      assert.equal(await allowed(setDoc(doc(dbs[p], "forms", `x-${p}`), newForm)), false, `${p} 不能新增`);
      assert.equal(
        await allowed(updateDoc(doc(dbs[p], "forms", FORMS.legacyOpen), { title: "竄改" })),
        false,
        `${p} 不能修改`,
      );
      assert.equal(await allowed(deleteDoc(doc(dbs[p], "forms", FORMS.legacyOpen))), false, `${p} 不能刪除`);
    }
    assert.equal(await allowed(setDoc(doc(dbs.admin, "forms", "x-admin"), newForm)), true);
    assert.equal(await allowed(updateDoc(doc(dbs.admin, "forms", "x-admin"), { status: "open" })), true);
    assert.equal(await allowed(deleteDoc(doc(dbs.admin, "forms", "x-admin"))), true);
  });

  await t.test("管理員清單：後台列表要能讀全部表單，其他人不行", async () => {
    assert.equal(await allowed(getDocs(collection(dbs.admin, "forms"))), true);
    assert.equal(await allowed(getDocs(collection(dbs.member, "forms"))), false);
    assert.equal(await allowed(getDocs(collection(dbs.anon, "forms"))), false);
  });

  await t.test("回覆：用戶端一律不能寫，本人只能讀自己的，管理員讀全部", async () => {
    const responses = (p: Persona) => collection(dbs[p], "forms", FORMS.legacyOpen, "responses");
    for (const p of ["anon", "member", "admin"] as Persona[]) {
      assert.equal(await allowed(setDoc(doc(responses(p), `new-${p}`), { answers: {} })), false, `${p} 不能直接寫回覆`);
    }
    assert.equal(await allowed(getDoc(doc(responses("member"), "resp-member"))), true);
    assert.equal(await allowed(getDoc(doc(responses("member"), "resp-someone-else"))), false);
    assert.equal(await allowed(getDoc(doc(responses("anon"), "resp-member"))), false);
    assert.equal(await allowed(getDocs(responses("admin"))), true);
    assert.equal(await allowed(getDocs(responses("demoted"))), false);
  });

  await t.test("使用者：不能自己升成管理員，只能改個人資料", async () => {
    const self = doc(dbs.member, "users", USERS.member.uid);
    assert.equal(await allowed(updateDoc(self, { role: "admin" })), false);
    assert.equal(await allowed(updateDoc(self, { display_name: "改名測試" })), true);
    assert.equal(await allowed(updateDoc(self, { club_id: "not-a-real-club" })), false);
    assert.equal(await allowed(updateDoc(self, { club_id: CLUB_ID })), true);
    assert.equal(await allowed(getDoc(doc(dbs.member, "users", USERS.admin.uid))), false);
    assert.equal(
      await allowed(updateDoc(doc(dbs.admin, "users", USERS.member.uid), { role: "club_member" })),
      true,
    );
  });
});

after(async () => {
  await Promise.all(apps.map((a) => deleteApp(a)));
});
