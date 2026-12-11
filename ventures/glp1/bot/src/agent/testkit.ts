/** A scripted conversation with the agent for the tests: one person, a fake clock, a fake model. */
import type { SampleMessage } from './prompt';
import { initialState } from './state';
import { runProactiveTurn, runUserTurn, type SampleJson, type SampleOptions, type TurnResult } from './turn';
import type { AgentState, AlertItem, CardItem, ChatItem, ModelTier } from './types';

export const TZ = 'America/New_York';
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** Monday 2026-12-07, 10:00 in New York. */
export const MONDAY_10AM = Date.UTC(2026, 11, 7, 15, 0);

/** What the model is asked for, with everything but the reply optional. */
export interface Answer {
  reply: string;
  danger?: string;
  actions?: unknown;
  show?: unknown;
  memory_note?: unknown;
}

export const answer = (a: Answer): Record<string, unknown> => ({ danger: 'none', actions: [], show: [], memory_note: null, ...a });

export interface Call {
  turns: SampleMessage[];
  options: SampleOptions;
}

export class Agent {
  state: AgentState = initialState();
  now: number;
  tier: ModelTier = 'default';
  /** Every call to the model so far. */
  calls: Call[] = [];
  /** What the last turn showed, in order. */
  last: ChatItem[] = [];
  result: TurnResult | null = null;

  constructor(now = MONDAY_10AM) {
    this.now = now;
  }

  /** A fake model that gives one answer, or fails with one error. */
  private fake(reply: unknown, fail?: { code: string; reason?: string; message?: string; text?: string }): SampleJson {
    return (turns, options) => {
      this.calls.push({ turns, options });
      return fail ? Promise.reject({ message: 'fake', ...fail }) : Promise.resolve(reply);
    };
  }

  /** The person writes; the model gives these answers in turn, one per call (the last one again if asked more often). */
  async sayAnswers(text: string, replies: unknown[]): Promise<ChatItem[]> {
    let n = 0;
    const sample: SampleJson = (turns, options) => {
      this.calls.push({ turns, options });
      return Promise.resolve(replies[Math.min(n++, replies.length - 1)]);
    };
    return this.take(await runUserTurn(this.state, text, { sample, nowMs: this.now, tz: TZ, tier: this.tier }));
  }

  /** The person writes and the runtime could not parse the model's answer: `text` is what the model wrote. */
  async sayUnparsed(text: string, written: string): Promise<ChatItem[]> {
    const fail = { code: 'invalid_json', message: 'no JSON value could be parsed from the reply', text: written };
    return this.take(await runUserTurn(this.state, text, { sample: this.fake(null, fail), nowMs: this.now, tz: TZ, tier: this.tier }));
  }

  private take(result: TurnResult): ChatItem[] {
    this.result = result;
    this.state = result.state;
    this.last = result.items;
    return result.items;
  }

  /** The person writes; the model answers with `reply` (the raw value the page gets back). */
  async say(text: string, reply: unknown, retry = false): Promise<ChatItem[]> {
    return this.take(await runUserTurn(this.state, text, { sample: this.fake(reply), nowMs: this.now, tz: TZ, tier: this.tier, retry }));
  }

  /** The person writes and the model call fails. */
  async sayFailing(text: string, code: string, reason?: string): Promise<ChatItem[]> {
    return this.take(await runUserTurn(this.state, text, { sample: this.fake(null, { code, ...(reason ? { reason } : {}) }), nowMs: this.now, tz: TZ, tier: this.tier }));
  }

  async proactive(at: Parameters<typeof runProactiveTurn>[1], reply: unknown): Promise<ChatItem[]> {
    return this.take(await runProactiveTurn(this.state, at, { sample: this.fake(reply), nowMs: at.atMs, tz: TZ, tier: this.tier }));
  }

  /** Setup as a conversation would leave it: Zepbound 2.5 mg, Mondays 9:00 PM, pounds, no insulin, started three weeks ago. */
  async setupZepbound(): Promise<this> {
    await this.say(
      'I am 34, on Zepbound 2.5 mg, Mondays at 9 pm',
      answer({
        reply: 'Got it.',
        actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Zepbound', doseMg: 2.5, schedule: { kind: 'weekly', weekday: 1, time: '21:00' }, startedOn: '2026-11-16', weightUnit: 'lb', insulinOrSU: false } }],
      }),
    );
    return this;
  }

  kinds(): string[] {
    return this.last.map((i) => i.kind);
  }

  alerts(): AlertItem[] {
    return this.last.filter((i): i is AlertItem => i.kind === 'alert');
  }

  cards(): CardItem[] {
    return this.last.filter((i): i is CardItem => i.kind === 'card');
  }

  reply(): string | null {
    const a = this.last.find((i) => i.kind === 'agent');
    return a && a.kind === 'agent' ? a.text : null;
  }

  notices(): string[] {
    return this.last.filter((i) => i.kind === 'notice').map((i) => (i.kind === 'notice' ? i.text : ''));
  }

  receipts(): string[] {
    return this.last.flatMap((i) => (i.kind === 'receipt' ? i.lines : []));
  }

  counts(): Record<string, number> {
    const r = this.state.records;
    return { doses: r.doses.length, weights: r.weights.length, symptoms: r.symptoms.length, questions: r.questions.length };
  }

  /** The leading turn of the last call: instructions, knowledge and state. */
  leading(): string {
    return this.calls[this.calls.length - 1].turns[0].content;
  }
}

export const NOTHING = { doses: 0, weights: 0, symptoms: 0, questions: 0 };
