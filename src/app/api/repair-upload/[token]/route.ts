import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { uploadDataUrl } from "@/lib/storage";
import { withActivity } from "@/lib/activity";
import { roomRefLabel, unitRefsFor } from "@/lib/roomRefServer";
import { MAX_FILES_PER_SLOT, SLOT_FIELD, uploadLinkOpen, uploadSlotsFor, urlList, type UploadSlot } from "@/lib/repairWages";

/**
 * 师傅上传链接 (docs/RULES.md 第 31 条) — no login: the random code in the link is the key. The
 * page only gets 报修编号、Room code、做什么、楼盘和单位、指派给谁 — never the tenant's name or phone,
 * and the repair person never types an amount (Admin does, in 报销 › 维修工钱).
 */
async function findJob(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const r = await prisma.maintenanceRequest.findUnique({
    where: { uploadToken: token },
    include: { property: { select: { propertyCode: true, name: true, building: { select: { name: true } } } } },
  });
  return r && uploadLinkOpen(r.status) ? r : null;
}

const GONE = { success: false, message: "这个链接已经不能用了 / Pautan ini tidak lagi sah" };

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await findJob(token);
  if (!r) return NextResponse.json(GONE, { status: 404 });
  const unit = r.property ? (await unitRefsFor([r.property.propertyCode])).get(r.property.propertyCode) : null;
  const slots = uploadSlotsFor({ photos: urlList(r.photos), workerType: r.workerType });
  return NextResponse.json({
    success: true,
    job: {
      requestCode: r.requestCode,
      roomRef: await roomRefLabel(r.roomCode),
      area: r.area,
      title: r.title,
      building: r.property?.building?.name ?? null,
      unit: unit ?? null,
      assignedTo: r.assignedTo ?? "",
      slots,
      counts: Object.fromEntries(slots.map((s) => [s, urlList(r[SLOT_FIELD[s]]).length])),
    },
  });
}

const schema = z.object({
  slot: z.enum(["after", "before", "quote", "receipt"]),
  // One compressed photo (or one PDF page) at a time — well under the request size limit.
  dataUrl: z.string().min(1).max(4_000_000),
});

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await findJob(token);
  if (!r) return NextResponse.json(GONE, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "文件太大或格式不对 / Fail terlalu besar" }, { status: 400 });
  const slot = parsed.data.slot as UploadSlot;
  if (!uploadSlotsFor({ photos: urlList(r.photos), workerType: r.workerType }).includes(slot)) {
    return NextResponse.json({ success: false, message: "这里不用上传这个 / Tidak perlu" }, { status: 400 });
  }
  const mime = parsed.data.dataUrl.match(/^data:([^;]+);base64,/)?.[1] ?? "";
  if (!mime.startsWith("image/") && mime !== "application/pdf") {
    return NextResponse.json({ success: false, message: "只能上传照片或 PDF / Gambar atau PDF sahaja" }, { status: 400 });
  }
  const field = SLOT_FIELD[slot];
  const have = urlList(r[field]);
  if (have.length >= MAX_FILES_PER_SLOT) {
    return NextResponse.json({ success: false, message: `最多 ${MAX_FILES_PER_SLOT} 个 / Maksimum ${MAX_FILES_PER_SLOT}` }, { status: 400 });
  }
  let url: string;
  try {
    url = await uploadDataUrl(parsed.data.dataUrl, `${r.roomCode}_REPAIR_${slot}_${r.requestCode}_${Date.now()}.jpg`);
  } catch (e) {
    return NextResponse.json({ success: false, message: "上传失败 / Gagal: " + (e instanceof Error ? e.message : String(e)) }, { status: 500 });
  }
  // Read again and append, so two files sent at once both stay.
  const now = await prisma.maintenanceRequest.findUnique({ where: { id: r.id }, select: { [field]: true } as Record<string, true> });
  const list = urlList((now as Record<string, unknown> | null)?.[field]);
  await prisma.maintenanceRequest.update({ where: { id: r.id }, data: { [field]: [...list, url] } });
  return NextResponse.json({ success: true, message: `✅ ${r.requestCode} 师傅上传了文件`, count: list.length + 1 });
}

export const POST = withActivity(handlePOST);
