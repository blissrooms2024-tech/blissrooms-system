import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canManageTechnicians } from "@/lib/technicians";
import TechniciansClient from "./TechniciansClient";

/** 维修工名单 (docs/RULES.md 第 25 条) — Boss / Admin. */
export default async function TechniciansPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canManageTechnicians(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <TechniciansClient />;
}
