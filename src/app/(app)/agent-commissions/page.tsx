import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import AgentCommissionsClient from "./AgentCommissionsClient";
import { canPayCommissions } from "@/lib/commissionPayout";

export default async function AgentCommissionsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["ADMIN", "BOSS", "ACCOUNTANT"].includes(session.role)) redirect("/dashboard");

  return <AgentCommissionsClient canAct={canPayCommissions(session)} />;
}
