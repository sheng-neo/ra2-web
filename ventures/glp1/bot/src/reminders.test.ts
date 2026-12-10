/** PRD 5.3: reminders on clock ticks, with a fake clock. */
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../app/src/core/catalog';
import { nextReminderMs } from './engine';
import { NEW } from './templates';
import { Chat, DAY, HOUR, MIN, MONDAY_10AM, TZ } from './testkit';

const REMINDER = 'Time to log your shot.';
const MONDAY_9PM = MONDAY_10AM + 11 * HOUR;
const reminders = (c: Chat) => c.log.filter((e) => e.reply.text === REMINDER || e.reply.text === 'Time to log your pill.');

describe('reminders for a weekly shot', () => {
  it('sends one reminder at the dose time, with three buttons, and nothing else all week', () => {
    const c = new Chat().setupZepbound();
    c.log = [];
    c.advance(7 * DAY - HOUR);
    // Monday 9:00 PM, once. (The weigh-in ask is the only other message; see below.)
    expect(reminders(c).map((e) => e.at)).toEqual([MONDAY_9PM]);
    const first = reminders(c)[0].reply;
    expect(first.buttons?.map((b) => b.label)).toEqual(['Logged', 'Later', 'Skip today']);
    // The next one is a week later, to the minute.
    c.advance(2 * DAY);
    expect(reminders(c).map((e) => e.at)).toEqual([MONDAY_9PM, MONDAY_9PM + 7 * DAY]);
  });

  it('never names the medication or the dose', () => {
    const c = new Chat().setupZepbound();
    c.log = [];
    c.advance(15 * DAY);
    const names = CATALOG.flatMap((d) => [d.generic.en, d.ingredient ?? '', ...Object.values(d.brands).flat()]).filter((n) => n.length > 2);
    for (const { reply } of c.log) {
      for (const name of names) expect(reply.text.toLowerCase()).not.toContain(name.toLowerCase());
      expect(reply.text).not.toMatch(/\d\s*mg/);
      expect(reply.text).not.toContain('!');
    }
    expect(c.log.length).toBeGreaterThan(2);
  });

  it('"Logged" logs the set dose and closes the reminder', () => {
    const c = new Chat().setupZepbound();
    c.advance(11 * HOUR);
    expect(c.text()).toBe(REMINDER);
    c.press('Logged');
    expect(c.state.records.doses).toHaveLength(1);
    expect(c.state.records.doses[0]).toMatchObject({ amount: 2.5, unit: 'mg', occurredAt: MONDAY_9PM });
    expect(c.text()).toContain('Logged: shot, 2.5 mg\nNext dose: Mon, Dec 14, 9:00 PM.');
    expect(c.state.reminders.open).toBeNull();
    // Pressing it again does not log a second dose.
    c.pressId(`rem:logged:${MONDAY_9PM}`);
    expect(c.text()).toBe(NEW.reminderClosed);
    expect(c.state.records.doses).toHaveLength(1);
    // And nothing more comes for this dose.
    c.log = [];
    c.advance(3 * DAY);
    expect(reminders(c)).toHaveLength(0);
  });

  it('"Later" reminds once more two hours later, without a second "Later"', () => {
    const c = new Chat().setupZepbound();
    c.advance(11 * HOUR);
    c.now += 10 * MIN;
    c.press('Later');
    expect(c.text()).toBe(NEW.reminderLater);
    c.log = [];
    c.advance(6 * DAY);
    expect(reminders(c).map((e) => e.at)).toEqual([MONDAY_9PM + 10 * MIN + 2 * HOUR]);
    expect(reminders(c)[0].reply.buttons?.map((b) => b.label)).toEqual(['Logged', 'Skip today']);
    expect(c.state.records.doses).toHaveLength(0);
  });

  it('"Skip today" logs nothing and sends nothing more for that dose', () => {
    const c = new Chat().setupZepbound();
    c.advance(11 * HOUR);
    c.press('Skip today');
    expect(c.text()).toBe(NEW.reminderSkipped);
    expect(c.state.records.doses).toHaveLength(0);
    c.log = [];
    c.advance(6 * DAY);
    expect(reminders(c)).toHaveLength(0);
  });

  it('does not remind for a dose that was logged shortly before its time', () => {
    const c = new Chat().setupZepbound();
    c.advance(10 * HOUR);
    c.say('done');
    c.log = [];
    c.advance(6 * DAY);
    expect(reminders(c)).toHaveLength(0);
    c.advance(2 * DAY);
    expect(reminders(c).map((e) => e.at)).toEqual([MONDAY_9PM + 7 * DAY]);
  });

  it('a typed "done" answers the open reminder', () => {
    const c = new Chat().setupZepbound();
    c.advance(11 * HOUR);
    c.press('Later');
    c.now += 30 * MIN;
    c.say('done');
    c.log = [];
    c.advance(3 * DAY);
    expect(reminders(c)).toHaveLength(0);
    expect(c.state.records.doses).toHaveLength(1);
  });

  it('sends nothing after "stop", and starts again after "start"', () => {
    const c = new Chat().setupZepbound();
    c.say('stop');
    expect(c.text()).toBe(NEW.stopped);
    c.log = [];
    c.advance(10 * DAY);
    expect(c.log).toHaveLength(0);
    // Logging still works while reminders are off.
    c.say('done');
    expect(c.state.records.doses).toHaveLength(1);
    c.say('start');
    c.log = [];
    c.advance(7 * DAY);
    expect(reminders(c)).toHaveLength(1);
  });

  it('sends nothing while the course is not active', () => {
    for (const status of ['paused', 'stopped', 'not_started'] as const) {
      const c = new Chat().setupZepbound();
      c.state.profile!.regimen!.status = status;
      c.log = [];
      c.advance(10 * DAY);
      expect(c.log).toHaveLength(0);
      expect(nextReminderMs(c.state, c.now, TZ)).toBeNull();
    }
  });

  it('sends nothing before setup is done', () => {
    const c = new Chat();
    c.advance(3 * DAY);
    expect(c.log).toHaveLength(0);
    c.say('hi');
    c.log = [];
    c.advance(3 * DAY);
    expect(c.log).toHaveLength(0);
  });

  it('after a long gap in the ticks, sends no pile of reminders and none for a time long past', () => {
    const c = new Chat().setupZepbound();
    // The clock jumps three weeks in one step, to a Thursday.
    c.now += 24 * DAY;
    expect(c.tick()).toHaveLength(0);
    // A jump that lands one hour after a dose time still reminds, once.
    const d = new Chat().setupZepbound();
    d.now = MONDAY_9PM + 14 * DAY + HOUR;
    expect(d.tick().map((r) => r.text)).toEqual([REMINDER]);
    expect(d.tick()).toHaveLength(0);
  });

  it('tells a scheduler when the next reminder is', () => {
    const c = new Chat().setupZepbound();
    expect(nextReminderMs(c.state, c.now, TZ)).toBe(MONDAY_9PM);
    c.advance(11 * HOUR);
    c.press('Later');
    expect(nextReminderMs(c.state, c.now, TZ)).toBe(MONDAY_9PM + 2 * HOUR);
  });
});

