import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canPayWages, uploadLinkOpen } from "@/lib/repairWages";
import { newUploadToken } from "@/lib/repairWagesServer";
import { roomRefLabel } from "@/lib/roomRefServer";
import { waNumber } from "@/lib/technicians";

/** POST — 「WhatsApp 上传链接给师傅」 (docs/RULES.md 第 31 条): the job's link (made the first time,
 *  the same one after that) plus the WhatsApp text and the number of who it's assigned to. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canPayWages(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { requestId } = await params;
  const r = await prisma.maintenanceRequest.findUnique({
    where: { requestCode: requestId },
    include: { contractor: { select: { phone: true } }, contractorMember: { select: { phone: true } } },
  });
  if (!r) return NextResponse.json({ success: false, message: "找不到这个报修单" }, { status: 404 });
  if (!uploadLinkOpen(r.status)) return NextResponse.json({ success: false, message: "报修已经结束，不能再上传" }, { status: 409 });
  if (r.workerType !== "OUTSOURCED" || !r.assignedTo) {
    return NextResponse.json({ success: false, message: "先把报修指派给外包的人" }, { status: 400 });
  }

  const fresh = !r.uploadToken;
  const token = r.uploadToken ?? newUploadToken();
  if (fresh) await prisma.maintenanceRequest.update({ where: { requestCode: requestId }, data: { uploadToken: token } });

  // The site Admin is on (production or a preview), so the link opens the same system.
  const url = `${req.nextUrl.origin}/repair-upload/${token}`;
  const where = await roomRefLabel(r.roomCode);
  const text =
    `${r.requestCode} · ${where}\n${r.title}\n\n` +
    `Sila muat naik gambar selepas kerja (dan sebut harga / resit) di sini:\n` +
    `请在这里上传修好后的照片（和报价单 / 收据）：\n${url}`;
  const phone = waNumber(r.contractorMember?.phone || r.contractor?.phone || null);
  return NextResponse.json({
    success: true,
    message: fresh ? `✅ ${r.requestCode} 上传链接已开` : `✅ ${r.requestCode} 上传链接`,
    url,
    whatsapp: `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`,
    hasPhone: !!phone,
  });
}

/** DELETE — 作废: the link stops working; sending it again makes a new one. */
async function handleDELETE(_req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canPayWages(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { requestId } = await params;
  const r = await prisma.maintenanceRequest.findUnique({ where: { requestCode: requestId }, select: { uploadToken: true } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这个报修单" }, { status: 404 });
  if (!r.uploadToken) return NextResponse.json({ success: true, message: `${requestId} 没有上传链接` });
  await prisma.maintenanceRequest.update({ where: { requestCode: requestId }, data: { uploadToken: null } });
  return NextResponse.json({ success: true, message: `✅ ${requestId} 上传链接已作废` });
}

export const POST = withActivity(handlePOST);
export const DELETE = withActivity(handleDELETE);
