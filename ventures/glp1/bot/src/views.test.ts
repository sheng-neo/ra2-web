/** PRD 5.4 and 5.5: status, chart, week, warning signs, questions, export, delete, stop, help. */
import { describe, expect, it } from 'vitest';
import { guideChoice, guideOverdose } from '../../app/src/core/medGuide';
import { initialState } from './engine';
import { NEW, REUSED } from './templates';
import { Chat, DAY, HOUR } from './testkit';

const ready = () => new Chat().setupZepbound();

describe('status', () => {
  it('shows the next dose time, the doses of the week and the weight change', () => {
    const c = ready();
    c.say('status');
    expect(c.text()).toBe('Next dose: Mon, Dec 7, 9:00 PM (in 11 hours).\n\nLast 7 days\nDoses logged: 0 of 0 scheduled\nWeight change: –');
    c.say('184');
    c.now += 12 * HOUR;
    c.say('done');
    c.now += 2 * DAY;
    c.say('182.8');
    c.say('status');
    expect(c.text()).toBe('Next dose: Mon, Dec 14, 9:00 PM (in 4 days 23 hours).\n\nLast 7 days\nDoses logged: 1 of 1 scheduled\nWeight change: −1.2 lb');
  });

  it('says a dose time has come without a comment', () => {
    const c = ready();
    c.now += 13 * HOUR;
    c.say('status');
    expect(c.last[0].text).toContain('Dose time: Mon, Dec 7, 9:00 PM (2 hours ago). No dose is logged for it.');
  });
});

describe('week', () => {
  it('is the weekly summary of the app, numbers only', () => {
    const c = ready();
    c.say('nausea mild');
    c.now += 12 * HOUR;
    c.say('done');
    c.now += DAY;
    c.say('week');
    expect(c.text()).toBe(
      ['Weekly summary', 'Mon, Dec 7 to Tue, Dec 8', 'Doses logged: 1 of 1 scheduled', 'Weight change: –', 'Days with a symptom logged: 1', '', REUSED.weeklyNote].join('\n'),
    );
  });
});

describe('chart', () => {
  it('is drawn for a weekly shot with label numbers, with the notes of the app under it', () => {
    const c = ready();
    c.say('chart');
    // Nothing to draw before a dose is logged.
    expect(c.text()).toBe(NEW.chartEmpty);
    expect(c.last[0].image).toBeUndefined();
    c.say('done');
    c.now += 3 * DAY;
    c.say('chart');
    const reply = c.last[0];
    expect(reply.image?.svg.startsWith('<svg')).toBe(true);
    expect(reply.image?.svg).toContain('Estimated medication level');
    expect(reply.image?.svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(reply.image?.alt).toBe('Estimated medication level');
    expect(reply.text).toContain('An estimate based on numbers from US prescribing information. It is not a measurement and cannot be used to adjust your dose.');
    expect(reply.text).toContain(REUSED.chartLines);
  });

  it.each(['Saxenda (liraglutide)', 'Rybelsus (semaglutide)'])('is not drawn for %s', (label) => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.press(label);
    c.say('1');
    c.say('8:00 am');
    c.press('lb');
    c.press('No');
    c.say('done');
    c.say('chart');
    expect(c.text()).toBe('An estimate for this medication is not available yet.');
    expect(c.last[0].image).toBeUndefined();
  });

  it('is not drawn for a medication that is not in the list', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.say('Other / custom');
    c.say('My mix');
    c.say('2 mg');
    c.press('Same day each week');
    c.press('Monday');
    c.say('9pm');
    c.press('lb');
    c.press('No');
    c.say('done');
    c.say('chart');
    expect(c.text()).toBe('An estimate for this medication is not available yet.');
    c.say('warning signs');
    expect(c.text()).toBe(REUSED.guideNone);
  });
});

describe('warning signs', () => {
  it('sends the Medication Guide text of the brand: source line, address, three parts, word for word', () => {
    const c = ready();
    c.say('warning signs');
    const choice = guideChoice({ drugId: 'tirzepatide', brand: 'Zepbound' }, 'US');
    if (choice.kind !== 'guide') throw new Error('no guide for Zepbound');
    const g = choice.guide;
    expect(c.last).toHaveLength(4);
    expect(c.last[0].text).toContain("From the Medication Guide for Zepbound, ");
    expect(c.last[0].text).toContain("These are the manufacturer's words, approved by the FDA. Nothing here is written by this app.");
    expect(c.last[0].text).toContain(g.url);
    for (const [reply, section] of [[c.last[1], g.mostImportant], [c.last[2], g.seriousSideEffects]] as const) {
      expect(reply.text.startsWith(`${section.question}\n${section.intro}\n`)).toBe(true);
      for (const item of section.items) {
        expect(reply.text).toContain(`• ${item.text}`);
        for (const b of item.bullets) expect(reply.text).toContain(`◦ ${b}`);
        if (item.after !== undefined) expect(reply.text).toContain(item.after);
      }
      // Nothing but the guide's own lines.
      const own = [section.question, section.intro, ...section.items.flatMap((i) => [i.text, ...i.bullets, ...(i.after !== undefined ? [i.after] : [])])];
      const sent = reply.text.split('\n').map((l) => l.replace(/^\s*[•◦]?\s*/, '')).filter((l) => l !== '');
      expect(sent).toEqual(own);
    }
    const overdose = guideOverdose(g);
    expect(c.last[3].text).toBe(`${overdose?.under}\n\n• ${overdose?.text}`);
  });

  it('uses the guide of the brand the person chose (Mounjaro is not Zepbound)', () => {
    const c = new Chat();
    c.say('hi');
    c.say('yes');
    c.say('mounjaro');
    c.say('2.5');
    c.press('Monday');
    c.say('9pm');
    c.press('lb');
    c.press('No');
    c.say('warning signs');
    expect(c.last[0].text).toContain('From the Medication Guide for Mounjaro, ');
  });
});