describe('reminders for a daily pill', () => {
  it('sends one a day at the set time', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press('Rybelsus (semaglutide)');
    c.say('7');
    c.say('7:30 am');
    c.press('lb');
    c.press('No');
    c.log = [];
    c.advance(7 * DAY);
    const first = MONDAY_10AM + 21.5 * HOUR;
    expect(reminders(c).map((e) => e.at)).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => first + i * DAY));
    expect(reminders(c)[0].reply.text).toBe('Time to log your pill.');
  });
});

describe('the weekly weigh-in ask', () => {
  const asks = (c: Chat) => c.log.filter((e) => e.reply.text === NEW.weighIn);

  it('goes out once a week, on the morning of the dose day', () => {
    const c = new Chat().setupZepbound();
    c.log = [];
    c.advance(21 * DAY);
    // Mondays at 8:00 AM. Not on the Monday of setup itself.
    expect(asks(c).map((e) => e.at)).toEqual([1, 2, 3].map((week) => MONDAY_10AM + week * 7 * DAY - 2 * HOUR));
    expect(asks(c)[0].reply.buttons).toBeUndefined();
  });

  it('is not sent when a weight is already logged that day', () => {
    const c = new Chat().setupZepbound();
    c.say('182.4');
    c.log = [];
    c.advance(6 * DAY);
    expect(asks(c)).toHaveLength(0);
  });

  it('a number sent in answer is logged as a weight', () => {
    const c = new Chat().setupZepbound();
    c.advance(7 * DAY - 2 * HOUR);
    expect(c.text()).toContain(NEW.weighIn);
    c.say('181.2');
    expect(c.state.records.weights).toHaveLength(1);
  });
});
