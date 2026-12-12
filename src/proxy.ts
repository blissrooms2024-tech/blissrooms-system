import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { resolveViewAs, SESSION_COOKIE, VIEW_AS_COOKIE, withAccountRoles, type SessionPayload } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/roleHome";
import { prisma } from "@/lib/prisma";

// Next.js 16 renamed `middleware.ts` -> `proxy.ts` and `middleware()` -> `proxy()`.

// Always allowed, regardless of session state (auth API endpoints, plus Vercel Cron —
// those requests carry an `Authorization: Bearer CRON_SECRET` header, never a session
// cookie, and each cron route verifies that header itself).
const PUBLIC_API_PATHS = [
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/signup",
  "/api/auth/verify",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/cron",
];

// 切换视角 (Boss / Admin viewing as an Agent or tenant) is look-only: every request that would
// change something is refused, except starting / stopping / switching the view itself.
const READ_METHODS = ["GET", "HEAD", "OPTIONS"];
const VIEW_AS_PATH = "/api/auth/view-as";

// 切换身份 (docs/RULES.md 第 16 条): someone with several identities picks one on this page first;
// until then only it, the switch API and signing out work.
const CHOOSE_ROLE_PAGE = "/choose-role";
const SWITCH_ROLE_PATH = "/api/auth/switch-role";
const whileChoosing = (p: string) =>
  p === CHOOSE_ROLE_PAGE || p === SWITCH_ROLE_PATH;

// 会计 (docs/RULES.md 第 20 条) only looks and exports: every request that would change something
// is refused, except their own 报销 (and its 10-second 撤回), their profile, and signing in / out /
// switching identity.
const ACCOUNTANT_WRITE_PATHS = ["/api/claims", "/api/undo", "/api/profile", "/api/auth"];
const accountantMayWrite = (p: string) => ACCOUNTANT_WRITE_PATHS.some((w) => p === w || p.startsWith(w + "/"));

// Allowed without a session, but redirected away from if a valid session exists.
const GUEST_ONLY_PATHS = ["/login", "/signup", "/reset-password"];

