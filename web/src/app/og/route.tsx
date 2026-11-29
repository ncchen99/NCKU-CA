import { ImageResponse } from "next/og";

export const runtime = "edge";

function shorten(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const FONT_FAMILY = "Noto Sans TC";

/**
 * 只下載標題實際用到的字（Google Fonts text= 子集），讓中文標題能以粗體呈現。
 * 失敗時回傳 null，ImageResponse 會退回內建字型（仍可顯示中文，只是沒有粗體）。
 */
async function loadFont(text: string, weight: 400 | 700): Promise<ArrayBuffer | null> {
    try {
        const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(FONT_FAMILY)}:wght@${weight}&text=${encodeURIComponent(text)}`;
        const cssResponse = await fetch(cssUrl);
        if (!cssResponse.ok) return null;
        const css = await cssResponse.text();
        const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/);
        if (!match) return null;
        const fontResponse = await fetch(match[1]);
        if (!fontResponse.ok) return null;
        return await fontResponse.arrayBuffer();
    } catch {
        return null;
    }
}

export async function GET(request: Request) {
    const requestUrl = new URL(request.url);
    const { searchParams } = requestUrl;
    const title = shorten(searchParams.get("title")?.trim() || "成功大學社團聯合會", 60);
    const subtitle = shorten(searchParams.get("subtitle")?.trim() || "NCKU CA 官方平台", 36);
    const rawPath = searchParams.get("path")?.trim() || "/";
    const path = shorten(rawPath.startsWith("/") ? rawPath : "/", 42);
    const host = requestUrl.host;

    const [boldFont, regularFont] = await Promise.all([
        loadFont(title, 700),
        loadFont(`${subtitle}${host}${path}NCKU CLUB ASSOCIATION`, 400),
    ]);
    const fonts = [
        ...(boldFont ? [{ name: FONT_FAMILY, data: boldFont, weight: 700 as const, style: "normal" as const }] : []),
        ...(regularFont ? [{ name: FONT_FAMILY, data: regularFont, weight: 400 as const, style: "normal" as const }] : []),
    ];

    return new ImageResponse(
        (
            <div
                style={{
                    height: "100%",
                    width: "100%",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    background:
                        "radial-gradient(1200px 600px at -10% -20%, #8a1b36 0%, transparent 50%), radial-gradient(900px 500px at 120% 130%, #2e0e16 10%, transparent 55%), linear-gradient(135deg, #510110 0%, #2a0008 100%)",
                    color: "#fff7f9",
                    padding: "68px 72px",
                    fontFamily: fonts.length > 0 ? FONT_FAMILY : "sans-serif",
                }}
            >
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 14,
                        fontSize: 28,
                        letterSpacing: "0.08em",
                        opacity: 0.9,
                    }}
                >
                    <div
                        style={{
                            width: 56,
                            height: 2,
                            background: "#f6d7de",
                        }}
                    />
                    NCKU CLUB ASSOCIATION
                </div>

                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 16,
                    }}
                >
                    <div
                        style={{
                            fontSize: 74,
                            fontWeight: 700,
                            lineHeight: 1.1,
                            letterSpacing: "-0.03em",
                            maxWidth: "88%",
                        }}
                    >
                        {title}
                    </div>
                    <div
                        style={{
                            fontSize: 32,
                            opacity: 0.9,
                        }}
                    >
                        {subtitle}
                    </div>
                </div>

                <div
                    style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: 26,
                        opacity: 0.88,
                    }}
                >
                    <div>{host}</div>
                    <div>{path}</div>
                </div>
            </div>
        ),
        {
            width: 1200,
            height: 630,
            fonts,
            headers: {
                // 同一組參數產生的圖不會變，交給 CDN 長期快取，避免每次分享都重新算圖
                "Cache-Control": fonts.length > 0
                    ? "public, max-age=86400, s-maxage=31536000, stale-while-revalidate=86400"
                    : "public, max-age=300, s-maxage=3600",
            },
        }
    );
}
