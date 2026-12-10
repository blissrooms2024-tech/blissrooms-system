/** 会议议程 → 派待办: turn meeting notes into one item per line.
 *
 * Notes are free text; each line that says something becomes an item that can be given to
 * someone as a to-do. Bullets and numbering ("1.", "2、", "-", "•", "☐") are taken off; empty
 * lines and short headings that end in a colon ("议程：", "待定事项:") are skipped; the same
 * line written twice (e.g. by two people) is listed once.
 */

const BULLET = /^(?:\s*(?:[-*•·▪●○◦–—>]|☐|□|☑|✅|✔|\[\s?[xX]?\s?\]|\d{1,3}\s*[.、)）:：]|[（(]\s*\d{1,3}\s*[)）]|[a-zA-Z][.)](?=\s)))+\s*/;

export function cleanAgendaLine(line: string) {
  return line.replace(BULLET, "").replace(/\s+/g, " ").trim();
}

const isHeading = (s: string) => /[:：]$/.test(s) && s.length <= 20;

export function agendaLines(...bodies: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const body of bodies) {
    for (const raw of (body ?? "").split(/\r?\n/)) {
      const line = cleanAgendaLine(raw).slice(0, 200);
      if (line.length < 2 || isHeading(line)) continue;
      const key = sameItemKey(line);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(line);
    }
  }
  return out;
}

/** Two lines are the same item when they only differ in spaces, case or end punctuation. */
export const sameItemKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s。.,，;；!！?？]+/g, "")
    .trim();
