/**
 * The KNOWLEDGE block: the only medication facts the model may state.
 *
 * It is built in code, and only from data the app already holds:
 * - the Medication Guide of the person's own US brand, as app/src/core/medGuide.ts holds it: its
 *   two parts, the sentence about taking too much, and the guide's other instructions (missed
 *   doses and birth control pills among them, where the guide has them);
 * - the rows of app/src/core/labelFacts.ts for that brand: the label's own words with their
 *   section numbers;
 * - the app's coping cards (app/src/web/content/coping.ts), under a heading that says they are
 *   general self-care tips that no clinician has reviewed yet.
 * Nothing in this file is typed from memory. The only words of its own are the headings and the
 * line prefixes in KNOWLEDGE_LINES and KNOWLEDGE_PREFIXES; knowledge.test.ts checks that every other line is
 * a string of the app's data.
 *
 * A person who has named no brand gets no brand's text: only passages that are word for word
 * the same in every guide on file, and the self-care tips, which are about no brand.
 */
import { LABEL_FIELD_NAMES, LABELS_READ_ON, labelFactsFor, type LabelFact } from '../../../app/src/core/labelFacts';
import { MED_GUIDE_LIST, MED_GUIDE_OTHER, MED_GUIDES_READ_ON, medGuideFor, type GuideItem, type GuideOther, type MedGuide, type MedGuideKey } from '../../../app/src/core/medGuide';
import { MISSED_DOSE, MISSED_DOSE_READ_ON } from '../../../app/src/core/missedDose';
import { copingCards } from '../../../app/src/web/content/coping';
import { medicationOf } from './state';
import type { AgentProfile } from './types';

export interface Knowledge {
  text: string;
  /** The ids of the passages in the text, as the FOCUS list names them. */
  ids: string[];
  /** The sentences of the block, for the output check: the agent may repeat them word for word. */
  quotes: string[];
}

/** The headings and notes of the block: the only words in it that are not the app's data. */
export const KNOWLEDGE_LINES = {
  top: 'KNOWLEDGE',
  about: 'These are the only medication facts you may state. Each passage has an id in square brackets. The Medication Guide and the prescribing information are quoted word for word.',
  guide: "== MEDICATION GUIDE of the person's brand (FDA-approved text for patients, word for word) ==",
  common: '== MEDICATION GUIDES: passages that are word for word the same in all seven guides on file ==',
  noBrand: 'The person has named no brand with a Medication Guide on file, so there is no brand-specific text here. State no fact about a brand.',
  part1: '-- Part 1 of 3: the most important information --',
  part2: '-- Part 2 of 3: serious side effects --',
  part3: '-- Part 3 of 3: taking too much --',
  other: '-- Other instructions in the same guide --',
  missed: '-- What the same guide says about a missed dose --',
  noMissedDose: 'Missed dose: the passages kept here do not include what this guide says about a missed dose. State no rule for one, and do not say the guide or the label has none: say you do not have that part here, and that the full guide at the web page above, a pharmacist or the prescriber has it.',
  label: "== PRESCRIBING INFORMATION (the US label) of the person's brand: the rows on file, with the label's own words ==",
  coping: '== GENERAL SELF-CARE TIPS, NOT YET REVIEWED BY A CLINICIAN ==',
  copingAbout: 'These tips are general everyday self-care. They are not from the Medication Guide and no clinician has reviewed them yet. Offer them as general tips, never as treatment.',
} as const;

/** Every other line starts with one of these (or with "[id] ") and goes on with a string of the app's data. */
export const KNOWLEDGE_PREFIXES = [
  'Title: ',
  'Date line: ',
  'Approval line: ',
  'Web page: ',
  'Read on: ',
  'Heading: ',
  'For: ',
  'Intro: ',
  '  * ',
  '  (after the list) ',
  'Label: ',
  'Label version: ',
  'Effective: ',
  'Value: ',
  '  Section ',
  '  How it follows: ',
  '  Note: ',
  'Source named by the app: ',
  '  Try first: ',
  '  Avoid: ',
  '  See a doctor when: ',
] as const;

