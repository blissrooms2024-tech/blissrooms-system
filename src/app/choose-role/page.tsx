import { redirect } from "next/navigation";
import { getRealUser } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import ChooseRoleClient from "./ChooseRoleClient";

/** 选身份 — straight after signing in, someone with several identities picks which one to work
 * as (docs/RULES.md 第 16 条). They can switch later from the top bar / 更多. */
export default async function ChooseRolePage() {
  const user = await getRealUser();
  if (!user) redirect("/login");
  const roles = user.roles ?? [user.role];
  if (roles.length < 2) redirect(ROLE_HOME[user.role] ?? "/");
  return <ChooseRoleClient name={user.name} roles={roles} current={user.pickRole ? null : user.role} />;
}
