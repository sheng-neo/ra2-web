/**
 * Prints exactly what the model is given on one turn, for a reviewer to read: the standing
 * instructions, the knowledge block and the state block (the leading turn), the turns of the
 * conversation before it, and the person's new message.
 *
 * The sample person is on Zepbound 2.5 mg, Mondays at 9 PM, three weeks in, and writes on the
 * second day after a shot. The earlier turns are made with a stand-in for the model, so no
 * model is called.
 *
 * Run: pnpm prompt:sample
 * The text goes to the file named by the environment variable PROMPT_OUT, or to
 * dist-agent/agent-prompt-sample.txt.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { SampleMessage } from '../src/agent/prompt';
import { Agent, answer, DAY, HOUR, MONDAY_10AM } from '../src/agent/testkit';

it('prints the prompt of one turn for a Zepbound user', async () => {
  const a = new Agent(MONDAY_10AM - 7 * DAY);
  await a.say('hi', answer({ reply: 'Hi, I am PlainDose. I keep track of your treatment with you. I am not a doctor. First, are you 18 or older?' }));
  await a.say(
    'yes, 34. Zepbound 2.5 mg, Mondays at 9 pm. I started on Nov 16, I use pounds, no insulin',
    answer({
      reply: 'Thanks, I have all of that. How has it been going so far?',
      actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Zepbound', doseMg: 2.5, schedule: { kind: 'weekly', weekday: 1, time: '21:00' }, startedOn: '2026-11-16', weightUnit: 'lb', insulinOrSU: false } }],
    }),
  );
  a.now = MONDAY_10AM - 7 * DAY + 11 * HOUR;
  await a.say('just did my shot, left thigh. 184.2 this morning', answer({ reply: 'Saved the shot and 184.2 lb.', actions: [{ type: 'log_dose', site: 'left thigh' }, { type: 'log_weight', value: 184.2, unit: 'lb' }] }));
  a.now = MONDAY_10AM + 11 * HOUR + 4 * 60_000;
  await a.say('shot done, right thigh this time', answer({ reply: 'Saved. How are you feeling tonight?', actions: [{ type: 'log_dose', site: 'right thigh' }] }));
  a.now = MONDAY_10AM + DAY;
  await a.say(
    '182.8 today. coffee on an empty stomach makes me queasy btw',
    answer({ reply: 'Saved 182.8 lb, and I will remember the coffee. Have you been able to eat this morning?', actions: [{ type: 'log_weight', value: 182.8, unit: 'lb' }], memory_note: 'coffee on an empty stomach makes the nausea worse' }),
  );

  // The turn that is printed: Wednesday morning, day 2 after the shot.
  a.now = MONDAY_10AM + 2 * DAY - HOUR;
  await a.say('day two after my shot, a bit nauseous, no vomiting', answer({ reply: 'Noted.' }));
  const turns: SampleMessage[] = a.calls[a.calls.length - 1].turns;

  const parts: string[] = [
    'PlainDose agent: what the model is given on one turn.',
    `One call, ${turns.length} turns, ${turns.reduce((n, t) => n + t.content.length, 0)} characters in all. The first turn is written by the page (${turns[0].content.length} characters).`,
    'The model is asked for one JSON object in reply. Earlier answers of the model appear as the JSON it gave.',
    '',
  ];
  turns.forEach((t, i) => {
    parts.push(`${'='.repeat(20)} TURN ${i + 1} of ${turns.length} · role: ${t.role}${i === 0 ? ' · written by the page: instructions, knowledge, state' : ''} ${'='.repeat(20)}`);
    parts.push(t.content, '');
  });
  const text = parts.join('\n');
  const out = resolve(process.env.PROMPT_OUT ?? 'dist-agent/agent-prompt-sample.txt');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(text);
  console.log(`\nSaved to ${out}`);
  expect(turns[0].content).toContain('Zepbound');
});
