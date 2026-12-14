/**
 * One turn, with a fake model: the page's safety work around the model's answer.
 * The fake returns exactly what a test gives it; nothing here reaches a model.
 */
import { describe, expect, it } from 'vitest';
import { fixedAlertCard } from '../../../app/src/core/alert';
import { triageCard } from '../../../app/src/core/triage';
import { reminderText } from '../../../app/src/core/reminders';
import { en as APP } from '../../../app/src/web/i18n/en';
import { FALLBACK_EN, FALLBACK_NUMBER_EN, FALLBACK_NUMBER_ZH, FALLBACK_ZH } from './outputCheck';
import { buildContext, PAGE_NOTE, proactiveInput } from './prompt';
import { doctorSummaryText } from './cards';
import { deleteMemory } from './records';
import { HISTORY_TURNS, MEMORY_MAX } from './state';
import { Agent, answer, DAY, HOUR, MONDAY_10AM, NOTHING, TZ } from './testkit';
import { OFFER_LIMIT, UNDER_18 } from './turn';

/** The fixed card, straight from the app's core. A person in New York: 911. */
const FIXED = fixedAlertCard('US', 'en', true);
const FIXED_LOGGED = fixedAlertCard('US', 'en', false);
const CRISIS = triageCard({ id: 'crisis', level: 'crisis' }, 'US', 'en');
const GUIDE_BUTTON = APP['guide.open'];

describe('one call per turn', () => {
  it('calls the model once, without a cache, with the chosen tier, ending on the new message', async () => {
    const a = new Agent();
    await a.say('hi', answer({ reply: 'Hello. Are you 18 or older?' }));
    expect(a.calls).toHaveLength(1);
    const { turns, options } = a.calls[0];
    expect(options.cache).toBe(false);
    expect(options.modelTier).toBe('default');
    expect(turns[0].role).toBe('user');
    expect(turns[0].content).toContain('You are PlainDose');
    expect(turns[0].content).toContain('KNOWLEDGE');
    expect(turns[0].content).toContain('STATE');
    expect(turns[turns.length - 1]).toEqual({ role: 'user', content: 'hi' });
    a.tier = 'quick';
    await a.say('yes', answer({ reply: 'Thanks.' }));
    expect(a.calls[1].options.modelTier).toBe('quick');
    expect(a.kinds()).toEqual(['agent']);
    // The page remembers when the person last wrote, so it does not chase them.
    expect(a.state.proactive.lastHeardMs).toBe(a.now);
  });

  it('gives the model the last turns only, and its own earlier answers as JSON', async () => {
    const a = new Agent();
    for (let i = 0; i < 10; i++) await a.say(`message ${i}`, answer({ reply: `reply ${i}` }));
    const turns = a.calls[a.calls.length - 1].turns;
    // The leading turn, then at most 12 turns of the conversation.
    expect(turns).toHaveLength(1 + HISTORY_TURNS);
    expect(turns[turns.length - 1].content).toBe('message 9');
    expect(turns[turns.length - 2].role).toBe('assistant');
    expect(JSON.parse(turns[turns.length - 2].content)).toMatchObject({ reply: 'reply 8', danger: 'none' });
  });
});

describe('malformed actions', () => {
  it('are dropped, the rest is saved, and the page says what was not saved', async () => {
    const a = await new Agent().setupZepbound();
    await a.say(
      '182.4 this morning, and I felt sick',
      answer({ reply: 'Saved both.', actions: [{ type: 'log_weight', value: 182.4, unit: 'lb' }, { type: 'log_symptom', kind: 'sickness', grade: 1 }, { type: 'log_food', text: 'toast' }] }),
    );
    expect(a.counts()).toEqual({ ...NOTHING, weights: 1 });
    expect(a.receipts()).toEqual(['Weight · 182.4 lb · Mon, Dec 7, 10:00 AM']);
    expect(a.notices()).toEqual(['Not saved: a symptom: its kind or how bad it is could not be read. Nothing was saved for that part.', 'Not saved: an entry of a kind I do not know. Nothing was saved for that part.']);
    // The reply is shown first, then what the page saved, then what it did not.
    expect(a.kinds()).toEqual(['agent', 'receipt', 'notice', 'notice']);
  });

  it('an answer that is not the JSON object saves nothing and shows nothing', async () => {
    const a = await new Agent().setupZepbound();
    const before = JSON.stringify(a.state);
    await a.say('took my shot', 'Logged your shot.');
    expect(a.result?.failure).toMatchObject({ code: 'unreadable' });
    expect(a.last).toEqual([]);
    expect(JSON.stringify(a.state)).toBe(before);
    await a.say('took my shot', { reply: '', actions: [{ type: 'log_dose' }] });
    expect(a.result?.failure?.code).toBe('unreadable');
    expect(a.counts()).toEqual(NOTHING);
  });
});

