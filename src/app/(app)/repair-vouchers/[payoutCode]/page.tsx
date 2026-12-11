import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeWages } from "@/lib/repairWages";
import { ROLE_HOME } from "@/lib/roleHome";
import RepairVoucherClient from "./RepairVoucherClient";

/** One 维修工钱付款单 (docs/RULES.md 第 31 条): Boss / Admin / 会计. */
export default async function RepairVoucherPage({ params }: { params: Promise<{ payoutCode: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeWages(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { payoutCode } = await params;
  return <RepairVoucherClient payoutCode={payoutCode} />;
}