describe('export', () => {
  it('sends the backup and the spreadsheet in the formats of the app', () => {
    const c = ready();
    c.say('184');
    c.say('nausea mild');
    c.say('ask doctor: can I switch days?');
    c.now += 12 * HOUR;
    c.say('2.5 left thigh');
    c.say('chest pain');
    c.say('export');
    expect(c.last).toHaveLength(3);
    expect(c.last[0].text).toBe(NEW.exportIntro);
    const [json, csv] = [c.last[1].file, c.last[2].file];
    expect(json).toMatchObject({ name: 'glp1-backup-2026-12-07.json', mime: 'application/json' });
    expect(csv).toMatchObject({ name: 'glp1-records-2026-12-07.csv', mime: 'text/csv' });

    // The backup is what the app's importBackup() accepts: app, version, profile, one list per table, ids as strings.
    const backup = JSON.parse(json!.content);
    expect(backup).toMatchObject({ app: 'glp1-companion', version: 1, exportedAt: c.now });
    expect(Object.keys(backup.tables).sort()).toEqual(['doses', 'foods', 'questions', 'symptoms', 'weights', 'workouts']);
    expect(backup.profile).toEqual(c.state.profile);
    expect(backup.profile.id).toBe('me');
    expect(backup.tables.doses).toEqual(c.state.records.doses);
    expect(backup.tables.foods).toEqual([]);
    for (const rows of Object.values(backup.tables) as { id: unknown; deletedAt: unknown }[][]) for (const r of rows) expect(typeof r.id === 'string' && r.deletedAt === null).toBe(true);

    expect(csv!.content).toBe(
      '﻿' +
        [
          'Date,Time,Time zone,Type,Item,Value,Unit,Note',
          '2026-12-07,10:00,America/New_York,Weight,Weight,184,lb,',
          '2026-12-07,10:00,America/New_York,Symptom,Nausea,1,Grade 0–3,',
          '2026-12-07,10:00,America/New_York,Question for doctor,can I switch days?,Not asked,,',
          '2026-12-07,22:00,America/New_York,Medication,Zepbound (tirzepatide),2.5,mg,Left thigh',
          '2026-12-07,22:00,America/New_York,Symptom,chest pain,3,Grade 0–3,Alert: Contact your doctor right away',
        ].join('\n'),
    );
  });
});

describe('delete', () => {
  it('asks first, and then really empties the state', () => {
    const c = ready();
    c.say('done');
    c.say('182.4');
    c.say('nausea mild');
    c.say('ask doctor: can I switch days?');
    c.advance(12 * HOUR);
    c.say('delete');
    expect(c.text()).toBe(NEW.deleteAsk);
    expect(c.buttons().map((b) => b.label)).toEqual(['Delete everything', 'Keep my records']);
    // Nothing is gone yet.
    expect(c.state.records.doses).toHaveLength(1);
    c.press('Delete everything');
    expect(c.last[0].text).toBe(`Deleted. ${NEW.deleteDone}`);
    // Not marked as deleted: gone. The state is that of a person who never wrote.
    expect({ ...c.state, buttons: [] }).toEqual(initialState());
    const stored = JSON.stringify(c.state);
    for (const trace of ['Zepbound', 'tirzepatide', 'switch days', '82.74', 'nausea', 'America/New_York']) expect(stored).not.toContain(trace);
    // No reminder comes for a deleted schedule.
    c.log = [];
    c.advance(8 * DAY);
    expect(c.log).toHaveLength(0);
    // The next message starts from the beginning.
    c.say('hi');
    expect(c.last[1].text).toBe(NEW.askAge);
  });

  it('keeps everything on "Keep my records", and on any other message', () => {
    const c = ready();
    c.say('done');
    c.say('delete');
    c.press('Keep my records');
    expect(c.text()).toBe(NEW.deleteKept);
    expect(c.state.records.doses).toHaveLength(1);
    c.say('delete');
    c.say('status');
    // The question is no longer open, so an old button deletes nothing: it asks again.
    c.pressId('del:yes');
    expect(c.text()).toBe(NEW.deleteAsk);
    expect(c.state.records.doses).toHaveLength(1);
  });

  it('can be confirmed by typing the words of the button', () => {
    const c = ready();
    c.say('delete');
    c.say('delete everything');
    expect(c.state.phase).toBe('new');
  });

  it('works in the middle of setup', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.say('delete');
    c.press('Delete everything');
    expect({ ...c.state, buttons: [] }).toEqual(initialState());
  });
});

describe('help', () => {
  it('lists what can be sent', () => {
    const c = ready();
    c.say('help');
    for (const word of ['took my shot', 'undo', 'status', 'week', 'chart', 'questions', 'warning signs', 'export', 'delete', 'stop']) expect(c.text()).toContain(word);
  });
});
