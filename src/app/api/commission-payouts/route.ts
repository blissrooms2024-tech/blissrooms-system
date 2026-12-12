import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { serialize } from "@/lib/serialize";
import { isOwnUploadUrl } from "@/lib/claims";
import { myDay, todayMY } from "@/lib/tenure";
import { fmtMoney } from "@/lib/format";
import { canPayCommissions, canSeeAllReceipts } from "@/lib/commissionPayout";
import { payCommissions } from "@/lib/commissionPayoutServer";
import { notifyAgentCommissionPaid } from "@/lib/mail";

/**
 * 佣金 Receipt (docs/RULES.md 第 6 条).
 * GET: the Receipts — Boss / Admin / 会计 see all (?agentId=, ?month=YYYY-MM), an Agent only their own.
 * POST: 按人发放 — Boss / Admin pay one Agent's chosen 待发 commissions in one transfer = one Receipt.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const all = canSeeAllReceipts(user);
  if (!all && user.role !== "AGENT") return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });

  const sp = req.nextUrl.searchParams;
  const agentId = all ? sp.get("agentId") || undefined : user.sub;
  const month = sp.get("month");
  const range = month && /^\d{4}-\d{2}$/.test(month) ? monthRange(month) : undefined;

  const payouts = await prisma.commissionPayout.findMany({
    where: { ...(agentId ? { agentId } : {}), ...(range ? { paidAt: range } : {}) },
    orderBy: [{ paidAt: "desc" }, { payoutCode: "desc" }],
  });
  const counts = await prisma.contract.groupBy({
    by: ["commPayoutCode"],
    where: { commPayoutCode: { in: payouts.map((p) => p.payoutCode) } },
    _count: { _all: true },
  });
  const countOf = new Map(counts.map((c) => [c.commPayoutCode, c._count._all]));
  return NextResponse.json({
    success: true,
    receipts: serialize(
      payouts.map((p) => ({
        payoutCode: p.payoutCode,
        paidAt: myDay(p.paidAt),
        agentId: p.agentId,
        agentName: p.agentName,
        count: countOf.get(p.payoutCode) ?? 0,
        total: Number(p.total),
      }))
    ),
  });
}

/** "2026-12" → paidAt within December 2026 (stored at UTC midnight of the Malaysian day). */
function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z.object({
  agentId: z.string().min(1),
  contractCodes: z.array(z.string().min(1)).min(1).max(100),
  paidAt: day,
  method: z.string().trim().max(20).optional().default(""),
  paidFrom: z.string().trim().max(80).optional().default(""),
  slip: z.string().optional().default(""),
  /** The Receipt number the pay page showed (it goes in the bank transfer reference). */
  voucher: z.string().trim().max(20).optional(),
});

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canPayCommissions(user)) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以发放佣金" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const missing = parsed.error.issues[0]?.path[0];
    return NextResponse.json(
      { success: false, message: missing === "paidAt" ? "请填付款日期" : missing === "contractCodes" ? "请至少选一笔佣金" : "资料格式不对" },
      { status: 400 }
    );
  }
  const d = parsed.data;
  if (d.paidAt > todayMY()) return NextResponse.json({ success: false, message: "付款日期不能是还没到的日子" }, { status: 400 });
  if (d.slip && !isOwnUploadUrl(d.slip)) return NextResponse.json({ success: false, message: "转账截图无效，请重新上传" }, { status: 400 });

  const r = await payCommissions(d, { sub: user.sub, name: user.name });
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });

  if (r.agentEmail) {
    const to = { name: r.agentName, email: r.agentEmail };
    after(() => notifyAgentCommissionPaid(to, { payoutCode: r.payoutCode, paidAt: d.paidAt, total: r.total, count: r.count }, user.name));
  }
  const warn = r.noUnit.length ? ` | ⚠️ ${r.noUnit.join("、")} 的房间没有关联楼盘，没有记支出` : "";
  return NextResponse.json({
    success: true,
    payoutCode: r.payoutCode,
    message: `✅ 已发放 ${r.agentName} ${r.count} 笔佣金 ${fmtMoney(r.total)}，Receipt ${r.payoutCode}${r.agentEmail ? "（已 email Agent）" : ""}${warn}`,
  });
}

export const POST = withActivity(handlePOST);
