/** The KNOWLEDGE block holds only strings that exist in the app's data. Nothing in it is typed from memory. */
import { describe, expect, it } from 'vitest';
import { LABEL_FACTS, LABEL_FIELD_NAMES, LABELS, LABELS_READ_ON } from '../../../app/src/core/labelFacts';
import { MED_GUIDE_LIST, MED_GUIDE_OTHER, MED_GUIDES, MED_GUIDES_READ_ON } from '../../../app/src/core/medGuide';
import { MISSED_DOSE, MISSED_DOSE_READ_ON } from '../../../app/src/core/missedDose';
import { copingCards } from '../../../app/src/web/content/coping';
import { buildKnowledge, commonGuideItems, KNOWLEDGE_LINES, KNOWLEDGE_PREFIXES } from './knowledge';
import { emptyProfile, US_BRANDS } from './state';

const knowledgeFor = (medication: string | null) => buildKnowledge({ ...emptyProfile(), medication });

/** Every string the app's data holds that the block may carry, collected straight from the data files. */
function appStrings(): Set<string> {
  const out = new Set<string>([MED_GUIDES_READ_ON, LABELS_READ_ON, 'none']);
  for (const g of MED_GUIDE_LIST) {
    for (const s of [g.title, g.revised, g.approval, g.url]) out.add(s);
    for (const part of [g.mostImportant, g.seriousSideEffects]) {
      out.add(part.question);
      out.add(part.intro);
      for (const item of part.items) {
        out.add(item.text);
        for (const b of item.bullets) out.add(b);
        if (item.after !== undefined) out.add(item.after);
      }
    }
  }
  for (const list of Object.values(MED_GUIDE_OTHER)) {
    for (const o of list) {
      out.add(o.under);
      out.add(o.text);
    }
  }
  out.add(MISSED_DOSE_READ_ON);
  for (const e of Object.values(MISSED_DOSE)) {
    for (const s of [e.version, e.effective]) out.add(s);
    for (const p of e.passages) for (const s of [p.under, p.form, p.text]) if (s !== undefined) out.add(s);
  }
  for (const doc of Object.values(LABELS)) for (const s of [doc.title, doc.version, doc.effective, doc.url]) out.add(s);
  for (const name of Object.values(LABEL_FIELD_NAMES)) out.add(name);
  for (const f of LABEL_FACTS) {
    out.add(f.value === null ? 'none' : Array.isArray(f.value) ? f.value.join(', ') : String(f.value));
    for (const q of f.quotes) out.add(`${q.section}: ${q.text}`);
    if (f.rule) out.add(f.rule);
    if (f.note) out.add(f.note);
  }
  for (const card of copingCards('en')) for (const s of [card.title, ...card.tryFirst, ...card.avoid, ...card.seeDoctor, ...card.sources]) out.add(s);
  return out;
}

const FIXED_LINES = new Set<string>(Object.values(KNOWLEDGE_LINES));

/** The part of a line that has to be a string of the app's data. Null: the line is one of the block's own headings. */
function payload(line: string): string | null {
  if (line === '' || FIXED_LINES.has(line)) return null;
  const id = /^\[[a-zA-Z0-9_.]+\] /.exec(line);
  if (id) return line.slice(id[0].length);
  const prefix = KNOWLEDGE_PREFIXES.find((p) => line.startsWith(p));
  if (prefix === undefined) throw new Error(`a line of the knowledge block has no known prefix: ${line}`);
  return line.slice(prefix.length);
}

