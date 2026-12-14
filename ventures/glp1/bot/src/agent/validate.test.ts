/** Every field of the model's answer is checked; anything malformed is dropped and named. */
import { describe, expect, it } from 'vitest';
import { MONDAY_10AM, TZ } from './testkit';
import { cleanTime, parseAt, readSite, validateOutput } from './validate';

const ctx = { nowMs: MONDAY_10AM, tz: TZ };
const ok = (raw: unknown) => {
  const v = validateOutput(raw, ctx);
  if (!v.ok) throw new Error(v.why);
  return v.out;
};

describe('the answer as a whole', () => {
  it('is unusable without a reply', () => {
    expect(validateOutput('hello', ctx).ok).toBe(false);
    expect(validateOutput(null, ctx).ok).toBe(false);
    expect(validateOutput([], ctx).ok).toBe(false);
    expect(validateOutput({ reply: '   ', actions: [] }, ctx).ok).toBe(false);
    expect(validateOutput({ danger: 'none' }, ctx).ok).toBe(false);
    expect(validateOutput({ reply: 42 }, ctx).ok).toBe(false);
  });

  it('reads a well-formed answer', () => {
    const out = ok({ reply: ' Saved. ', danger: 'none', actions: [{ type: 'log_weight', value: 182.4, unit: 'lb' }], show: ['chart'], memory_note: ' likes mornings ' });
    expect(out).toEqual({ reply: 'Saved.', danger: 'none', actions: [{ type: 'log_weight', value: 182.4, unit: 'lb' }], dropped: [], show: ['chart'], memoryNote: 'likes mornings' });
  });

  it('fills in what is missing with nothing', () => {
    expect(ok({ reply: 'Hi' })).toEqual({ reply: 'Hi', danger: 'none', actions: [], dropped: [], show: [], memoryNote: null });
  });
});

describe('danger', () => {
  it('keeps the four values', () => {
    for (const d of ['none', 'contact_doctor', 'emergency', 'crisis']) expect(ok({ reply: 'x', danger: d }).danger).toBe(d);
  });
  it('reads a value the model made up as "contact_doctor", and a missing one as "none"', () => {
    expect(ok({ reply: 'x', danger: 'urgent' }).danger).toBe('contact_doctor');
    expect(ok({ reply: 'x', danger: 'HIGH' }).danger).toBe('contact_doctor');
    expect(ok({ reply: 'x', danger: 'Emergency' }).danger).toBe('emergency');
    expect(ok({ reply: 'x', danger: null }).danger).toBe('none');
    expect(ok({ reply: 'x', danger: '' }).danger).toBe('none');
    expect(ok({ reply: 'x', danger: true }).danger).toBe('none');
  });
});

