import { NextRequest, NextResponse } from "next/server";
import { syncAllMaintenanceExpenses } from "@/lib/maintenanceExpense";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { newId } from "@/lib/id";
import { uploadDataUrl } from "@/lib/storage";
import { notifyAdminsMaintenanceSubmitted } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { locateMaintenance } from "@/lib/maintenanceServer";
import { MAINTENANCE_AREA_LABELS, type MaintenanceArea } from "@/lib/maintenanceArea";

/** Admin acts; Boss, 采购员 and 装修部 only look (docs/RULES.md 第 13 条). */
const MAINTENANCE_VIEW_ROLES = ["ADMIN", "BOSS", "PURCHASER", "RENOVATION"];

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !MAINTENANCE_VIEW_ROLES.includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限查看" }, { status: 403 });
  }

  // Finished repairs with a cost from before they were booked as expenses (docs/RULES.md 第 21 条).
  if (user.role === "ADMIN" || user.role === "BOSS") {
    await syncAllMaintenanceExpenses().catch((e) => console.error("[maintenance] expense backfill failed", e));
  }

  const requests = await prisma.maintenanceRequest.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      contract: { select: { contractCode: true, room: { select: { property: { select: { propertyCode: true } } } } } },
      property: { select: { propertyCode: true } },
      contractor: { select: { contractorCode: true, phone: true } },
      contractorMember: { select: { memberCode: true, phone: true } },
    },
  });
  // Phone numbers of who's doing it: management only (not 采购员 / 装修部).
  const showPhone = user.role === "ADMIN" || user.role === "BOSS";

  return NextResponse.json({
    success: true,
    requests: serialize(
      // The 师傅上传链接 code itself never goes out here — only whether there is one.
      requests.map(({ contract, property, contractor, contractorMember, uploadToken, ...r }) => ({
        ...r,
        hasUploadLink: !!uploadToken,
        contractorCode: contractor?.contractorCode ?? null,
        contractorMemberCode: contractorMember?.memberCode ?? null,
        assigneePhone: showPhone ? (contractorMember?.phone || contractor?.phone || null) : null,
        contractCode: contract?.contractCode ?? null,
        propertyCode: property?.propertyCode ?? contract?.room.property?.propertyCode ?? null,
      }))
    ),
  });
}

const createSchema = z.object({
  propertyCode: z.string().trim().min(1),
  /** A roomCode, "" = 整个单位, "__COMMON__" = 公共区域. */
  room: z.string().trim().optional().default(""),
  title: z.string().trim().min(1),
  description: z.string().trim().optional().default(""),
  photos: z.array(z.string().min(1)).max(5).optional().default([]),
});

/** Admin opens a repair for any room (vacant too), the whole unit or its common area
 * (docs/RULES.md 第 21 条). Tenants open theirs from their own contract. */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以在这里开报修" }, { status: 403 });
  }
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请选单位、填标题" }, { status: 400 });
  const d = parsed.data;

  const place = await locateMaintenance(d.propertyCode, d.room);
  if ("error" in place) return NextResponse.json({ success: false, message: place.error }, { status: 400 });

  const requestCode = await newId("MR");
  let photoUrls: string[] = [];
  try {
    photoUrls = await Promise.all(
      d.photos.map((dataUrl, i) => uploadDataUrl(dataUrl, `${place.roomCode}_MAINT_${requestCode}_${i}_${Date.now()}.jpg`))
    );
  } catch (e) {
    return NextResponse.json({ success: false, message: "图片上传失败: " + (e instanceof Error ? e.message : String(e)) }, { status: 500 });
  }

  const { contractCode, ...data } = place;
  await prisma.maintenanceRequest.create({
    data: { requestCode, ...data, title: d.title, description: d.description, photos: photoUrls, createdById: user.sub, createdByName: user.name, createdByRole: user.role },
  });

  await notifyAdminsMaintenanceSubmitted(
    { requestCode, contractCode: contractCode ?? "-", roomCode: place.roomCode, title: d.title, status: "SUBMITTED" },
    place.tenantName ?? (place.area ? MAINTENANCE_AREA_LABELS[place.area as MaintenanceArea][0] : "空房"),
    user.name
  );

  return NextResponse.json({ success: true, message: `✅ 报修已开：${requestCode}` });
}

export const POST = withActivity(handlePOST);