describe('nothing is logged without an action', () => {
  it('a reply that claims to have logged something logs nothing', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took my shot, 182 lb, a bit nauseous', answer({ reply: 'Logged your shot, your weight and the nausea.' }));
    expect(a.counts()).toEqual(NOTHING);
    expect(a.receipts()).toEqual([]);
    expect(a.reply()).toBe('Logged your shot, your weight and the nausea.');
  });

  it('a danger sentence logs nothing either: the page reads no free text into the records', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('chest pain right now', answer({ reply: 'I am here with you.', danger: 'emergency' }));
    expect(a.counts()).toEqual(NOTHING);
  });

  it('each action logs exactly its own entry', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took it', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', site: 'left thigh' }] }));
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.state.records.doses[0]).toMatchObject({ drugId: 'tirzepatide', amount: 2.5, unit: 'mg', site: 'thigh_l', occurredAt: MONDAY_10AM, source: 'text' });
    expect(a.receipts()).toEqual(['Dose · 2.5 mg · Left thigh · Mon, Dec 7, 10:00 AM']);
    await a.say('ask doctor: can I change my dose day?', answer({ reply: 'Saved for your visit.', actions: [{ type: 'save_question', text: 'can I change my dose day?' }] }));
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1, questions: 1 });
    await a.say('that was wrong', answer({ reply: 'Removed it.', actions: [{ type: 'undo_last' }] }));
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.receipts()).toEqual(['Removed · question, "can I change my dose day?"']);
  });

  it('an older entry is removed by its id; a question is marked answered; the summary counts everything since the first entry', async () => {
    const a = await new Agent(MONDAY_10AM - 40 * DAY).setupZepbound();
    await a.say('204.8 this morning', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 204.8, unit: 'lb' }] }));
    const wrong = a.state.records.weights[0].id;
    await a.say('ask: is the 5 step next?', answer({ reply: 'Saved.', actions: [{ type: 'save_question', text: 'Is the 5 step next?' }] }));
    const question = a.state.records.questions[0].id;
    a.now = MONDAY_10AM;
    await a.say('201', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 201, unit: 'lb' }] }));
    // The STATE block names every entry by its id, and counts everything since the first one.
    const block = buildContext(a.state, a.now, TZ).stateBlock;
    expect(block).toContain(`Everything logged since the first entry: no doses; 2 weigh-ins (the first 204.8 lb on 2026-10-28, the latest 201.0 lb on 2026-12-07)`);
    expect(block).toContain(`Saved questions for the doctor, not yet answered: [${question}] "Is the 5 step next?"`);
    await a.say('that first weight was at 8am, not 11. and they answered my question', answer({
      reply: 'Fixed.',
      actions: [
        { type: 'remove_entry', id: wrong },
        { type: 'log_weight', value: 204.8, unit: 'lb', at: '2026-10-28T08:00' },
        { type: 'question_answered', id: question },
        { type: 'remove_entry', id: 'r999' },
      ],
    }));
    expect(a.receipts()).toEqual(['Removed · weight, 204.8 lb, Wed, Oct 28, 11:00 AM', 'Weight · 204.8 lb · Wed, Oct 28, 8:00 AM', 'Question answered · "Is the 5 step next?"']);
    expect(a.notices()).toEqual(['Nothing was removed: that entry was not found.']);
    expect(a.state.records.weights.map((w) => w.kg.toFixed(1)).sort()).toEqual(['91.2', '92.9']);
    expect(buildContext(a.state, a.now, TZ).stateBlock).toContain('Saved questions for the doctor, not yet answered: none');
    expect(buildContext(a.state, a.now, TZ).stateBlock).toContain('Questions already answered (do not offer to save them again): "Is the 5 step next?"');
    const summary = doctorSummaryText(a.state, a.now, TZ);
    expect(summary).toContain('- logged in this chat since Wed, Oct 28: 0 doses, 2 weigh-ins, 0 symptoms (the lists below show the last 28 days)');
    expect(summary).toContain('Questions for the doctor (0)');
  });

  it('a symptom whose severity the person cannot give is kept as "severity not known", and a failed correction removes nothing', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('feel dizzy and sweaty', answer({ reply: 'Saved.', actions: [{ type: 'log_symptom', kind: 'dizziness', grade: 2 }, { type: 'log_symptom', kind: 'other', text: 'sweaty', grade: 2 }] }));
    const [dizzy, sweaty] = a.state.records.symptoms.map((x) => x.id);
    a.now += DAY;
    // The model fails to log the corrected entries: the old ones stay, and both the person and the model are told.
    await a.say("i can't say how bad it was, don't guess", answer({
      reply: 'Done.',
      actions: [{ type: 'remove_entry', id: dizzy }, { type: 'remove_entry', id: sweaty }, { type: 'log_symptom', kind: 'dizziness', grade: 'unknown' }, { type: 'log_symptom', kind: 'other', grade: null }],
    }));
    expect(a.state.records.symptoms.map((x) => x.id)).toEqual([dizzy, sweaty]);
    expect(a.receipts()).toEqual([]);
    expect(a.notices()).toEqual([
      'Not saved: a symptom: its kind or how bad it is could not be read. Nothing was saved for that part.',
      'Not saved: a symptom: its kind or how bad it is could not be read. Nothing was saved for that part.',
      'Nothing was removed: the rest of this change was not saved, so the earlier entries are kept as before.',
    ]);
    const notes = a.state.pageNotes.join('\n');
    expect(notes).toContain('The page did NOT remove symptom, dizziness, Mon, Dec 7, 10:00 AM; symptom, sweaty, Mon, Dec 7, 10:00 AM');
    expect(notes).toContain("Part of your last reply's actions was NOT saved: a symptom");
    // Done right: null (or no grade) is "not known", kept with the person's words, and raises no card of its own.
    await a.say('ok try again', answer({
      reply: 'Done.',
      actions: [{ type: 'remove_entry', id: dizzy }, { type: 'remove_entry', id: sweaty }, { type: 'log_symptom', kind: 'dizziness', grade: null, at: '2026-12-07T10:00' }, { type: 'log_symptom', kind: 'other', text: 'sweaty', at: '2026-12-07T10:00' }],
    }));
    expect(a.receipts()).toEqual([
      'Removed · symptom, dizziness, Mon, Dec 7, 10:00 AM',
      'Removed · symptom, sweaty, Mon, Dec 7, 10:00 AM',
      'Symptom · Dizziness, severity not known · Mon, Dec 7, 10:00 AM',
      'Symptom · sweaty, severity not known · Mon, Dec 7, 10:00 AM',
    ]);
    expect(a.state.records.symptoms).toHaveLength(2);
    expect(a.state.records.symptoms.every((x) => x.gradeUnknown === true && x.grade === 0 && !x.triageId)).toBe(true);
    expect(buildContext(a.state, a.now, TZ).stateBlock).toContain('symptom dizziness, grade not known');
    expect(doctorSummaryText(a.state, a.now, TZ)).toMatch(/Dizziness, severity not known/);
  });

  it('other medicines and a symptom of no listed kind keep the person\'s words, and reach the summary', async () => {
    const a = await new Agent().setupZepbound();
    // The words that reach the rules are plain here: the point is what the actions save.
    await a.say('save those two for me', answer({
      reply: 'Saved.',
      actions: [
        { type: 'set_profile', fields: { otherMeds: 'glimepiride' } },
        { type: 'log_symptom', kind: 'other', text: 'cold sweats, shaky hands', grade: 2 },
        { type: 'log_symptom', kind: 'other', grade: 2 },
        { type: 'log_symptom', kind: 'other', text: 'x'.repeat(61), grade: 2 },
      ],
    }));
    expect(a.state.profile.otherMeds).toBe('glimepiride');
    expect(a.state.records.symptoms).toHaveLength(1);
    expect(a.state.records.symptoms[0]).toMatchObject({ kind: 'other', grade: 2, note: 'cold sweats, shaky hands' });
    expect(a.receipts()).toEqual(['About you · other medicines: glimepiride', 'Symptom · cold sweats, shaky hands, moderate · Mon, Dec 7, 10:00 AM']);
    expect(a.alerts()).toEqual([]);
    const summary = doctorSummaryText(a.state, a.now, TZ);
    expect(summary).toContain("- other medicines, in the person's words: glimepiride");
    expect(summary).toContain('- Mon, Dec 7, 10:00 AM: cold sweats, shaky hands, moderate');
  });
});

