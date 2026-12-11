import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma, prismaBase } from "@/lib/prisma";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { collectChanges, journalStore, newJournal, type JournalContext } from "@/lib/undo/journal";

/**
 * Activity log ("谁在什么时间做了什么"). Every API route that changes data exports its handler
 * wrapped in withActivity(). After a successful response ({ success: true, message }) the
 * wrapper records who did it, the module, the main code in the URL and the success message
 * itself (which is already written for humans, e.g. "佣金已发放: RM300.00 (Ali)").
 * The DB write happens in after(), so it never slows down or breaks the request.
 *
 * The same wrapper keeps the undo journal (src/lib/undo/journal.ts): every database write the
 * request makes is noted, and on success what changed is saved as an UndoJournal linked to the
 * log entry — 活动记录「恢复」puts it back. The response gets `undo: { id, toast }`; toast is
 * true for a delete, and the app then shows a 10-second「撤回」(src/components/Toast.tsx).
 */

/** Login/sign-up/password-reset flows: no session yet, or nothing worth recording. */
const SKIP_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/signup",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
]);

const AREAS: [RegExp, string][] = [
  [/^\/api\/undo\//, "撤回"],
  [/^\/api\/activity\/[^/]+\/restore/, "恢复"],
  [/^\/api\/claims/, "报销"],
  [/^\/api\/owner-reports/, "屋主报表"],
  [/^\/api\/purchases/, "采购"],
  [/^\/api\/setups/, "新单位进度"],
  [/^\/api\/vacancy-update/, "空房 Update"],
  [/^\/api\/utilities/, "抄表开单"],
  [/^\/api\/meetings/, "会议记录"],
  [/^\/api\/todos/, "待办"],
  [/^\/api\/expenses/, "支出"],
  [/^\/api\/contracts\/[^/]+\/(bills|payments|collect-lump-sum|breakdown-pay-all|credit-balance|ac-topup)/, "收款/账单"],
  [/^\/api\/contracts\/[^/]+\/maintenance/, "报修"],
  [/^\/api\/contracts\/[^/]+\/warning-letter/, "警告信"],
  [/^\/api\/contracts\/[^/]+\/(move|move-out|move-out-notice)(\/|$)/, "入住/退房"],
  [/^\/api\/commission-payouts/, "Agent 佣金"],
  [/^\/api\/repair-payouts/, "维修工钱"],
  [/^\/api\/repair-upload/, "维修工钱"],
  [/^\/api\/contracts\/[^/]+\/(follow-ups|renewal-request)/, "续约跟进"],
  [/^\/api\/follow-ups/, "续约跟进"],
  [/^\/api\/contracts/, "合同"],
  [/^\/api\/payments/, "收款/账单"],
  [/^\/api\/(maintenance|worker\/maintenance)/, "报修"],
  [/^\/api\/technicians/, "维修工名单"],
  [/^\/api\/properties\/[^/]+\/info\/(owner-rent|utilities\/[^/]+\/paid)/, "付款提醒"],
  [/^\/api\/properties\/[^/]+\/info\/cards/, "单位资料·门卡"],
  [/^\/api\/(properties\/[^/]+\/notes|property-notes|buildings)/, "注意事项"],
  [/^\/api\/properties\/[^/]+\/info\/utilities/, "单位资料·水电网"],
  [/^\/api\/properties\/[^/]+\/info\/photos/, "单位资料·照片"],
  [/^\/api\/properties\/[^/]+\/info\/reveal/, "单位资料·查看密码"],
  [/^\/api\/properties\/[^/]+\/info/, "单位资料"],
  [/^\/api\/properties/, "楼盘"],
  [/^\/api\/rooms/, "房间"],
  [/^\/api\/users/, "用户"],
  [/^\/api\/tenants/, "租客"],
  [/^\/api\/vouchers/, "代金券"],
  [/^\/api\/profile/, "个人资料"],
  [/^\/api\/auth/, "账号"],
  [/^\/api\/admin/, "系统"],
];

export function areaOf(path: string): string {
  for (const [re, label] of AREAS) if (re.test(path)) return label;
  return "其他";
}

/** First code-like path segment: CT-0012, EX-0003, PXC, PXC-01, CL-0002 … (not cuid ids). */
export function targetOf(path: string): string | null {
  for (const raw of path.split("/")) {
    let seg = raw;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      // keep raw
    }
    if (seg.length <= 24 && /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/.test(seg)) return seg;
  }
  return null;
}

