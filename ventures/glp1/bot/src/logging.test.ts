/** PRD 5.2: logging, undo, and what happens when a message is not understood. */
import { describe, expect, it } from 'vitest';
import { NEW } from './templates';
import { Chat, counts, HOUR, NOTHING } from './testkit';

const ready = () => new Chat().setupZepbound();

describe('logging a dose', () => {
  it.each(['took my shot', 'done', 'Done.', 'just took it', 'I took my shot this morning', 'did my shot', 'injected'])('"%s" logs the set dose', (text) => {
    const c = ready();
    c.say(text);
    expect(c.state.records.doses).toHaveLength(1);
    expect(c.state.records.doses[0]).toMatchObject({ drugId: 'tirzepatide', amount: 2.5, unit: 'mg', site: null, occurredAt: c.now, tz: 'America/New_York', deletedAt: null });
    // A confirmation with the next dose time, and how to take it back.
    expect(c.text()).toBe('Logged: shot, 2.5 mg\nNext dose: Mon, Dec 14, 9:00 PM.\nSend "undo" to remove it.');
  });

  it('"0.5 left thigh" logs the amount and the site', () => {
    const c = ready();
    c.say('0.5 left thigh');
    expect(c.state.records.doses[0]).toMatchObject({ amount: 0.5, unit: 'mg', site: 'thigh_l' });
    expect(c.text()).toContain('Logged: shot, 0.5 mg\nSite: Left thigh.');
  });

  it('reads the app\'s own phrasing through the app\'s parser', () => {
    const c = ready();
    c.say('took 5 mg right side of my stomach');
    expect(c.state.records.doses[0]).toMatchObject({ amount: 5, unit: 'mg', site: 'abd_r' });
  });

  it('asks before logging more than the highest dose on the label', () => {
    const c = ready();
    c.say('took 25 mg');
    expect(c.state.records.doses).toHaveLength(0);
    expect(c.text()).toBe('25 mg is more than the highest dose in the US prescribing information for Zepbound (15 mg). Did you type an extra digit?');
    c.press('Do not log');
    expect(c.state.records.doses).toHaveLength(0);
    expect(c.text()).toBe(NEW.nothingLogged);
    c.say('took 25 mg');
    c.press('It is correct, log it');
    expect(c.state.records.doses.map((d) => d.amount)).toEqual([25]);
  });

  it('asks before logging a second dose soon after the first', () => {
    const c = ready();
    c.say('done');
    c.now += 5 * 60_000;
    c.say('done');
    expect(c.state.records.doses).toHaveLength(1);
    expect(c.text()).toBe('You logged a dose 5 minutes ago. Log another one?');
    c.press('Do not log');
    expect(c.state.records.doses).toHaveLength(1);
    c.now += 13 * HOUR;
    c.say('done');
    expect(c.state.records.doses).toHaveLength(2);
  });

  it('says "pill" for a tablet and keeps no site', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press('Rybelsus (semaglutide)');
    c.say('7');
    c.say('7:30 am');
    c.press('lb');
    c.press('No');
    c.say('took my pill');
    expect(c.text()).toContain('Logged: pill, 7 mg');
    expect(c.text()).toContain('Next dose: Tue, Dec 8, 7:30 AM.');
  });
});

describe('logging a weight', () => {
  it.each(['182.4', 'weight 182.4', '182.4 lb', 'weighed 182.4 this morning'])('"%s" logs the weight', (text) => {
    const c = ready();
    c.say(text);
    expect(c.state.records.weights).toHaveLength(1);
    // Stored in kilograms with two decimals, as the app stores it.
    expect(c.state.records.weights[0].kg).toBe(82.74);
    expect(c.text()).toBe('Weight logged: 182.4 lb.\nSend "undo" to remove it.');
  });

  it('asks about a bare number that could be a dose or a weight, and logs nothing until told', () => {
    const c = ready();
    c.say('5');
    expect(counts(c.state)).toEqual(NOTHING);
    expect(c.text()).toBe('What is 5?');
    // 5 lb is not a weight a person can have, so that choice is not offered.
    expect(c.buttons().map((b) => b.label)).toEqual(['Dose: 5 mg', 'Neither']);
    c.press('Neither');
    expect(counts(c.state)).toEqual(NOTHING);
    c.say('5');
    c.press('Dose: 5 mg');
    expect(c.state.records.doses[0]).toMatchObject({ amount: 5, unit: 'mg' });
  });

  it('offers both when the number is a dose step and a possible weight', () => {
    const c = new Chat();
    c.say('hi');
    c.say('yes');
    c.say('zepbound');
    c.say('15');
    c.press('Monday');
    c.say('9pm');
    c.press('kg');
    c.press('No');
    // No one weighs 15 kg, so "15" is only offered as a dose; 75 kg can only be a weight.
    c.say('15');
    expect(c.buttons().map((b) => b.label)).toEqual(['Dose: 15 mg', 'Neither']);
    c.say('75');
    expect(c.state.records.weights[0].kg).toBe(75);
  });

  it('takes the number after the Weight button, and says so when it is not a weight', () => {
    const c = ready();
    c.say('blah blah');
    c.press('Weight');
    expect(c.text()).toBe('Send your weight as a number, in lb.');
    c.say('12');
    expect(c.state.records.weights).toHaveLength(0);
    expect(c.text()).toContain('I could not read that as a weight in lb.');
    c.say('181');
    expect(c.state.records.weights).toHaveLength(1);
  });
});