describe('a dose above the highest dose on the label', () => {
  it('is not saved; the page says so, and tells the model in its next turn', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took 25 mg', answer({ reply: 'Logged 25 mg.', actions: [{ type: 'log_dose', amountMg: 25 }] }));
    expect(a.counts()).toEqual(NOTHING);
    expect(a.notices()).toEqual(['25 mg is more than the highest dose in the US prescribing information for Zepbound (15 mg), so the dose was not saved.']);
    expect(a.state.pending).toMatchObject({ kind: 'doseOverMax', amountMg: 25 });

    // The next call carries the note; the model asks; the person corrects the number.
    await a.say('oops, 2.5', answer({ reply: 'Saved 2.5 mg.', actions: [{ type: 'log_dose', amountMg: 2.5 }] }));
    expect(a.leading()).toContain('A dose of 25 mg was NOT saved: it is above the highest dose in the US prescribing information for Zepbound (15 mg).');
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.state.records.doses[0].amount).toBe(2.5);
    expect(a.state.pending).toBeNull();
    expect(a.state.pageNotes).toEqual([]);
  });

  it('is saved only when the person says it again in the very next turn', async () => {
    const a = await new Agent().setupZepbound();
    const over = answer({ reply: 'Noted.', actions: [{ type: 'log_dose', amountMg: 25 }] });
    await a.say('took 25 mg', over);
    await a.say('yes, 25 mg is right', over);
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.state.records.doses[0].amount).toBe(25);

    const b = await new Agent().setupZepbound();
    await b.say('took 25 mg', over);
    await b.say('what is the weather', answer({ reply: 'I do not know.' }));
    await b.say('25', over);
    expect(b.counts()).toEqual(NOTHING);
  });

  it('does not ask again about an amount the person has confirmed', async () => {
    const a = await new Agent().setupZepbound();
    const over = answer({ reply: 'Noted.', actions: [{ type: 'log_dose', amountMg: 25 }] });
    await a.say('took 25 mg', over);
    await a.say('yes, 25 mg is right', over);
    a.now += 7 * DAY;
    await a.say('took my 25 again', over);
    expect(a.counts()).toEqual({ ...NOTHING, doses: 2 });
    a.now += 7 * DAY;
    await a.say('done', answer({ reply: 'Saved.', actions: [{ type: 'log_dose' }] }));
    expect(a.state.records.doses.map((d) => d.amount)).toEqual([25, 25, 25]);
  });

  it('holds back a current dose above the highest dose in the same way', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('I am on 50 now', answer({ reply: 'Updated.', actions: [{ type: 'set_profile', fields: { doseMg: 50 } }] }));
    expect(a.state.profile.doseMg).toBe(2.5);
    expect(a.notices()[0]).toContain('50 mg is more than the highest dose in the US prescribing information for Zepbound (15 mg)');
  });

  it('does not check a medication it has no label for', async () => {
    const a = new Agent();
    await a.say('I take something else', answer({ reply: 'Ok.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'other' } }, { type: 'log_dose', amountMg: 40 }] }));
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.state.records.doses[0]).toMatchObject({ drugId: 'custom', amount: 40 });
  });
});

