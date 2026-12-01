import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prismaBase } from "@/lib/prisma";
import { withActivity } from "@/lib/activity";
import { mayRestore, restoreJournal } from "@/lib/undo/restore";

/** 「撤回」— the 10-second button after a delete (and anything else journalled): puts the change
 * back. Whoever made it, within a couple of minutes; Boss / Admin any time. */
async function handlePOST(_req: NextRequest, { params }: { params: Promise<{ undoId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { undoId } = await params;
  const j = await prismaBase.undoJournal.findUnique({ where: { id: undoId }, select: { userId: true, createdAt: true } });
  if (!j) return NextResponse.json({ success: false, message: "找不到这个改动的记录" }, { status: 404 });
  if (!mayRestore(user, j)) {
    return NextResponse.json({ success: false, message: "撤回的时间已经过了，请找 Admin 在活动记录里恢复" }, { status: 403 });
  }
  const r = await restoreJournal(undoId, user.name);
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });
  return NextResponse.json({ success: true, message: `✅ 已撤回「${r.summary}」` });
}

export const POST = withActivity(handlePOST);
