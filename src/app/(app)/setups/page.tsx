import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canManageSetups, canSeeSetups } from "@/lib/unitSetup";
import { canUsePurchases } from "@/lib/purchases";
import SetupsClient from "./SetupsClient";

/** 新单位进度 (docs/RULES.md 第 23 条). ?open=NS-0001 opens that sheet. */
export default async function SetupsPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canSeeSetups(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { open } = await searchParams;
  return (
    <SetupsClient
      canManage={canManageSetups(session)}
      canPurchase={canUsePurchases(session)}
      initialOpen={open ?? ""}
    />
  );
}
