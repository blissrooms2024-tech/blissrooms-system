import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clearViewAsCookie, createSessionToken, getRealUser, setSessionCookie } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { ALL_ROLES } from "@/lib/roles";

/**
 * 切换身份 (docs/RULES.md 第 16 条) — someone with several identities picks which one to work as:
 * after signing in (/choose-role), or at any time from the top bar / 更多. From then on every page
 * and API treats them as that identity only, until they switch again.
 *
 * GET — the identities this account has, and the one in use.  POST { role } — switch to it.
 */
export async function GET() {
  const real = await getRealUser();
  if (!real) return NextResponse.json({ success: false, message: "请先登入" }, { status: 401 });
  return NextResponse.json({ success: true, role: real.role, roles: real.roles ?? [real.role], pickRole: !!real.pickRole });
}

const schema = z.object({ role: z.enum(ALL_ROLES) });

export async function POST(req: NextRequest) {
  const real = await getRealUser();
  if (!real) return NextResponse.json({ success: false, message: "请先登入" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请选一个身份" }, { status: 400 });
  const role = parsed.data.role;
  if (!(real.roles ?? [real.role]).includes(role)) {
    return NextResponse.json({ success: false, message: "你的账号没有这个身份，请找 Admin 设定" }, { status: 403 });
  }

  await setSessionCookie(
    await createSessionToken({
      sub: real.sub,
      userCode: real.userCode,
      name: real.name,
      email: real.email,
      role,
      pickRole: false,
      verified: real.verified,
    })
  );
  // Switching identity always ends 切换视角 (that belongs to the Boss / Admin identity).
  await clearViewAsCookie();
  return NextResponse.json({ success: true, role, home: ROLE_HOME[role] ?? "/" });
}
