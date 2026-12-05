/**
 * 新单位进度 — the database side of docs/RULES.md 第 23 条 (the rules are in lib/unitSetup).
 */
import { prisma } from "@/lib/prisma";
import { normaliseSteps, setupProgress, type SetupStep } from "@/lib/unitSetup";
import type { Prisma, UnitSetup } from "@/generated/prisma/client";

/** Tenancies that make a unit "not new" — anything not ended yet. */
export const LIVE_CONTRACT_STATUSES = [
  "DRAFT",
  "PENDING_APPROVE",
  "PENDING_SIGN",
  "ACTIVE",
  "EXPIRING",
] as const;

export const setupInclude = {
  property: {
    select: { propertyCode: true, name: true, address: true, status: true },
  },
} as const;

type WithProperty = UnitSetup & {
  property: {
    propertyCode: string;
    name: string;
    address: string | null;
    status: string | null;
  };
};

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function setupView(s: WithProperty) {
  const steps = normaliseSteps(s.steps);
  return {
    setupCode: s.setupCode,
    propertyCode: s.property.propertyCode,
    propertyName: s.property.name,
    address: s.property.address,
    status: s.status,
    targetDate: day(s.targetDate),
    ownerId: s.ownerId,
    ownerName: s.ownerName,
    notes: s.notes,
    steps,
    progress: setupProgress(steps),
    createdByName: s.createdByName,
    createdAt: s.createdAt.toISOString(),
    doneAt: s.doneAt?.toISOString() ?? null,
  };
}
export type SetupView = ReturnType<typeof setupView>;

export const stepsJson = (steps: SetupStep[]) =>
  steps as unknown as Prisma.InputJsonValue;

/** People who can be a sheet's 负责人: active accounts with the 装修部, Boss or Admin identity. */
export function setupPeople() {
  return prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: { hasSome: ["RENOVATION", "BOSS", "ADMIN"] },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