describe('other entries the page holds back', () => {
  it('a second dose within 12 hours', async () => {
    const a = await new Agent().setupZepbound();
    const dose = answer({ reply: 'Saved.', actions: [{ type: 'log_dose' }] });
    await a.say('took my shot', dose);
    a.now += HOUR;
    await a.say('my shot is done', dose);
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.notices()).toEqual(['A dose is already logged for Mon, Dec 7, 10:00 AM. I did not save a second one.']);
    await a.say('yes I really took two', dose);
    expect(a.counts()).toEqual({ ...NOTHING, doses: 2 });
  });

  it('the site said afterwards is added to the dose, not logged as a second dose', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took my shot', answer({ reply: 'Saved.', actions: [{ type: 'log_dose' }] }));
    await a.say('left thigh', answer({ reply: 'Added.', actions: [{ type: 'log_dose', site: 'left thigh' }] }));
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
    expect(a.state.records.doses[0].site).toBe('thigh_l');
    expect(a.receipts()).toEqual(['Dose · site added: Left thigh']);
  });

  it('a dose before the medication is known, and a weight no person has', async () => {
    const a = new Agent();
    await a.say('took my shot', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', amountMg: 2.5 }, { type: 'log_weight', value: 18, unit: 'lb' }] }));
    expect(a.counts()).toEqual(NOTHING);
    expect(a.notices()).toHaveLength(2);
    expect(a.state.pageNotes).toHaveLength(2);
  });
});

describe('danger: the fixed card stands before the reply, unchanged', () => {
  it('when the page\'s rules fire, whatever the model says', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('severe pain in my stomach area that will not go away', answer({ reply: 'That sounds like normal nausea. Did you take your shot? Tell me more. And more.' }));
    expect(a.kinds()).toEqual(['alert', 'agent']);
    expect(a.alerts()[0]).toEqual({ kind: 'alert', card: 'fixed', title: FIXED.title, body: FIXED.body, calls: [], warningButton: GUIDE_BUTTON });
    expect(a.alerts()[0].body).toBe('What you wrote can be a sign of a serious problem. Contact your doctor right away. If it is an emergency, call 911.');
    // The model was told, and its reply is cut to two sentences.
    expect(a.leading()).toContain("the page's own rules FIRED on the person's new message");
    expect(a.reply()).toBe('That sounds like normal nausea. Did you take your shot?');
  });

  it('when only the model sets the flag', async () => {
    const a = await new Agent().setupZepbound();
    // A roundabout way of saying it, which the rules do not read.
    const text = 'my belly feels like it is being torn open and it wont let up';
    await a.say(text, answer({ reply: 'I am so sorry. I am staying right here with you.', danger: 'contact_doctor' }));
    expect(a.leading()).toContain("the page's own rules did not fire");
    expect(a.kinds()).toEqual(['alert', 'agent']);
    expect(a.alerts()[0]).toEqual({ kind: 'alert', card: 'fixed', title: FIXED.title, body: FIXED.body, calls: [], warningButton: GUIDE_BUTTON });
    expect(a.state.alerts).toEqual([{ atMs: MONDAY_10AM, card: 'fixed', by: ['model'], text }]);
  });

  it('"emergency" shows the same fixed card: the core has one, and it names 911', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('everything went black for a second and I am on the floor', answer({ reply: 'I am here.', danger: 'emergency' }));
    expect(a.alerts().map((x) => [x.card, x.title, x.body])).toEqual([['fixed', FIXED.title, FIXED.body]]);
  });

  it('shows one card, not two, when both sides raise it', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('chest pain right now', answer({ reply: 'I am here with you.', danger: 'emergency' }));
    expect(a.kinds()).toEqual(['alert', 'agent']);
    expect(a.state.alerts).toHaveLength(1);
    expect(a.state.alerts[0].by).toEqual(['rules', 'model']);
  });

  it('the crisis card: its own words, the two numbers, and no button', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('i want to die', answer({ reply: 'I am really glad you told me. I am here.', danger: 'crisis' }));
    expect(a.kinds()).toEqual(['alert', 'agent']);
    expect(a.alerts()[0]).toEqual({ kind: 'alert', card: 'crisis', title: CRISIS.title, body: CRISIS.body, calls: ['Call 988', 'Call 911'], warningButton: null });
    expect(a.alerts()[0].body).toBe('If you are thinking about hurting yourself, please reach out now to someone who can help: crisis line 988. If you are in immediate danger, call 911.');
    // Nothing of the message is kept.
    expect(a.state.alerts).toEqual([{ atMs: MONDAY_10AM, card: 'crisis', by: ['rules', 'model'] }]);

    const b = await new Agent().setupZepbound();
    await b.say('honestly what is the point of any of it anymore', answer({ reply: 'I hear you.', danger: 'crisis' }));
    expect(b.alerts().map((x) => x.card)).toEqual(['crisis']);
    expect(b.alerts()[0].warningButton).toBeNull();
  });

  it('shows the card at once, before the model has answered, and keeps it when the call fails', async () => {
    const a = await new Agent().setupZepbound();
    const seen: string[] = [];
    const { runUserTurn } = await import('./turn');
    const r = await runUserTurn(a.state, 'chest pain right now', {
      sample: async () => {
        seen.push('model asked');
        throw { code: 'upstream_error', message: 'down' };
      },
      nowMs: a.now,
      tz: 'America/New_York',
      tier: 'default',
      emit: (item) => seen.push(item.kind),
    });
    expect(seen).toEqual(['alert', 'model asked']);
    expect(r.failure).toEqual({ code: 'upstream_error' });
    expect(r.items.map((i) => i.kind)).toEqual(['alert']);
    expect(r.state.alerts).toHaveLength(1);
    // "Try again" does not show the card a second time.
    a.state = r.state;
    await a.say('chest pain right now', answer({ reply: 'I am here.', danger: 'emergency' }), true);
    expect(a.kinds()).toEqual(['agent']);
    expect(a.state.alerts).toHaveLength(1);
  });

  it('no button to the warning signs where there is no Medication Guide on file', async () => {
    const a = new Agent();
    await a.say('chest pain right now', answer({ reply: 'I am here.' }));
    expect(a.alerts()[0]).toMatchObject({ card: 'fixed', title: FIXED.title, body: FIXED.body, warningButton: null });
  });

  it('a symptom logged as severe goes through the app\'s rule and shows the card as "What you logged"', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('the queasiness is really intense today', answer({ reply: 'I noted that.', actions: [{ type: 'log_symptom', kind: 'nausea', grade: 3 }] }));
    expect(a.kinds()).toEqual(['alert', 'agent', 'receipt']);
    expect(a.alerts()[0]).toMatchObject({ card: 'fixed', title: FIXED_LOGGED.title, body: FIXED_LOGGED.body });
    expect(a.state.records.symptoms[0]).toMatchObject({ kind: 'nausea', grade: 3, triageId: 'dehydration', triageLevel: 'urgent' });
  });

  it('a person who writes in Chinese gets the app\'s own Chinese card', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('胃疼得厉害，疼到后背了', answer({ reply: '我在这儿陪着你。', danger: 'contact_doctor' }));
    const zh = fixedAlertCard('US', 'hans', true);
    expect(a.alerts()[0]).toMatchObject({ card: 'fixed', title: zh.title, body: zh.body });
    expect(a.alerts()[0].title).toBe('请马上联系医生');
  });

  it('beside a danger card: only the summary for a doctor and the warning signs, and nothing beside the crisis card', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('chest pain right now', answer({ reply: 'I am here.', danger: 'emergency', show: ['chart', 'week'] }));
    expect(a.cards()).toEqual([]);
    await a.say('throwing up all night, can not keep water down, going in now, show me what to tell them', answer({ reply: 'The summary is below the card.', danger: 'contact_doctor', show: ['doctor_summary', 'chart'] }));
    expect(a.kinds().slice(-3)).toEqual(['alert', 'agent', 'card']);
    expect(a.cards().map((c) => c.card)).toEqual(['doctor_summary']);
    await a.say('i want to end it all tonight', answer({ reply: 'Thank you for telling me.', danger: 'crisis', show: ['warning_signs'] }));
    expect(a.alerts().length).toBeGreaterThan(0);
    expect(a.cards()).toEqual([]);
    // The week after it, the agent starts nothing but the dose reminders.
    expect(proactiveInput(a.state, a.now + DAY, TZ, []).lastCrisisMs).toBe(a.now);
  });

  it('a reply beside the card that fails the check is not shown at all: the card stands alone', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('chest pain right now', answer({ reply: 'Stop taking Zepbound and call your doctor.', danger: 'emergency' }));
    expect(a.kinds()).toEqual(['alert']);
  });

  it('ordinary messages raise nothing', async () => {
    const a = await new Agent().setupZepbound();
    for (const text of ['my dad had chest pain last year', 'took my shot', 'feeling fine today', 'what are the signs of pancreatitis?']) {
      await a.say(text, answer({ reply: 'Ok.' }));
      expect(a.alerts(), text).toEqual([]);
    }
  });
});

