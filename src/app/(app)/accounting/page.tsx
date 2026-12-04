import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import AccountingClient from "./AccountingClient";

/** 会计导出 — docs/RULES.md 第 20 条. 会计、Boss、Admin. */
export default async function AccountingPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["BOSS", "ADMIN", "ACCOUNTANT"].includes(session.role)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <AccountingClient />;
}