describe('logging a symptom', () => {
  it('"nausea mild" logs the symptom with its grade', () => {
    const c = ready();
    c.say('nausea mild');
    expect(c.state.records.symptoms[0]).toMatchObject({ kind: 'nausea', grade: 1, triageId: null });
    expect(c.text()).toBe('Logged: Nausea, mild.\nSend "undo" to remove it.');
  });

  it('"threw up twice" asks how bad, then logs', () => {
    const c = ready();
    c.say('threw up twice');
    expect(c.state.records.symptoms).toHaveLength(0);
    expect(c.text()).toContain('Vomiting: how bad is it?');
    expect(c.buttons().map((b) => b.label)).toEqual(['Mild', 'Moderate', 'Severe']);
    c.press('Moderate');
    expect(c.state.records.symptoms[0]).toMatchObject({ kind: 'vomiting', grade: 2 });
  });

  it('"severe" goes through the app\'s rule for the symptom buttons and shows the fixed card', () => {
    const c = ready();
    c.say('threw up');
    c.press('Severe');
    expect(c.state.records.symptoms[0]).toMatchObject({ kind: 'vomiting', grade: 3, triageId: 'dehydration', triageLevel: 'urgent' });
    expect(c.last).toHaveLength(1);
    expect(c.last[0].text).toBe('Contact your doctor right away\n\nWhat you logged can be a sign of a serious problem. Contact your doctor right away. If it is an emergency, call 911.');
    expect(c.buttons().map((b) => b.label)).toEqual(['See the warning signs in the Medication Guide']);
  });

  it('logs through the buttons', () => {
    const c = ready();
    c.say('hmm');
    c.press('Symptom');
    expect(c.buttons()).toHaveLength(13);
    c.press('Tiredness');
    c.press('Mild');
    expect(c.state.records.symptoms[0]).toMatchObject({ kind: 'fatigue', grade: 1, source: 'quick' });
  });
});

describe('a question for the doctor', () => {
  it('"ask doctor: ..." saves the question', () => {
    const c = ready();
    c.say('ask doctor: can I switch days?');
    expect(c.state.records.questions.map((q) => q.text)).toEqual(['can I switch days?']);
    expect(c.state.records.questions[0].asked).toBe(false);
    expect(c.text()).toBe('Saved to "Questions for my doctor"');
    c.say('questions');
    expect(c.text()).toBe('Questions for my doctor\n1. can I switch days?');
  });

  it('saves through the button', () => {
    const c = ready();
    c.say('xyz');
    c.press('Question for my doctor');
    c.say('Does the time of day matter');
    expect(c.state.records.questions.map((q) => q.text)).toEqual(['Does the time of day matter']);
  });
});

describe('undo', () => {
  it('removes the last entry, once', () => {
    const c = ready();
    c.say('182.4');
    c.say('done');
    c.say('undo');
    expect(c.text()).toBe('Undone. Removed: dose.');
    expect(counts(c.state)).toEqual({ ...NOTHING, weights: 1 });
    c.say('undo');
    expect(c.text()).toBe(NEW.nothingToUndo);
    expect(counts(c.state)).toEqual({ ...NOTHING, weights: 1 });
  });

  it.each([
    ['182.4', 'weight'],
    ['nausea mild', 'symptom'],
    ['ask doctor: is this ok', 'question'],
  ])('undoes "%s"', (text, what) => {
    const c = ready();
    c.say(text);
    c.say('undo');
    expect(c.text()).toBe(`Undone. Removed: ${what}.`);
    expect(counts(c.state)).toEqual(NOTHING);
  });

  it('has nothing to undo at the start', () => {
    const c = ready();
    c.say('undo');
    expect(c.text()).toBe(NEW.nothingToUndo);
  });
});

describe('a message that is not understood', () => {
  const NOT_UNDERSTOOD = [
    'asdf',
    'ok',
    'thanks',
    'today',
    'had a great lunch',
    // Not taken, or not yet: never logged as taken.
    "didn't take my shot",
    'did not take it',
    'i forgot my shot',
    'missed my dose',
    'skipped my shot this week',
    'will take my shot later',
    'taking my shot tomorrow',
    "haven't done it yet",
    'not done',
    'no nausea today',
    'nausea is gone',
    // Someone else.
    'my sister took her shot',
    'my mom has nausea',
    // More than one thing, or something else's dose.
    'took 500 mg of tylenol',
    'nausea and diarrhea',
    '2.5 182.4',
    'weight 12',
  ];

  it.each(NOT_UNDERSTOOD)('"%s" logs nothing and asks with buttons', (text) => {
    const c = ready();
    const before = JSON.stringify(c.state.records);
    c.say(text);
    expect(JSON.stringify(c.state.records)).toBe(before);
    expect(c.state.lastLog).toBeNull();
    expect(c.text()).toBe(NEW.notUnderstood);
    expect(c.buttons().map((b) => b.label)).toEqual(['Log shot', 'Weight', 'Symptom', 'Question for my doctor', 'Help']);
  });

  it('logs the dose when the button is pressed', () => {
    const c = ready();
    c.say('asdf');
    c.press('Log shot');
    expect(c.state.records.doses).toHaveLength(1);
  });

  it('a button of an older message does nothing', () => {
    const c = ready();
    c.say('threw up');
    c.say('status');
    c.pressId('sev:2');
    expect(c.text()).toBe(NEW.buttonExpired);
    expect(counts(c.state)).toEqual(NOTHING);
  });
});