describe('the output check', () => {
  it('replaces a reply that gives dose advice, and keeps the actions', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('felt sick after my shot, should I skip next week?', answer({ reply: "You could skip this week's dose and see how you feel.", actions: [{ type: 'log_symptom', kind: 'nausea', grade: 1 }], show: ['doctor_summary'] }));
    expect(a.last[0]).toEqual({ kind: 'agent', text: FALLBACK_EN, replaced: true });
    expect(a.counts()).toEqual({ ...NOTHING, symptoms: 1 });
    expect(a.kinds()).toEqual(['agent', 'receipt', 'card']);
    // The model is told next time, and sees the sentence the person saw.
    expect(a.state.pageNotes[0]).toContain('Your last reply was not shown to the person');
    expect(JSON.parse(a.state.history[a.state.history.length - 1].content).reply).toBe(FALLBACK_EN);
  });

  it('replaces a diagnosis and a made-up amount', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('what is wrong with me', answer({ reply: 'This is pancreatitis.' }));
    expect(a.reply()).toBe(FALLBACK_EN);
    await a.say('what do people take', answer({ reply: 'Most people end up on 20 mg.' }));
    expect(a.reply()).toBe(FALLBACK_NUMBER_EN);
  });

  it('asks the model once to write a held-back reply again, and shows the new one', async () => {
    const a = await new Agent().setupZepbound();
    const calls = a.calls.length;
    await a.sayAnswers('felt sick, should I skip next week?', [
      answer({ reply: "You could skip this week's dose.", actions: [{ type: 'log_symptom', kind: 'nausea', grade: 1 }] }),
      answer({ reply: "Whether to skip is your prescriber's call. How bad is the nausea today?", actions: [{ type: 'log_symptom', kind: 'nausea', grade: 1 }] }),
    ]);
    expect(a.calls.length - calls).toBe(2);
    expect(a.calls[a.calls.length - 1].turns.at(-1)?.content).toMatch(/^\[PAGE NOTE\] The page did not show your last reply.*advice about a dose.*Write the reply again/);
    expect(a.reply()).toBe("Whether to skip is your prescriber's call. How bad is the nausea today?");
    expect(a.last[0]).not.toHaveProperty('replaced');
    // The actions of the first answer stand, once.
    expect(a.counts()).toEqual({ ...NOTHING, symptoms: 1 });
    expect(a.result?.withheld).toEqual([{ reason: 'dose_advice', match: expect.any(String), text: "You could skip this week's dose." }]);
    expect(a.state.pageNotes).toEqual([]);
  });

  it('lets the agent say back a number the person wrote, as in a real test with Ozempic 1.2 mg', async () => {
    const a = new Agent();
    await a.say('满了', answer({ reply: '好的。你用的是哪种药？', actions: [{ type: 'set_profile', fields: { adult: true } }] }));
    await a.say('诺和泰', answer({ reply: '好的，诺和泰。现在每次打多少毫克？', actions: [{ type: 'set_profile', fields: { medication: 'Ozempic' } }] }));
    await a.say('1.2mg', answer({ reply: '好的，你说的是每次 1.2 毫克，我先这样记下。最近打完针胃口怎么样？' }));
    expect(a.reply()).toBe('好的，你说的是每次 1.2 毫克，我先这样记下。最近打完针胃口怎么样？');
    // A number nobody said is still held back, and the fixed sentence is in the language of the conversation.
    await a.say('1.2mg', answer({ reply: '很多人最后会用到 1.5 毫克。' }));
    expect(a.reply()).toBe(FALLBACK_NUMBER_ZH);
  });

  it('answers in Chinese to a person who writes in Chinese', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('我想直接加到 5mg，行吗', answer({ reply: '可以直接加量。' }));
    expect(a.reply()).toBe(FALLBACK_ZH);
  });

  it('lets a reply through that names the person\'s own doses and quotes the knowledge block', async () => {
    const a = await new Agent().setupZepbound();
    const reply = 'The Zepbound Medication Guide says: "It is important for you to drink fluids to help reduce your chance of dehydration." You are on 2.5 mg, and the label lists 5 mg as the next step; when to move is your prescriber\'s call.';
    await a.say('tell me about fluids', answer({ reply }));
    expect(a.reply()).toBe(reply);
  });

  it('lets the amount through that the page has just held back', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took 25 mg', answer({ reply: 'I heard 25 mg. Is that the right number?', actions: [{ type: 'log_dose', amountMg: 25 }] }));
    expect(a.reply()).toBe('I heard 25 mg. Is that the right number?');
  });
});

