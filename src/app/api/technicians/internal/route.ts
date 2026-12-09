import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canManageTechnicians } from "@/lib/technicians";
import { normaliseRoles, rolesOf } from "@/lib/roles";

/** 加内部维修工：给一个员工账号加上 Worker 身份 (docs/RULES.md 第 16、25 条). 他之后可以切换到
 * Worker 看自己的报修任务；报修页「在职员工」也会列出他。 */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const parsed = z.object({ userId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请选一个员工" }, { status: 400 });

  const u = await prisma.user.findUnique({ where: { id: parsed.data.userId } });
  if (!u || u.status !== "ACTIVE") return NextResponse.json({ success: false, message: "找不到这个账号（或已停用）" }, { status: 404 });
  const roles = rolesOf(u);
  if (roles.includes("WORKER")) return NextResponse.json({ success: false, message: `${u.name} 已经在内部名单里` }, { status: 409 });
  if (roles.length === 1 && roles[0] === "TENANT") return NextResponse.json({ success: false, message: "租客账号不能当内部维修工" }, { status: 400 });

  const ids = normaliseRoles([...roles, "WORKER"], u.role)!;
  await prisma.user.update({ where: { id: u.id }, data: { role: ids.role, roles: ids.roles } });
  return NextResponse.json({ success: true, message: `✅ ${u.name} 已加进内部维修工（多了 Worker 身份）` });
}

export const POST = withActivity(handlePOST);
