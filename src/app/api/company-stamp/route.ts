import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { withActivity } from "@/lib/activity";

/**
 * 公司盖章 — printed as the Negotiator's signature on every contract the company signs itself
 * (all renewals, and contracts Admin opens without an agent). Boss / Admin upload it from the
 * agreement page. It's kept in the private file store with its address in AppSetting — never
 * in the code, which is public — so only logged-in users can load it.
 */
const KEY = "company_stamp";
const MAX_BYTES = 3 * 1024 * 1024;
const canEdit = (role: string) => role === "BOSS" || role === "ADMIN";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  return NextResponse.json({ success: true, url: row?.value || null, canEdit: canEdit(user.role) });
}

const schema = z.object({ dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp);base64,/, "请上传 PNG 或 JPG 图片") });

async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canEdit(user.role)) {
    return NextResponse.json({ success: false, message: "只有老板或 Admin 可以换公司盖章" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "请上传图片" }, { status: 400 });
  }
  const { dataUrl } = parsed.data;
  // base64 is 4 characters for every 3 bytes.
  if ((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75 > MAX_BYTES) {
    return NextResponse.json({ success: false, message: "图片太大了，请用 3MB 以下的" }, { status: 400 });
  }
  let url: string;
  try {
    url = await uploadDataUrl(dataUrl, "company-stamp.png");
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : "上传失败" }, { status: 500 });
  }
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: url, updatedBy: user.name },
    update: { value: url, updatedBy: user.name },
  });
  return NextResponse.json({ success: true, url, message: "✅ 公司盖章已更新" });
}

export const PUT = withActivity(handlePUT);
