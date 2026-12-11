/** The treatment timeline: each trigger of the FOCUS list, and when the agent may write first. */
import { describe, expect, it } from 'vitest';
import { DAY, HOUR, MIN, MONDAY_10AM, TZ } from './testkit';
import { countsTowardsCap, CRISIS_QUIET, dueSlot, FAST_LOSS_PER_WEEK, firstProactive, focusList, proactiveDue, QUIET_AFTER_HEARD, QUIET_DAYS, UNANSWERED_STOP, WEEKLY_CAP, weeklyLossRate, type FocusId, type ProactiveInput, type TimelineInput } from './timeline';

/** What the knowledge block of a Zepbound user holds, as far as the timeline looks. */
const ZEPBOUND_IDS = ['guide.kidney_dehydration', 'guide.gallbladder', 'guide.low_blood_sugar', 'guide.other.birth_control', 'label.frequency', 'label.ladderMg', 'label.tmaxH', 'coping.nausea', 'coping.no_appetite'];

/** A person on a weekly shot, Mondays 9 PM, who has given no start day and logged nothing. Now: Monday 10:00. */
function person(over: Partial<TimelineInput> = {}): TimelineInput {
  return {
    nowMs: MONDAY_10AM,
    tz: TZ,
    course: 'active',
    weekly: true,
    oral: false,
    schedule: { kind: 'weekly', weekday: 1, time: '21:00' },
    scheduleSetAtMs: MONDAY_10AM,
    medicationSetAtMs: MONDAY_10AM,
    startedOn: null,
    insulinOrSU: false,
    doses: [],
    doseChanges: [],
    // A fresh weight, so the weigh-in item stays out of the way unless a test wants it.
    weights: [{ atMs: MONDAY_10AM - HOUR, kg: 90 }],
    symptoms: [],
    memory: [],
    knowledge: ZEPBOUND_IDS,
    discussed: {},
    ...over,
  };
}

const ids = (inp: TimelineInput): FocusId[] => focusList(inp).map((f) => f.id);
const item = (inp: TimelineInput, id: FocusId) => focusList(inp).find((f) => f.id === id);