// Path prefix -> roles allowed to see it. Anything not listed here is allowed
// for any authenticated role (defense-in-depth role checks also happen per-page/route).
const ROLE_GUARDS: Array<{ prefix: string; roles: string[] }> = [
  { prefix: "/dashboard", roles: ["BOSS", "ADMIN"] },
  // 更多 — the same page for every role with a phone bottom bar (docs/RULES.md 第 15 条).
  { prefix: "/more", roles: ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "TENANT", "PURCHASER", "RENOVATION"] },
  { prefix: "/my-home", roles: ["TENANT"] },
  { prefix: "/utilities", roles: ["BOSS", "ADMIN"] },
  { prefix: "/meetings", roles: ["BOSS", "ADMIN", "AGENT", "WORKER"] },
  { prefix: "/todos", roles: ["BOSS", "ADMIN", "AGENT", "WORKER"] },
  { prefix: "/users", roles: ["BOSS", "ADMIN"] },
  { prefix: "/danger-zone", roles: ["ADMIN"] },
  // AGENT included: an Agent can also be the tenant on their own contract.
  { prefix: "/my-tenancy", roles: ["TENANT"] },
  { prefix: "/my-bills", roles: ["TENANT"] },
  { prefix: "/my-aircon", roles: ["TENANT"] },
  { prefix: "/my-maintenance", roles: ["TENANT"] },
  { prefix: "/my-movein", roles: ["TENANT"] },
  { prefix: "/my-moveout", roles: ["TENANT"] },
  { prefix: "/worker", roles: ["WORKER"] },
  { prefix: "/claims", roles: ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "WORKER", "PURCHASER", "RENOVATION"] },
  { prefix: "/claim-vouchers", roles: ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "WORKER", "PURCHASER", "RENOVATION"] },
  // 采购 and 新单位进度 (docs/RULES.md 第 23、24 条).
  { prefix: "/purchases", roles: ["BOSS", "ADMIN", "PURCHASER", "RENOVATION"] },
  { prefix: "/setups", roles: ["BOSS", "ADMIN", "PURCHASER", "RENOVATION"] },
  // 报修: Admin acts; Boss, 采购员 and 装修部 only look.
  { prefix: "/maintenance", roles: ["BOSS", "ADMIN", "PURCHASER", "RENOVATION"] },
  // 维修工名单 — IC and bank inside (docs/RULES.md 第 25 条).
  { prefix: "/technicians", roles: ["BOSS", "ADMIN"] },
  { prefix: "/pnl", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/owner-reports", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/owners", roles: ["BOSS", "ADMIN"] },
  { prefix: "/deposits-out", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/finance", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/accounting", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/activity", roles: ["BOSS", "ADMIN"] },
  { prefix: "/rooms", roles: ["BOSS", "ADMIN", "AGENT"] },
  // 空房 Update (docs/RULES.md 第 28 条).
  { prefix: "/vacancy-update", roles: ["BOSS", "ADMIN"] },
  // 佣金 Receipt (docs/RULES.md 第 6 条): an Agent only opens their own (the API checks).
  { prefix: "/commission-receipts", roles: ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT"] },
  // 维修工钱付款单 — IC and bank inside (docs/RULES.md 第 31 条).
  { prefix: "/repair-vouchers", roles: ["BOSS", "ADMIN", "ACCOUNTANT"] },
  { prefix: "/contracts", roles: ["BOSS", "ADMIN", "AGENT"] },
];

async function verify(token: string): Promise<SessionPayload | null> {
  try {
    const secret = process.env.AUTH_SECRET;
    if (!secret) return null;
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
    const session = payload as unknown as SessionPayload;

    // A valid signature alone isn't enough — re-check the account still exists and is
    // ACTIVE, otherwise a deleted/disabled user (including one wiped via the danger-zone
    // reset) keeps browsing for the rest of their 6-hour token lifetime. Proxy runs on the
    // Node.js runtime by default in Next.js 16, so a real Prisma query here is fine.
    const user = await prisma.user.findUnique({ where: { id: session.sub }, select: { status: true, role: true, roles: true } });
    if (!user || user.status !== "ACTIVE") return null;

    // The identities as the account has them now (same as getRealUser), so a change applies at once.
    return withAccountRoles(session, user);
  } catch {
    return null;
  }
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    PUBLIC_API_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/")) ||
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname.startsWith("/login-bg/") ||
    // App install files: phones fetch these without the login cookie.
    pathname === "/manifest.webmanifest" ||
    pathname === "/apple-icon.png" ||
    pathname.startsWith("/icons/") ||
    // pdf.js worker — turns uploaded PDFs into a compressed image in the browser.
    pathname === "/pdf.worker.min.mjs" ||
    // 师傅上传链接 (docs/RULES.md 第 31 条): no login — the random code in the link is the key.
    pathname.startsWith("/repair-upload/") ||
    pathname.startsWith("/api/repair-upload/")
  ) {
    return NextResponse.next();
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const real = token ? await verify(token) : null;
  const staleToken = !!token && !real;
  // Everything below (role guards, home redirects) goes by who's being viewed as, if anyone.
  const viewAsToken = req.cookies.get(VIEW_AS_COOKIE)?.value;
  const session = real && viewAsToken ? await resolveViewAs(real, viewAsToken) : real;

  if (session?.viewAsBy && !READ_METHODS.includes(req.method) && !(pathname === VIEW_AS_PATH || pathname.startsWith(VIEW_AS_PATH + "/") || pathname === SWITCH_ROLE_PATH)) {
    return NextResponse.json(
      { success: false, message: "切换视角中只能看，不能改。请先按上面的「退出」再操作。" },
      { status: 403 }
    );
  }

  if (session?.role === "ACCOUNTANT" && pathname.startsWith("/api/") && !READ_METHODS.includes(req.method) && !accountantMayWrite(pathname)) {
    return NextResponse.json(
      { success: false, message: "会计身份只能看和导出，不能改。要改请切换到 Admin，或请 Admin 帮忙。" },
      { status: 403 }
    );
  }

  const isGuestPath = GUEST_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));

  if (isGuestPath) {
    if (session) return NextResponse.redirect(new URL(session.pickRole ? CHOOSE_ROLE_PAGE : (ROLE_HOME[session.role] ?? "/login"), req.url));
    const res = NextResponse.next();
    if (staleToken) res.cookies.delete(SESSION_COOKIE);
    return res;
  }

  if (!session) {
    const res = NextResponse.redirect(new URL("/login", req.url));
    if (staleToken) res.cookies.delete(SESSION_COOKIE);
    return res;
  }

  // Several identities and none picked yet: pick one first.
  if (real?.pickRole && !whileChoosing(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ success: false, message: "请先选择要用哪个身份" }, { status: 403 });
    }
    return NextResponse.redirect(new URL(CHOOSE_ROLE_PAGE, req.url));
  }

  if (pathname === "/") {
    return NextResponse.redirect(new URL(ROLE_HOME[session.role] ?? "/login", req.url));
  }

  const guard = ROLE_GUARDS.find((g) => pathname.startsWith(g.prefix));
  if (guard && !guard.roles.includes(session.role)) {
    return NextResponse.redirect(new URL(ROLE_HOME[session.role] ?? "/login", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
