import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import CommissionReceiptClient from "./CommissionReceiptClient";

/** One 佣金 Receipt (docs/RULES.md 第 6 条): Boss / Admin / 会计 any, an Agent only their own. */
export default async function CommissionReceiptPage({ params }: { params: Promise<{ payoutCode: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  const { payoutCode } = await params;
  return <CommissionReceiptClient payoutCode={payoutCode} back={session.role === "AGENT" ? "/agent-commission" : "/agent-commissions"} />;
}
