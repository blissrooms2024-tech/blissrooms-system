import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseClaims } from "@/lib/claims";
import { ROLE_HOME } from "@/lib/roleHome";
import ClaimsClient from "./ClaimsClient";

export default async function ClaimsPage({ searchParams }: PageProps<"/claims">) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUseClaims(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { new: openNew, tab, job, pay } = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" && /^[A-Z]+-\d+$/.test(v) ? v : undefined);

  return <ClaimsClient role={session.role} openNew={openNew === "1"} wagesTab={tab === "wages"} openJob={one(job)} payJob={one(pay)} />;
}
