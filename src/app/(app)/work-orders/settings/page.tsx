import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canUseWorkOrders } from "@/lib/workOrderServer";
import WorkOrderSettingsClient from "./WorkOrderSettingsClient";

export default async function WorkOrderSettingsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUseWorkOrders(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <WorkOrderSettingsClient />;
}
