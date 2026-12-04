import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { Role } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { rolesOf } from "@/lib/roles";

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
  /** The identity this person is working as right now (picked after signing in, or switched
   * to) — every page and API goes by this one alone (docs/RULES.md 第 16 条). */
  role: Role;
  /** Every identity the account has, read fresh from the account on every request, so a change
   * by Admin applies without signing in again. */
  roles?: Role[];
  /** Has more than one identity and hasn't picked one yet: everything but /choose-role waits. */
  pickRole?: boolean;
  verified: boolean;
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

  const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { status: true, role: true, roles: true } });
  if (!user || user.status !== "ACTIVE") return null;
  return withAccountRoles(payload, user);
}

/** The session checked against the identities the account has now — a change by Admin applies
 * on the next request, not after the 6-hour token runs out. If the identity they were working
 * as has been taken away, they fall back to their only one, or pick again. */
export function withAccountRoles(payload: SessionPayload, user: { role: Role; roles: Role[] }): SessionPayload {
  const roles = rolesOf(user) as Role[];
  if (roles.includes(payload.role)) return { ...payload, roles, pickRole: roles.length > 1 && !!payload.pickRole };
  return { ...payload, role: roles[0], roles, pickRole: roles.length > 1 };
}

/** The identity to start a fresh sign-in with: the only one, or the main one while they pick. */
export function signInRole(user: { role: Role; roles: Role[] }): { role: Role; roles: Role[]; pickRole: boolean } {
  const roles = rolesOf(user) as Role[];
  return roles.length > 1 ? { role: roles.includes(user.role) ? user.role : roles[0], roles, pickRole: true } : { role: roles[0], roles, pickRole: false };
}

/** Who every page and API treats as the user: the person signed in — or, while Boss / Admin
 * is viewing as someone (切换视角), that someone, marked with viewAsBy. */
export async function getCurrentUser(): Promise<SessionPayload | null> {
  const real = await getRealUser();
  if (!real) return null;
  const jar = await cookies();
  return resolveViewAs(real, jar.get(VIEW_AS_COOKIE)?.value);
}

export async function createViewAsToken(realSub: string, targetSub: string, role?: Role): Promise<string> {
  return new SignJWT({ typ: "view_as", realSub, sub: targetSub, ...(role ? { role } : {}) })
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
  let target: { realSub?: unknown; sub?: unknown; typ?: unknown; role?: unknown };
  try {
    target = (await jwtVerify(token, secretKey())).payload;
  } catch {
    return real;
  }
  if (target.typ !== "view_as" || target.realSub !== real.sub || typeof target.sub !== "string") return real;
  const u = await prisma.user.findUnique({
    where: { id: target.sub },
    select: { id: true, userCode: true, name: true, email: true, role: true, roles: true, verified: true, status: true },
  });
  if (!u || u.status !== "ACTIVE") return real;
  // Seen as one of their Agent / 租客 / Worker identities: the one picked, or else the first.
  const theirs = (rolesOf(u) as Role[]).filter((r) => VIEW_AS_ROLES.includes(r));
  const asRole = typeof target.role === "string" && theirs.includes(target.role as Role) ? (target.role as Role) : theirs[0];
  if (!asRole) return real;
  return {
    sub: u.id,
    userCode: u.userCode,
    name: u.name,
    email: u.email,
    role: asRole,
    roles: [asRole],
    verified: u.verified,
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
