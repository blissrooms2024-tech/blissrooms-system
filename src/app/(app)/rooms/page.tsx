import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getQuoteOptions } from "@/lib/quoteOptions";
import { todayMY } from "@/lib/tenure";
import QuickQuote from "../dashboard/QuickQuote";
import RoomsClient from "./RoomsClient";

export default async function RoomsPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");

  // An Agent's 空房 page has the same 快速报价 as the Boss/Admin home page, for the rooms they can see.
  const agentQuote = session.role === "AGENT" ? await getQuoteOptions({ forAgent: true }) : null;

  return (
    <>
      <RoomsClient role={session.role} canQuote={!!agentQuote} />
      {agentQuote && <QuickQuote options={agentQuote} today={todayMY()} forAgent />}
    </>
  );
}
