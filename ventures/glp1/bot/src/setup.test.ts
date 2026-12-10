/** PRD 5.1: first use. */
import { describe, expect, it } from 'vitest';
import { BRAND_LABELS } from './testlabels';
import { initialState } from './engine';
import { NEW, REUSED } from './templates';
import { Chat, counts, NOTHING } from './testkit';

describe('setup', () => {
  it('walks through every question and ends with the three plain facts', () => {
    const c = new Chat();
    c.say('hello');
    expect(c.last[0].text).toContain('Welcome to PlainDose');
    expect(c.last[1].text).toBe(NEW.askAge);
    expect(c.state.phase).toBe('setup');

    c.press('Yes, 18 or older');
    expect(c.text()).toBe('Which medication do you take?');
    // The nine US brands in the app's order, then "Other".
    expect(c.buttons().map((b) => b.label)).toEqual(BRAND_LABELS);

    c.press('Zepbound (tirzepatide)');
    // The example is the first step on the Zepbound label, from the catalog.
    expect(c.text()).toBe('What is your current dose in mg? Send the number. For example, 2.5');

    c.say('2.5 mg');
    expect(c.text()).toBe(NEW.askWeekday);
    c.press('Monday');
    expect(c.text()).toBe(NEW.askTime);
    c.say('9pm');
    expect(c.text()).toBe('Which unit for weight?');
    c.press('lb');
    expect(c.text()).toBe(NEW.askInsulin);
    c.press('No');

    expect(c.state.phase).toBe('ready');
    expect(c.state.setup).toBeNull();
    expect(c.state.profile?.regimen).toMatchObject({ drugId: 'tirzepatide', brand: 'Zepbound', doseAmount: 2.5, doseUnit: 'mg', schedule: { kind: 'weekly', weekday: 1, time: '21:00' }, status: 'escalating' });
    expect(c.state.profile).toMatchObject({ weightUnit: 'lb', region: 'US', lang: 'en', onboardedAt: c.now, safety: { insulinOrSU: false, under18: false } });
    expect(c.last[0].text).toBe('Setup is done.\nZepbound (tirzepatide), 2.5 mg\nEvery Monday at 9:00 PM');
    // A logging tool and not medical advice; records are on our servers; delete at any time.
    expect(c.last[1].text).toContain(REUSED.loggingToolNotice);
    expect(c.last[1].text).toContain(NEW.factStored);
    expect(c.last[1].text).toContain(NEW.factDelete);
    // The way to the Medication Guide text is said up front (PRD 6.5).
    expect(c.last[1].text).toContain('warning signs');
    // Setup logs nothing.
    expect(counts(c.state)).toEqual(NOTHING);
  });

  it('ends for a person under 18 with the wording of the app and keeps nothing', () => {
    const c = new Chat();
    c.say('hi');
    c.press('No, under 18');
    expect(c.state.phase).toBe('under18');
    expect(c.text()).toBe('This app is for adults\nYou need to be 18 or older to use this app, so setup stops here. Nothing you entered was saved.');
    expect(c.state.profile).toBeNull();
    expect(c.state.setup).toBeNull();
    // It stays ended.
    c.say('took my shot');
    expect(c.text()).toContain('This app is for adults');
    expect(counts(c.state)).toEqual(NOTHING);
    c.press('Start over');
    expect(c.last[1].text).toBe(NEW.askAge);
  });

  it('takes typed answers where a button would do', () => {
    const c = new Chat();
    c.say('hi');
    c.say('yes');
    c.say('wegovy');
    expect(c.text()).toContain('For example, 0.25');
    c.say('0.5');
    c.say('friday');
    c.say('8');
    // A bare hour is asked about, not guessed.
    expect(c.text()).toBe(NEW.askAmPm);
    expect(c.buttons().map((b) => b.label)).toEqual(['8:00 AM', '8:00 PM']);
    c.say('8:00 am');
    c.say('kg');
    c.say('yes');
    expect(c.state.profile?.regimen?.schedule).toEqual({ kind: 'weekly', weekday: 5, time: '08:00' });
    expect(c.state.profile?.weightUnit).toBe('kg');
    expect(c.state.profile?.safety.insulinOrSU).toBe(true);
  });

  it('asks a daily medication for a time only', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press('Rybelsus (semaglutide)');
    c.say('7');
    expect(c.text()).toBe(NEW.askTime);
    c.say('7:30 am');
    c.press('lb');
    c.press('No');
    expect(c.state.profile?.regimen?.schedule).toEqual({ kind: 'daily', time: '07:30' });
    expect(c.last[0].text).toContain('Every day at 7:30 AM');
  });

  it('asks before it keeps a dose above the highest dose on the label', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press('Zepbound (tirzepatide)');
    c.say('25');
    expect(c.text()).toBe('25 mg is more than the highest dose in the US prescribing information for Zepbound (15 mg). Did you type an extra digit?');
    c.press('Change it');
    c.say('2.5');
    expect(c.text()).toBe(NEW.askWeekday);
    expect(c.state.setup?.amount).toBe(2.5);
  });

  it('sets up a medication that is not in the list, with no numbers from the catalog', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press(BRAND_LABELS[BRAND_LABELS.length - 1]);
    expect(c.text()).toBe(NEW.askCustomName);
    c.say('Compounded mix');
    // No example: there is no label number for it.
    expect(c.text()).toBe(NEW.askDoseCustom);
    c.say('20');
    expect(c.text()).toBe(NEW.askDoseUnit);
    c.press('units');
    expect(c.text()).toBe(NEW.askFrequency);
    c.press('Same day each week');
    c.press('Sunday');
    c.say('21:00');
    c.press('lb');
    c.press('No');
    expect(c.state.profile?.regimen).toMatchObject({ drugId: 'custom', brand: null, customName: 'Compounded mix', doseAmount: 20, doseUnit: 'units' });
    expect(c.last[0].text).toContain('Compounded mix, 20 units');
  });

  it('repeats the question when the answer is not one of the choices, and does not run commands', () => {
    const c = new Chat();
    c.say('hi');
    c.say('maybe');
    expect(c.last.map((r) => r.text)).toEqual([NEW.tapButton, NEW.askAge]);
    c.say('status');
    expect(c.last.map((r) => r.text)).toEqual([NEW.finishSetupFirst, NEW.askAge]);
    c.press('Yes, 18 or older');
    c.press('Ozempic (semaglutide)');
    c.say('a lot');
    expect(c.last[0].text).toBe(NEW.doseNotRead);
    expect(c.state.phase).toBe('setup');
    expect(c.state.profile).toBeNull();
  });

  it('is pure: the state passed in is not changed', () => {
    const c = new Chat();
    const before = JSON.stringify(c.state);
    const kept = c.state;
    c.say('hi');
    expect(JSON.stringify(kept)).toBe(before);
    expect(JSON.parse(JSON.stringify(c.state))).toEqual(c.state);
    expect(kept).toEqual(initialState());
  });
});
