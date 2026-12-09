import { config } from '../config.js';

/**
 * H+7 rule for column I (Impression).
 *
 * Posts whose Date Posting (column O) falls between H7_RULE_FROM and H7_RULE_TO
 * (default: December 2026) get column I written only by the daily H+7 job, and only
 * ONCE: on the day that is exactly H7_DAYS days after the posting date (H+7).
 * Before H+7 column I is not written.
 * Catch-up: if the H+7 run was missed and column I is still EMPTY, a later run may write it,
 * up to H+(H7_DAYS + H7_CATCHUP_DAYS) = H+10 by default. A filled column I is never touched after H+7.
 * The regular 3-day job keeps updating J..N for these posts and never touches column I.
 *
 * All dates are calendar dates (no time): Date objects at local midnight, the same way
 * the reader parses column O.
 */

function parseYmd(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Today's calendar date in Asia/Jakarta (WIB), at local midnight. */
export function todayWIB(): Date {
  if (config.SCRAPE_TODAY) return parseYmd(config.SCRAPE_TODAY);
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }); // YYYY-MM-DD
  return parseYmd(ymd);
}

/** True if this post's Date Posting is inside the H+7 rule range (e.g. December). */
export function isH7RulePost(postDate: Date): boolean {
  const from = parseYmd(config.H7_RULE_FROM);
  const to = parseYmd(config.H7_RULE_TO);
  return postDate >= from && postDate <= to;
}

/** Whole days from posting date to today (posted 1 Dec, today 8 Dec -> 7). */
export function daysSincePost(postDate: Date, today: Date): number {
  return Math.round((today.getTime() - postDate.getTime()) / 86_400_000);
}

/**
 * Should the H+7 job write column I for this post today?
 *  - exactly H+7: yes (always)
 *  - H+8 .. H+(7 + catch-up days): only if column I is still empty (missed H+7 run)
 *  - otherwise: no
 */
export function isH7Due(postDate: Date, today: Date, columnIEmpty: boolean): boolean {
  const days = daysSincePost(postDate, today);
  if (days === config.H7_DAYS) return true;
  return columnIEmpty && days > config.H7_DAYS && days <= config.H7_DAYS + config.H7_CATCHUP_DAYS;
}

/** True only when today is exactly posting day + H7_DAYS (e.g. posted 1 Dec -> 8 Dec). */
export function isH7Day(postDate: Date, today: Date): boolean {
  const h7 = new Date(postDate.getFullYear(), postDate.getMonth(), postDate.getDate() + config.H7_DAYS);
  return h7.getTime() === today.getTime();
}
