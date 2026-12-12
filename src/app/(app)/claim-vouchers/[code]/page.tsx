import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import ClaimVoucherClient from "./ClaimVoucherClient";

/** One 报销付款单 (docs/RULES.md 第 17 条). The API decides who may see it. */
export default async function ClaimVoucherPage({ params }: { params: Promise<{ code: string }> }) {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  const { code } = await params;
  return <ClaimVoucherClient code={code} />;
}
