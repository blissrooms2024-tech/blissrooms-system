import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { notifyAgentApproved } from "@/lib/mail";
import { withActivity } from "@/lib/activity";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) return null;
  return user;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可看" }, { status: 403 });
  }
  const { userId } = await params;
  const u = await prisma.user.findUnique({ where: { userCode: userId } });
  if (!u) return NextResponse.json({ success: false, message: "找不到用户" }, { status: 404 });

  return NextResponse.json({
    success: true,
    user: {
      userCode: u.userCode,
      name: u.name,
      email: u.email,
      role: u.role,
      phone: u.phone,
      ic: u.ic,
      commRate: u.commRate ? Number(u.commRate) : null,
      bankName: u.bankName,
      bankAccountName: u.bankAccountName,
      bankAccountNumber: u.bankAccountNumber,
      status: u.status,
      alsoAgent: u.alsoAgent,
      alsoBoss: u.alsoBoss,
    },
  });
}

const editSchema = z.object({
  name: z.string().trim().optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  phone: z.string().trim().optional(),
  ic: z.string().trim().optional(),
  role: z.enum(["BOSS", "ADMIN", "AGENT", "TENANT", "WORKER"]).optional(),
  status: z.enum(["ACTIVE", "DISABLED", "PENDING"]).optional(),
  commRate: z.coerce.number().optional(),
  bankName: z.string().trim().optional(),
  bankAccountName: z.string().trim().optional(),
  bankAccountNumber: z.string().trim().optional(),
  newPassword: z.string().trim().min(4).optional().or(z.literal("")),
  /** 「也做 Agent」/「也是 Boss」— only for an Admin (docs/RULES.md 第 16 条). */
  alsoAgent: z.boolean().optional(),
  alsoBoss: z.boolean().optional(),
});

async function handlePATCH(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  }
  const { userId } = await params;
  const u = await prisma.user.findUnique({ where: { userCode: userId } });
  if (!u) return NextResponse.json({ success: false, message: "找不到用户" }, { status: 404 });

  const parsed = editSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  }
  const d = parsed.data;

  if (d.status === "DISABLED" && u.id === admin.sub) {
    return NextResponse.json({ success: false, message: "不能停用自己的账号" }, { status: 400 });
  }

  const data: Record<string, unknown> = {
    name: d.name ?? u.name,
    phone: d.phone ?? u.phone,
    ic: d.ic ?? u.ic,
    role: d.role ?? u.role,
    status: d.status ?? u.status,
  };
  // 「也做 Agent」only means something for an Admin; any other role clears it.
  const finalRole = (data.role as string) ?? u.role;
  data.alsoAgent = finalRole === "ADMIN" ? (d.alsoAgent ?? u.alsoAgent) : false;
  data.alsoBoss = finalRole === "ADMIN" ? (d.alsoBoss ?? u.alsoBoss) : false;
  if (d.commRate !== undefined) data.commRate = d.commRate;
  if (d.bankName !== undefined) data.bankName = d.bankName || null;
  if (d.bankAccountName !== undefined) data.bankAccountName = d.bankAccountName || null;
  if (d.bankAccountNumber !== undefined) data.bankAccountNumber = d.bankAccountNumber || null;
  if (d.newPassword) data.passwordHash = await hashPassword(d.newPassword);

  if (d.email && d.email !== u.email) {
    const dup = await prisma.user.findUnique({ where: { email: d.email } });
    if (dup) return NextResponse.json({ success: false, message: "这个 Email 已经有人用了" }, { status: 409 });
    data.email = d.email;
  }

  const updated = await prisma.user.update({ where: { userCode: userId }, data });

  if (u.status === "PENDING" && updated.status === "ACTIVE") {
    await notifyAgentApproved({ userCode: updated.userCode, name: updated.name, email: updated.email }, admin.name);
  }

  return NextResponse.json({ success: true, message: `✅ 用户已更新: ${updated.name}` });
}

async function handleDELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以删除" }, { status: 403 });
  }
  const { userId } = await params;
  const u = await prisma.user.findUnique({ where: { userCode: userId } });
  if (!u) return NextResponse.json({ success: false, message: "找不到用户" }, { status: 404 });

  if (u.id === admin.sub) {
    return NextResponse.json({ success: false, message: "不能删除自己的账号" }, { status: 400 });
  }

  const [contractCount, roomCount, moveFormCount, commissionCount, maintenanceCount, meetingCount] = await Promise.all([
    prisma.contract.count({ where: { OR: [{ tenantId: u.id }, { agentId: u.id }] } }),
    prisma.room.count({ where: { currentTenantId: u.id } }),
    prisma.moveInOutForm.count({ where: { tenantId: u.id } }),
    prisma.commission.count({ where: { agentId: u.id } }),
    prisma.maintenanceRequest.count({ where: { OR: [{ tenantId: u.id }, { assignedWorkerId: u.id }] } }),
    // Meeting records keep who was there and who wrote what.
    prisma.meetingAttendee.count({ where: { userId: u.id } }),
  ]);
  if (contractCount + roomCount + moveFormCount + commissionCount + maintenanceCount + meetingCount > 0) {
    return NextResponse.json(
      { success: false, message: "这个用户有关联的合同/房间/记录，不能删除，请改用「停用」" },
      { status: 409 }
    );
  }

  await prisma.user.delete({ where: { userCode: userId } });

  return NextResponse.json({ success: true, message: `✅ 用户已删除: ${u.name}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
