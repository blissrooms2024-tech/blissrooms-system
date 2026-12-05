/** 采购 form input (docs/RULES.md 第 24 条) — shared by asking (POST /api/purchases) and editing. */
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { PURCHASE_CATEGORIES } from "@/lib/purchases";

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const purchaseFields = z.object({
  title: z.string().trim().min(1, "请写要买什么").max(120),
  details: z.string().trim().max(1000).default(""),
  category: z.enum(PURCHASE_CATEGORIES),
  estAmount: z.coerce.number().positive("请填预算").max(1_000_000),
  /** "" = company (not one unit). */
  propertyCode: z.string().trim().default(""),
  /** "" = not for a 新单位进度. */
  setupCode: z.string().trim().default(""),
  neededBy: day.or(z.literal("")).default(""),
});

/** Unit / 新单位进度 codes → ids. A 新单位进度 sets the unit too. */
export async function resolvePurchasePlace(d: {
  propertyCode: string;
  setupCode: string;
}): Promise<{ propertyId: string | null; setupId: string | null } | string> {
  if (d.setupCode) {
    const setup = await prisma.unitSetup.findUnique({
      where: { setupCode: d.setupCode },
      select: { id: true, propertyId: true },
    });
    if (!setup) return "找不到这个新单位进度";
    return { propertyId: setup.propertyId, setupId: setup.id };
  }
  if (!d.propertyCode) return { propertyId: null, setupId: null };
  const property = await prisma.property.findUnique({
    where: { propertyCode: d.propertyCode },
    select: { id: true },
  });
  if (!property) return "找不到这个单位";
  return { propertyId: property.id, setupId: null };
}

export const dayToDate = (d: string) =>
  d ? new Date(`${d}T00:00:00.000Z`) : null;
