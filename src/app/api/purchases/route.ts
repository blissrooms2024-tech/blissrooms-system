import { after, NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import {
  canApprovePurchases,
  canRecordBought,
  canUsePurchases,
} from "@/lib/purchases";
import {
  dayToDate,
  purchaseFields,
  resolvePurchasePlace,
} from "@/lib/purchaseInput";
import {
  purchaseInclude,
  purchaseView,
  tellApprovers,
  withHistory,
} from "@/lib/purchaseServer";

/** GET /api/purchases — every purchase (docs/RULES.md 第 24 条), the units and open 新单位进度 to pick from. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canUsePurchases(user))
    return NextResponse.json(
      { success: false, message: "没有权限" },
      { status: 403 },
    );
  const [purchases, units, setups] = await Promise.all([
    prisma.purchaseRequest.findMany({
      include: purchaseInclude,
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.property.findMany({
      where: { OR: [{ status: null }, { status: { not: "Inactive" } }] },
      select: { propertyCode: true, name: true },
      orderBy: { propertyCode: "asc" },
    }),
    prisma.unitSetup.findMany({
      where: { status: "IN_PROGRESS" },
      select: {
        setupCode: true,
        property: { select: { propertyCode: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return NextResponse.json({
    success: true,
    purchases: purchases.map(purchaseView),
    units,
    setups: setups.map((s) => ({
      setupCode: s.setupCode,
      propertyCode: s.property.propertyCode,
      propertyName: s.property.name,
    })),
    me: user.sub,
    canApprove: canApprovePurchases(user),
    canBuy: canRecordBought(user),
  });
}

/** POST /api/purchases — ask to buy something; the shareholders get an email. */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUsePurchases(user))
    return NextResponse.json(
      { success: false, message: "没有权限" },
      { status: 403 },
    );
  const parsed = purchaseFields.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      {
        success: false,
        message: parsed.error.issues[0]?.message ?? "资料不完整",
      },
      { status: 400 },
    );
  const d = parsed.data;
  const place = await resolvePurchasePlace(d);
  if (typeof place === "string")
    return NextResponse.json(
      { success: false, message: place },
      { status: 400 },
    );

  const purchaseCode = await newId("PO");
  const created = await prisma.purchaseRequest.create({
    data: {
      purchaseCode,
      requestedById: user.sub,
      requestedByName: user.name,
      ...place,
      title: d.title,
      details: d.details || null,
      category: d.category,
      estAmount: d.estAmount,
      neededBy: dayToDate(d.neededBy),
      history: withHistory(
        { history: [] },
        { by: user.name, action: "submit" },
      ),
    },
    include: purchaseInclude,
  });
  after(() => tellApprovers(created, false, user.name));
  return NextResponse.json({
    success: true,
    message: `已提交采购申请 ${purchaseCode}：${d.title}（RM${d.estAmount.toFixed(2)}），等 Boss 审批`,
    purchaseCode,
  });
}

export const POST = withActivity(handlePOST);
