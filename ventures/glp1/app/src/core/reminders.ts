/**
 * Dose reminders shown by the phone itself (a local notification in the native app).
 *
 * This file decides WHEN a reminder fires and WHAT it says. Both are fixed here and are not to
 * be changed by a task card (docs/AI-TEAM.md, red lines):
 * - A reminder fires at the person's own dose time, once per dose. Nothing fires before it and
 *   nothing repeats after it: the app does not nag and does not comment on a missed dose.
 * - The text never names the medication or the dose (it can show on a locked screen), and it
 *   says nothing that reads as advice. It only says it is time to log.
 * - Reminders are set on the phone. Nothing about them is sent anywhere.
 */
import type { Route } from './catalog';
import { pick, type Lang } from './i18n';
import { reminderTitle } from './ics';
import { nextDueMs, type Schedule } from './schedule';
import { HOUR } from './tz';

/** iOS keeps at most 64 pending notifications per app; stay well under it. */
export const MAX_REMINDERS = 60;

/** How many reminders to keep set ahead for a schedule: about three months of weekly doses, a month of daily ones. */
export function reminderHorizon(s: Schedule): number {
  if (s.kind === 'weekly') return 12;
  if (s.kind === 'daily') return 30;
  return Math.max(1, Math.min(30, Math.floor((30 * 24) / s.hours)));
}

/**
 * The next `count` moments a reminder fires, soonest first, all later than `nowMs`.
 * - Weekly and daily: the fixed clock time in the person's time zone, read slot by slot, so a
 *   daylight-saving change keeps the same clock time. The first one is the next dose that is
 *   due by the app's own rule (nextDueMs), so a dose already logged for this slot is skipped.
 * - Every N hours: counted from the last logged dose. With no dose logged yet there is nothing
 *   to count from, unless the schedule has a clock time for the first one.
 * A dose that is already overdue gets no reminder; the list starts at the next one.
 */
export function reminderTimes(s: Schedule, lastDoseMs: number | null, nowMs: number, tz: string, count: number): number[] {
  const n = Math.max(0, Math.min(MAX_REMINDERS, Math.floor(count)));
  const out: number[] = [];
  if (n === 0) return out;
  if (s.kind === 'interval') {
    if (lastDoseMs === null && !s.time) return out;
    const step = s.hours * HOUR;
    if (!(step > 0)) return out;
    let t = nextDueMs(s, lastDoseMs, nowMs, tz);
    if (t <= nowMs) t += Math.ceil((nowMs - t + 1) / step) * step;
    for (let i = 0; i < n; i++) out.push(t + i * step);
    return out;
  }
  let t = nextDueMs(s, lastDoseMs, nowMs, tz);
  if (t <= nowMs) t = nextDueMs(s, null, nowMs + 1, tz);
  for (let i = 0; i < n; i++) {
    out.push(t);
    // One minute past this slot: the next slot at the same clock time.
    t = nextDueMs(s, null, t + 60_000, tz);
  }
  return out;
}

/** What a reminder shows. The title is the same as the calendar reminder's. */
export function reminderText(route: Route, lang: Lang): { title: string; body: string } {
  return { title: reminderTitle(route, lang), body: pick(lang, { hans: '打开应用记一下。', en: 'Open the app to log it.' }) };
}