describe('the knowledge block', () => {
  const strings = appStrings();

  it.each([...US_BRANDS, 'other', null])('for %s: every line is a heading of the block or a string of the app\'s data', (medication) => {
    const k = knowledgeFor(medication);
    const lines = k.text.split('\n');
    expect(lines.length).toBeGreaterThan(40);
    let checked = 0;
    for (const line of lines) {
      const data = payload(line);
      if (data === null) continue;
      expect(strings.has(data), `not in the app's data: ${line}`).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(35);
  });

  it('holds the person\'s own Medication Guide, whole: title, date line, the three parts', () => {
    const g = MED_GUIDES.zepbound;
    const text = knowledgeFor('Zepbound').text;
    expect(text).toContain(`Title: ${g.title}`);
    expect(text).toContain(`Date line: ${g.revised}`);
    for (const item of [...g.mostImportant.items, ...g.seriousSideEffects.items]) {
      expect(text).toContain(`[guide.${item.id}] ${item.text}`);
      for (const b of item.bullets) expect(text).toContain(`  * ${b}`);
    }
    expect(text).toContain('[guide.overdose] If you take too much ZEPBOUND, call your healthcare provider or Poison Help line at 1-800-222-1222 or go to the nearest hospital emergency room right away.');
    // No other brand's words.
    expect(text).not.toContain('WEGOVY');
    expect(text).not.toContain('MOUNJARO');
    expect(text).not.toContain('OZEMPIC');
  });

  it('holds the label rows of the brand with their sections, and the label\'s words for the two numbers the app works out', () => {
    const text = knowledgeFor('Zepbound').text;
    expect(text).toContain('[label.ladderMg] Dose steps (mg)\nValue: 2.5, 5, 7.5, 10, 12.5, 15');
    expect(text).toContain('[label.maxMg] Highest dose (mg)\nValue: 15\n  Section 2.2: The maximum dosage of ZEPBOUND for all indications is 15 mg injected subcutaneously once weekly.');
    expect(text).toContain('[label.frequency] How often\nValue: weekly\n  Section 2.4: Administer ZEPBOUND once weekly at any time of day, with or without meals.');
    // The half-life in hours is the app's arithmetic, not the label's statement: only the label's sentence is given.
    expect(text).toContain('[label.halfLifeH] Half-life (hours)\n  Section 12.3: The elimination half-life is approximately 5-6 days');
    expect(text).not.toContain('Value: 132');
    // Mounjaro shares the catalog entry and has its own label.
    expect(knowledgeFor('Mounjaro').text).toContain('Section 2.1: The maximum dosage of MOUNJARO is:');
    expect(knowledgeFor('Mounjaro').text).not.toContain('ZEPBOUND');
  });

  it('holds the missed-dose rule where the guide has one, and says so where it has none', () => {
    expect(knowledgeFor('Saxenda').text).toContain('[guide.other.missed_doses] If you miss your daily dose of SAXENDA, just take your next daily dose as usual on the following day.');
    expect(knowledgeFor('Wegovy').text).toContain('[guide.other.missed_doses] If you miss doses of WEGOVY for 2 or more consecutive weeks');
    expect(knowledgeFor('Saxenda').text).not.toContain(KNOWLEDGE_LINES.noMissedDose);
    // The guide's own missed-dose passage, from the label version it was read from.
    const zep = knowledgeFor('Zepbound');
    expect(zep.text).not.toContain(KNOWLEDGE_LINES.noMissedDose);
    expect(zep.text).toContain(`${KNOWLEDGE_LINES.missed}\nLabel version: ${MISSED_DOSE.zepbound.version}\nEffective: ${MISSED_DOSE.zepbound.effective}\nRead on: ${MISSED_DOSE_READ_ON}\nHeading: How should I use ZEPBOUND?\n[guide.missed] If you miss a dose of ZEPBOUND, take the missed dose as soon as possible`);
    expect(zep.ids).toContain('guide.missed');
    // One sentence of it may be quoted on its own.
    expect(zep.quotes).toContain('If more than 4 days have passed, skip the missed dose and take your next dose on the regularly scheduled day.');
    // A passage already among the other instructions is not given twice; the guide that covers two forms says which is which.
    expect(knowledgeFor('Saxenda').text).not.toContain(KNOWLEDGE_LINES.missed);
    const wegovy = knowledgeFor('Wegovy').text;
    expect(wegovy).toContain('For: WEGOVY Injection\n[guide.missed.1] If you miss a dose of WEGOVY and the next scheduled dose is more than 2 days away (48 hours)');
    expect(wegovy).toContain('For: WEGOVY Tablets\n[guide.missed.2] If you miss a dose of WEGOVY, skip the missed dose');
    // Every guide on file has its missed-dose words now, so the note about having none is not shown for any brand.
    for (const brand of ['Wegovy', 'Ozempic', 'Rybelsus', 'Zepbound', 'Mounjaro', 'Saxenda', 'Foundayo']) expect(knowledgeFor(brand).text, brand).not.toContain(KNOWLEDGE_LINES.noMissedDose);
    // That note never claims a document has nothing on it.
    expect(KNOWLEDGE_LINES.noMissedDose).toContain('do not say the guide or the label has none');
  });

  it('holds the birth control passage for the brands whose guide has one', () => {
    for (const brand of ['Zepbound', 'Mounjaro', 'Foundayo']) expect(knowledgeFor(brand).ids, brand).toContain('guide.other.birth_control');
    for (const brand of ['Wegovy', 'Ozempic', 'Saxenda', 'Rybelsus']) expect(knowledgeFor(brand).ids, brand).not.toContain('guide.other.birth_control');
  });

  it('puts the coping cards under a heading that says no clinician has reviewed them', () => {
    const text = knowledgeFor('Zepbound').text;
    const at = text.indexOf('== GENERAL SELF-CARE TIPS, NOT YET REVIEWED BY A CLINICIAN ==');
    expect(at).toBeGreaterThan(0);
    for (const card of copingCards('en')) {
      expect(text.indexOf(`[coping.${card.id}] ${card.title}`)).toBeGreaterThan(at);
      for (const t of card.tryFirst) expect(text).toContain(`  Try first: ${t}`);
    }
  });

  it('gives a person with no brand no brand\'s text: only what all seven guides say in the same words, or nothing', () => {
    for (const medication of [null, 'other']) {
      const k = knowledgeFor(medication);
      expect(k.text).toContain(KNOWLEDGE_LINES.noBrand);
      expect(k.text).not.toContain(KNOWLEDGE_LINES.guide);
      expect(k.text).not.toContain(KNOWLEDGE_LINES.label);
      for (const g of MED_GUIDE_LIST) expect(k.text).not.toContain(g.title);
      const common = commonGuideItems();
      expect(k.ids.filter((id) => id.startsWith('guide.'))).toEqual(common.map((i) => `guide.${i.id}`));
      for (const item of common) for (const g of MED_GUIDE_LIST) expect([...g.mostImportant.items, ...g.seriousSideEffects.items].some((x) => x.text === item.text)).toBe(true);
      expect(k.ids.filter((id) => id.startsWith('label.'))).toEqual([]);
      expect(k.ids).toContain('coping.nausea');
    }
  });

  it('gives the output check the sentences of the block, whole and one by one', () => {
    const q = knowledgeFor('Zepbound').quotes;
    expect(q).toContain('It is important for you to drink fluids to help reduce your chance of dehydration.');
    expect(q).toContain('The maximum dosage of ZEPBOUND for all indications is 15 mg injected subcutaneously once weekly.');
    for (const s of q) expect(typeof s).toBe('string');
  });

  it('has an id for every passage, each id once', () => {
    for (const brand of US_BRANDS) {
      const ids = knowledgeFor(brand).ids;
      expect(new Set(ids).size, brand).toBe(ids.length);
      expect(ids, brand).toContain('guide.kidney_dehydration');
      expect(ids, brand).toContain('label.frequency');
    }
  });
});
