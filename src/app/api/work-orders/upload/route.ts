import { NextRequest, NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { canUseWorkOrders } from "@/lib/workOrderServer";
import { withActivity } from "@/lib/activity";

/** Videos are too big to send through the app (Vercel takes 4.5MB a request), so the phone sends
 * them straight to storage: this route only hands it a one-time upload token. Photos and PDFs go
 * the same way. Without Blob storage (local dev) a small file can still come as a data URL. */
const MAX_BYTES = 500 * 1024 * 1024;
const TYPES = ["video/*", "image/*", "application/pdf"];

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const body = await req.json().catch(() => null);

  if (body && typeof body.dataUrl === "string") {
    const mime = body.dataUrl.match(/^data:([^;]+);base64,/)?.[1] ?? "";
    if (!mime.startsWith("image/") && !mime.startsWith("video/") && mime !== "application/pdf") {
      return NextResponse.json({ success: false, message: "只能上传视频、照片或 PDF" }, { status: 400 });
    }
    try {
      const url = await uploadDataUrl(body.dataUrl, `WO_${Date.now()}.bin`);
      return NextResponse.json({ success: true, url });
    } catch (e) {
      return NextResponse.json({ success: false, message: (e as Error).message || "上传失败" }, { status: 500 });
    }
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) return NextResponse.json({ success: false, noBlob: true, message: "还没配置文件存储" }, { status: 501 });
  try {
    const json = await handleUpload({
      body: body as HandleUploadBody,
      request: req,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("work-orders/")) throw new Error("路径不对");
        return { allowedContentTypes: TYPES, maximumSizeInBytes: MAX_BYTES, addRandomSuffix: true };
      },
    });
    return NextResponse.json(json);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "上传失败" }, { status: 400 });
  }
}

export const POST = withActivity(handlePOST);
