import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { canUsePurchases } from "@/lib/purchases";
import PurchasesClient from "./PurchasesClient";

/** 采购 (docs/RULES.md 第 24 条). ?new=1 opens the request form; &setup=NS-0001 fills in that 新单位进度. */
export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; setup?: string }>;
}) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!canUsePurchases(session)) redirect(ROLE_HOME[session.role] ?? "/login");
  const { new: openNew, setup } = await searchParams;
  return (
    <PurchasesClient
      me={session.sub}
      role={session.role}
      openNew={openNew === "1"}
      setupCode={setup ?? ""}
    />
  );
}
