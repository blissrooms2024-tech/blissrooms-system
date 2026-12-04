import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { mergePlan, mergeUsers } from "@/lib/mergeUsers";

/**
 * 合并账号 — move everything of this (old) account to another one of the same person
 * (lib/mergeUsers). Boss / Admin only.
 * GET ?into=U-0001 — what would move (nothing changes).  POST { into } — move it.
 */
const isManager = (role?: string) => role === "ADMIN" || role === "BOSS";

export async function GET(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !isManager(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以合并账号" }, { status: 403 });
  const { userId } = await params;
  const into = req.nextUrl.searchParams.get("into") ?? "";
  const res = await mergePlan(userId, into);
  if ("error" in res) return NextResponse.json({ success: false, message: res.error }, { status: 400 });
  return NextResponse.json({ success: true, plan: res.plan });
}

const schema = z.object({ into: z.string().trim().min(1) });

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !isManager(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以合并账号" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请选要合并过去的账号" }, { status: 400 });
  const { userId } = await params;
  const res = await mergeUsers(userId, parsed.data.into);
  if ("error" in res) return NextResponse.json({ success: false, message: res.error }, { status: 400 });
  const p = res.plan;
  return NextResponse.json({
    success: true,
    plan: p,
    message: `✅ ${p.from.name}（${p.from.email}）的资料已经合并到 ${p.into.name}（${p.into.email}）。旧账号还在，没有删除。`,
  });
}

export const POST = withActivity(handlePOST);
