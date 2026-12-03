import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canUseWorkOrders } from "@/lib/workOrderServer";
import ContractorsClient from "./ContractorsClient";

export default async function ContractorsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUseWorkOrders(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <ContractorsClient />;
}
