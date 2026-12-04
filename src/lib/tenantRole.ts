import { prisma } from "@/lib/prisma";
import { rolesOf } from "@/lib/roles";

/**
 * 租客身份跟合同走 (docs/RULES.md 第 16 条): whoever becomes the tenant on a contract gets the 租客
 * identity on their account, if they don't have it yet — e.g. an Agent renting a room themselves
 * then picks 租客 to see their tenancy and bills.
 */
export async function ensureTenantRole(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, roles: true } });
  if (!u) return;
  const roles = rolesOf(u);
  if (roles.includes("TENANT") && u.roles.length) return;
  await prisma.user.update({
    where: { id: userId },
    data: { roles: roles.includes("TENANT") ? roles : [...roles, "TENANT"] },
  });
}
