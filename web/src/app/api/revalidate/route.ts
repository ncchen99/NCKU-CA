import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  try {
    const { path, secret } = (await request.json()) as {
      path?: string;
      secret?: string;
    };

    const expectedSecret = process.env.REVALIDATE_SECRET;
    if (
      !expectedSecret ||
      typeof secret !== "string" ||
      !secretMatches(secret, expectedSecret)
    ) {
      return NextResponse.json({ error: "無效的 secret" }, { status: 401 });
    }

    if (typeof path !== "string" || !path.startsWith("/") || path.length > 512) {
      return NextResponse.json({ error: "缺少或無效的 path 參數" }, { status: 400 });
    }

    revalidatePath(path);

    return NextResponse.json({
      status: "ok",
      revalidated: true,
      path,
      now: Date.now(),
    });
  } catch (err) {
    console.error("Revalidation error:", err);
    return NextResponse.json(
      { error: "Revalidation 失敗" },
      { status: 500 },
    );
  }
}
