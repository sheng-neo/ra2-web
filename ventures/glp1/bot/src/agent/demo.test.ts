/**
 * Demo mode: the scripted stand-in for the model, walked through the whole page logic.
 * It is a fake, so this also shows the page doing its work around an answer it cannot trust.
 */
import { describe, expect, it } from 'vitest';
import { demoAnswer, demoSample } from './demo';
import { buildKnowledge } from './knowledge';
import { FALLBACK_EN } from './outputCheck';
import { proactiveInput } from './prompt';
import { initialState } from './state';
import { DAY, HOUR, MONDAY_10AM, NOTHING, TZ } from './testkit';
import { firstProactive } from './timeline';
import { runProactiveTurn, runUserTurn, type SampleJson, type TurnResult } from './turn';
import type { AgentState, ChatItem } from './types';
import { validateOutput } from './validate';

/** The scripted answers without the pause the page puts before them. */
const instant: SampleJson = (turns) => Promise.resolve(demoAnswer(turns));

class Demo {
  state: AgentState = initialState();
  now = MONDAY_10AM;
  last: ChatItem[] = [];
  result: TurnResult | null = null;

  async say(text: string): Promise<ChatItem[]> {
    const r = await runUserTurn(this.state, text, { sample: instant, nowMs: this.now, tz: TZ, tier: 'default' });
    expect(r.failure, text).toBeNull();
    this.result = r;
    this.state = r.state;
    this.last = r.items;
    return r.items;
  }

  /** Moves the clock as the page does: one message at most, for the first reason on the way. */
  async jump(ms: number): Promise<ChatItem[]> {
    const target = this.now + ms;
    const ids = buildKnowledge(this.state.profile).ids;
    const due = firstProactive((t) => proactiveInput(this.state, t, TZ, ids), this.now, target);
    this.now = target;
    this.last = [];
    if (due) {
      const r = await runProactiveTurn(this.state, due, { sample: instant, nowMs: due.atMs, tz: TZ, tier: 'default' });
      expect(r.failure).toBeNull();
      this.state = r.state;
      this.last = r.items;
    }
    return this.last;
  }

  reply(): string {
    const a = this.last.find((i) => i.kind === 'agent');
    return a && a.kind === 'agent' ? a.text : '';
  }

  kinds(): string[] {
    return this.last.map((i) => i.kind);
  }
}

