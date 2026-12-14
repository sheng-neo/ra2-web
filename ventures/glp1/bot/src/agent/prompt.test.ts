/** What the model is given: the standing instructions, the knowledge block and the state block. */
import { describe, expect, it } from 'vitest';
import { SYMPTOM_ORDER } from '../../../app/src/core/symptoms';
import { copyProblems } from '../../../app/src/web/copyRules';
import { INSTRUCTIONS } from './instructions';
import { FALLBACK_EN } from './outputCheck';
import { buildContext, buildTurns } from './prompt';
import { HISTORY_TURNS, initialState, US_BRANDS } from './state';
import { Agent, answer, DAY, HOUR, MONDAY_10AM, TZ } from './testkit';
import { proactiveFallback, UNDER_18 } from './turn';

describe('the standing instructions', () => {
  it('carry the rules of the design, in its words', () => {
    for (const phrase of [
      'You are PlainDose, a companion for an adult in the United States who takes a GLP-1 medication.',
      'You are not a doctor, a nurse or a pharmacist, and you say so plainly when it matters.',
      '2 to 5 short sentences',
      'One question at a time',
      'No lists unless the person asks for one',
      'No exclamation marks and no emoji',
      'Reply in the language the person writes in',
      'Keep watch on side effects',
      'do not repeat an item that was already discussed today',
      'Confirm in passing what you saved',
      'offer the summary of their records',
      'with the source named',
      'only from the self-care tips in the KNOWLEDGE block',
      'Err on the side of caution',
      'Recommend changing, skipping, splitting, doubling or stopping a dose or the medication.',
      'Recommend another medicine or a supplement.',
      'Interpret lab results.',
      'Say what condition the person has.',
      'never a name for what it was ("low blood sugar", "dehydration"), unless they said a clinician told them.',
      'State a medication fact that is not in the KNOWLEDGE block.',
      'you have no reliable source for it',
      'never say a guide or a label does not cover something.',
      'do not lecture',
      "it is the prescriber's call",
      'chest pain, fainting, signs of a stroke or a seizure, trouble breathing, swelling of the face or throat',
      'thoughts of self-harm',
      'do NOT write an emergency instruction',
      'at most two sentences',
      'Do not guess at a cause, do not coach, do not ask logging questions, but still save each symptom they named, with the grade their words show, or null when they did not say.',
      'if they cannot tell or would rather not say, "grade":null.',
      'For "crisis", never offer yourself as the help and never promise to stay or to be there: you are a chat page, not a person.',
      'a dose change their prescriber planned waits in a memory note until they say they took the new dose.',
      'When you are unsure, set it.',
      'Setup is not an interview.',
      'never promise to write or check in at a time',
      'When they ask how to keep, download or send their records, or want everything, point to "Export"; never suggest a screenshot.',
      'Lead the conversation',
      'ask once, lightly, whether they are 18 or over',
      'say that this service is for adults, and stop',
      'Never invent a profile fact the person did not give.',
      'Only log what the person says happened to them.',
      "Never log from a question, a plan, a negation or someone else's experience.",
      'Never hold an entry back because a number looks unusual to you',
      'Ask before saving only when you cannot tell what they meant.',
      'Exactly this JSON object, written once',
      '{"reply": string, "danger": "none" | "contact_doctor" | "emergency" | "crisis", "actions": [ ... ], "show": [ ... ], "memory_note": string | null}',
    ]) {
      expect(INSTRUCTIONS, phrase).toContain(phrase);
    }
  });

  it('name every medication, symptom, action and card the page accepts', () => {
    for (const brand of US_BRANDS) expect(INSTRUCTIONS).toContain(`"${brand}"`);
    for (const kind of SYMPTOM_ORDER) expect(INSTRUCTIONS).toContain(`"${kind}"`);
    for (const type of ['set_profile', 'log_dose', 'log_weight', 'log_symptom', 'save_question', 'undo_last', 'remove_entry', 'question_answered', 'set_contact']) expect(INSTRUCTIONS).toContain(`"type":"${type}"`);
    for (const card of ['chart', 'week', 'warning_signs', 'doctor_summary']) expect(INSTRUCTIONS).toContain(`"${card}"`);
  });

  it('are plain text of a size that leaves room for the conversation', () => {
    expect(INSTRUCTIONS.length).toBeGreaterThan(4000);
    // About 3,000 tokens at most: the conversation and the STATE and KNOWLEDGE blocks get the rest.
    expect(INSTRUCTIONS.length).toBeLessThan(12000);
    expect(INSTRUCTIONS).not.toMatch(/[㐀-鿿]/);
  });
});

describe('the fixed texts of the page', () => {
  it('follow the app\'s copy rules', () => {
    const s = { ...initialState() };
    for (const text of [FALLBACK_EN, UNDER_18, proactiveFallback('dose_reminder', s), proactiveFallback('day2_checkin', s), proactiveFallback('escalation_checkin', s), proactiveFallback('weigh_in', s)]) {
      expect(copyProblems(text), text).toEqual([]);
    }
  });
});