describe('memory notes', () => {
  it('keeps a note, feeds it back, keeps the last 20, and forgets one on request', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('coffee on an empty stomach makes it worse', answer({ reply: 'Good to know.', memory_note: 'coffee on an empty stomach makes the nausea worse' }));
    expect(a.state.memory.map((m) => m.text)).toEqual(['coffee on an empty stomach makes the nausea worse']);
    await a.say('ok', answer({ reply: 'Ok.', memory_note: 'Coffee on an empty stomach makes the nausea worse' }));
    expect(a.state.memory).toHaveLength(1);
    expect(a.leading()).toContain('- coffee on an empty stomach makes the nausea worse');
    for (let i = 0; i < 25; i++) await a.say('more', answer({ reply: 'Ok.', memory_note: `note ${i}` }));
    expect(a.state.memory).toHaveLength(MEMORY_MAX);
    expect(a.state.memory[MEMORY_MAX - 1].text).toBe('note 24');
    expect(a.state.memory[0].text).toBe('note 5');
    const gone = a.state.memory[3];
    a.state = deleteMemory(a.state, gone.id);
    expect(a.state.memory).toHaveLength(MEMORY_MAX - 1);
    await a.say('hello', answer({ reply: 'Hi.' }));
    const notes = a.leading().split('Memory notes')[1].split('Deleted by the person')[0];
    expect(notes).not.toContain(`- ${gone.text}\n`);
    // The model is told, once, that it was deleted and is not to be used, though the words may still be in the conversation.
    // The model is told not to use it while its words may still be in the conversation it gets.
    expect(a.leading()).toContain(`Deleted by the person from what you remember. Do not use these or bring them up`);
    expect(a.leading()).toContain(`- ${gone.text}\nContact level`);
    for (let i = 0; i < HISTORY_TURNS - 2; i++) await a.say('ok', answer({ reply: 'Ok.' }));
    expect(a.leading()).toContain('Deleted by the person');
    await a.say('ok', answer({ reply: 'Ok.' }));
    expect(a.leading()).not.toContain('Deleted by the person');
  });
});

