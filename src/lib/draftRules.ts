/**
 * 草稿合同 — docs/RULES.md 第 12 条. A DRAFT nobody sent for approval within
 * RULES.DRAFT_AUTO_DELETE_DAYS (3) days:
 * - nothing recorded on it yet → deleted, and the room (and carpark) it held goes back to vacant;
 * - money or bills already on it (every new contract records its booking straight away) → kept,
 *   its room stays held, and its Agent and every Admin get one email to send it for approval or
 *   cancel it. Freeing the room while the draft and its booking stay would let the room be
 *   booked twice.
 * Pure — the daily job (api/cron/auto-delete-drafts) and tests/rules.test.ts both use it.
 */
export type StaleDraftAction = "DELETE" | "KEEP_AND_REMIND";

export function staleDraftAction(d: { paymentCount: number }): StaleDraftAction {
  return d.paymentCount > 0 ? "KEEP_AND_REMIND" : "DELETE";
}
