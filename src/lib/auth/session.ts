import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { Role } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";

export const SESSION_COOKIE = "brs_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 6; // 6 hours — matches original CacheService session TTL

/** 切换视角: Boss / Admin looking at the system as an Agent, tenant or worker would see it.
 * A separate cookie next to their own session (which is never touched), so leaving is just
 * deleting it. Look-only — proxy.ts refuses every change while it's on. */
export const VIEW_AS_COOKIE = "brs_view_as";
export const VIEW_AS_TTL_SECONDS = 60 * 60 * 2;
/** Who can be viewed as — never another Boss / Admin. */
export const VIEW_AS_ROLES: Role[] = ["AGENT", "TENANT", "WORKER"];
const canViewAs = (role: Role) => role === "BOSS" || role === "ADMIN";

export interface SessionPayload {
  sub: string; // User.id
  userCode: string;
  name: string;
  email: string;
  role: Role;
  verified: boolean;
  /** An Admin who is also a Boss / also works as an Agent (docs/RULES.md 第 16 条). Read fresh
   * from the account on every request, so a change applies without signing in again. */
  alsoBoss?: boolean;
  alsoAgent?: boolean;
  /** Set while Boss / Admin is viewing as this user (切换视角): who is really looking. */
  viewAsBy?: { sub: string; name: string; role: Role };
}

function secretKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(secret);
}

export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secretKey());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey());
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

/** The person actually signed in, ignoring 切换视角. Server Components / Route Handlers only
 * (reads the cookie jar). Re-checks the user still exists and is ACTIVE on every call — a valid
 * JWT alone isn't enough, otherwise a deleted/disabled account (including one wiped via the
 * danger-zone reset) keeps working for the rest of its 6-hour token lifetime. */
export async function getRealUser(): Promise<SessionPayload | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const payload = await verifySessionToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { status: true, role: true, alsoBoss: true, alsoAgent: true } });
  if (!user || user.status !== "ACTIVE") return null;

  // Role and 也是 Boss / 也做 Agent as the account has them now — a change by Boss / Admin applies
  // on the next request, not after the 6-hour token runs out.
  return { ...payload, role: user.role, alsoBoss: user.alsoBoss, alsoAgent: user.alsoAgent };
}

/** Who every page and API treats as the user: the person signed in — or, while Boss / Admin
 * is viewing as someone (切换视角), that someone, marked with viewAsBy. */
export async function getCurrentUser(): Promise<SessionPayload | null> {
  const real = await getRealUser();
  if (!real) return null;
  const jar = await cookies();
  return resolveViewAs(real, jar.get(VIEW_AS_COOKIE)?.value);
}

export async function createViewAsToken(realSub: string, targetSub: string): Promise<string> {
  return new SignJWT({ typ: "view_as", realSub, sub: targetSub })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${VIEW_AS_TTL_SECONDS}s`)
    .sign(secretKey());
}

/** The user to act as, given the real signed-in user and the 切换视角 cookie (if any). Falls
 * back to the real user unless the cookie is valid, was started by this same Boss / Admin, and
 * points at an active Agent / tenant / worker. Used by proxy.ts as well as getCurrentUser. */
export async function resolveViewAs(real: SessionPayload, token: string | undefined): Promise<SessionPayload> {
  if (!token || !canViewAs(real.role)) return real;
  let target: { realSub?: unknown; sub?: unknown; typ?: unknown };
  try {
    target = (await jwtVerify(token, secretKey())).payload;
  } catch {
    return real;
  }
  if (target.typ !== "view_as" || target.realSub !== real.sub || typeof target.sub !== "string") return real;
  const u = await prisma.user.findUnique({
    where: { id: target.sub },
    select: { id: true, userCode: true, name: true, email: true, role: true, verified: true, status: true, alsoBoss: true, alsoAgent: true },
  });
  if (!u || u.status !== "ACTIVE" || !VIEW_AS_ROLES.includes(u.role)) return real;
  return {
    sub: u.id,
    userCode: u.userCode,
    name: u.name,
    email: u.email,
    role: u.role,
    verified: u.verified,
    alsoBoss: u.alsoBoss,
    alsoAgent: u.alsoAgent,
    viewAsBy: { sub: real.sub, name: real.name, role: real.role },
  };
}

export async function setViewAsCookie(token: string) {
  const jar = await cookies();
  jar.set(VIEW_AS_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: VIEW_AS_TTL_SECONDS,
  });
}

export async function clearViewAsCookie() {
  const jar = await cookies();
  jar.delete(VIEW_AS_COOKIE);
}

export async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
