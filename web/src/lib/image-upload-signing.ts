import { presignPublicObjectPut, type PresignPutResult } from "@/lib/cloudflare-r2";

/**
 * 後台圖片上傳的共用檢查與簽發（後台頁面與 MCP 共用同一套限制）。
 */
export const MAX_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;
export const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/gif",
]);

export class ImageUploadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageUploadValidationError";
  }
}

function sanitizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.[^/.]+$/, "")
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

function extensionFor(contentType: string): string {
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/png") return "png";
  if (contentType === "image/gif") return "gif";
  return "webp";
}

export async function signAdminImageUpload(input: {
  fileName?: string;
  contentType?: string;
  size?: number;
}): Promise<PresignPutResult> {
  const contentType = (input.contentType ?? "").trim();
  if (!ALLOWED_IMAGE_CONTENT_TYPES.has(contentType)) {
    throw new ImageUploadValidationError("僅支援 webp/jpeg/png/gif 圖片");
  }

  const size = Number(input.size ?? 0);
  if (!Number.isFinite(size) || size <= 0) {
    throw new ImageUploadValidationError("請提供圖片大小");
  }
  if (size > MAX_IMAGE_SIZE_BYTES) {
    throw new ImageUploadValidationError("圖片大小不可超過 4MB");
  }

  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const safeName = sanitizeName(input.fileName || "image") || "image";
  const ext = extensionFor(contentType);
  const objectKey = `posts/${yyyy}/${mm}/${Date.now()}-${safeName}.${ext}`;

  return presignPublicObjectPut({
    key: objectKey,
    contentType,
    maxSizeBytes: size,
    expiresInSeconds: 300,
  });
}
