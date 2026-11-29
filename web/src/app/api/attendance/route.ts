import {
  getPublicAttendanceWindowsOpenNow,
  hasUserAttendedEvent,
} from "@/lib/firestore";
import { verifyUserSession } from "@/lib/session-auth";

export const dynamic = "force-dynamic";

/**
 * 公開頁面點名橫幅用：目前開放中的點名活動。
 * 活動清單來自 Data Cache（後台異動時以 tag 失效），沒有開放活動時
 * 不會讀 Firestore，也不會呼叫 Firebase Auth 驗證 session。
 */
export async function GET() {
  try {
    const events = await getPublicAttendanceWindowsOpenNow();

    if (events.length === 0) {
      return Response.json(
        { events: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const session = await verifyUserSession();
    const attendedEventIds = new Set(
      session
        ? (
            await Promise.all(
              events.map(async (event) => ({
                eventId: event.id,
                attended: await hasUserAttendedEvent(event.id, session.uid),
              })),
            )
          )
            .filter(({ attended }) => attended)
            .map(({ eventId }) => eventId)
        : [],
    );

    const publicEvents = events
      .map((event) => ({
        ...event,
        is_attended: attendedEventIds.has(event.id),
      }))
      .sort((a, b) => Date.parse(b.opens_at_iso) - Date.parse(a.opens_at_iso));

    return Response.json(
      { events: publicEvents },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Public attendance events failed:", error);
    return Response.json(
      { error: "取得點名活動失敗" },
      { status: 500 },
    );
  }
}
