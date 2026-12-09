import { z } from "zod";
import { cleanCarPlates, cleanScope } from "@/lib/technicians";

/** One person's details on 维修工名单 (docs/RULES.md 第 25 条). Blank = not known yet. */
const opt = z.string().trim().max(120).optional();
export const personFields = {
  phone: opt,
  icOrPassport: opt,
  bankName: opt,
  bankAccountName: opt,
  bankAccountNumber: opt,
  scope: z.array(z.string()).max(30).optional(),
  carPlates: z.array(z.string().max(40)).max(20).optional(),
  notes: z.string().trim().max(1000).optional(),
};

export const contractorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  contactName: opt,
  active: z.boolean().optional(),
  ...personFields,
});

export const memberSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["SUBCONTRACTOR", "WORKER"]).optional(),
  active: z.boolean().optional(),
  ...personFields,
});

export const internalSchema = z.object({
  phone: opt,
  ic: opt,
  bankName: opt,
  bankAccountName: opt,
  bankAccountNumber: opt,
  scope: z.array(z.string()).max(30).optional(),
  carPlates: z.array(z.string().max(40)).max(20).optional(),
});

/** Only the fields that were sent; "" clears a field. */
export function personData(d: {
  phone?: string;
  icOrPassport?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  scope?: string[];
  carPlates?: string[];
  notes?: string;
}) {
  const out: Record<string, unknown> = {};
  for (const k of ["phone", "icOrPassport", "bankName", "bankAccountName", "bankAccountNumber", "notes"] as const) {
    if (d[k] !== undefined) out[k] = d[k] || null;
  }
  if (d.scope !== undefined) out.scope = cleanScope(d.scope);
  if (d.carPlates !== undefined) out.carPlates = cleanCarPlates(d.carPlates);
  return out;
}
