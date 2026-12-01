import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prismaBase } from "@/lib/prisma";
import { withActivity } from "@/lib/activity";
import { restoreJournal, restoreOldApproval } from "@/lib/undo/restore";

/** 活动记录「恢复」— Boss / Admin: put one logged change back the way it was. */
async function handlePOST(_req: NextRequest, { params }: { params: Promise<{ activityId: string }> }) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "BOSS" && user.role !== "ADMIN")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以恢复" }, { status: 403 });
  }
  const { activityId } = await params;
  const log = await prismaBase.activityLog.findUnique({ where: { id: activityId } });
  if (!log) return NextResponse.json({ success: false, message: "找不到这条记录" }, { status: 404 });

  const r = log.undoId ? await restoreJournal(log.undoId, user.name) : await restoreOldApproval(log, user.name);
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });
  return NextResponse.json({ success: true, message: r.message });
}

export const POST = withActivity(handlePOST);