class Block {
  readonly lines: string[] = [];
  readonly ids: string[] = [];
  readonly quotes: string[] = [];
  add(line = ''): void {
    this.lines.push(line);
  }
  /** A line that carries a string of the app's data. */
  data(prefix: string, text: string): void {
    this.lines.push(`${prefix}${text}`);
    this.quotes.push(text);
    // Each sentence on its own too, so the agent may quote one sentence of a passage word for word.
    const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z])/);
    if (sentences.length > 1) this.quotes.push(...sentences);
  }
  passage(id: string, text: string): void {
    this.ids.push(id);
    this.data(`[${id}] `, text);
  }
}

function guideItem(b: Block, id: string, item: GuideItem): void {
  b.passage(id, item.text);
  for (const bullet of item.bullets) b.data('  * ', bullet);
  if (item.after !== undefined) b.data('  (after the list) ', item.after);
}

function otherIds(list: GuideOther[]): string[] {
  const total = new Map<string, number>();
  for (const o of list) total.set(o.kind, (total.get(o.kind) ?? 0) + 1);
  const seen = new Map<string, number>();
  return list.map((o) => {
    const n = (seen.get(o.kind) ?? 0) + 1;
    seen.set(o.kind, n);
    return (total.get(o.kind) ?? 0) > 1 ? `guide.other.${o.kind}.${n}` : `guide.other.${o.kind}`;
  });
}

function guideSection(b: Block, g: MedGuide): void {
  const S = KNOWLEDGE_LINES;
  b.add(S.guide);
  b.data('Title: ', g.title);
  b.data('Date line: ', g.revised);
  b.data('Approval line: ', g.approval);
  b.data('Web page: ', g.url);
  b.data('Read on: ', MED_GUIDES_READ_ON);
  b.add();
  b.add(S.part1);
  b.data('Heading: ', g.mostImportant.question);
  b.data('Intro: ', g.mostImportant.intro);
  for (const item of g.mostImportant.items) guideItem(b, `guide.${item.id}`, item);
  b.add();
  b.add(S.part2);
  b.data('Heading: ', g.seriousSideEffects.question);
  b.data('Intro: ', g.seriousSideEffects.intro);
  for (const item of g.seriousSideEffects.items) guideItem(b, `guide.${item.id}`, item);
  const other = MED_GUIDE_OTHER[g.key as MedGuideKey] ?? [];
  const ids = otherIds(other);
  const overdose = other.findIndex((o) => o.kind === 'overdose');
  if (overdose >= 0) {
    b.add();
    b.add(S.part3);
    b.data('Heading: ', other[overdose].under);
    b.passage('guide.overdose', other[overdose].text);
  }
  const rest = other.map((o, i) => ({ o, id: ids[i] })).filter(({ o }) => o.kind !== 'overdose');
  if (rest.length) {
    b.add();
    b.add(S.other);
    let under = '';
    for (const { o, id } of rest) {
      if (o.under !== under) {
        under = o.under;
        b.data('Heading: ', under);
      }
      b.passage(id, o.text);
    }
  }
  // The guide's missed-dose passages that are not already above (some also tell the patient to call).
  const missed = MISSED_DOSE[g.key as MedGuideKey];
  const shown = new Set(other.map((o) => o.text));
  const more = (missed?.passages ?? []).filter((p) => !shown.has(p.text));
  if (more.length && missed) {
    b.add();
    b.add(S.missed);
    b.data('Label version: ', missed.version);
    b.data('Effective: ', missed.effective);
    b.data('Read on: ', MISSED_DOSE_READ_ON);
    let under = '';
    more.forEach((p, i) => {
      if (p.under !== under) {
        under = p.under;
        b.data('Heading: ', under);
      }
      if (p.form) b.data('For: ', p.form);
      b.passage(more.length > 1 ? `guide.missed.${i + 1}` : 'guide.missed', p.text);
    });
  }
  if (!more.length && !other.some((o) => o.kind === 'missed_doses')) b.add(S.noMissedDose);
}

