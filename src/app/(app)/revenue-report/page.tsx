import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import RevenueReportClient from "./RevenueReportClient";

export default async function RevenueReportPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["BOSS", "ADMIN", "ACCOUNTANT"].includes(session.role)) redirect("/dashboard");

  return <RevenueReportClient />;
}
