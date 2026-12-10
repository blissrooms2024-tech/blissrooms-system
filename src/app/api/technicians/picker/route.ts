import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { canManageTechnicians } from "@/lib/technicians";

/** For 报修 → 指派 外包: the contractors still in use, and who is under each. Names, phone and
 * 负责什么 only — no IC or bank. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });

  const contractors = await prisma.repairContractor.findMany({
    where: { active: true },
    select: {
      contractorCode: true, name: true, contactName: true, phone: true, scope: true,
      members: { where: { active: true }, select: { memberCode: true, name: true, kind: true, phone: true, scope: true }, orderBy: [{ kind: "asc" }, { name: "asc" }] },
    },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ success: true, contractors });
}