describe('the FOCUS list', () => {
  it('is empty before the medication is known, and for a person with nothing going on', () => {
    expect(ids(person({ medicationSetAtMs: null, weights: [] }))).toEqual([]);
    expect(ids(person())).toEqual([]);
  });

  it('days 1 to 3 after a weekly shot: the stomach and eating', () => {
    const dose = { id: 'r1', atMs: MONDAY_10AM, mg: 2.5 };
    expect(ids(person({ doses: [dose] }))).toEqual([]);
    for (const n of [1, 2, 3]) {
      const f = item(person({ doses: [dose], nowMs: MONDAY_10AM + n * DAY }), 'post_dose_stomach');
      expect(f?.text).toContain(`Today is day ${n} after the weekly shot`);
      expect(f?.text).toContain('Ask how the stomach is and how eating is going.');
      expect(f?.knowledgeId).toBe('label.tmaxH');
    }
    expect(ids(person({ doses: [dose], nowMs: MONDAY_10AM + 4 * DAY }))).not.toContain('post_dose_stomach');
    // Not for a medication taken every day.
    expect(ids(person({ doses: [dose], nowMs: MONDAY_10AM + DAY, weekly: false, schedule: { kind: 'daily', time: '08:00' } }))).not.toContain('post_dose_stomach');
  });

  it('the first 4 weeks: the basics, one item each for the stomach, fluids and the routine', () => {
    const f = focusList(person({ startedOn: '2026-11-30' }));
    expect(f.map((x) => x.id)).toEqual(['basics_stomach', 'basics_fluids', 'basics_routine']);
    expect(f.map((x) => x.knowledgeId)).toEqual(['coping.nausea', 'guide.kidney_dehydration', 'label.frequency']);
    expect(f[0].text).toContain('Week 2 of treatment');
    expect(ids(person({ startedOn: '2026-11-09' }))).toEqual([]);
    // Only what the knowledge block can back.
    expect(ids(person({ startedOn: '2026-11-30', knowledge: ['coping.nausea'] }))).toEqual(['basics_stomach']);
  });

  it('a dose increase in the last 14 days, from the logged doses or from what the person reported', () => {
    const doses = [
      { id: 'r1', atMs: MONDAY_10AM - 10 * DAY, mg: 2.5 },
      { id: 'r2', atMs: MONDAY_10AM - 5 * DAY, mg: 5 },
    ];
    const f = item(person({ doses }), 'dose_increase');
    expect(f?.text).toBe('The dose went up 5 days ago (2.5 mg to 5 mg). Stomach side effects can come back after an increase: ask how it has been since.');
    expect(f?.knowledgeId).toBe('label.ladderMg');
    expect(item(person({ doseChanges: [{ atMs: MONDAY_10AM - 2 * DAY, fromMg: 5, toMg: 7.5 }] }), 'dose_increase')?.text).toContain('2 days ago (5 mg to 7.5 mg)');
    // Not a first dose, not a decrease, not an increase of three weeks ago.
    expect(ids(person({ doses: [doses[1]] }))).not.toContain('dose_increase');
    expect(ids(person({ doseChanges: [{ atMs: MONDAY_10AM - 2 * DAY, fromMg: 5, toMg: 2.5 }] }))).not.toContain('dose_increase');
    expect(ids(person({ doseChanges: [{ atMs: MONDAY_10AM - 15 * DAY, fromMg: 2.5, toMg: 5 }] }))).not.toContain('dose_increase');
  });

  it('birth control pills: the Medication Guide passage, after an increase or in the first 4 weeks, where the guide has one', () => {
    const increase = { doseChanges: [{ atMs: MONDAY_10AM - 2 * DAY, fromMg: 2.5, toMg: 5 }] };
    const f = item(person({ ...increase, memory: ['takes birth control pills'] }), 'birth_control');
    expect(f?.knowledgeId).toBe('guide.other.birth_control');
    expect(f?.text).toContain('their dose went up in the last two weeks');
    expect(item(person({ startedOn: '2026-11-30', memory: ['uses an oral contraceptive'] }), 'birth_control')?.text).toContain('they started in the last 4 weeks');
    // Not without the note, not without the passage (a brand whose guide has none), not outside the two windows.
    expect(ids(person(increase))).not.toContain('birth_control');
    expect(ids(person({ ...increase, memory: ['takes birth control pills'], knowledge: ZEPBOUND_IDS.filter((k) => k !== 'guide.other.birth_control') }))).not.toContain('birth_control');
    expect(ids(person({ memory: ['takes birth control pills'] }))).not.toContain('birth_control');
  });

  it('vomiting or diarrhea in the last 48 hours: fluids, urine, the dehydration and kidney passage', () => {
    const f = item(person({ symptoms: [{ atMs: MONDAY_10AM - 20 * HOUR, kind: 'vomiting', grade: 2 }] }), 'dehydration_watch');
    expect(f?.text).toContain('Vomiting logged in the last 48 hours');
    expect(f?.text).toContain('Ask how much they are drinking and whether they pass urine as usual.');
    expect(f?.knowledgeId).toBe('guide.kidney_dehydration');
    expect(item(person({ symptoms: [{ atMs: MONDAY_10AM - HOUR, kind: 'diarrhea', grade: 1 }] }), 'dehydration_watch')?.text).toContain('Diarrhea logged');
    expect(ids(person({ symptoms: [{ atMs: MONDAY_10AM - 49 * HOUR, kind: 'vomiting', grade: 2 }] }))).toEqual([]);
    expect(ids(person({ symptoms: [{ atMs: MONDAY_10AM - HOUR, kind: 'nausea', grade: 2 }] }))).toEqual([]);
  });

  it('weight down more than about 1.5% a week over two weeks: the gallbladder signs', () => {
    // 100 kg to 96 kg in 14 days is 2% a week.
    const fast = [
      { atMs: MONDAY_10AM - 14 * DAY, kg: 100 },
      { atMs: MONDAY_10AM - HOUR, kg: 96 },
    ];
    expect(weeklyLossRate(person({ weights: fast }))?.rate).toBeCloseTo(0.02, 3);
    expect(FAST_LOSS_PER_WEEK).toBe(0.015);
    const f = item(person({ weights: fast }), 'rapid_weight_loss');
    expect(f?.knowledgeId).toBe('guide.gallbladder');
    expect(f?.text).toContain('Weight is down about 2.0% a week over the last 14 days');
    expect(f?.text).toContain('once');
    // 100 kg to 98 kg in 14 days is 1% a week: nothing.
    expect(ids(person({ weights: [fast[0], { atMs: MONDAY_10AM - HOUR, kg: 98 }] }))).toEqual([]);
    // Two weigh-ins three days apart say nothing about two weeks.
    expect(ids(person({ weights: [{ atMs: MONDAY_10AM - 3 * DAY, kg: 100 }, { atMs: MONDAY_10AM - HOUR, kg: 96 }] }))).toEqual([]);
    // Mentioned once: it stays away for two weeks after it was discussed.
    expect(ids(person({ weights: fast, discussed: { rapid_weight_loss: MONDAY_10AM - 5 * DAY } }))).toEqual([]);
  });

  it('insulin or a sulfonylurea: the signs of low blood sugar', () => {
    const f = item(person({ insulinOrSU: true }), 'low_blood_sugar');
    expect(f?.knowledgeId).toBe('guide.low_blood_sugar');
    expect(f?.text).toContain('signs of low blood sugar');
    expect(ids(person())).not.toContain('low_blood_sugar');
  });

  it('no weight for 7 days: ask for one', () => {
    expect(item(person({ weights: [] }), 'weigh_in')?.text).toBe('No weight has been logged yet. Ask for a current weight, once, without pressing.');
    expect(item(person({ weights: [{ atMs: MONDAY_10AM - 8 * DAY, kg: 90 }] }), 'weigh_in')?.text).toContain('No weight has been logged for 8 days.');
    expect(ids(person({ weights: [{ atMs: MONDAY_10AM - 6 * DAY, kg: 90 }] }))).toEqual([]);
  });

  it('a dose time that has come: ask whether it was taken, never tell them to take it', () => {
    expect(ids(person())).not.toContain('dose_due');
    const due = item(person({ nowMs: MONDAY_10AM + 12 * HOUR }), 'dose_due');
    expect(due?.text).toContain('The dose time the person set has come (Mon, Dec 7, 9:00 PM) and no dose is logged for it.');
    expect(due?.text).toContain('Ask whether they took it');
    expect(due?.text).toContain('Never tell them to take it');
    // Overdue by days.
    expect(item(person({ nowMs: MONDAY_10AM + 3 * DAY }), 'dose_due')?.text).toContain('Mon, Dec 7, 9:00 PM, 3 days ago');
    // A dose logged for it settles it; the next one comes a week later.
    const taken = { doses: [{ id: 'r1', atMs: MONDAY_10AM + 11 * HOUR, mg: 2.5 }] };
    expect(ids(person({ ...taken, nowMs: MONDAY_10AM + 12 * HOUR }))).not.toContain('dose_due');
    expect(dueSlot(person({ ...taken, nowMs: MONDAY_10AM + 7 * DAY + 12 * HOUR }))).toBe(MONDAY_10AM + 7 * DAY + 11 * HOUR);
    // Nothing while the course is paused, or without a schedule.
    expect(ids(person({ nowMs: MONDAY_10AM + 12 * HOUR, course: 'paused' }))).not.toContain('dose_due');
    expect(ids(person({ nowMs: MONDAY_10AM + 12 * HOUR, schedule: null }))).not.toContain('dose_due');
  });

  it('more than 12 weeks on treatment: eating enough and protein, only where the knowledge block has text for it', () => {
    const f = item(person({ startedOn: '2026-08-31' }), 'long_term_eating');
    expect(f?.knowledgeId).toBe('coping.no_appetite');
    expect(f?.text).toContain('More than 12 weeks on treatment');
    expect(ids(person({ startedOn: '2026-08-31', knowledge: ZEPBOUND_IDS.filter((k) => k !== 'coping.no_appetite') }))).toEqual([]);
    expect(ids(person({ startedOn: '2026-09-21' }))).toEqual([]);
  });

  it('a doctor visit in the memory notes: offer the summary', () => {
    const f = item(person({ memory: ['likes mornings', 'next doctor visit is on January 12'] }), 'doctor_visit');
    expect(f?.text).toBe('A memory note mentions a doctor visit ("next doctor visit is on January 12"). Offer to prepare the summary of their records for it.');
    expect(f?.knowledgeId).toBeNull();
    expect(ids(person({ memory: ['has an appointment with her endocrinologist on Friday'] }))).toEqual(['doctor_visit']);
    expect(ids(person({ memory: ['coffee makes the nausea worse'] }))).toEqual([]);
  });

  it('is ordered: what can dry a person out first, then the dose time, the days after a shot, an increase, then the rest', () => {
    const everything = person({
      nowMs: MONDAY_10AM + 2 * DAY,
      startedOn: '2026-11-30',
      insulinOrSU: true,
      doses: [
        { id: 'r1', atMs: MONDAY_10AM - 7 * DAY, mg: 2.5 },
        { id: 'r2', atMs: MONDAY_10AM, mg: 5 },
      ],
      symptoms: [{ atMs: MONDAY_10AM + DAY, kind: 'vomiting', grade: 2 }],
      weights: [],
      memory: ['takes birth control pills', 'doctor appointment next Tuesday'],
    });
    expect(ids(everything)).toEqual(['dehydration_watch', 'post_dose_stomach', 'dose_increase', 'birth_control', 'low_blood_sugar', 'basics_stomach', 'basics_fluids', 'basics_routine', 'weigh_in', 'doctor_visit']);
    for (const f of focusList(everything)) {
      expect(f.text.length).toBeGreaterThan(20);
      expect(f.knowledgeId === null || ZEPBOUND_IDS.includes(f.knowledgeId)).toBe(true);
    }
  });

  it('an item that was discussed is dropped for the day, and comes back', () => {
    const dose = { id: 'r1', atMs: MONDAY_10AM, mg: 2.5 };
    const day1 = MONDAY_10AM + DAY;
    expect(ids(person({ doses: [dose], nowMs: day1 + 4 * HOUR, discussed: { post_dose_stomach: day1 } }))).toEqual([]);
    expect(ids(person({ doses: [dose], nowMs: day1 + DAY, discussed: { post_dose_stomach: day1 } }))).toEqual(['post_dose_stomach']);
    // A standing point stays away longer.
    expect(QUIET_DAYS.low_blood_sugar).toBe(14);
    expect(ids(person({ insulinOrSU: true, discussed: { low_blood_sugar: MONDAY_10AM - 13 * DAY } }))).toEqual([]);
    expect(ids(person({ insulinOrSU: true, discussed: { low_blood_sugar: MONDAY_10AM - 14 * DAY } }))).toEqual(['low_blood_sugar']);
    // A new dose time is a new item, whatever was said about the last one.
    const late = person({ nowMs: MONDAY_10AM + 7 * DAY + 12 * HOUR, doses: [{ id: 'r1', atMs: MONDAY_10AM + 11 * HOUR, mg: 2.5 }], weights: [{ atMs: MONDAY_10AM + 7 * DAY, kg: 90 }] });
    expect(ids({ ...late, discussed: { dose_due: MONDAY_10AM + 12 * HOUR } })).toEqual(['dose_due']);
    expect(ids({ ...late, discussed: { dose_due: late.nowMs - 10 * MIN } })).toEqual([]);
  });
});

