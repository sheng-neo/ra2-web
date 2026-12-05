import { describe, expect, it } from 'vitest';
import { MAX_REMINDERS, reminderHorizon, reminderText, reminderTimes } from './reminders';
import type { Schedule } from './schedule';
import { zonedParts, zonedToUtc } from './tz';

const NY = 'America/New_York';
const at = (y: number, mo: number, d: number, h: number, mi = 0) => zonedToUtc(y, mo, d, h, mi, NY);
const clock = (ms: number) => {
  const p = zonedParts(ms, NY);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} wd${p.weekday}`;
};

describe('reminder times', () => {
  const weekly: Schedule = { kind: 'weekly', weekday: 0, time: '21:00' }; // Sundays 9 pm

  it('weekly: the next Sundays at the same clock time, all in the future', () => {
    const now = at(2026, 12, 2, 10); // a Wednesday
    const t = reminderTimes(weekly, null, now, NY, 3);
    expect(t.map(clock)).toEqual(['2026-12-06 21:00 wd0', '2026-12-13 21:00 wd0', '2026-12-20 21:00 wd0']);
    expect(t.every((x) => x > now)).toBe(true);
  });

  it('weekly: a dose logged for this week is skipped', () => {
    const now = at(2026, 12, 6, 20); // Sunday, an hour before the slot
    const early = at(2026, 12, 6, 19); // logged an hour ago
    expect(reminderTimes(weekly, early, now, NY, 2).map(clock)).toEqual(['2026-12-13 21:00 wd0', '2026-12-20 21:00 wd0']);
  });

  it('weekly: an overdue dose gets no reminder; the list starts at the next slot', () => {
    const now = at(2026, 12, 8, 9); // Tuesday; last dose was two Sundays ago, so Dec 6 is overdue
    const last = at(2026, 11, 29, 21);
    expect(reminderTimes(weekly, last, now, NY, 2).map(clock)).toEqual(['2026-12-13 21:00 wd0', '2026-12-20 21:00 wd0']);
  });

  it('weekly: the clock time stays the same across a daylight-saving change', () => {
    const now = at(2027, 3, 8, 9); // the week before clocks go forward (Mar 14, 2027)
    expect(reminderTimes(weekly, null, now, NY, 2).map(clock)).toEqual(['2027-03-14 21:00 wd0', '2027-03-21 21:00 wd0']);
    const fall = at(2026, 10, 27, 9); // before clocks go back (Nov 1, 2026)
    expect(reminderTimes(weekly, null, fall, NY, 2).map(clock)).toEqual(['2026-11-01 21:00 wd0', '2026-11-08 21:00 wd0']);
  });

  it('daily: one a day at the set time; today only if it is still ahead and not yet logged', () => {
    const daily: Schedule = { kind: 'daily', time: '08:00' };
    expect(reminderTimes(daily, null, at(2026, 12, 2, 7), NY, 2).map(clock)).toEqual(['2026-12-02 08:00 wd3', '2026-12-03 08:00 wd4']);
    expect(reminderTimes(daily, null, at(2026, 12, 2, 9), NY, 2).map(clock)).toEqual(['2026-12-03 08:00 wd4', '2026-12-04 08:00 wd5']);
    // Pill taken at 6:30, before the 8:00 slot: nothing more today.
    expect(reminderTimes(daily, at(2026, 12, 2, 6, 30), at(2026, 12, 2, 7), NY, 1).map(clock)).toEqual(['2026-12-03 08:00 wd4']);
  });

  it('every N hours: counted from the last dose; nothing without a dose or a first time', () => {
    const every: Schedule = { kind: 'interval', hours: 48 };
    expect(reminderTimes(every, null, at(2026, 12, 2, 7), NY, 3)).toEqual([]);
    const last = at(2026, 12, 1, 10);
    expect(reminderTimes(every, last, at(2026, 12, 2, 7), NY, 2).map(clock)).toEqual(['2026-12-03 10:00 wd4', '2026-12-05 10:00 wd6']);
    // Long overdue: the missed ones are skipped, the rhythm is kept.
    expect(reminderTimes(every, last, at(2026, 12, 6, 7), NY, 1).map(clock)).toEqual(['2026-12-07 10:00 wd1']);
  });

  it('never more than the phone allows, never a time that is not in the future', () => {
    const daily: Schedule = { kind: 'daily', time: '08:00' };
    const now = at(2026, 12, 2, 8);
    const t = reminderTimes(daily, null, now, NY, 500);
    expect(t).toHaveLength(MAX_REMINDERS);
    expect(t.every((x, i) => x > now && (i === 0 || x > t[i - 1]))).toBe(true);
    expect(reminderTimes(daily, null, now, NY, 0)).toEqual([]);
    expect(reminderHorizon(weekly)).toBe(12);
    expect(reminderHorizon(daily)).toBe(30);
    expect(reminderHorizon({ kind: 'interval', hours: 48 })).toBe(15);
  });
});

describe('reminder text', () => {
  it('never names a medication or a dose, and gives no advice', () => {
    for (const route of ['sc', 'oral'] as const) {
      for (const lang of ['en', 'hans', 'hant'] as const) {
        const { title, body } = reminderText(route, lang);
        const all = `${title} ${body}`;
        expect(all).not.toMatch(/\d|mg|wegovy|ozempic|zepbound|mounjaro|rybelsus|saxenda|foundayo|semaglutide|tirzepatide|should|must|don't forget|missed/i);
      }
    }
    expect(reminderText('sc', 'en')).toEqual({ title: 'Time to log your shot', body: 'Open the app to log it.' });
    expect(reminderText('oral', 'en')).toEqual({ title: 'Time to log your pill', body: 'Open the app to log it.' });
  });
});
