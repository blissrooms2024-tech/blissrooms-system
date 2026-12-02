import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { canSubmitClaims, isOwnClaim, MAX_CLAIMS_PER_BATCH } from "@/lib/claims";
import { tellApprovers } from "@/lib/claimServer";

const schema = z.object({ claimCodes: z.array(z.string().min(1)).min(1).max(MAX_CLAIMS_PER_BATCH) });

/**
 * POST /api/claims/notify — after 一次提交多笔, the form calls this once with the claims that went
 * through, so the approvers get one email for the lot instead of one per claim. Sends email only
 * (changes no data), so it isn't in the activity log.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canSubmitClaims(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });

  const mine = await prisma.expenseClaim.findMany({
    where: { claimCode: { in: parsed.data.claimCodes } },
    select: { claimCode: true, submittedById: true, createdById: true },
  });
  const codes = mine.filter((c) => isOwnClaim(user, c)).map((c) => c.claimCode);
  if (codes.length) after(() => tellApprovers(codes, false, user.name));
  return NextResponse.json({ success: true });
}
