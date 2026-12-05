import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import MaintenanceClient from "./MaintenanceClient";

export default async function MaintenancePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["ADMIN", "BOSS", "PURCHASER", "RENOVATION"].includes(session.role)) redirect(ROLE_HOME[session.role] ?? "/login");

  return <MaintenanceClient canAct={session.role === "ADMIN"} />;
}
