import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin, unauthorizedResponse } from "@/lib/admin-auth";
import {
    ImageUploadValidationError,
    signAdminImageUpload,
} from "@/lib/image-upload-signing";

/**
 * Issue a short-lived presigned PUT URL so the browser can upload an
 * admin image directly to R2. Server enforces admin auth, size, and
 * content-type; image bytes never traverse this function.
 */
export async function POST(request: NextRequest) {
    const admin = await verifyAdmin();
    if (!admin) return unauthorizedResponse();

    try {
        const body = (await request.json()) as {
            fileName?: string;
            contentType?: string;
            size?: number;
        };

        const presigned = await signAdminImageUpload(body);
        return NextResponse.json(presigned);
    } catch (error) {
        if (error instanceof ImageUploadValidationError) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }
        return NextResponse.json(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : "簽發上傳網址失敗",
            },
            { status: 500 },
        );
    }
}
