import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { AGENT_USERS_WHERE } from "@/lib/agents";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  const agents = await prisma.user.findMany({
    where: { ...AGENT_USERS_WHERE, status: "ACTIVE" },
    select: { userCode: true, name: true },
    orderBy: { name: "asc" },
  });

  return NextResponse.json({ success: true, agents });
}
