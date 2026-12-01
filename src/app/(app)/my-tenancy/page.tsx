import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import MyTenancyClient from "./MyTenancyClient";

export default async function MyTenancyPage({ searchParams }: { searchParams: Promise<{ do?: string; c?: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  // Agents can also be the tenant on their own contract, so they get access here too.
  if (session.role !== "TENANT" && session.role !== "AGENT") redirect(ROLE_HOME[session.role] ?? "/dashboard");

  // ?do=ic|info&c=<contract> — sent here by the 入住手续 guide to open that step straight away.
  const sp = await searchParams;
  const step = sp.do === "ic" || sp.do === "info" ? sp.do : null;
  return <MyTenancyClient userCode={session.userCode} guideStep={step} guideContract={sp.c ?? null} />;
}
