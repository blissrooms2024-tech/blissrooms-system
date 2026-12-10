import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import VacancyUpdateClient from "./VacancyUpdateClient";

export default async function VacancyUpdatePage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login");
  if (!["ADMIN", "BOSS"].includes(session.role)) redirect("/dashboard");

  return <VacancyUpdateClient />;
}
