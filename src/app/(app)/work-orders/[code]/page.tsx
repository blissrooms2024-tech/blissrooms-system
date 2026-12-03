import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canUseWorkOrders } from "@/lib/workOrderServer";
import WorkOrderClient from "./WorkOrderClient";

export default async function WorkOrderPage({ params }: PageProps<"/work-orders/[code]">) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUseWorkOrders(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { code } = await params;
  return <WorkOrderClient code={code} me={session.sub} />;
}