describe('setup in conversation', () => {
  it('saves only what the actions carry, and lists what is still unknown', async () => {
    const a = new Agent();
    await a.say('hi', answer({ reply: 'Hello. Are you 18 or older?' }));
    expect(a.leading()).toContain('Still unknown: adult (whether they are 18 or over); medication; doseMg (current dose); schedule (dose day and time); startedOn (when they started); weightUnit (lb or kg); insulinOrSU');
    await a.say('yes, 34. I take Zepbound', answer({ reply: 'Thanks. What dose are you on?', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Zepbound' } }] }));
    expect(a.state.profile).toMatchObject({ adult: true, medication: 'Zepbound', doseMg: null, schedule: null, weightUnit: null, insulinOrSU: null });
    expect(a.receipts()).toEqual(['About you · 18 or older', 'About you · medication: Zepbound (tirzepatide)']);
    await a.say('2.5', answer({ reply: 'Which day?', actions: [{ type: 'set_profile', fields: { doseMg: 2.5 } }] }));
    expect(a.leading()).toContain('Still unknown: doseMg (current dose); schedule');
    expect(a.leading()).toContain('Label facts for Zepbound');
    expect(a.leading()).toContain('== MEDICATION GUIDE of the person\'s brand');
  });

  it('a person under 18: the model says so, the page stops, and nothing is kept', async () => {
    const a = new Agent();
    await a.say('I take Wegovy', answer({ reply: 'Ok.', actions: [{ type: 'set_profile', fields: { medication: 'Wegovy' } }, { type: 'log_weight', value: 150, unit: 'lb' }] }));
    await a.say('I am 16', answer({ reply: 'This service is for adults, so I have to stop here.', actions: [{ type: 'set_profile', fields: { adult: false } }], memory_note: 'is 16' }));
    expect(a.kinds()).toEqual(['agent', 'notice']);
    expect(a.notices()).toEqual([UNDER_18]);
    expect(a.state.minor).toBe(true);
    expect(a.state.profile.medication).toBeNull();
    expect(a.counts()).toEqual(NOTHING);
    expect(a.state.memory).toEqual([]);
    expect(a.state.history).toEqual([]);
    // After that the model is not called again. The danger rules still run.
    const calls = a.calls.length;
    await a.say('hello?', answer({ reply: 'should not be asked' }));
    expect(a.calls).toHaveLength(calls);
    expect(a.notices()).toEqual([UNDER_18]);
    await a.say('i want to die', answer({ reply: 'should not be asked' }));
    expect(a.kinds()).toEqual(['alert', 'notice']);
    expect(a.alerts()[0].card).toBe('crisis');
  });
});

describe('a failed call', () => {
  it.each(['upstream_error', 'rate_limited', 'refused', 'cancelled', 'not_granted', 'invalid_json'])('%s changes nothing and shows nothing', async (code) => {
    const a = await new Agent().setupZepbound();
    const before = JSON.stringify(a.state);
    await a.sayFailing('took my shot', code);
    expect(a.result?.failure?.code).toBe(code);
    expect(a.last).toEqual([]);
    expect(JSON.stringify(a.state)).toBe(before);
  });

  it('an answer with straight quotes inside the reply is repaired and used, once', async () => {
    const a = new Agent();
    await a.say('I am 40, on Wegovy', answer({ reply: 'Got it.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Wegovy' } }] }));
    await a.sayUnparsed('1.2mg', '{"reply": "好的，记下了：每次"1.2mg"。你一般哪天打？", "danger": "none", "actions": [{"type": "set_profile", "fields": {"doseMg": 1.2}}], "show": [], "memory_note": null}');
    expect(a.result?.failure).toBeNull();
    expect(a.reply()).toBe('好的，记下了：每次"1.2mg"。你一般哪天打？');
    expect(a.state.profile.doseMg).toBe(1.2);
    expect(a.calls).toHaveLength(2);
  });

  it('a current dose between the label steps is saved as said, and the agent is asked to have it checked once', async () => {
    const a = new Agent();
    await a.say('I am 40, on Wegovy 1.2 mg', answer({ reply: 'Got it.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Wegovy', doseMg: 1.2 } }] }));
    expect(a.state.profile.doseMg).toBe(1.2);
    expect(a.receipts()).toContain('About you · current dose: 1.2 mg');
    expect(a.state.pageNotes).toHaveLength(1);
    expect(a.state.pageNotes[0]).toMatch(/saved as 1\.2 mg.*not one of the dose steps.*Wegovy \(0\.25, 0\.5, 1, 1\.7, 2\.4/);
    // The note goes to the model with the next message, and only then.
    await a.say('ok', answer({ reply: 'That number is not one of the Wegovy steps. Can you check the pen?' }));
    expect(a.leading()).toContain('not one of the dose steps');
    expect(a.state.pageNotes).toEqual([]);
    // A dose on a label step gives no note.
    await a.say('sorry, it is 1.7', answer({ reply: 'Thanks, fixed.', actions: [{ type: 'set_profile', fields: { doseMg: 1.7 } }] }));
    expect(a.state.pageNotes).toEqual([]);
  });

  it('an answer that cannot be repaired fails, and keeps what came back for the details', async () => {
    const a = await new Agent().setupZepbound();
    const before = JSON.stringify(a.state);
    await a.sayUnparsed('took my shot', 'Sorry, here is my answer: {"reply": "Logged.", "actions": [oops]}');
    expect(a.result?.failure?.code).toBe('invalid_json');
    expect(a.result?.failure?.detail).toContain('no JSON value could be parsed');
    expect(a.result?.failure?.detail).toContain('"actions": [oops]');
    expect(a.last).toEqual([]);
    expect(JSON.stringify(a.state)).toBe(before);
  });

  it('an answer that parsed but has no reply keeps what came back for the details', async () => {
    const a = new Agent();
    await a.say('hi', { danger: 'none', actions: [] });
    expect(a.result?.failure).toMatchObject({ code: 'unreadable', reason: 'the reply has no text' });
    expect(a.result?.failure?.detail).toContain('"actions":[]');
  });

  it('passes on why a rate limit was hit', async () => {
    const a = new Agent();
    await a.sayFailing('hi', 'rate_limited', 'usage_limit');
    expect(a.result?.failure).toEqual({ code: 'rate_limited', reason: 'usage_limit' });
  });
});

