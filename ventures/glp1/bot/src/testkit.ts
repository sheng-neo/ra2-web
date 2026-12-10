/** A scripted chat for the tests: one person, a fake clock, the replies collected. */
import { handle, initialState } from './engine';
import type { BotState, Button, Reply } from './types';

export const TZ = 'America/New_York';
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** Monday 2026-12-07, 10:00 in New York. */
export const MONDAY_10AM = Date.UTC(2026, 11, 7, 15, 0);

export class Chat {
  state: BotState = initialState();
  now: number;
  /** Replies of the last call. */
  last: Reply[] = [];
  /** Every reply so far, with when it was sent. */
  log: { at: number; reply: Reply }[] = [];

  constructor(now = MONDAY_10AM) {
    this.now = now;
  }

  private take(replies: Reply[]): Reply[] {
    this.last = replies;
    for (const reply of replies) this.log.push({ at: this.now, reply });
    return replies;
  }

  say(text: string): Reply[] {
    const r = handle(this.state, { type: 'text', text }, this.now, TZ);
    this.state = r.state;
    return this.take(r.replies);
  }

  /** Presses the button of the last replies whose label is given. */
  press(label: string): Reply[] {
    const button = this.buttons().find((b) => b.label === label);
    if (!button) throw new Error(`no button "${label}" among: ${this.buttons().map((b) => b.label).join(' | ')}`);
    return this.pressId(button.id);
  }

  pressId(id: string): Reply[] {
    const r = handle(this.state, { type: 'button', id }, this.now, TZ);
    this.state = r.state;
    return this.take(r.replies);
  }

  tick(): Reply[] {
    const r = handle(this.state, { type: 'tick' }, this.now, TZ);
    this.state = r.state;
    return this.take(r.replies);
  }

  /** Moves the clock forward with a tick every `step`; returns everything that was sent on the way. */
  advance(ms: number, step = 15 * MIN): Reply[] {
    const end = this.now + ms;
    const sent: Reply[] = [];
    while (this.now < end) {
      this.now = Math.min(end, this.now + step);
      sent.push(...this.tick());
    }
    this.last = sent;
    return sent;
  }

  buttons(): Button[] {
    return this.last.flatMap((r) => r.buttons ?? []);
  }

  text(): string {
    return this.last.map((r) => r.text).join('\n---\n');
  }

  /** Setup with Zepbound 2.5 mg, Mondays 9:00 PM, pounds, no insulin. */
  setupZepbound(): this {
    this.say('hi');
    this.press('Yes, 18 or older');
    this.press('Zepbound (tirzepatide)');
    this.say('2.5');
    this.press('Monday');
    this.say('9:00 PM');
    this.press('lb');
    this.press('No');
    return this;
  }
}

/** Everything a state has logged, as counts. */
export function counts(s: BotState): Record<string, number> {
  return { doses: s.records.doses.length, weights: s.records.weights.length, symptoms: s.records.symptoms.length, questions: s.records.questions.length };
}

export const NOTHING = { doses: 0, weights: 0, symptoms: 0, questions: 0 };
