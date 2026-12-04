import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import FinanceOverviewClient from "./FinanceOverviewClient";

export default async function FinancePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["BOSS", "ADMIN", "ACCOUNTANT"].includes(session.role)) redirect("/dashboard");

  return <FinanceOverviewClient />;
}