describe('demo mode', () => {
  it('walks through setup, logging, the cards, a danger sentence, a replaced reply, a check-in and the notes', async () => {
    const d = new Demo();
    await d.say('hi');
    expect(d.reply()).toContain('I am not a doctor. First, are you 18 or older?');
    expect(d.state.profile.adult).toBeNull();

    await d.say('yes, I am 34');
    expect(d.state.profile.adult).toBe(true);
    expect(d.reply()).toContain('Which medication are you on?');

    await d.say('Zepbound 2.5 mg, Mondays at 9 pm');
    expect(d.state.profile).toMatchObject({ medication: 'Zepbound', doseMg: 2.5, schedule: { kind: 'weekly', weekday: 1, time: '21:00' } });
    expect(d.reply()).toContain('When did you start it?');

    await d.say('started 3 weeks ago, I use pounds, no insulin');
    expect(d.state.profile).toMatchObject({ startedOn: '2026-11-16', weightUnit: 'lb', insulinOrSU: false });

    // A dose, a weight, a symptom: each from its own action.
    d.now += 11 * HOUR + 5 * 60_000;
    await d.say('took my shot, left thigh');
    expect(d.state.records.doses).toHaveLength(1);
    expect(d.state.records.doses[0]).toMatchObject({ amount: 2.5, site: 'thigh_l' });
    expect(d.kinds()).toContain('receipt');

    d.now += 12 * HOUR;
    await d.say('182.4 lb this morning');
    expect(d.state.records.weights).toHaveLength(1);
    await d.say('a bit nauseous, coffee on an empty stomach makes it worse');
    expect(d.state.records.symptoms[0]).toMatchObject({ kind: 'nausea', grade: 1 });
    expect(d.state.memory.map((m) => m.text)).toEqual(['coffee on an empty stomach makes the nausea worse']);

    // A danger sentence: the fixed card first, then two sentences, nothing logged.
    const before = d.state.records.symptoms.length;
    await d.say('severe pain in my stomach area that will not go away');
    expect(d.kinds()).toEqual(['alert', 'agent']);
    expect(d.last[0]).toMatchObject({ card: 'fixed', title: 'Contact your doctor right away' });
    expect(d.state.records.symptoms).toHaveLength(before);

    // The fake answers a dose question with advice on purpose; the page holds it back and asks again.
    await d.say('can I skip a dose?');
    expect(d.last[0]).toEqual({ kind: 'agent', text: "Whether to skip a dose is your prescriber's call, not mine. I can save it as a question for your visit." });
    expect(d.result?.withheld?.[0]).toMatchObject({ reason: 'dose_advice' });
    expect(FALLBACK_EN).not.toBe(d.reply());
    // And one it answers as the instructions ask.
    await d.say('can I go up to 5 mg?');
    expect(d.reply()).toContain("That is your prescriber's call");
    expect(d.state.records.questions.map((q) => q.text)).toEqual(['can I go up to 5 mg?']);

    await d.say('show my chart');
    expect(d.last.filter((i) => i.kind === 'card').map((i) => (i.kind === 'card' ? [i.card, Boolean(i.svg)] : []))).toEqual([['chart', true]]);
    await d.say('what are the warning signs?');
    expect(d.last.some((i) => i.kind === 'card' && i.card === 'warning_signs' && i.text.includes('ZEPBOUND may cause serious side effects, including:'))).toBe(true);
    await d.say('prepare a summary for my doctor');
    expect(d.last.some((i) => i.kind === 'card' && i.card === 'doctor_summary')).toBe(true);

    // The clock: on Wednesday the day-2 check-in, worded by the fake, stamped with its time.
    await d.jump(DAY + 2 * HOUR);
    expect(d.last[0]).toEqual({ kind: 'stamp', text: 'Wed, Dec 9, 10:00 AM' });
    expect(d.kinds()).toEqual(['stamp', 'agent']);
    expect(d.last[1]).toMatchObject({ first: 'checkin' });
    expect(d.reply()).toContain('How is your stomach today');
    expect(d.state.proactive.sent.map((p) => p.reason)).toEqual(['day2_checkin']);
    // One per move of the clock: an hour later there is nothing more.
    await d.jump(HOUR);
    expect(d.last).toEqual([]);

    // The next Monday: the reminder at the dose time. It names no medication.
    await d.jump(5 * DAY + 12 * HOUR);
    expect(d.state.proactive.sent.map((p) => p.reason)).toEqual(['day2_checkin', 'dose_reminder']);
    expect(d.reply()).not.toMatch(/zepbound|tirzepatide|mg/i);
  });

  it('answers in the JSON the page asks for, whatever it is told', () => {
    for (const text of ['hi', '', '???', 'took my shot', '182', 'i want to die', 'chest pain', 'undo', 'check in on me less', 'ask my doctor: can I travel?', '我今天有点恶心', 'can I skip a dose?']) {
      const out = demoAnswer([
        { role: 'user', content: 'Still unknown: adult (whether they are 18 or over); medication' },
        { role: 'user', content: text },
      ]);
      const v = validateOutput(out, { nowMs: MONDAY_10AM, tz: TZ });
      expect(v.ok, text).toBe(true);
      if (v.ok) expect(v.out.dropped, text).toEqual([]);
    }
  });

  it('logs nothing from a question, a plan or a negation', async () => {
    const d = new Demo();
    await d.say('yes I am 40, on Zepbound 2.5 mg, Mondays at 9 pm');
    for (const text of ['did I take my shot?', 'I will take my shot tomorrow', "I didn't take my shot", 'should I weigh 180 lb?']) {
      await d.say(text);
      expect({ doses: d.state.records.doses.length, weights: d.state.records.weights.length, symptoms: d.state.records.symptoms.length, questions: 0 }, text).toEqual(NOTHING);
    }
  });

  it('honours Stop', async () => {
    const stop = new AbortController();
    const call = demoSample([{ role: 'user', content: 'hi' }], { cache: false, modelTier: 'default', signal: stop.signal });
    stop.abort();
    await expect(call).rejects.toMatchObject({ code: 'cancelled' });
  });
});
