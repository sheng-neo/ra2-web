/** The cards the page draws: every word and number comes from the records and the app's data. */
import { describe, expect, it } from 'vitest';
import { guideOverdose, MED_GUIDES } from '../../../app/src/core/medGuide';
import { fmtDay } from '../../../app/src/core/tz';
import { CHART_SCALE } from '../chart';
import { REUSED } from '../templates';
import { buildCard, chartLinesSinceFirst, doctorSummaryText, WARNING_TITLE, warningCard } from './cards';
import { failureCopy } from './errors';
import { initialState } from './state';
import { Agent, answer, DAY, HOUR, MONDAY_10AM, TZ } from './testkit';

async function threeWeeks(): Promise<Agent> {
  const a = await new Agent(MONDAY_10AM - 14 * DAY).setupZepbound();
  a.now = MONDAY_10AM - 14 * DAY + 11 * HOUR;
  await a.say('done', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', site: 'left thigh' }, { type: 'log_weight', value: 186, unit: 'lb' }] }));
  a.now += 2 * DAY;
  await a.say('queasy', answer({ reply: 'Saved.', actions: [{ type: 'log_symptom', kind: 'nausea', grade: 2 }] }));
  a.now = MONDAY_10AM - 7 * DAY + 11 * HOUR;
  await a.say('done, 5 now', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', amountMg: 5, site: 'right thigh' }] }));
  a.now += DAY;
  await a.say('threw up', answer({ reply: 'Saved.', actions: [{ type: 'log_symptom', kind: 'vomiting', grade: 1 }, { type: 'save_question', text: 'Is the 5 mg step right for me?' }] }));
  a.now = MONDAY_10AM;
  await a.say('181.5', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 181.5, unit: 'lb' }] }));
  return a;
}