describe('actions', () => {
  const MALFORMED: unknown[] = [
    'log_dose',
    null,
    {},
    { type: 'log_food', text: 'eggs' },
    { type: 'log_dose', amountMg: '2.5' },
    { type: 'log_dose', amountMg: -1 },
    { type: 'log_dose', amountMg: 5000 },
    { type: 'log_dose', site: 7 },
    { type: 'log_dose', at: 'yesterday' },
    { type: 'log_dose', at: '2026-12-09T21:00' },
    { type: 'log_weight', value: 182 },
    { type: 'log_weight', value: '182', unit: 'lb' },
    { type: 'log_weight', value: 182, unit: 'stone' },
    { type: 'log_weight', value: 182, unit: 'lb', at: '2027-13-40' },
    { type: 'log_symptom', kind: 'headache', grade: 1 },
    { type: 'log_symptom', kind: 'nausea', grade: 4 },
    { type: 'log_symptom', kind: 'nausea', grade: '2' },
    { type: 'log_symptom', kind: 'nausea', grade: 'unknown' },
    { type: 'save_question', text: '   ' },
    { type: 'save_question' },
    { type: 'set_contact', level: 'never' },
    { type: 'set_profile' },
    { type: 'set_profile', fields: 'adult' },
    { type: 'set_profile', fields: { medication: 'Trulicity' } },
    { type: 'set_profile', fields: { doseMg: '5' } },
    { type: 'set_profile', fields: { schedule: { kind: 'weekly', weekday: 7, time: '21:00' } } },
    { type: 'set_profile', fields: { schedule: { kind: 'weekly', weekday: 1, time: '25:00' } } },
    { type: 'set_profile', fields: { schedule: { kind: 'monthly', time: '21:00' } } },
    { type: 'set_profile', fields: { startedOn: '2026-02-30' } },
    { type: 'set_profile', fields: { startedOn: '2027-01-01' } },
    { type: 'set_profile', fields: { weightUnit: 'jin' } },
    { type: 'set_profile', fields: { adult: 'yes' } },
    { type: 'set_profile', fields: { courseStatus: 'done' } },
    { type: 'set_profile', fields: { name: 'Sam' } },
  ];

  it('keeps a symptom with no grade (null or left out) as one whose severity is not known', () => {
    const out = ok({ reply: 'x', actions: [{ type: 'log_symptom', kind: 'nausea' }, { type: 'log_symptom', kind: 'dizziness', grade: null }] });
    expect(out.actions).toEqual([{ type: 'log_symptom', kind: 'nausea', grade: null }, { type: 'log_symptom', kind: 'dizziness', grade: null }]);
    expect(out.dropped).toEqual([]);
  });

  it.each(MALFORMED.map((a) => [JSON.stringify(a), a]))('drops %s and says so', (_label, action) => {
    const out = ok({ reply: 'x', actions: [action] });
    expect(out.actions).toEqual([]);
    expect(out.dropped.length).toBeGreaterThan(0);
  });

  it('keeps the good ones beside a bad one', () => {
    const out = ok({ reply: 'x', actions: [{ type: 'log_weight', value: 182.4, unit: 'lb' }, { type: 'log_symptom', kind: 'nausea', grade: 9 }, { type: 'undo_last' }] });
    expect(out.actions).toEqual([{ type: 'log_weight', value: 182.4, unit: 'lb' }, { type: 'undo_last' }]);
    expect(out.dropped).toHaveLength(1);
  });

  it('keeps the good fields of a set_profile beside a bad one', () => {
    const out = ok({ reply: 'x', actions: [{ type: 'set_profile', fields: { medication: 'Zepbound', doseMg: 'a lot', weightUnit: 'kg' } }] });
    expect(out.actions).toEqual([{ type: 'set_profile', fields: { medication: 'Zepbound', weightUnit: 'kg' } }]);
    expect(out.dropped).toEqual(['your dose']);
  });

  it('accepts each of the nine brands and "other", and each kind of action', () => {
    for (const m of ['Wegovy', 'Ozempic', 'Zepbound', 'Mounjaro', 'Wegovy pill', 'Foundayo', 'Rybelsus', 'Ozempic pill', 'Saxenda', 'other']) {
      expect(ok({ reply: 'x', actions: [{ type: 'set_profile', fields: { medication: m } }] }).actions).toHaveLength(1);
    }
    const out = ok({
      reply: 'x',
      actions: [
        { type: 'set_profile', fields: { adult: true, doseMg: 2.5, schedule: { kind: 'weekly', weekday: 1, time: '9:00' }, startedOn: '2026-11-16', weightUnit: 'lb', insulinOrSU: false, courseStatus: 'paused' } },
        { type: 'log_dose', amountMg: 2.5, site: 'left thigh', at: '2026-12-06T21:00' },
        { type: 'log_weight', value: 82.5, unit: 'kg' },
        { type: 'log_symptom', kind: 'nausea', grade: 2 },
        { type: 'save_question', text: 'Can I change my dose day?' },
        { type: 'undo_last' },
        { type: 'set_contact', level: 'less' },
      ],
    });
    expect(out.dropped).toEqual([]);
    expect(out.actions).toHaveLength(7);
    expect(out.actions[0]).toMatchObject({ fields: { schedule: { kind: 'weekly', weekday: 1, time: '09:00' } } });
    expect(out.actions[1]).toMatchObject({ type: 'log_dose', amountMg: 2.5, site: 'thigh_l' });
  });

  it('takes at most eight at once', () => {
    const many = Array.from({ length: 12 }, () => ({ type: 'undo_last' }));
    const out = ok({ reply: 'x', actions: many });
    expect(out.actions).toHaveLength(8);
    expect(out.dropped).toHaveLength(1);
  });

  it('drops an actions field that is not a list', () => {
    const out = ok({ reply: 'x', actions: { type: 'undo_last' } });
    expect(out.actions).toEqual([]);
    expect(out.dropped).toHaveLength(1);
  });
});

