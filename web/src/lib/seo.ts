import type { Metadata } from "next";

const FALLBACK_SITE_URL = "http://localhost:3000";

export const SITE_NAME = "成功大學社團聯合會";
export const SITE_SHORT_NAME = "成大社聯會";
export const SITE_DESCRIPTION =
    "國立成功大學社團聯合會官方數位平台。提供公告資訊、表單報名、點名管理一站式服務。";

function normalizeSiteUrl(value: string): string {
    const trimmed = value.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function parseUrl(value: string | undefined): URL | null {
    if (!value?.trim()) return null;
    try {
        return new URL(normalizeSiteUrl(value));
    } catch {
        return null;
    }
}

function isLocalUrl(url: URL): boolean {
    return ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname);
}

/**
 * 網站對外網址（canonical、OG、sitemap 都以此為準）。
 *
 * 優先使用 NEXT_PUBLIC_BASE_URL；但部署在 Vercel 時若它沒設定或仍是 localhost，
 * 自動改用 Vercel 提供的正式網域，避免 canonical / og:url 指向 localhost
 * 導致搜尋引擎與社群分享抓錯網址。
 */
export function getSiteUrl(): URL {
    const configured = parseUrl(process.env.NEXT_PUBLIC_BASE_URL);
    if (configured && !isLocalUrl(configured)) return configured;

    const vercelEnv = process.env.VERCEL_ENV;
    if (vercelEnv === "production") {
        const production = parseUrl(process.env.VERCEL_PROJECT_PRODUCTION_URL);
        if (production) return production;
    }
    if (vercelEnv === "preview" || vercelEnv === "production") {
        const deployment =
            parseUrl(process.env.VERCEL_BRANCH_URL) ?? parseUrl(process.env.VERCEL_URL);
        if (deployment) return deployment;
    }

    return configured ?? new URL(FALLBACK_SITE_URL);
}

export function toAbsoluteUrl(pathname: string): string {
    return new URL(pathname, getSiteUrl()).toString();
}

export function buildOgImageUrl(input?: {
    title?: string;
    subtitle?: string;
    path?: string;
}): string {
    const url = new URL("/og", getSiteUrl());
    if (input?.title) url.searchParams.set("title", input.title);
    if (input?.subtitle) url.searchParams.set("subtitle", input.subtitle);
    if (input?.path) url.searchParams.set("path", input.path);
    return url.toString();
}

/** 把 Markdown 轉成適合 meta description 的純文字摘要。 */
export function markdownToDescription(markdown: string | null | undefined, maxLength = 150): string {
    if (!markdown) return "";
    const text = markdown
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/^\s{0,3}#{1,6}\s+/gm, "")
        .replace(/^\s*[-*+]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/^\s*>\s?/gm, "")
        // 表格內容拆成一格一格後讀起來很破碎，摘要直接略過表格
        .replace(/^\s*\|.*$/gm, " ")
        .replace(/[*_~`]/g, "")
        .replace(/^\s*-{3,}\s*$/gm, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

type PageMetadataInput = {
    /** 頁面標題（會套用 layout 的「%s | 成大社聯會」模板） */
    title: string;
    description: string;
    /** canonical 路徑，例如 /news/abc */
    path: string;
    /** 動態 OG 圖的副標題 */
    ogSubtitle?: string;
    /** 額外放在動態 OG 圖前面的圖片（例如文章封面） */
    images?: Array<string | null | undefined>;
    type?: "website" | "article";
    publishedTime?: Date | null;
    modifiedTime?: Date | null;
    authors?: string[];
    tags?: string[];
    noIndex?: boolean;
};

/**
 * 產生完整的頁面 metadata。
 *
 * Next.js 的 openGraph 物件在子頁面會「整個覆蓋」layout 的設定，
 * 若子頁只寫 title / description，就會遺失 og:site_name、og:locale、og:image。
 * 所以所有公開頁面都透過這裡補齊。
 */
export function buildPageMetadata(input: PageMetadataInput): Metadata {
    const ogTitle = `${input.title} | ${SITE_SHORT_NAME}`;
    const generatedImage = buildOgImageUrl({
        title: input.title,
        subtitle: input.ogSubtitle,
        path: input.path,
    });
    const extraImages = (input.images ?? []).filter(
        (image): image is string => typeof image === "string" && /^https?:\/\//.test(image),
    );
    const ogImages = [
        ...extraImages.map((url) => ({ url, alt: input.title })),
        { url: generatedImage, width: 1200, height: 630, alt: input.title },
    ];

    const openGraph: NonNullable<Metadata["openGraph"]> =
        input.type === "article"
            ? {
                type: "article",
                title: ogTitle,
                description: input.description,
                url: input.path,
                siteName: SITE_NAME,
                locale: "zh_TW",
                images: ogImages,
                publishedTime: input.publishedTime?.toISOString(),
                modifiedTime: input.modifiedTime?.toISOString(),
                authors: input.authors,
                tags: input.tags,
            }
            : {
                type: "website",
                title: ogTitle,
                description: input.description,
                url: input.path,
                siteName: SITE_NAME,
                locale: "zh_TW",
                images: ogImages,
            };

    return {
        title: input.title,
        description: input.description,
        alternates: { canonical: input.path },
        openGraph,
        twitter: {
            card: "summary_large_image",
            title: ogTitle,
            description: input.description,
            images: ogImages.map((image) => image.url),
        },
        ...(input.noIndex ? { robots: { index: false, follow: true } } : {}),
    };
}

/** 文章頁的 JSON-LD（NewsArticle），協助搜尋引擎顯示發布日期與標題。 */
export function buildArticleJsonLd(input: {
    title: string;
    description: string;
    path: string;
    image?: string | null;
    publishedTime?: Date | null;
    modifiedTime?: Date | null;
    authorName?: string | null;
}): string {
    const url = toAbsoluteUrl(input.path);
    const data = {
        "@context": "https://schema.org",
        "@type": "NewsArticle",
        headline: input.title,
        description: input.description,
        mainEntityOfPage: url,
        url,
        image: [input.image || buildOgImageUrl({ title: input.title, path: input.path })],
        datePublished: input.publishedTime?.toISOString(),
        dateModified: (input.modifiedTime ?? input.publishedTime)?.toISOString(),
        author: input.authorName
            ? { "@type": "Person", name: input.authorName }
            : { "@type": "Organization", name: SITE_NAME },
        publisher: {
            "@type": "Organization",
            name: SITE_NAME,
            logo: { "@type": "ImageObject", url: toAbsoluteUrl("/icon.png") },
        },
        inLanguage: "zh-TW",
    };
    // 避免內容中的 </script> 跳脫出 JSON-LD 區塊
    return JSON.stringify(data).replace(/</g, "\\u003c");
}
