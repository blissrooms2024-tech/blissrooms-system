import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  clearViewAsCookie,
  createViewAsToken,
  getCurrentUser,
  getRealUser,
  setViewAsCookie,
  VIEW_AS_ROLES,
} from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { withActivity } from "@/lib/activity";
import type { Role } from "@/generated/prisma/enums";
import { rolesOf } from "@/lib/roles";

/**
 * 切换视角 — Boss / Admin see the system exactly as an Agent, tenant or worker does, to check
 * what a change looks like for them without logging in as them. Look-only: proxy.ts refuses
 * every change while it's on. Always checks the real signed-in user, so switching to someone
 * else (or leaving) works from inside the view too.
 *
 * GET ?role=TENANT|AGENT|WORKER — who can be picked (active users; tenants with their rooms)
 * POST { userCode } — start viewing as them;  DELETE — back to your own view.
 */
const isStaff = (role: string | undefined) => role === "BOSS" || role === "ADMIN";

export async function GET(req: NextRequest) {
  const real = await getRealUser();
  if (!real || !isStaff(real.role)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });

  const role = req.nextUrl.searchParams.get("role") as Role | null;
  if (!role || !VIEW_AS_ROLES.includes(role)) return NextResponse.json({ success: false, message: "身份不对" }, { status: 400 });

  const users = await prisma.user.findMany({
    where: { roles: { has: role }, status: "ACTIVE" },
    orderBy: { name: "asc" },
    take: 500,
    select: {
      userCode: true,
      name: true,
      phone: true,
      contractsAsTenant: {
        where: { status: { in: ["ACTIVE", "EXPIRING", "PENDING_SIGN", "PENDING_APPROVE"] } },
        select: { room: { select: { roomCode: true } } },
      },
    },
  });
  const current = await getCurrentUser();
  return NextResponse.json({
    success: true,
    viewing: current?.viewAsBy ? current.userCode : null,
    users: users.map((u) => ({
      userCode: u.userCode,
      name: u.name,
      phone: u.phone,
      rooms: [...new Set(u.contractsAsTenant.map((c) => c.room.roomCode))],
    })),
  });
}

const schema = z.object({ userCode: z.string().trim().min(1), role: z.enum(["AGENT", "TENANT", "WORKER"]).optional() });

async function handlePOST(req: NextRequest) {
  const real = await getRealUser();
  if (!real || !isStaff(real.role)) return NextResponse.json({ success: false, message: "只有老板或 Admin 可以切换视角" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请选一个人" }, { status: 400 });

  const target = await prisma.user.findUnique({
    where: { userCode: parsed.data.userCode },
    select: { id: true, name: true, role: true, roles: true, status: true },
  });
  if (!target || target.status !== "ACTIVE") return NextResponse.json({ success: false, message: "找不到这个用户，或已停用" }, { status: 404 });
  // Someone with several identities is seen as the one picked (or their first Agent / 租客 / Worker one).
  const theirs = rolesOf(target).filter((r): r is Role => VIEW_AS_ROLES.includes(r as Role));
  const asRole = parsed.data.role && theirs.includes(parsed.data.role) ? parsed.data.role : theirs[0];
  if (!asRole) {
    return NextResponse.json({ success: false, message: "只能切换成 Agent、租客或员工的视角" }, { status: 400 });
  }

  await setViewAsCookie(await createViewAsToken(real.sub, target.id, asRole));
  return NextResponse.json({ success: true, home: ROLE_HOME[asRole] ?? "/", message: `👁 现在用 ${target.name} 的视角看` });
}

async function handleDELETE() {
  const real = await getRealUser();
  await clearViewAsCookie();
  return NextResponse.json({ success: true, home: real ? (ROLE_HOME[real.role] ?? "/") : "/login" });
}

export const POST = withActivity(handlePOST);
export const DELETE = withActivity(handleDELETE);
