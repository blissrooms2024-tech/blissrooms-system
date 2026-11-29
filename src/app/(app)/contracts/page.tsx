import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import ManageContracts from "./ManageContracts";

export default async function ContractsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["BOSS", "ADMIN", "AGENT"].includes(session.role)) redirect("/my-tenancy");

  // Everyone gets the phone-friendly card list (Agents see only their own contracts — the API
  // filters by agent; the Admin-only tools stay hidden for them).
  return <ManageContracts role={session.role} />;
}
