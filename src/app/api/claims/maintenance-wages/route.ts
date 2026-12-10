import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeAllClaims } from "@/lib/claims";
import { maintenanceExpensePlan } from "@/lib/maintenanceExpense";

/** GET /api/claims/maintenance-wages — 报销页「维修工钱」: every repair whose wage counts as an
 * expense (docs/RULES.md 第 21 条), 待出钱 first. Boss / Admin / 会计 see it; only Admin can pay
 * it out (PATCH /api/maintenance/[id] markCostPaid). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canSeeAllClaims(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });

  const rows = await prisma.maintenanceRequest.findMany({
    where: { cost: { gt: 0 }, OR: [{ status: "COMPLETED" }, { costPaidAt: { not: null } }] },
    orderBy: [{ resolvedAt: "desc" }],
    select: {
      requestCode: true,
      title: true,
      status: true,
      area: true,
      roomCode: true,
      cost: true,
      costPaidAt: true,
      resolvedAt: true,
      updatedAt: true,
      propertyId: true,
      assignedTo: true,
      workerType: true,
      property: { select: { propertyCode: true } },
      room: { select: { roomCode: true } },
    },
  });

  const wages = rows.map((r) => {
    const plan = maintenanceExpensePlan({ ...r, cost: r.cost === null ? null : Number(r.cost) });
    return {
      requestCode: r.requestCode,
      title: r.title,
      roomCode: r.room?.roomCode ?? null,
      propertyCode: r.property?.propertyCode ?? null,
      worker: r.assignedTo ?? "",
      workerType: r.workerType,
      cost: Number(r.cost),
      completedAt: r.resolvedAt,
      paidAt: r.costPaidAt,
      // P&L month the wage is booked in (null = not booked, e.g. no unit).
      month: plan.book ? plan.month : null,
    };
  });
  wages.sort((a, b) => Number(!!a.paidAt) - Number(!!b.paidAt));
  return NextResponse.json({ success: true, wages, canPay: user.role === "ADMIN" });
}
