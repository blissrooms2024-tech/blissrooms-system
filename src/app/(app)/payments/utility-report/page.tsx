import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import UtilityReportClient from "./UtilityReportClient";

export default async function UtilityReportPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["BOSS", "ADMIN", "ACCOUNTANT"].includes(session.role)) redirect("/dashboard");

  return <UtilityReportClient />;
}
