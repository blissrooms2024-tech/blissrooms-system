import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canManageTechnicians, cleanCarPlates, cleanScope } from "@/lib/technicians";
import { internalSchema } from "@/lib/technicianInput";
import { normaliseRoles, rolesOf } from "@/lib/roles";

type Ctx = { params: Promise<{ userId: string }> };

/** 改内部维修工的电话、IC、银行、负责什么（存在他的账号上，跟「用户」页同一份）. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { userId } = await params;
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || !rolesOf(u).includes("WORKER")) return NextResponse.json({ success: false, message: "这个人不在内部名单里" }, { status: 404 });

  const parsed = internalSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const data: Record<string, unknown> = {};
  if (d.phone !== undefined) data.phone = d.phone || null;
  if (d.ic !== undefined) data.ic = d.ic || null;
  if (d.bankName !== undefined) data.bankName = d.bankName || null;
  if (d.bankAccountName !== undefined) data.bankAccountName = d.bankAccountName || null;
  if (d.bankAccountNumber !== undefined) data.bankAccountNumber = d.bankAccountNumber || null;
  if (d.scope !== undefined) data.repairScope = cleanScope(d.scope);
  if (d.carPlates !== undefined) data.carPlates = cleanCarPlates(d.carPlates);

  await prisma.user.update({ where: { id: u.id }, data });
  return NextResponse.json({ success: true, message: `✅ ${u.name} 资料已更新` });
}

/** 移出内部名单 = 拿掉 Worker 身份（账号、以前的报修和薪水都留着）。只有 Worker 一个身份的账号
 * 不能在这里移，要去「用户」停用。 */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { userId } = await params;
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || !rolesOf(u).includes("WORKER")) return NextResponse.json({ success: false, message: "这个人不在内部名单里" }, { status: 404 });
  const left = rolesOf(u).filter((r) => r !== "WORKER");
  const ids = normaliseRoles(left, u.role);
  if (!ids) return NextResponse.json({ success: false, message: `${u.name} 只有 Worker 身份，请到「用户」停用这个账号` }, { status: 400 });
  await prisma.user.update({ where: { id: u.id }, data: { role: ids.role, roles: ids.roles } });
  return NextResponse.json({ success: true, message: `✅ ${u.name} 已移出内部维修工（拿掉 Worker 身份）` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
