import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canSeeOwnerReports } from "@/lib/ownerReportServer";
import OwnerReportsClient from "./OwnerReportsClient";

/** 屋主报表 (docs/RULES.md 第 26 条): every owner's monthly payout report. */
export default async function OwnerReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeOwnerReports(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { month } = await searchParams;
  return <OwnerReportsClient initialMonth={month ?? ""} />;
}