/** Success messages sometimes echo a new account's password — never store that. */
export function redact(text: string): string {
  return text.replace(/((?:登录)?密码)\s*[:：]\s*[^\s)）,，|]+/g, "$1: ••••••");
}

export function cleanSummary(message: string): string {
  return redact(message.replace(/^\s*✅\s*/, "").trim()).slice(0, 500);
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Wiping the whole database is never put back from the journal — that's what the backup is for. */
const NOT_JOURNALLED_PATHS = [/^\/api\/admin\/danger-zone\//];

/** A delete, by method or by name (…/delete, …/force-delete): gets the 10-second「撤回」. */
export const isDeleteAction = (method: string, path: string) => method === "DELETE" || /\/(force-)?delete$/.test(path);

async function saveJournal(journal: JournalContext, session: { sub: string; name: string }, method: string, path: string) {
  try {
    const changes = await collectChanges(prismaBase, journal);
    if (!changes.length) return null;
    const j = await prismaBase.undoJournal.create({
      data: { userId: session.sub, userName: session.name, method, path, changes: changes as object[], partial: journal.partial },
    });
    return j.id;
  } catch (e) {
    console.error("[undo] journal not saved", e);
    return null;
  }
}

async function record(req: Request, res: Response, journal: JournalContext | null): Promise<Response> {
  const method = req.method.toUpperCase();
  if (!MUTATING.has(method) || !res.ok) return res;
  const path = new URL(req.url).pathname;
  if (SKIP_PATHS.has(path)) return res;
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) return res;

  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as ({ success?: unknown; message?: unknown } & Record<string, unknown>) | null;
  if (!body || body.success !== true || typeof body.message !== "string" || !body.message.trim()) return res;

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;
  if (!session) return res;

  const undoId = journal && journal.noted.length ? await saveJournal(journal, session, method, path) : null;

  const data = {
    userId: session.sub,
    userName: session.name,
    role: session.role,
    method,
    path,
    area: areaOf(path),
    target: targetOf(path),
    summary: cleanSummary(body.message),
    undoId,
  };
  after(async () => {
    try {
      await prisma.activityLog.create({ data });
    } catch (e) {
      console.error("[activity] failed to record", e);
    }
  });

  if (!undoId) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return NextResponse.json({ ...body, undo: { id: undoId, toast: isDeleteAction(method, path) } }, { status: res.status, headers });
}

/** Wraps a route handler so its successful changes land in the activity log (and the undo
 * journal, so they can be put back). */
export function withActivity<H extends (...args: never[]) => Promise<Response>>(handler: H): H {
  const wrapped = async (...args: never[]) => {
    const req = args[0] as unknown as Request | undefined;
    const isRequest = !!req && typeof req.url === "string";
    const method = isRequest ? req!.method.toUpperCase() : "";
    const path = isRequest ? new URL(req!.url).pathname : "";
    const journal =
      isRequest && MUTATING.has(method) && !SKIP_PATHS.has(path) && !NOT_JOURNALLED_PATHS.some((r) => r.test(path)) ? newJournal() : null;
    const res = journal ? await journalStore.run(journal, () => handler(...args)) : await handler(...args);
    try {
      if (isRequest) return await record(req!, res, journal);
    } catch (e) {
      console.error("[activity] skipped", e);
    }
    return res;
  };
  return wrapped as unknown as H;
}
