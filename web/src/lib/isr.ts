import { revalidatePath, revalidateTag } from "next/cache";
import { CHARTER_DOCUMENTS } from "@/lib/charter-documents";
import { SEARCH_INDEX_CACHE_TAG } from "@/lib/search/load-index";
import { ATTENDANCE_EVENTS_CACHE_TAG } from "@/lib/firestore/attendance";
import type { Post } from "@/types";

const CHARTER_SLUGS = new Set<string>(CHARTER_DOCUMENTS.map((doc) => doc.slug));

function normalizePath(path: string): string {
    if (!path) return "/";
    return path.startsWith("/") ? path : `/${path}`;
}

function revalidatePaths(paths: Iterable<string>) {
    for (const path of new Set(paths)) {
        revalidatePath(path);
    }
}

/** 全站搜尋索引立即失效，讓下一次搜尋就能找到剛發布或修改的內容 */
function revalidateSearchIndex(): void {
    revalidateTag(SEARCH_INDEX_CACHE_TAG, { expire: 0 });
}

export function revalidateSiteContentPaths(pageId: string): void {
    const normalizedPageId = pageId.trim();
    if (!normalizedPageId) return;

    const paths = new Set<string>(["/"]);

    if (normalizedPageId === "about" || normalizedPageId === "members") {
        paths.add(`/${normalizedPageId}`);
    } else if (CHARTER_SLUGS.has(normalizedPageId)) {
        paths.add(`/charter/${normalizedPageId}`);
        paths.add("/sitemap.xml");
    } else {
        paths.add(normalizePath(normalizedPageId));
    }

    revalidatePaths(paths);
    revalidateTag(`site-content:${normalizedPageId}`, "max");
    revalidateSearchIndex();
}

type PostSnapshot = Pick<Post, "slug" | "category"> | null | undefined;

function getPostPaths(post: PostSnapshot): string[] {
    if (!post?.slug || !post.category) return [];

    if (post.category === "news") {
        return ["/news", `/news/${post.slug}`];
    }

    if (post.category === "activity_review") {
        return ["/activities", `/activities/${post.slug}`];
    }

    return [];
}

export function revalidatePostPaths(previousPost?: PostSnapshot, nextPost?: PostSnapshot): void {
    const paths = new Set<string>(["/"]);
    const tags = new Set<string>([
        "posts",
        "posts:category:news",
        "posts:category:activity_review",
    ]);

    for (const p of getPostPaths(previousPost)) {
        paths.add(p);
    }

    if (previousPost?.slug) {
        tags.add(`post:${previousPost.slug}`);
    }

    if (previousPost?.category) {
        tags.add(`posts:category:${previousPost.category}`);
    }

    for (const p of getPostPaths(nextPost)) {
        paths.add(p);
    }

    if (nextPost?.slug) {
        tags.add(`post:${nextPost.slug}`);
    }

    if (nextPost?.category) {
        tags.add(`posts:category:${nextPost.category}`);
    }

    paths.add("/sitemap.xml");
    revalidatePaths(paths);

    for (const tag of tags) {
        revalidateTag(tag, "max");
    }
    revalidateSearchIndex();
}

export function revalidateFormPaths(formId?: string): void {
    const paths = new Set<string>(["/", "/sitemap.xml"]);

    const normalizedFormId = formId?.trim();
    if (normalizedFormId) {
        paths.add(`/forms/${normalizedFormId}`);
    }

    revalidatePaths(paths);
    // 表單資料以 unstable_cache 快取（tags: forms / form:{id}），需一併失效
    revalidateTag("forms", "max");
    if (normalizedFormId) {
        revalidateTag(`form:${normalizedFormId}`, "max");
    }
    revalidateSearchIndex();
}

export function revalidateAttendancePaths(): void {
    revalidatePaths(["/attendance", "/sitemap.xml"]);
    // 公開點名橫幅的活動清單快取需要立即失效，新活動才會馬上出現
    revalidateTag(ATTENDANCE_EVENTS_CACHE_TAG, { expire: 0 });
}
