import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { AGENT_VISIBLE_ROOM, AGENT_VISIBLE_UNIT } from "@/lib/unitStatus";
import { codeKey, roomRef, unitRef } from "@/lib/roomRef";

/** GET /api/search?q= — the home page's one search box: units, rooms, and contracts (by contract
 * number, tenant name or phone, or the Room code / unit code like PXC-2503-05 / PXC-2503), best
 * matches first. Boss / Admin see everything; an Agent sees
 * every unit and room but only their own contracts.
 *
 * The tables are small (hundreds of rows), so this matches in memory: that lets a phone number be
 * found however it was typed ("012-345 6789", "0123456789", "+60 12…"). */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const raw = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const q = raw.toLowerCase();
  const digits = raw.replace(/\D/g, "");
  if (q.length < 2) return NextResponse.json({ success: true, q: raw, units: [], rooms: [], contracts: [] });

  const [units, rooms, contracts] = await Promise.all([
    prisma.property.findMany({
      where: user.role === "AGENT" ? AGENT_VISIBLE_UNIT : undefined,
      select: { propertyCode: true, name: true, building: { select: { name: true, code: true } }, info: { select: { unitNo: true } }, address: true },
    }),
    prisma.room.findMany({
      where: user.role === "AGENT" ? AGENT_VISIBLE_ROOM : undefined,
      select: {
        roomCode: true,
        propertyName: true,
        status: true,
        roomType: true,
        isCarpark: true,
        property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
      },
    }),
    prisma.contract.findMany({
      where: user.role === "AGENT" ? { agentId: user.sub } : {},
      select: { contractCode: true, tenantName: true, contactNumber: true, status: true, expiredDate: true, room: { select: { roomCode: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  // Room code of every room (PXC-2503-05), so it can be searched and shown — contracts reuse it.
  const refOf = new Map<string, string>();
  for (const r of rooms) {
    const p = r.property;
    if (!p) continue;
    const ref = roomRef({ roomCode: r.roomCode, propertyCode: p.propertyCode, buildingCode: p.building?.code, unitNo: p.info?.unitNo, unitName: p.name, isCarpark: r.isCarpark });
    if (ref) refOf.set(r.roomCode, ref);
  }
  // Codes match however they're typed: PXC-2503-05, PXC250305, "pxc 2503" — dashes and spaces
  // don't count on either side.
  const qCode = codeKey(q);
  const codeScore = (code: string | null | undefined) => {
    const v = codeKey(code);
    if (!v || qCode.length < 2) return 0;
    if (v === qCode) return 3;
    if (v.startsWith(qCode)) return 2;
    return v.includes(qCode) ? 1 : 0;
  };

  // Starts-with beats contains, so "PXC" lists PXC before ABC-PXC.
  const score = (...fields: (string | null | undefined)[]) => {
    let best = 0;
    for (const f of fields) {
      const v = (f ?? "").toLowerCase();
      if (!v) continue;
      if (v === q) return 3;
      if (v.startsWith(q)) best = Math.max(best, 2);
      else if (v.includes(q)) best = Math.max(best, 1);
    }
    return best;
  };
  const top = <T,>(rows: { s: number; v: T }[], n: number) =>
    rows
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map((r) => r.v);

  const live = (s: string) => ["ACTIVE", "PENDING_SIGN", "PENDING_APPROVE"].includes(s);
  return NextResponse.json({
    success: true,
    q: raw,
    units: top(
      units.map((u) => {
        const ref = unitRef({ buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name });
        return {
          s: Math.max(score(u.propertyCode, u.name, u.building?.name, u.info?.unitNo, u.address), codeScore(ref)),
          v: { code: u.propertyCode, name: u.name, building: u.building?.name !== u.name ? (u.building?.name ?? null) : null, unitNo: u.info?.unitNo ?? null, ref },
        };
      }),
      5
    ),
    rooms: top(
      rooms.map((r) => {
        const ref = refOf.get(r.roomCode) ?? null;
        return {
          s: Math.max(score(r.roomCode), codeScore(ref)),
          v: { code: r.roomCode, unitName: r.propertyName, type: r.roomType, isCarpark: r.isCarpark, status: r.status as string, ref },
        };
      }),
      6
    ),
    contracts: top(
      contracts.map((c) => {
        const phone = (c.contactNumber ?? "").replace(/\D/g, "");
        // A phone match needs at least 4 digits typed, so "12" doesn't match every number.
        const phoneHit = digits.length >= 4 && phone.includes(digits.replace(/^60/, "").replace(/^0/, ""));
        // Live tenancies first among equal matches.
        const ref = refOf.get(c.room.roomCode) ?? null;
        const s = Math.max(score(c.contractCode, c.tenantName, c.room.roomCode), codeScore(ref), phoneHit ? 2 : 0);
        return {
          s: s ? s + (live(c.status) ? 0.5 : 0) : 0,
          v: { code: c.contractCode, tenantName: c.tenantName, roomCode: c.room.roomCode, ref, status: c.status as string, phone: phoneHit ? c.contactNumber : null },
        };
      }),
      8
    ),
  });
}
