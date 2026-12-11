import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canSeeOwners } from "@/lib/ownerLedgerServer";
import OwnersClient from "./OwnersClient";

/** 屋主清单 (docs/RULES.md 第 30 条). */
export default async function OwnersPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeOwners(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  return <OwnersClient />;
}
