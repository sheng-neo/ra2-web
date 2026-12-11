import { describe, expect, it } from 'vitest';
import { answer, Agent, TZ } from './testkit';
import { buildTestLog, byteSize, earlierDoc, PART_BYTES, turnRecord, visitDoc } from './testLog';
import type { ChatItem } from './types';

describe('buildTestLog', () => {
  it('lists what the person saw, what the page knows and the turns as the model got them', async () => {
    const a = new Agent();
    await a.say('I am 40, on Wegovy 1.2 mg', answer({ reply: 'Got it.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Wegovy', doseMg: 1.2 } }], memory_note: 'works night shifts' }));
    const seen: ChatItem[] = [
      { kind: 'me', text: 'I am 40, on Wegovy 1.2 mg' },
      ...a.last,
      { kind: 'error', text: 'The reply could not be read.', retry: true, detail: 'no JSON value\n\n{"reply": oops}' },
    ];
    const log = buildTestLog(seen, a.state, { nowMs: a.now, tz: TZ, tier: 'default', mode: 'model' });
    expect(log).toContain('Mode: model. Replies: Better.');
    expect(log).toContain('[person] I am 40, on Wegovy 1.2 mg');
    expect(log).toContain('[agent] Got it.');
    expect(log).toContain('[saved] About you · 18 or older | About you · medication: Wegovy (semaglutide) | About you · current dose: 1.2 mg');
    expect(log).toContain('[error] The reply could not be read.\n  details: no JSON value\n  \n  {"reply": oops}');
    expect(log).toContain('"doseMg":1.2');
    expect(log).toContain('Notes it made: works night shifts');
    expect(log).toMatch(/Page notes waiting for the next turn: The current dose was saved as 1\.2 mg/);
    expect(log).toContain('== The last 2 turns as the model got them ==');
    expect(log).toContain('[model] {"reply":"Got it.","danger":"none","actions":[{"type":"set_profile"');
  });
});

describe('the shared test log', () => {
  it('a turn record has the lines shown, the model JSON of a new answer, and the waiting notes', async () => {
    const a = new Agent();
    const before = a.state;
    await a.say('I am 40, on Wegovy 1.2 mg', answer({ reply: 'Got it.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Wegovy', doseMg: 1.2 } }] }));
    const rec = turnRecord([{ kind: 'me', text: 'I am 40, on Wegovy 1.2 mg' }, ...a.last], before, a.state, null, 1, 2);
    expect(rec.lines[0]).toBe('[person] I am 40, on Wegovy 1.2 mg');
    expect(rec.lines[1]).toBe('[agent] Got it.');
    expect(rec.model).toContain('"doseMg":1.2');
    expect(rec.pageNotes[0]).toContain('not one of the dose steps');
    // No new answer: a failed turn, or nothing asked of the model.
    expect(turnRecord([], a.state, a.state, null, 3, 4).model).toBeNull();
    const failed = turnRecord([], before, a.state, { code: 'invalid_json', detail: 'raw' }, 5, 6);
    expect(failed.model).toBeNull();
    expect(failed.failure).toEqual({ code: 'invalid_json', detail: 'raw' });
    const held = turnRecord([], before, a.state, null, 7, 8, [{ reason: 'unknown_mg', match: '1.5 mg', text: 'Most go to 1.5 mg.' }]);
    expect(held.withheld).toEqual([{ reason: 'unknown_mg', match: '1.5 mg', text: 'Most go to 1.5 mg.' }]);
  });

  it('a visit document holds the profile, the notes and the turns', async () => {
    const a = new Agent();
    await a.say('hi', answer({ reply: 'Hi.', memory_note: 'works night shifts' }));
    const doc = visitDoc({ started: 1, part: 2, turns: [] }, a.state, { nowMs: 0, tz: TZ, tier: 'quick', mode: 'model', wall: 9 });
    expect(doc).toMatchObject({ kind: 'visit', started: 1, updated: 9, part: 2, mode: 'model', tier: 'quick', memory: ['works night shifts'], turns: [] });
  });

  it('the log from before is cut to its newest part when it is too large for one document', () => {
    const small = earlierDoc('short log', 7);
    expect(small).toEqual({ kind: 'earlier', wall: 7, cut: false, text: 'short log' });
    const big = earlierDoc(`${'老'.repeat(100_000)}END`, 7);
    expect(big.cut).toBe(true);
    expect(String(big.text).endsWith('END')).toBe(true);
    expect(byteSize(big)).toBeLessThanOrEqual(PART_BYTES + 100);
  });
});
