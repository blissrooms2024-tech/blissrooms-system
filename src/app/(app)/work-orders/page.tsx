import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canUseWorkOrders } from "@/lib/workOrderServer";
import WorkOrdersClient from "./WorkOrdersClient";

export default async function WorkOrdersPage({ searchParams }: PageProps<"/work-orders">) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUseWorkOrders(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  // 开维修工单 from a tenant's 报修: the room and problem come along.
  const prefill = one("new") === "1" ? { propertyCode: one("unit"), roomCode: one("room"), problem: one("problem"), requestCode: one("request") } : null;
  return <WorkOrdersClient me={session.sub} prefill={prefill} />;
}
