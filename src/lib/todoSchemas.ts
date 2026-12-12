import { z } from "zod";

/** Request bodies for the 待办 API. */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期不对");

export const todoSchema = z.object({
  title: z.string().trim().min(1, "请填要做什么").max(200),
  note: z.string().trim().max(2000).nullable().optional(),
  dueDate: isoDay.nullable().optional(),
  /** Whose to-do it is — leave out for your own. Only Boss / Admin give to-dos to others. */
  ownerId: z.string().min(1).nullable().optional(),
  /** 待确认: no owner yet (Boss / Admin only). */
  unassigned: z.boolean().optional(),
});

export const todoPatchSchema = todoSchema.partial().extend({
  status: z.enum(["OPEN", "DONE"]).optional(),
  /** 受理 — the owner of a to-do someone else gave them (docs/RULES.md 第 27 条). */
  accept: z.literal(true).optional(),
});

/** 每月重复的待办 */
export const repeatSchema = z.object({
  title: z.string().trim().min(1, "请填要做什么").max(200),
  note: z.string().trim().max(2000).nullable().optional(),
  /** null = 待确认 */
  ownerId: z.string().min(1).nullable(),
  dayOfMonth: z.number().int().min(1, "每个月几号：1 到 31").max(31, "每个月几号：1 到 31"),
});
export const repeatPatchSchema = repeatSchema.partial().extend({ active: z.boolean().optional() });