// ── Messages the agent starts ────────────────────────────────────────────────

function pro(over: Partial<ProactiveInput> = {}): ProactiveInput {
  return { ...person(), contact: 'normal', proactive: { sent: [], reminderSlotMs: null, day2DoseId: null, escalationAtMs: null }, ...over };
}
const MONDAY_9PM = MONDAY_10AM + 11 * HOUR;
const sent = (n: number, before: number, reason: 'day2_checkin' | 'dose_reminder' = 'day2_checkin') => Array.from({ length: n }, (_, i) => ({ atMs: before - (i + 1) * HOUR, reason }));

describe('when the agent may write first', () => {
  it('nothing before the medication is known, and nothing without a reason', () => {
    expect(proactiveDue(pro({ medicationSetAtMs: null }))).toBeNull();
    expect(proactiveDue(pro())).toBeNull();
  });

  it('a dose reminder at the dose time: once, and it never names the medication', () => {
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM - MIN }))).toBeNull();
    const due = proactiveDue(pro({ nowMs: MONDAY_9PM }));
    expect(due).toMatchObject({ reason: 'dose_reminder', mark: { reminderSlotMs: MONDAY_9PM }, focus: 'dose_due' });
    expect(due?.brief).toContain('Do not name the medication or the dose, and do not tell them to take it.');
    expect(due?.brief).not.toMatch(/zepbound|tirzepatide|mg/i);
    // Once per dose time.
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM + HOUR, proactive: { sent: [], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null } }))).toBeNull();
    // Not for a dose that is already logged, not while paused, not when the time is long past.
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM, doses: [{ id: 'r1', atMs: MONDAY_9PM - HOUR, mg: 2.5 }] }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM, course: 'paused' }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM + 13 * HOUR }))?.reason).not.toBe('dose_reminder');
  });

  it('the day after a weekly reminder with nothing logged: one light question whether it is done', () => {
    const reminded = { sent: [{ atMs: MONDAY_9PM, reason: 'dose_reminder' as const }], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null };
    const tuesdayNoon = MONDAY_10AM + DAY + 2 * HOUR;
    // Not the same evening, not before the check-in hours.
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM + 2 * HOUR, proactive: reminded }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: tuesdayNoon - 3 * HOUR, proactive: reminded }))).toBeNull();
    const due = proactiveDue(pro({ nowMs: tuesdayNoon, proactive: reminded }));
    expect(due).toMatchObject({ reason: 'dose_followup', mark: { followupSlotMs: MONDAY_9PM }, focus: 'dose_due' });
    expect(due?.brief).toContain('Do not tell them to take it, do not say what to do about a missed dose');
    expect(due?.brief).not.toMatch(/zepbound|tirzepatide|mg/i);
    // Once per dose time; not when it was logged, late or not; not when the dose came up that day.
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: { ...reminded, followupSlotMs: MONDAY_9PM } }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: reminded, doses: [{ id: 'r1', atMs: MONDAY_9PM + 3 * HOUR, mg: 2.5 }] }))?.reason).not.toBe('dose_followup');
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: reminded, discussed: { dose_due: tuesdayNoon - HOUR } }))).toBeNull();
    // A state saved before the follow-up existed has no followupSlotMs: it is asked once, as for null.
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: { ...reminded } }))?.reason).toBe('dose_followup');
    // Three days on it is not asked any more; not for a daily medication, not while paused.
    expect(proactiveDue(pro({ nowMs: tuesdayNoon + 2 * DAY, proactive: reminded }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: reminded, course: 'paused' }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: reminded, weekly: false, schedule: { kind: 'daily', time: '21:00' } }))?.reason).not.toBe('dose_followup');
    // It counts towards the weekly cap.
    expect(countsTowardsCap('dose_followup', true)).toBe(true);
    expect(proactiveDue(pro({ nowMs: tuesdayNoon, proactive: { ...reminded, sent: sent(4, tuesdayNoon) } }))).toBeNull();
  });

  it('no chasing: one unanswered message a day, and after two in a row only the dose reminders', () => {
    const dose = { id: 'r7', atMs: MONDAY_9PM, mg: 2.5 };
    const wednesdayNoon = MONDAY_10AM + 2 * DAY + 2 * HOUR;
    const base = { doses: [dose], proactive: { sent: [] as { atMs: number; reason: 'weigh_in' | 'dose_reminder' | 'day2_checkin' }[], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null, lastHeardMs: MONDAY_9PM } };
    expect(UNANSWERED_STOP).toBe(2);
    // A weigh-in ask that morning, not answered: the day-2 check-in waits for the next day.
    const morning = { ...base.proactive, sent: [{ atMs: wednesdayNoon - 4 * HOUR, reason: 'weigh_in' as const }] };
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: morning }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon + DAY, proactive: morning }))?.reason).toBe('day2_checkin');
    // Answered: it goes out the same day.
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: { ...morning, lastHeardMs: wednesdayNoon - 3 * HOUR } }))?.reason).toBe('day2_checkin');
    // Two unanswered: nothing but the reminder at the next dose time.
    const two = { ...base.proactive, sent: [{ atMs: MONDAY_9PM + DAY, reason: 'weigh_in' as const }, { atMs: MONDAY_9PM + 2 * DAY, reason: 'day2_checkin' as const }] };
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon + 2 * DAY, proactive: two }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: MONDAY_9PM + 7 * DAY, proactive: two }))?.reason).toBe('dose_reminder');
    // A state saved before the field existed holds nothing back.
    const { lastHeardMs: _gone, ...old } = morning;
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: old }))?.reason).toBe('day2_checkin');
  });

  it('quiet times: after the crisis card, right after the person wrote, while paused, and at "less"', () => {
    const dose = { id: 'r7', atMs: MONDAY_9PM, mg: 2.5 };
    const wednesdayNoon = MONDAY_10AM + 2 * DAY + 2 * HOUR;
    const base = { doses: [dose], proactive: { sent: [], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null } };
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon }))?.reason).toBe('day2_checkin');
    // The week after the crisis card: nothing routine, the dose reminder still goes out.
    expect(CRISIS_QUIET).toBe(7 * DAY);
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, lastCrisisMs: wednesdayNoon - DAY }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: MONDAY_9PM + 7 * DAY, lastCrisisMs: wednesdayNoon - DAY }))?.reason).toBe('dose_reminder');
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, lastCrisisMs: wednesdayNoon - 7 * DAY }))?.reason).toBe('day2_checkin');
    // "Talk later": nothing new within three hours of their last message.
    expect(QUIET_AFTER_HEARD).toBe(3 * HOUR);
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: { ...base.proactive, lastHeardMs: wednesdayNoon - 13 * MIN } }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: { ...base.proactive, lastHeardMs: wednesdayNoon - 3 * HOUR } }))?.reason).toBe('day2_checkin');
    // Paused: no weigh-in ask either.
    const noWeight = { schedule: null, weights: [{ atMs: MONDAY_10AM - 8 * DAY, kg: 90 }], medicationSetAtMs: MONDAY_10AM - 10 * DAY };
    expect(proactiveDue(pro({ ...noWeight }))?.reason).toBe('weigh_in');
    expect(proactiveDue(pro({ ...noWeight, course: 'paused' }))).toBeNull();
    // "Less": no stomach check-in and no weigh-in ask; the reminder and the follow-up stay.
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, contact: 'less' }))).toBeNull();
    expect(proactiveDue(pro({ ...noWeight, contact: 'less' }))).toBeNull();
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM, contact: 'less' }))?.reason).toBe('dose_reminder');
    const reminded = { sent: [], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null };
    expect(proactiveDue(pro({ nowMs: MONDAY_10AM + DAY + 2 * HOUR, proactive: reminded, contact: 'less' }))?.reason).toBe('dose_followup');
  });

  it('a day-2 check-in after a weekly shot, in the daytime, once per dose', () => {
    const dose = { id: 'r7', atMs: MONDAY_9PM, mg: 2.5 };
    const base = { doses: [dose], proactive: { sent: [], reminderSlotMs: MONDAY_9PM, day2DoseId: null, escalationAtMs: null } };
    const wednesdayNoon = MONDAY_10AM + 2 * DAY + 2 * HOUR;
    expect(proactiveDue(pro({ ...base, nowMs: MONDAY_10AM + DAY + 2 * HOUR }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon - 3 * HOUR }))).toBeNull();
    const due = proactiveDue(pro({ ...base, nowMs: wednesdayNoon }));
    expect(due).toMatchObject({ reason: 'day2_checkin', mark: { day2DoseId: 'r7' }, focus: 'post_dose_stomach' });
    expect(due?.brief).toContain('It is day 2 after their weekly shot.');
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, proactive: { ...base.proactive, day2DoseId: 'r7' } }))).toBeNull();
    // Not when the stomach already came up in that day's conversation. The day before does not count.
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, discussed: { post_dose_stomach: wednesdayNoon - HOUR } }))).toBeNull();
    expect(proactiveDue(pro({ ...base, nowMs: wednesdayNoon, discussed: { post_dose_stomach: MONDAY_10AM + DAY + 3 * HOUR } }))?.reason).toBe('day2_checkin');
  });

  it('a check-in in the week after a dose increase, once per increase', () => {
    const increaseAt = MONDAY_10AM - 5 * DAY;
    const base = { doseChanges: [{ atMs: increaseAt, fromMg: 2.5, toMg: 5 }], schedule: null };
    const due = proactiveDue(pro({ ...base, nowMs: MONDAY_10AM + 2 * HOUR }));
    expect(due).toMatchObject({ reason: 'escalation_checkin', mark: { escalationAtMs: increaseAt }, focus: 'dose_increase' });
    expect(due?.brief).toContain('Their dose went up 5 days ago (2.5 mg to 5 mg).');
    expect(proactiveDue(pro({ ...base, nowMs: MONDAY_10AM + 2 * HOUR, proactive: { sent: [], reminderSlotMs: null, day2DoseId: null, escalationAtMs: increaseAt } }))).toBeNull();
    // Too early in the week after it.
    expect(proactiveDue(pro({ doseChanges: [{ atMs: MONDAY_10AM - 2 * DAY, fromMg: 2.5, toMg: 5 }], schedule: null, nowMs: MONDAY_10AM + 2 * HOUR }))).toBeNull();
  });

  it('a weekly weigh-in ask: in the morning, when there is no weight for 7 days, at most once a week', () => {
    const base = { schedule: null, weights: [{ atMs: MONDAY_10AM - 8 * DAY, kg: 90 }], medicationSetAtMs: MONDAY_10AM - 10 * DAY };
    expect(proactiveDue(pro(base))).toMatchObject({ reason: 'weigh_in', focus: 'weigh_in' });
    expect(proactiveDue(pro({ ...base, nowMs: MONDAY_10AM + 4 * HOUR }))).toBeNull();
    expect(proactiveDue(pro({ ...base, weights: [{ atMs: MONDAY_10AM - 2 * DAY, kg: 90 }] }))).toBeNull();
    expect(proactiveDue(pro({ ...base, proactive: { sent: [{ atMs: MONDAY_10AM - 3 * DAY, reason: 'weigh_in' }], reminderSlotMs: null, day2DoseId: null, escalationAtMs: null } }))).toBeNull();
    // Not on the first day.
    expect(proactiveDue(pro({ ...base, medicationSetAtMs: MONDAY_10AM - HOUR }))).toBeNull();
  });

  it('at most 4 a week at contact level "normal", fewer at "less", more at "more"', () => {
    expect(WEEKLY_CAP).toEqual({ less: 2, normal: 4, more: 7 });
    const at = (contact: 'less' | 'normal' | 'more', already: number) =>
      proactiveDue(pro({ nowMs: MONDAY_9PM, contact, proactive: { sent: sent(already, MONDAY_9PM), reminderSlotMs: null, day2DoseId: null, escalationAtMs: null } }));
    expect(at('normal', 3)?.reason).toBe('dose_reminder');
    expect(at('normal', 4)).toBeNull();
    expect(at('normal', 9)).toBeNull();
    expect(at('less', 1)?.reason).toBe('dose_reminder');
    expect(at('less', 2)).toBeNull();
    expect(at('more', 6)?.reason).toBe('dose_reminder');
    expect(at('more', 7)).toBeNull();
    // Messages older than seven days do not count.
    expect(proactiveDue(pro({ nowMs: MONDAY_9PM, proactive: { sent: sent(6, MONDAY_9PM - 7 * DAY), reminderSlotMs: null, day2DoseId: null, escalationAtMs: null } }))?.reason).toBe('dose_reminder');
  });

  it('the one exception to the cap: the dose reminder of a medication taken every day', () => {
    expect(countsTowardsCap('dose_reminder', true)).toBe(true);
    expect(countsTowardsCap('dose_reminder', false)).toBe(false);
    expect(countsTowardsCap('weigh_in', false)).toBe(true);
    const daily = { weekly: false, schedule: { kind: 'daily' as const, time: '08:00' }, scheduleSetAtMs: MONDAY_10AM - 10 * DAY, medicationSetAtMs: MONDAY_10AM - 10 * DAY };
    // Seven reminders this week, and today's still goes out; check-ins are not starved by them either.
    const reminders = sent(7, MONDAY_10AM - DAY, 'dose_reminder');
    expect(proactiveDue(pro({ ...daily, proactive: { sent: reminders, reminderSlotMs: MONDAY_10AM - DAY - 2 * HOUR, day2DoseId: null, escalationAtMs: null } }))?.reason).toBe('dose_reminder');
    expect(proactiveDue(pro({ ...daily, weights: [], proactive: { sent: reminders, reminderSlotMs: MONDAY_10AM - 2 * HOUR, day2DoseId: null, escalationAtMs: null } }))?.reason).toBe('weigh_in');
    // With four check-ins already sent, only the reminder is left.
    const full = [...reminders, ...sent(4, MONDAY_10AM)];
    expect(proactiveDue(pro({ ...daily, weights: [], proactive: { sent: full, reminderSlotMs: MONDAY_10AM - 2 * HOUR, day2DoseId: null, escalationAtMs: null } }))).toBeNull();
  });

  it('moving the clock finds the first reason on the way, and only that one', () => {
    const state = pro();
    const at = (t: number): ProactiveInput => ({ ...state, nowMs: t });
    // +1 hour from 10:00: nothing. +1 day: the reminder at 9 PM.
    expect(firstProactive(at, MONDAY_10AM, MONDAY_10AM + HOUR)).toBeNull();
    const found = firstProactive(at, MONDAY_10AM, MONDAY_10AM + DAY);
    expect(found?.atMs).toBe(MONDAY_9PM);
    expect(found?.due.reason).toBe('dose_reminder');
    // After it was sent, a week of moving the clock sends at most 4 more at "normal".
    let p = { ...state, proactive: { ...state.proactive } };
    let clock = MONDAY_10AM;
    const reasons: string[] = [];
    for (let press = 0; press < 40; press++) {
      const target = clock + 6 * HOUR;
      const hit = firstProactive((t) => ({ ...p, nowMs: t }), clock, target);
      if (hit) {
        reasons.push(hit.due.reason);
        p = { ...p, proactive: { ...p.proactive, ...hit.due.mark, sent: [...p.proactive.sent, { atMs: hit.atMs, reason: hit.due.reason }] } };
      }
      clock = target;
    }
    // Ten days, no doses logged, no weights after the first day: reminders and weigh-in asks, never more than 4 in any 7 days.
    expect(reasons.length).toBeGreaterThan(1);
    const times = p.proactive.sent.map((x) => x.atMs);
    for (const t of times) expect(times.filter((x) => x <= t && t - x < 7 * DAY).length).toBeLessThanOrEqual(4);
  });
});
