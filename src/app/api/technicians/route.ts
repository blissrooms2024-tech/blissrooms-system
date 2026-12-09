import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { canManageTechnicians } from "@/lib/technicians";

/** 维修工名单 (docs/RULES.md 第 25 条): 内部 (accounts with the Worker identity) and 外包
 * (contractors with their subcontractors / workers). Boss / Admin only — IC and bank inside. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以看维修工名单" }, { status: 403 });
  }

  const [internal, contractors, staff, jobs] = await Promise.all([
    prisma.user.findMany({
      where: { roles: { has: "WORKER" } },
      select: {
        id: true, userCode: true, name: true, email: true, phone: true, ic: true, status: true,
        bankName: true, bankAccountName: true, bankAccountNumber: true, repairScope: true, carPlates: true, roles: true, role: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.repairContractor.findMany({
      include: { members: { orderBy: [{ active: "desc" }, { kind: "asc" }, { name: "asc" }] } },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    // Who can be added to 内部: active staff accounts without the Worker identity yet.
    prisma.user.findMany({
      where: { status: "ACTIVE", NOT: { roles: { has: "WORKER" } }, roles: { hasSome: ["BOSS", "ADMIN", "AGENT", "PURCHASER", "RENOVATION", "ACCOUNTANT"] } },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    }),
    // How many repairs each one has had — shown on the card.
    prisma.maintenanceRequest.groupBy({ by: ["contractorId", "contractorMemberId"], _count: { _all: true }, where: { contractorId: { not: null } } }),
  ]);

  const inHouseJobs = await prisma.maintenanceRequest.groupBy({
    by: ["assignedWorkerId"],
    _count: { _all: true },
    where: { workerType: "IN_HOUSE", assignedWorkerId: { in: internal.map((u) => u.id) } },
  });
  const jobsOfWorker = new Map(inHouseJobs.map((j) => [j.assignedWorkerId, j._count._all]));
  const jobsOfContractor = new Map<string, number>();
  const jobsOfMember = new Map<string, number>();
  for (const j of jobs) {
    if (j.contractorId) jobsOfContractor.set(j.contractorId, (jobsOfContractor.get(j.contractorId) ?? 0) + j._count._all);
    if (j.contractorMemberId) jobsOfMember.set(j.contractorMemberId, (jobsOfMember.get(j.contractorMemberId) ?? 0) + j._count._all);
  }

  return NextResponse.json({
    success: true,
    internal: serialize(internal.map(({ ic, ...u }) => ({ ...u, icOrPassport: ic, jobCount: jobsOfWorker.get(u.id) ?? 0 }))),
    contractors: serialize(
      contractors.map((c) => ({
        ...c,
        jobCount: jobsOfContractor.get(c.id) ?? 0,
        members: c.members.map((m) => ({ ...m, jobCount: jobsOfMember.get(m.id) ?? 0 })),
      }))
    ),
    staff,
  });
}
