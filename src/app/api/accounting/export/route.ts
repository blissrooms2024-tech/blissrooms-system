import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { accountingRange } from "@/lib/accounting";
import { buildAccountingWorkbook } from "@/lib/accountingExport";

/** GET /api/accounting/export?year=2026 | ?month=2026-11 — 会计导出 Excel (docs/RULES.md 第 20 条).
 *  会计、Boss、Admin. Only reads. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "ACCOUNTANT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const range = accountingRange({ year: sp.get("year"), month: sp.get("month") });
  if ("error" in range) return NextResponse.json({ success: false, message: range.error }, { status: 400 });

  try {
    const buf = await buildAccountingWorkbook(range.from, range.to, range.label);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="BlissRooms_Accounting_${range.label}.xlsx"`,
      },
    });
  } catch (e) {
    console.error("[accounting/export]", e);
    return NextResponse.json({ success: false, message: "导出失败: " + (e instanceof Error ? e.message : String(e)) }, { status: 500 });
  }
}
