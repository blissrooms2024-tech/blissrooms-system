import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canSeeDepositsOut } from "@/lib/ownerLedgerServer";
import DepositsOutClient from "./DepositsOutClient";

/** 公司付出去的押金 (docs/RULES.md 第 26 条). */
export default async function DepositsOutPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeDepositsOut(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <DepositsOutClient canEdit={["BOSS", "ADMIN"].includes(session.role)} />;
}
