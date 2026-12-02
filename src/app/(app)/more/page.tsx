import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import MoreClient from "./MoreClient";

/** 更多 — the same page for every role (docs/RULES.md 第 15 条): everything not on the bottom bar,
 * grouped, plus profile, password, language, company account and log out. */
export default async function MorePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (session.role === "WORKER") redirect("/worker");
  // An Agent who also rents a room gets the tenant pages here too (same as the side menu).
  const isAlsoTenant = session.role === "AGENT" ? (await prisma.contract.count({ where: { tenantId: session.sub } })) > 0 : false;

  return (
    <MoreClient user={{ name: session.name, email: session.email, role: session.role, userCode: session.userCode }} isAlsoTenant={isAlsoTenant} viewing={!!session.viewAsBy} />
  );
}