/** The rows whose number is worked out by the app, not printed on the label: only the label's words are given. */
const DERIVED: readonly LabelFact['field'][] = ['halfLifeH', 'tmaxH'];

function labelSection(b: Block, entryId: string, brand: string): void {
  const rows = labelFactsFor(entryId, brand);
  if (!rows.length) return;
  const doc = rows[0].label;
  b.add();
  b.add(KNOWLEDGE_LINES.label);
  b.data('Label: ', doc.title);
  b.data('Label version: ', doc.version);
  b.data('Effective: ', doc.effective);
  b.data('Web page: ', doc.url);
  b.data('Read on: ', LABELS_READ_ON);
  for (const row of rows) {
    b.passage(`label.${row.field}`, LABEL_FIELD_NAMES[row.field]);
    const derived = DERIVED.includes(row.field);
    if (!derived) b.data('Value: ', row.value === null ? 'none' : Array.isArray(row.value) ? row.value.join(', ') : String(row.value));
    for (const q of row.quotes) b.data(`  Section ${q.section}: `, q.text);
    if (!derived && row.rule) b.data('  How it follows: ', row.rule);
    if (!derived && row.note) b.data('  Note: ', row.note);
  }
}

function copingSection(b: Block): void {
  const cards = copingCards('en');
  if (!cards.length) return;
  b.add();
  b.add(KNOWLEDGE_LINES.coping);
  b.add(KNOWLEDGE_LINES.copingAbout);
  for (const source of cards[0].sources) b.data('Source named by the app: ', source);
  for (const card of cards) {
    b.passage(`coping.${card.id}`, card.title);
    for (const t of card.tryFirst) b.data('  Try first: ', t);
    for (const t of card.avoid) b.data('  Avoid: ', t);
    for (const t of card.seeDoctor) b.data('  See a doctor when: ', t);
  }
}

/** The passages of the two parts that every guide on file prints in the same words, with their sub-bullets. */
export function commonGuideItems(): GuideItem[] {
  const [first, ...others] = MED_GUIDE_LIST;
  if (!first) return [];
  const same = (a: GuideItem, b: GuideItem): boolean => a.text === b.text && a.bullets.join('\n') === b.bullets.join('\n') && a.after === b.after;
  const all = (g: MedGuide): GuideItem[] => [...g.mostImportant.items, ...g.seriousSideEffects.items];
  return all(first).filter((item) => others.every((g) => all(g).some((x) => same(x, item))));
}

function commonSection(b: Block): void {
  const S = KNOWLEDGE_LINES;
  const items = commonGuideItems();
  b.add(S.noBrand);
  if (!items.length) return;
  b.add();
  b.add(S.common);
  b.data('Read on: ', MED_GUIDES_READ_ON);
  for (const item of items) guideItem(b, `guide.${item.id}`, item);
}

/** A sentence of the block on its own, so a reply may quote one sentence of a longer passage. */
function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/[.:]\s+(?=[A-Z])/g)) {
    out.push(text.slice(from, m.index + 1).trim());
    from = m.index + m[0].length;
  }
  out.push(text.slice(from).trim());
  return out.filter(Boolean);
}

export function buildKnowledge(profile: AgentProfile): Knowledge {
  const b = new Block();
  b.add(KNOWLEDGE_LINES.top);
  b.add(KNOWLEDGE_LINES.about);
  b.add();
  const med = medicationOf(profile);
  const guide = med && med.brand ? medGuideFor(med.drug.id, med.brand) : undefined;
  if (med && med.brand && guide) {
    guideSection(b, guide);
    labelSection(b, med.drug.id, med.brand);
  } else {
    commonSection(b);
  }
  copingSection(b);
  const quotes = new Set<string>();
  for (const q of b.quotes) {
    quotes.add(q);
    for (const s of sentences(q)) quotes.add(s);
  }
  return { text: b.lines.join('\n'), ids: b.ids, quotes: [...quotes] };
}
