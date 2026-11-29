"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import type { User as FirebaseUser } from "firebase/auth";
import type { User } from "@/types";

const ALLOWED_EMAIL_SUFFIX = "@gs.ncku.edu.tw";

interface AuthContextValue {
  user: User | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  /** 從 Firestore 重新載入使用者文件（例如更新個人資料後） */
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * 同一個分頁內短時間重複載入頁面時，重用剛讀過的 users 文件與已同步的 session，
 * 避免每次整頁載入都打一次 Firestore 與 /api/auth/session。
 * 使用 sessionStorage（分頁關閉即清除），refreshUser() 與登出會略過／清除快取。
 */
const USER_CACHE_KEY = "nca:auth:user";
const SESSION_SYNC_KEY = "nca:auth:session-synced";
const USER_CACHE_TTL_MS = 5 * 60 * 1000;
const SESSION_SYNC_TTL_MS = 60 * 60 * 1000;

function readCache<T>(key: string, uid: string, ttlMs: number): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid: string; at: number; value: T };
    if (parsed.uid !== uid || Date.now() - parsed.at > ttlMs) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, uid: string, value: T) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ uid, at: Date.now(), value }));
  } catch {
    // sessionStorage 不可用（隱私模式等）時忽略，退回每次重新讀取
  }
}

function clearAuthCaches() {
  try {
    window.sessionStorage.removeItem(USER_CACHE_KEY);
    window.sessionStorage.removeItem(SESSION_SYNC_KEY);
  } catch {
    // ignore
  }
}

async function fetchUserData(uid: string, options?: { fresh?: boolean }): Promise<User | null> {
  if (!options?.fresh) {
    const cached = readCache<User | null>(USER_CACHE_KEY, uid, USER_CACHE_TTL_MS);
    if (cached) return cached;
  }
  const { getClientDb } = await import("@/lib/firebase");
  const { doc, getDoc } = await import("firebase/firestore");
  const db = await getClientDb();
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  const user = { uid: snap.id, ...snap.data() } as User;
  writeCache(USER_CACHE_KEY, uid, user);
  return user;
}

/**
 * 確保 Firebase ID token 內含最新的 custom claims（特別是 role）。
 * setCustomUserClaims 後既有 token 不會自動更新，必須強制刷新一次。
 * Firestore Security Rules 依賴 request.auth.token.role，沒有刷新就會被拒絕。
 */
async function syncClaimsWithRole(
  fbUser: FirebaseUser,
  role: string | undefined,
): Promise<void> {
  if (!role) return;
  const result = await fbUser.getIdTokenResult();
  if (result.claims.role === role) return;
  await fbUser.getIdToken(true);
}

async function createSession(idToken: string) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? "建立 session 失敗");
  }
  return res.json();
}

async function deleteSession() {
  clearAuthCaches();
  await fetch("/api/auth/session", { method: "DELETE" });
}

/** 建立 server session cookie；同一分頁一小時內已同步過就略過 */
async function ensureSession(fbUser: FirebaseUser) {
  if (readCache<boolean>(SESSION_SYNC_KEY, fbUser.uid, SESSION_SYNC_TTL_MS)) return;
  const idToken = await fbUser.getIdToken();
  await createSession(idToken);
  writeCache(SESSION_SYNC_KEY, fbUser.uid, true);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;

    async function initAuth() {
      const { getClientAuth } = await import("@/lib/firebase");
      const { onAuthStateChanged, signOut: firebaseSignOut } = await import(
        "firebase/auth"
      );
      const clientAuth = await getClientAuth();

      unsubscribe = onAuthStateChanged(clientAuth, async (fbUser) => {
        try {
          if (!fbUser) {
            clearAuthCaches();
            setFirebaseUser(null);
            setUser(null);
            return;
          }

          if (!fbUser.email?.endsWith(ALLOWED_EMAIL_SUFFIX)) {
            await firebaseSignOut(clientAuth);
            await deleteSession();
            setFirebaseUser(null);
            setUser(null);
            return;
          }

          // Keep server session cookie in sync with persisted Firebase login state.
          await ensureSession(fbUser);

          setFirebaseUser(fbUser);
          const userData = await fetchUserData(fbUser.uid);
          setUser(userData);
          await syncClaimsWithRole(fbUser, userData?.role);
        } catch (err) {
          console.error("Auth state change error:", err);
          clearAuthCaches();
          setFirebaseUser(null);
          setUser(null);
        } finally {
          setLoading(false);
        }
      });
    }

    initAuth();

    return () => {
      unsubscribe?.();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const { getClientAuth } = await import("@/lib/firebase");
    const {
      GoogleAuthProvider,
      signInWithPopup,
      signOut: firebaseSignOut,
    } = await import("firebase/auth");
    const clientAuth = await getClientAuth();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ hd: "gs.ncku.edu.tw" });

    const result = await signInWithPopup(clientAuth, provider);
    const fbUser = result.user;

    if (!fbUser.email?.endsWith(ALLOWED_EMAIL_SUFFIX)) {
      await firebaseSignOut(clientAuth);
      throw new Error("僅限使用 @gs.ncku.edu.tw 信箱登入");
    }

    const idToken = await fbUser.getIdToken();
    await createSession(idToken);
    writeCache(SESSION_SYNC_KEY, fbUser.uid, true);

    const userData = await fetchUserData(fbUser.uid, { fresh: true });
    setFirebaseUser(fbUser);
    setUser(userData);
    await syncClaimsWithRole(fbUser, userData?.role);
  }, []);

  const signOut = useCallback(async () => {
    const { getClientAuth } = await import("@/lib/firebase");
    const { signOut: firebaseSignOut } = await import("firebase/auth");
    const clientAuth = await getClientAuth();
    await firebaseSignOut(clientAuth);
    await deleteSession();
    setFirebaseUser(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const { getClientAuth } = await import("@/lib/firebase");
    const clientAuth = await getClientAuth();
    const fbUser = clientAuth.currentUser;
    if (!fbUser) return;
    const userData = await fetchUserData(fbUser.uid, { fresh: true });
    setUser(userData);
    await syncClaimsWithRole(fbUser, userData?.role);
  }, []);

  return (
    <AuthContext
      value={{
        user,
        firebaseUser,
        loading,
        signInWithGoogle,
        signOut,
        refreshUser,
      }}
    >
      {children}
    </AuthContext>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
