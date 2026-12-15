import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import type { Auth } from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import type { FirebaseStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

function getFirebaseApp(): FirebaseApp {
  return getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
}

/**
 * 本機測試用：設定 NEXT_PUBLIC_USE_EMULATORS=1 時連到 Firebase Emulator
 * （Auth 9099、Firestore 8080，見 firebase.json）。只在開發模式生效，正式建置一律連正式 Firebase。
 */
const USE_EMULATORS =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_EMULATORS === "1";

let _auth: Auth | undefined;
let _db: Firestore | undefined;
let _storage: FirebaseStorage | undefined;

export async function getClientAuth(): Promise<Auth> {
  if (!_auth) {
    const { getAuth } = await import("firebase/auth");
    _auth = getAuth(getFirebaseApp());
    if (USE_EMULATORS) {
      const { connectAuthEmulator, signInWithEmailAndPassword } = await import("firebase/auth");
      connectAuthEmulator(_auth, "http://127.0.0.1:9099", { disableWarnings: true });
      // 端到端測試用：Emulator 沒有 Google 登入視窗，改用測試帳號密碼登入
      const auth = _auth;
      (window as unknown as { __emulatorSignIn?: unknown }).__emulatorSignIn = (
        email: string,
        password: string,
      ) => signInWithEmailAndPassword(auth, email, password);
    }
  }
  return _auth;
}

export async function getClientDb(): Promise<Firestore> {
  if (!_db) {
    const { getFirestore } = await import("firebase/firestore");
    _db = getFirestore(getFirebaseApp());
    if (USE_EMULATORS) {
      const { connectFirestoreEmulator } = await import("firebase/firestore");
      connectFirestoreEmulator(_db, "127.0.0.1", 8080);
    }
  }
  return _db;
}

export async function getClientStorage(): Promise<FirebaseStorage> {
  if (!_storage) {
    const { getStorage } = await import("firebase/storage");
    _storage = getStorage(getFirebaseApp());
  }
  return _storage;
}
