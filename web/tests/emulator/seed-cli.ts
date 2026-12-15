/**
 * 寫入 Emulator 測試資料：cd web && npm run seed:emulator
 * （需先執行 npx firebase emulators:start --only auth,firestore）
 */
import { EMULATOR_PASSWORD, USERS, seedEmulator } from "./seed";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";

seedEmulator()
  .then(() => {
    console.log("✓ Emulator 測試資料已建立");
    for (const u of Object.values(USERS)) console.log(`  ${u.email}（密碼 ${EMULATOR_PASSWORD}）`);
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
