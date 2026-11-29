import { getAdminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { unstable_cache } from "next/cache";
import type { AttendanceEvent, AttendanceRecord, Club } from "@/types";
import { getAllClubs } from "./clubs";
import {
  nextPasscodeFailureState,
  type PasscodeAttemptState,
} from "@/lib/passcode-rate-limit";

const COLLECTION = "attendance_events";
const RECORDS_SUB = "records";

export async function getAttendanceEvent(
  eventId: string
): Promise<AttendanceEvent | null> {
  try {
    const db = getAdminDb();
    const doc = await db.collection(COLLECTION).doc(eventId).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() } as AttendanceEvent;
  } catch (error) {
    throw new Error(
      `Failed to get attendance event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}

export async function getOpenAttendanceEvents(): Promise<AttendanceEvent[]> {
  try {
    const db = getAdminDb();
    const snapshot = await db
      .collection(COLLECTION)
      .where("status", "==", "open")
      .get();
    return snapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as AttendanceEvent
    );
  } catch (error) {
    throw new Error(
      `Failed to get open attendance events: ${error instanceof Error ? error.message : error}`
    );
  }
}

function toDate(val: unknown): Date | null {
  if (val == null) return null;
  if (typeof val === "object" && val !== null && "toDate" in val) {
    try {
      const d = (val as { toDate: () => Date }).toDate();
      return isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  }
  if (typeof val === "string") {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === "object" && val !== null) {
    const o = val as Record<string, unknown>;
    const sec =
      typeof o._seconds === "number"
        ? o._seconds
        : typeof o.seconds === "number"
          ? o.seconds
          : null;
    if (sec != null) {
      const d = new Date(sec * 1000);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export const ATTENDANCE_EVENTS_CACHE_TAG = "attendance-events";

/** 公開橫幅需要的最小欄位（不含點名密碼等敏感資料） */
export interface PublicAttendanceWindow {
  id: string;
  title: string;
  description: string | null;
  opens_at_iso: string;
  closes_at_iso: string;
}

async function queryUpcomingAttendanceWindows(): Promise<PublicAttendanceWindow[]> {
  const db = getAdminDb();
  // 舊資料的 opens_at / closes_at 可能是字串或 Timestamp，無法用單一 where 篩選，
  // 因此只挑必要欄位讀取，並在下方以時間判斷；結果會被 Data Cache 快取。
  const snapshot = await db
    .collection(COLLECTION)
    .select("title", "description", "opens_at", "closes_at")
    .get();
  const now = Date.now();
  const out: PublicAttendanceWindow[] = [];
  for (const doc of snapshot.docs) {
    const data = doc.data();
    const opensAt = toDate(data.opens_at);
    const closesAt = toDate(data.closes_at);
    if (!opensAt || !closesAt) continue;
    if (closesAt.getTime() < now) continue;
    out.push({
      id: doc.id,
      title: String(data.title ?? ""),
      description: typeof data.description === "string" ? data.description : null,
      opens_at_iso: opensAt.toISOString(),
      closes_at_iso: closesAt.toISOString(),
    });
  }
  return out;
}

/**
 * 公開用：目前正在開放點名的活動。
 *
 * 每個公開頁面都會呼叫（點名橫幅），若每次都掃描整個 attendance_events
 * 集合，讀取量會隨瀏覽量線性成長。這裡把「尚未結束」的活動放進 Data Cache，
 * 後台新增／修改／刪除點名活動時以 tag 立即失效，請求時再用現在時間篩選。
 */
export async function getPublicAttendanceWindowsOpenNow(): Promise<PublicAttendanceWindow[]> {
  const windows = await unstable_cache(
    queryUpcomingAttendanceWindows,
    ["attendance:upcoming-windows:v1"],
    {
      // 保險用：即使沒有任何後台操作，也每 10 分鐘重新整理一次
      revalidate: 600,
      tags: [ATTENDANCE_EVENTS_CACHE_TAG],
    },
  )();
  const now = Date.now();
  return windows.filter(
    (event) => Date.parse(event.opens_at_iso) <= now && now <= Date.parse(event.closes_at_iso),
  );
}

function computeStatus(
  data: Record<string, unknown>
): "upcoming" | "open" | "closed" {
  const toDate = (val: unknown): Date | null => {
    if (!val) return null;
    if (typeof val === "string") return new Date(val);
    if (typeof val === "object" && val !== null && "_seconds" in val)
      return new Date((val as { _seconds: number })._seconds * 1000);
    return null;
  };
  const now = new Date();
  const opensAt = toDate(data.opens_at);
  const closesAt = toDate(data.closes_at);
  if (!opensAt || !closesAt) return (data.status as "upcoming" | "open" | "closed") ?? "upcoming";
  if (now < opensAt) return "upcoming";
  if (now >= opensAt && now <= closesAt) return "open";
  return "closed";
}

export async function getAllAttendanceEvents(): Promise<AttendanceEvent[]> {
  try {
    const db = getAdminDb();
    const snapshot = await db
      .collection(COLLECTION)
      .orderBy("opens_at", "desc")
      .get();

    const events: AttendanceEvent[] = [];
    const batch = db.batch();
    let hasUpdates = false;

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const correctStatus = computeStatus(data);
      if (data.status !== correctStatus) {
        batch.update(doc.ref, { status: correctStatus });
        hasUpdates = true;
        events.push({ id: doc.id, ...data, status: correctStatus } as AttendanceEvent);
      } else {
        events.push({ id: doc.id, ...data } as AttendanceEvent);
      }
    }

    if (hasUpdates) {
      await batch.commit();
    }

    return events;
  } catch (error) {
    throw new Error(
      `Failed to get all attendance events: ${error instanceof Error ? error.message : error}`
    );
  }
}

export async function createAttendanceEvent(
  data: Omit<AttendanceEvent, "id">
): Promise<string> {
  try {
    const db = getAdminDb();
    const docRef = await db.collection(COLLECTION).add(data);
    return docRef.id;
  } catch (error) {
    throw new Error(
      `Failed to create attendance event: ${error instanceof Error ? error.message : error}`
    );
  }
}

export async function updateAttendanceEvent(
  eventId: string,
  data: Partial<AttendanceEvent>
): Promise<void> {
  try {
    const db = getAdminDb();
    const { id: _id, ...updateData } = data;
    await db.collection(COLLECTION).doc(eventId).update(updateData);
  } catch (error) {
    throw new Error(
      `Failed to update attendance event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}

export async function deleteAttendanceEvent(eventId: string): Promise<void> {
  try {
    const db = getAdminDb();
    await db.collection(COLLECTION).doc(eventId).delete();
  } catch (error) {
    throw new Error(
      `Failed to delete attendance event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}

/* ─── Attendance Records (sub-collection) ─── */

/**
 * 查詢單一使用者跨所有 event 的點名記錄。
 * 需要 Firestore collectionGroup 索引：records.user_uid + records.checked_in_at(desc)。
 * 首次查詢若 Firestore 回傳 FAILED_PRECONDITION，請點錯誤訊息中的連結建立索引。
 */
export async function getMyAttendanceRecords(
  uid: string,
): Promise<Array<AttendanceRecord & { event_id: string }>> {
  try {
    const db = getAdminDb();
    const snapshot = await db
      .collectionGroup(RECORDS_SUB)
      .where("user_uid", "==", uid)
      .orderBy("checked_in_at", "desc")
      .get();
    return snapshot.docs.map((doc) => {
      const eventId = doc.ref.parent.parent?.id ?? "";
      return { id: doc.id, event_id: eventId, ...doc.data() } as AttendanceRecord & {
        event_id: string;
      };
    });
  } catch (error) {
    throw new Error(
      `Failed to get attendance records for user "${uid}": ${error instanceof Error ? error.message : error}`,
    );
  }
}

export async function getAttendanceEventsByIds(
  eventIds: string[],
): Promise<Map<string, AttendanceEvent>> {
  const unique = [...new Set(eventIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  try {
    const db = getAdminDb();
    const map = new Map<string, AttendanceEvent>();
    for (let i = 0; i < unique.length; i += 10) {
      const chunk = unique.slice(i, i + 10);
      const snapshot = await db
        .collection(COLLECTION)
        .where("__name__", "in", chunk)
        .get();
      for (const doc of snapshot.docs) {
        map.set(doc.id, { id: doc.id, ...doc.data() } as AttendanceEvent);
      }
    }
    return map;
  } catch (error) {
    throw new Error(
      `Failed to get attendance events by IDs: ${error instanceof Error ? error.message : error}`,
    );
  }
}

export async function getAttendanceRecords(
  eventId: string
): Promise<AttendanceRecord[]> {
  try {
    const db = getAdminDb();
    const snapshot = await db
      .collection(COLLECTION)
      .doc(eventId)
      .collection(RECORDS_SUB)
      .orderBy("checked_in_at", "desc")
      .get();
    return snapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as AttendanceRecord
    );
  } catch (error) {
    throw new Error(
      `Failed to get attendance records for event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}

export async function hasUserAttendedEvent(
  eventId: string,
  uid: string,
): Promise<boolean> {
  try {
    const db = getAdminDb();
    const snapshot = await db
      .collection(COLLECTION)
      .doc(eventId)
      .collection(RECORDS_SUB)
      .where("user_uid", "==", uid)
      .limit(1)
      .get();
    return !snapshot.empty;
  } catch (error) {
    throw new Error(
      `Failed to check attendance for user "${uid}": ${error instanceof Error ? error.message : error}`,
    );
  }
}

const PASSCODE_ATTEMPTS_SUB = "passcode_attempts";

function passcodeAttemptRef(eventId: string, uid: string) {
  return getAdminDb()
    .collection(COLLECTION)
    .doc(eventId)
    .collection(PASSCODE_ATTEMPTS_SUB)
    .doc(uid);
}

function toPasscodeAttemptState(data: unknown): PasscodeAttemptState | null {
  if (!data || typeof data !== "object") return null;
  const { failures, window_started_at_ms } = data as Record<string, unknown>;
  if (typeof failures !== "number" || typeof window_started_at_ms !== "number") {
    return null;
  }
  return { failures, window_started_at_ms };
}

/** 讀取某使用者在某點名活動的密碼錯誤紀錄（僅伺服器端，規則預設拒絕 Client 存取）。 */
export async function getPasscodeAttemptState(
  eventId: string,
  uid: string,
): Promise<PasscodeAttemptState | null> {
  const snap = await passcodeAttemptRef(eventId, uid).get();
  return snap.exists ? toPasscodeAttemptState(snap.data()) : null;
}

/** 記錄一次密碼錯誤，以交易避免同時送出多次時計數被覆蓋。 */
export async function recordPasscodeFailure(
  eventId: string,
  uid: string,
  nowMs = Date.now(),
): Promise<PasscodeAttemptState> {
  const ref = passcodeAttemptRef(eventId, uid);
  return getAdminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = nextPasscodeFailureState(
      snap.exists ? toPasscodeAttemptState(snap.data()) : null,
      nowMs,
    );
    tx.set(ref, { ...next, updated_at: FieldValue.serverTimestamp() });
    return next;
  });
}

export async function clearPasscodeFailures(eventId: string, uid: string) {
  await passcodeAttemptRef(eventId, uid).delete();
}

export async function checkIn(
  eventId: string,
  data: Omit<AttendanceRecord, "id" | "checked_in_at" | "is_duplicate_attempt">
): Promise<string> {
  try {
    const db = getAdminDb();
    const recordsRef = db
      .collection(COLLECTION)
      .doc(eventId)
      .collection(RECORDS_SUB);

    return await db.runTransaction(async (tx) => {
      const checkQuery = data.club_id === "none"
        ? recordsRef.where("user_uid", "==", data.user_uid).limit(1)
        : recordsRef.where("club_id", "==", data.club_id).limit(1);

      const existing = await tx.get(checkQuery);

      if (!existing.empty) {
        const dupRef = recordsRef.doc();
        tx.set(dupRef, {
          ...data,
          checked_in_at: FieldValue.serverTimestamp(),
          is_duplicate_attempt: true,
        });
        return dupRef.id;
      }

      const newRef = recordsRef.doc();
      tx.set(newRef, {
        ...data,
        checked_in_at: FieldValue.serverTimestamp(),
        is_duplicate_attempt: false,
      });
      return newRef.id;
    });
  } catch (error) {
    throw new Error(
      `Failed to check in for event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}

/**
 * `expected_clubs` 存的是「社團類型／類別名稱」（可多選），
 * 預計簽到總數應為各類別下 is_active 社團的**去重後數量**，不是類別個數。
 */
export async function getExpectedClubsForAttendanceEvent(
  event: Pick<AttendanceEvent, "expected_clubs">
): Promise<Club[]> {
  const categories = Array.from(new Set(event.expected_clubs));
  if (categories.length === 0) return [];
  const clubsByCategory = await Promise.all(
    categories.map((category) => getAllClubs({ category, isActive: true })),
  );
  const flat = clubsByCategory.flat();
  return flat.filter(
    (club, index, list) => list.findIndex((c) => c.id === club.id) === index,
  );
}

export async function getAttendanceStats(
  eventId: string
): Promise<{ total: number; checkedIn: number }> {
  try {
    const db = getAdminDb();
    const eventDoc = await db.collection(COLLECTION).doc(eventId).get();
    if (!eventDoc.exists) {
      throw new Error(`Attendance event "${eventId}" not found`);
    }

    const event = eventDoc.data() as AttendanceEvent;
    const expectedClubs = await getExpectedClubsForAttendanceEvent(event);
    const total = expectedClubs.length;

    const recordsSnapshot = await db
      .collection(COLLECTION)
      .doc(eventId)
      .collection(RECORDS_SUB)
      .where("is_duplicate_attempt", "==", false)
      .count()
      .get();
    const checkedIn = recordsSnapshot.data().count;

    return { total, checkedIn };
  } catch (error) {
    throw new Error(
      `Failed to get attendance stats for event "${eventId}": ${error instanceof Error ? error.message : error}`
    );
  }
}
