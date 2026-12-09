import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canSeeOwnerReports } from "@/lib/ownerReportServer";
import OwnerReportClient from "./OwnerReportClient";

/** One owner's monthly report: check, edit, confirm, WhatsApp the PDF (docs/RULES.md 第 26 条). */
export default async function OwnerReportPage({ params }: { params: Promise<{ reportCode: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeOwnerReports(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { reportCode } = await params;
  return <OwnerReportClient reportCode={reportCode} />;
}
