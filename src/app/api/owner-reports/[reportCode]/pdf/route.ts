import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeOwnerReports } from "@/lib/ownerReportServer";
import { buildOwnerReportPdf, pdfSafe } from "@/lib/ownerReportPdf";
import { monthTitle, type OwnerReportData } from "@/lib/ownerReport";
import { fmtDate } from "@/lib/format";
import { todayMY, myDay } from "@/lib/tenure";

type Ctx = { params: Promise<{ reportCode: string }> };

/** GET /api/owner-reports/OR-0001/pdf — the PDF that goes to the owner on WhatsApp. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canSeeOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { reportCode } = await params;
  const r = await prisma.ownerReport.findUnique({ where: { reportCode } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这份屋主报表" }, { status: 404 });
  const bytes = await buildOwnerReportPdf({
    reportCode: r.reportCode,
    ownerName: r.ownerName,
    ownerBank: r.ownerBank,
    month: r.month,
    issuedOn: fmtDate(myDay(r.confirmedAt) ?? todayMY()),
    transferDate: r.transferDate ? fmtDate(myDay(r.transferDate)) : null,
    transferRef: r.transferRef,
    data: r.data as unknown as OwnerReportData,
  });
  const name = ownerPdfName(r.ownerName, r.month);
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** "Owner Payout Statement September 2026 - Mr Lim.pdf" — letters, digits, spaces, . _ - only. */
function ownerPdfName(owner: string, month: string) {
  const clean = pdfSafe(owner).replace(/[^A-Za-z0-9 ._-]/g, "").trim() || "Owner";
  return `Owner Payout Statement ${monthTitle(month)} - ${clean}.pdf`;
}