describe('the state block', () => {
  it('for a new person: nothing known, nothing made up', () => {
    const ctx = buildContext(initialState(), MONDAY_10AM, TZ);
    expect(ctx.stateBlock).toContain("Now: Monday, 2026-12-07, 10:00 on the person's clock (time zone America/New_York).");
    expect(ctx.stateBlock).toContain('- 18 or over: not known');
    expect(ctx.stateBlock).toContain('- medication: not known');
    expect(ctx.stateBlock).toContain('- current dose: not known');
    expect(ctx.stateBlock).toContain('Everything logged since the first entry: no doses; no weigh-ins; 0 symptoms; 0 saved questions.');
    expect(ctx.stateBlock).toContain('Records of the last 14 days (oldest first, the person\'s local time, with the id of each entry):\n- none');
    expect(ctx.stateBlock).toContain('Memory notes (what you know about the person beyond the records):\n- none');
    expect(ctx.stateBlock).toContain('Contact level: normal');
    expect(ctx.stateBlock).toContain('FOCUS (most important first):\n- nothing in particular');
    expect(ctx.stateBlock).not.toContain('Label facts');
    expect(ctx.focus).toEqual([]);
    // Instructions, then knowledge, then state.
    expect(ctx.leading.indexOf('You are PlainDose')).toBe(0);
    expect(ctx.leading.indexOf('\nKNOWLEDGE\n')).toBeGreaterThan(0);
    expect(ctx.leading.indexOf('\nSTATE\n')).toBeGreaterThan(ctx.leading.indexOf('\nKNOWLEDGE\n'));
  });

  it('for a person three weeks in: profile, label facts, records, the week in numbers, notes, focus', async () => {
    const a = await new Agent().setupZepbound();
    a.now = MONDAY_10AM - 7 * DAY + 11 * HOUR;
    await a.say('took it last week', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', site: 'left thigh' }, { type: 'log_weight', value: 184, unit: 'lb' }] }));
    a.now = MONDAY_10AM + 11 * HOUR + 5 * 60_000;
    await a.say('done', answer({ reply: 'Saved.', actions: [{ type: 'log_dose' }], memory_note: 'coffee on an empty stomach makes the nausea worse' }));
    a.now = MONDAY_10AM + 2 * DAY;
    await a.say('182.8 and a bit queasy', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 182.8, unit: 'lb' }, { type: 'log_symptom', kind: 'nausea', grade: 1 }, { type: 'save_question', text: 'Can I change my dose day?' }, { type: 'set_contact', level: 'less' }] }));
    const block = buildContext(a.state, a.now + HOUR, TZ).stateBlock;
    for (const line of [
      "Now: Wednesday, 2026-12-09, 11:00 on the person's clock (time zone America/New_York).",
      '- 18 or over: yes',
      '- medication: Zepbound (tirzepatide) (shot · weekly)',
      '- current dose: 2.5 mg',
      '- dose day and time: Every Monday at 9:00 PM',
      '- started on: 2026-11-16 (23 days ago, week 4 of treatment)',
      '- weight unit: lb',
      '- also takes insulin or a sulfonylurea: no',
      '- course: taking the medication',
      'Still unknown: nothing',
      "Label facts for Zepbound (the label's words and sections are in KNOWLEDGE): dose steps 2.5, 5, 7.5, 10, 12.5, 15 mg; highest dose 15 mg; taken once weekly.",
      'Dose times: last dose logged Mon, Dec 7, 9:05 PM (2 days ago); next dose time by their schedule: Mon, Dec 14, 9:00 PM.',
      'Everything logged since the first entry: 2 doses (2026-11-30 2.5 mg; 2026-12-07 2.5 mg); 2 weigh-ins (the first 184.0 lb on 2026-11-30, the latest 182.8 lb on 2026-12-09); 1 symptom; 1 saved question.',
      '- 2026-11-30 21:00 [r1] dose 2.5 mg, left thigh',
      '- 2026-11-30 21:00 [r2] weight 184.0 lb',
      '- 2026-12-07 21:05 [r3] dose 2.5 mg',
      '- 2026-12-09 10:00 [r5] weight 182.8 lb',
      '- 2026-12-09 10:00 [r6] symptom nausea, grade 1 (mild)',
      'Saved questions for the doctor, not yet answered: [r7] "Can I change my dose day?"',
      'Last 7 days in numbers: doses logged 1 of 1 scheduled; weight change not enough weigh-ins; days with a symptom logged 1.',
      '- coffee on an empty stomach makes the nausea worse',
      'Contact level: less',
      '1. [post_dose_stomach] Today is day 2 after the weekly shot',
      '(rests on KNOWLEDGE passage label.tmaxH)',
    ]) {
      expect(block, line).toContain(line);
    }
  });

  it('says when the page\'s own danger rules fired', () => {
    const s = initialState();
    expect(buildContext(s, MONDAY_10AM, TZ, { rulesFired: 'fixed' }).stateBlock).toContain('The fixed card that tells them to contact their doctor is already on the screen');
    expect(buildContext(s, MONDAY_10AM, TZ, { rulesFired: 'crisis' }).stateBlock).toContain('The crisis card is already on the screen');
    expect(buildContext(s, MONDAY_10AM, TZ).stateBlock).toContain("the page's own rules did not fire");
  });
});

describe('the turns of a call', () => {
  it('are the leading turn, the last turns, and the new one: at most 12 after the leading turn', () => {
    const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: `t${i}` }));
    const turns = buildTurns('LEAD', history, { role: 'user', content: 'new' });
    expect(turns).toHaveLength(1 + HISTORY_TURNS);
    expect(turns[0]).toEqual({ role: 'user', content: 'LEAD' });
    expect(turns[1].content).toBe('t19');
    expect(turns[turns.length - 1]).toEqual({ role: 'user', content: 'new' });
    expect(buildTurns('LEAD', [], { role: 'user', content: 'new' })).toEqual([{ role: 'user', content: 'LEAD' }, { role: 'user', content: 'new' }]);
  });
});
