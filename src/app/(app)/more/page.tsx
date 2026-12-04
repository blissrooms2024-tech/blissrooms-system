import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import MoreClient from "./MoreClient";

/** 更多 — the same page for every role (docs/RULES.md 第 15 条): everything not on the bottom bar,
 * grouped, plus profile, password, language, company account and log out. */
export default async function MorePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (session.role === "WORKER") redirect("/worker");

  return (
    <MoreClient user={{ name: session.name, email: session.email, role: session.role, userCode: session.userCode }} canSwitchRole={(session.roles?.length ?? 1) > 1 && !session.viewAsBy} viewing={!!session.viewAsBy} />
  );
}