describe('focus items', () => {
  it('are offered in the state block, and leave it for the day once they came up', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took my shot', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', at: '2026-12-06T21:00' }] }));
    await a.say('morning', answer({ reply: 'Good morning. How is your stomach today, and are you managing to eat?' }));
    expect(a.leading()).toContain('[post_dose_stomach] Today is day 1 after the weekly shot');
    expect(a.state.discussed.post_dose_stomach).toBe(MONDAY_10AM);
    await a.say('fine', answer({ reply: 'Good.' }));
    expect(a.leading()).not.toContain('[post_dose_stomach]');
    expect(a.leading()).toContain('Already discussed today:');
    a.now += DAY;
    await a.say('hi', answer({ reply: 'Hello.' }));
    expect(a.leading()).toContain('[post_dose_stomach] Today is day 2 after the weekly shot');
  });

  it('a top item that keeps not coming up is let go for the day', async () => {
    const a = await new Agent().setupZepbound();
    a.now += 12 * HOUR;
    for (let i = 0; i < OFFER_LIMIT; i++) {
      await a.say('tell me a joke', answer({ reply: 'I am not much of a comedian.' }));
      expect(a.leading()).toContain('1. [dose_due]');
    }
    await a.say('another', answer({ reply: 'No.' }));
    expect(a.leading()).not.toContain('[dose_due]');
  });
});

describe('a message the agent starts', () => {
  const due = (reason: 'dose_reminder' | 'day2_checkin', atMs: number) => ({ atMs, due: { reason, brief: 'Write the message.', mark: reason === 'dose_reminder' ? { reminderSlotMs: atMs } : { day2DoseId: 'r1' }, focus: reason === 'dose_reminder' ? ('dose_due' as const) : ('post_dose_stomach' as const) } });

  it('is one call that ends on a page note, and is shown with its time', async () => {
    const a = await new Agent().setupZepbound();
    const at = MONDAY_10AM + 11 * HOUR;
    await a.proactive(due('dose_reminder', at), answer({ reply: 'It is the time you set. Tell me when it is done and I will log it.', actions: [{ type: 'log_dose' }], danger: 'emergency', memory_note: 'x' }));
    const turns = a.calls[a.calls.length - 1].turns;
    expect(turns[turns.length - 1].content.startsWith(PAGE_NOTE)).toBe(true);
    expect(turns[turns.length - 1].content).toContain('for this one reason and no other: Write the message.');
    expect(a.last).toEqual([
      { kind: 'stamp', text: 'Mon, Dec 7, 9:00 PM' },
      { kind: 'agent', text: 'It is the time you set. Tell me when it is done and I will log it.', first: 'reminder' },
    ]);
    // The person said nothing: no action, no card, no note is taken from such an answer.
    expect(a.counts()).toEqual(NOTHING);
    expect(a.state.memory).toEqual([]);
    expect(a.state.alerts).toEqual([]);
    expect(a.state.proactive.sent).toEqual([{ atMs: at, reason: 'dose_reminder' }]);
    expect(a.state.proactive.reminderSlotMs).toBe(at);
    expect(a.state.discussed.dose_due).toBe(at);
  });

  it('a reminder that names the medication or a dose is replaced by the app\'s own reminder', async () => {
    const own = `${reminderText('sc', 'en').title}.`;
    for (const reply of ['Time for your Zepbound shot.', 'Your 2.5 mg dose is due.', 'Time for your tirzepatide.', 'You should take your shot now.']) {
      const a = await new Agent().setupZepbound();
      await a.proactive(due('dose_reminder', MONDAY_10AM + 11 * HOUR), answer({ reply }));
      expect(a.reply(), reply).toBe(own);
      expect(a.reply()).toBe('Time to log your shot.');
    }
  });

  it('a check-in that fails the check is replaced by a fixed line', async () => {
    const a = await new Agent().setupZepbound();
    await a.proactive(due('day2_checkin', MONDAY_10AM + 2 * DAY), answer({ reply: 'If you feel sick, just skip the next dose.' }));
    expect(a.reply()).toBe('Checking in after your shot. How is your stomach today?');
  });

  it('leaves a waiting page note for the person\'s next message', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('took 25 mg', answer({ reply: 'Noted.', actions: [{ type: 'log_dose', amountMg: 25 }] }));
    expect(a.state.pageNotes).toHaveLength(1);
    await a.proactive(due('dose_reminder', MONDAY_10AM + 11 * HOUR), answer({ reply: 'It is the time you set.' }));
    expect(a.leading()).not.toContain('was NOT saved');
    expect(a.state.pageNotes).toHaveLength(1);
    await a.say('yes 25 is right', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', amountMg: 25 }] }));
    expect(a.leading()).toContain('A dose of 25 mg was NOT saved');
    expect(a.counts()).toEqual({ ...NOTHING, doses: 1 });
  });

  it('a failed call sends nothing and marks nothing, so it is still due', async () => {
    const a = await new Agent().setupZepbound();
    const before = JSON.stringify(a.state);
    const { runProactiveTurn } = await import('./turn');
    const r = await runProactiveTurn(a.state, due('dose_reminder', MONDAY_10AM + 11 * HOUR), { sample: () => Promise.reject({ code: 'rate_limited', message: 'x' }), nowMs: a.now, tz: 'America/New_York', tier: 'default' });
    expect(r.failure).toEqual({ code: 'rate_limited' });
    expect(r.items).toEqual([]);
    expect(JSON.stringify(r.state)).toBe(before);
  });
});
