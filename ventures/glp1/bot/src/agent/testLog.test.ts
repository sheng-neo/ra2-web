import { describe, expect, it } from 'vitest';
import { answer, Agent, TZ } from './testkit';
import { buildTestLog } from './testLog';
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