describe('show and memory_note', () => {
  it('keeps the known cards, once each', () => {
    expect(ok({ reply: 'x', show: ['chart', 'pie', 'chart', 'week', 7, 'warning_signs', 'doctor_summary'] }).show).toEqual(['chart', 'week', 'warning_signs', 'doctor_summary']);
    expect(ok({ reply: 'x', show: 'chart' }).show).toEqual([]);
  });
  it('keeps a short note and nothing else', () => {
    expect(ok({ reply: 'x', memory_note: 42 }).memoryNote).toBeNull();
    expect(ok({ reply: 'x', memory_note: '' }).memoryNote).toBeNull();
    expect(ok({ reply: 'x', memory_note: 'a'.repeat(500) }).memoryNote).toHaveLength(160);
  });
});

describe('times', () => {
  it('reads a clock time without a zone as the person\'s own clock', () => {
    // Sunday 9:00 PM in New York is 02:00 UTC on Monday.
    expect(parseAt('2026-12-06T21:00', ctx)).toEqual({ ms: Date.UTC(2026, 11, 7, 2, 0) });
    expect(parseAt('2026-12-06 21:00:30', ctx)).toEqual({ ms: Date.UTC(2026, 11, 7, 2, 0) });
    expect(parseAt('2026-12-07T02:00:00Z', ctx)).toEqual({ ms: Date.UTC(2026, 11, 7, 2, 0) });
    expect(parseAt('2026-12-06T21:00:00-05:00', ctx)).toEqual({ ms: Date.UTC(2026, 11, 7, 2, 0) });
  });
  it('reads a day as noon of that day, and today as now', () => {
    expect(parseAt('2026-12-05', ctx)).toEqual({ ms: Date.UTC(2026, 11, 5, 17, 0) });
    expect(parseAt('2026-12-07', ctx)).toEqual({ ms: MONDAY_10AM });
  });
  it('refuses the future, the far past and nonsense', () => {
    expect(parseAt('2026-12-07T23:00', ctx)).toEqual({ error: 'future' });
    expect(parseAt('2024-01-01T10:00', ctx)).toEqual({ error: 'too_old' });
    expect(parseAt('last night', ctx)).toEqual({ error: 'unreadable' });
    expect(parseAt(1765000000000, ctx)).toEqual({ error: 'unreadable' });
  });
  it('cleans a time of day', () => {
    expect(cleanTime('9:05')).toBe('09:05');
    expect(cleanTime('21:00')).toBe('21:00');
    expect(cleanTime('24:00')).toBeNull();
    expect(cleanTime('9pm')).toBeNull();
  });
});

describe('injection sites', () => {
  it('reads the app\'s six sites from plain words', () => {
    expect(readSite('left thigh')).toBe('thigh_l');
    expect(readSite('right side of my stomach')).toBe('abd_r');
    expect(readSite('Left upper arm')).toBe('arm_l');
    expect(readSite('abd_l')).toBe('abd_l');
    expect(readSite('hip')).toBeNull();
  });
});