describe('the model only names a card; the page draws it', () => {
  it('chart: the app\'s curve as a picture, with the app\'s notes', async () => {
    const a = await threeWeeks();
    await a.say('show my chart', answer({ reply: 'Here it is.', show: ['chart'] }));
    const [card] = a.cards();
    expect(card.card).toBe('chart');
    expect(card.title).toBe('Estimated medication level');
    expect(card.svg?.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(card.svg).toContain('stroke-dasharray="5 4"');
    expect(card.text).toBe(`${REUSED.chartNote}\n\n${REUSED.chartLines}`);
    expect(card.text).toContain('It is not a measurement and cannot be used to adjust your dose.');
    // The picture says what the numbers are, and which dose each mark is.
    expect(card.svg).toContain(`>${CHART_SCALE}</text>`);
    expect(card.svg).toMatch(/>[A-Z][a-z]{2} \d{1,2} · 2\.5 mg<\/text>/);
    expect(card.svg).toMatch(/>[A-Z][a-z]{2} \d{1,2} · 5 mg<\/text>/);
  });

  it('chart: a new person gets it from the day before their first dose, not two weeks of zero', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('done, left stomach', answer({ reply: 'Saved.', actions: [{ type: 'log_dose', amountMg: 2.5, site: 'left stomach' }] }));
    const doseAt = a.now;
    a.now += 36 * HOUR;
    const card = buildCard('chart', a.state, a.now, TZ);
    expect(card.text).toBe(`${REUSED.chartNote}\n\n${chartLinesSinceFirst()}`);
    expect(chartLinesSinceFirst()).toMatch(/^From the day before the first dose logged here to 7 days ahead\. Only doses logged here are counted\. The solid line is what has happened\./);
    expect(REUSED.chartLines.startsWith('The last 14 days and the next 7 days. ')).toBe(true);
    expect(card.svg).toContain(`>${fmtDay(doseAt - DAY, TZ, 'en')}</text>`);
    expect(card.svg).not.toContain(`>${fmtDay(a.now - 14 * DAY, TZ, 'en')}</text>`);
  });

  it('chart: says so when there is nothing to draw, or no numbers for the medication', async () => {
    const a = await new Agent().setupZepbound();
    expect(buildCard('chart', a.state, a.now, TZ)).toMatchObject({ text: 'There is no chart yet. It is drawn after you log a dose in mg.' });
    expect(buildCard('chart', a.state, a.now, TZ).svg).toBeUndefined();
    expect(buildCard('chart', initialState(), MONDAY_10AM, TZ).text).toBe(REUSED.chartUnavailable);
    const daily = new Agent();
    await daily.say('saxenda', answer({ reply: 'Ok.', actions: [{ type: 'set_profile', fields: { adult: true, medication: 'Saxenda', doseMg: 0.6 } }, { type: 'log_dose' }] }));
    expect(buildCard('chart', daily.state, daily.now, TZ).text).toBe(REUSED.chartUnavailable);
  });

  it('week: the app\'s weekly summary, numbers only', async () => {
    const a = await threeWeeks();
    const card = buildCard('week', a.state, a.now, TZ);
    expect(card.title).toBe('Weekly summary');
    // The week holds one weigh-in, so the change since the first one goes under it, with its note.
    expect(card.text).toBe(
      [
        'Tue, Dec 1 to Mon, Dec 7',
        'Doses logged: 0 of 0 scheduled',
        'Weight change: one weigh-in this week (181.5 lb on Mon, Dec 7), so no change yet',
        'Days with a symptom logged: 1',
        'Since your first weigh-in (Mon, Nov 23): −4.5 lb',
        '',
        `${REUSED.weeklyNote} The change since your first weigh-in is your last weigh-in minus the first one you logged here.`,
      ].join('\n'),
    );
    // With no weigh-in before the week, the card is the app's alone.
    const fresh = await new Agent().setupZepbound();
    await fresh.say('190', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 190, unit: 'lb' }] }));
    expect(buildCard('week', fresh.state, fresh.now, TZ).text.endsWith(`\n\n${REUSED.weeklyNote}`)).toBe(true);
    expect(buildCard('week', fresh.state, fresh.now, TZ).text).not.toContain('Since your first weigh-in');
    // Two weigh-ins in the week: the change, and the two readings it comes from.
    fresh.now += 2 * DAY;
    await fresh.say('189.2', answer({ reply: 'Saved.', actions: [{ type: 'log_weight', value: 189.2, unit: 'lb' }] }));
    expect(buildCard('week', fresh.state, fresh.now, TZ).text).toContain('Weight change: −0.8 lb (from 190.0 lb on Mon, Dec 7 to 189.2 lb on Wed, Dec 9)');
    // None: said in words.
    expect(buildCard('week', fresh.state, fresh.now + 9 * DAY, TZ).text).toContain('Weight change: no weigh-in this week');
  });

  it('warning signs: the Medication Guide of the person\'s brand, word for word, with the source line', async () => {
    const a = await new Agent().setupZepbound();
    await a.say('what are the warning signs', answer({ reply: 'Here they are, in the guide\'s words.', show: ['warning_signs'] }));
    const [card] = a.cards();
    const g = MED_GUIDES.zepbound;
    expect(card.title).toBe(WARNING_TITLE);
    expect(card.text.startsWith("From the Medication Guide for Zepbound, revised 08/2026. These are the manufacturer's words, approved by the FDA. Nothing here is written by this app.")).toBe(true);
    for (const part of [g.mostImportant, g.seriousSideEffects]) {
      expect(card.text).toContain(part.question);
      for (const item of part.items) {
        expect(card.text).toContain(`• ${item.text}`);
        for (const b of item.bullets) expect(card.text).toContain(`   ◦ ${b}`);
      }
    }
    expect(card.text).toContain(`• ${guideOverdose(g)?.text}`);
    expect(card.link).toBe(g.url);
    // No guide on file: the app's own sentence for that.
    expect(warningCard(initialState()).text).toBe(REUSED.guideNone);
  });

  it('doctor summary: built in code from the records', async () => {
    const a = await threeWeeks();
    await a.say('I feel like something is very wrong', answer({ reply: 'I am here.', danger: 'contact_doctor' }));
    const text = doctorSummaryText(a.state, a.now, TZ);
    expect(text).toBe(
      [
        'Summary for a doctor visit',
        'Made on Mon, Dec 7, 10:00 AM from what was logged in this chat. Period: the last 28 days.',
        '',
        'Medication',
        '- Zepbound (tirzepatide), current dose 5 mg',
        '- Every Monday at 9:00 PM',
        '- started on 2026-11-16',
        '- also takes insulin or a sulfonylurea: no',
        '',
        'Doses logged (2)',
        '- Mon, Nov 23, 9:00 PM: 2.5 mg, left thigh',
        '- Mon, Nov 30, 9:00 PM: 5 mg, right thigh',
        '- dose amounts in this period: 2.5, 5 mg',
        '',
        'Symptoms logged (2, on 2 days)',
        '- Wed, Nov 25, 9:00 PM: Nausea, moderate (day 2 after a dose)',
        '- Tue, Dec 1, 9:00 PM: Vomiting, mild (day 1 after a dose)',
        '',
        'Times the chat showed "Contact your doctor right away" (1)',
        '- Mon, Dec 7, 10:00 AM: after the message "I feel like something is very wrong"',
        '',
        'Weight (2 weigh-ins)',
        '- Mon, Nov 23, 9:00 PM: 186.0 lb',
        '- Mon, Dec 7, 10:00 AM: 181.5 lb',
        '- change from the first to the last of these: −4.5 lb in 14 days',
        '',
        'Questions for the doctor (1)',
        '1. Is the 5 mg step right for me?',
        '',
        'This is a list of what was logged. It is not a medical record and it draws no conclusions.',
      ].join('\n'),
    );
    const card = buildCard('doctor_summary', a.state, a.now, TZ);
    expect(card.file).toEqual({ name: 'plaindose-summary-2026-12-07.txt', content: text });
    expect(card.title).toBe('Summary for a doctor visit');
  });

  it('doctor summary: an empty one is still honest', () => {
    const text = doctorSummaryText(initialState(), MONDAY_10AM, TZ);
    expect(text).toContain('- not given');
    expect(text).toContain('Doses logged (0)\n- none');
    expect(text).not.toContain('Contact your doctor');
  });
});

describe('what the page says when a call fails', () => {
  const CODES = ['invalid_request', 'prompt_too_large', 'images_unavailable', 'tools_unavailable', 'image_rejected', 'cancelled', 'not_granted', 'session_expired', 'sampling_disabled', 'not_declared', 'rate_limited', 'refused', 'empty_completion', 'invalid_json', 'upstream_error', 'capability_disabled', 'capability_removed', 'transform_error', 'queue_overflow'];

  it('has plain words for every error code of the model capability, by its group', () => {
    const kinds = Object.fromEntries(CODES.map((c) => [c, failureCopy(c).kind]));
    expect(kinds).toEqual({
      cancelled: 'stopped',
      invalid_request: 'page',
      prompt_too_large: 'page',
      transform_error: 'page',
      queue_overflow: 'page',
      not_granted: 'unavailable',
      sampling_disabled: 'unavailable',
      not_declared: 'unavailable',
      capability_disabled: 'unavailable',
      capability_removed: 'unavailable',
      images_unavailable: 'unavailable',
      tools_unavailable: 'unavailable',
      rate_limited: 'retry',
      session_expired: 'retry',
      image_rejected: 'retry',
      refused: 'retry',
      empty_completion: 'retry',
      invalid_json: 'retry',
      upstream_error: 'retry',
    });
    for (const c of CODES) {
      const text = failureCopy(c).text;
      expect(text.length, c).toBeGreaterThan(15);
      expect(text, c).not.toMatch(/[!_]|undefined/);
    }
  });

  it('treats an unknown code as a passing fault, and tells a usage limit from a busy moment', () => {
    expect(failureCopy('something_new')).toEqual(failureCopy('upstream_error'));
    expect(failureCopy('rate_limited', 'usage_limit').text).toContain('usage limit');
    expect(failureCopy('rate_limited').text).toContain('Too many requests');
    expect(failureCopy('unreadable').kind).toBe('retry');
  });
});
