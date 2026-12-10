/**
 * Rule-based reading of an English chat message. No model, no network.
 *
 * The app's own parser (app/src/core/localParse.ts) is used first: it reads a dose written with
 * a verb and a unit ("took 5 mg left thigh") and a weight with a keyword or a unit
 * ("weight 182.4", "182.4 lb"). It does not read the short things people send a bot ("done",
 * "0.5 left thigh", "182.4", "nausea mild"), so those are read here.
 *
 * The rule of this file: when a message is not clearly one thing, the answer is "none" and the
 * bot asks. A message with a "not", a "forgot" or a "will" in it is never logged: logging a
 * dose that was not taken is worse than logging nothing.
 */
import type { DoseUnit } from '../../app/src/core/catalog';
import { parseLocal, stripFiller } from '../../app/src/core/localParse';
import type { Site } from '../../app/src/core/schedule';
import type { SymptomKind } from '../../app/src/core/triage';
import type { WeightUnit } from '../../app/src/core/units';
import { routeQuestion } from '../../app/src/web/intent';

const clean = (text: string): string => text.trim().replace(/[‘’]/g, "'").replace(/\s+/g, ' ');

// ── Commands ─────────────────────────────────────────────────────────────────

export type Command = 'help' | 'status' | 'chart' | 'week' | 'warning' | 'questions' | 'export' | 'delete' | 'stop' | 'start' | 'undo';

const COMMANDS: [RegExp, Command][] = [
  [/^(?:help|menu|commands|\?)$/, 'help'],
  [/^status$/, 'status'],
  [/^(?:chart|graph|curve)$/, 'chart'],
  [/^(?:week|weekly|summary|weekly summary)$/, 'week'],
  [/^(?:warning signs?|warnings?|medication guide|guide)$/, 'warning'],
  [/^(?:questions|my questions)$/, 'questions'],
  [/^export$/, 'export'],
  [/^(?:delete|delete everything|delete all|delete my data)$/, 'delete'],
  [/^(?:stop|unsubscribe)$/, 'stop'],
  [/^(?:start|resume)$/, 'start'],
  [/^undo$/, 'undo'],
];

/** A command is the whole message, nothing more: "stop" is a command, "should I stop" is not. */
export function parseCommand(text: string): Command | null {
  const s = clean(text).toLowerCase().replace(/^\//, '').replace(/[.!]+$/, '');
  return COMMANDS.find(([re]) => re.test(s))?.[1] ?? null;
}

// ── Questions ────────────────────────────────────────────────────────────────

const ASK_DOCTOR = /^\s*(?:ask\s+(?:my\s+|the\s+)?(?:doctor|dr|doc)|question(?:\s+for\s+(?:my\s+|the\s+)?(?:doctor|dr|doc))?|for\s+(?:my\s+)?(?:doctor|dr))\s*[:\-–]\s*(.+)$/is;

/** "ask doctor: can I switch days?" gives the question itself. */
export function parseAskDoctor(text: string): string | null {
  const m = ASK_DOCTOR.exec(clean(text));
  return m ? m[1].trim() : null;
}

// "Did", "do", "is", "will" and the like only open a question with a subject after them ("did I",
// "is it", "will this"): a log can start the same way ("did my shot", "will take it later").
const OPENS_LIKE_A_QUESTION = new RegExp(
  String.raw`^\s*(?:should|shall|can|could|may|might|must|would|how|what|when|where|which|who|why)\b` +
    String.raw`|^\s*(?:is|are|does|will)\s+(?:i|it|we|you|they|this|that|these|those|there|the|my|a|an)\b` +
    String.raw`|^\s*(?:has|have)\s+(?:i|it|we|you|they|there)\b` +
    String.raw`|^\s*(?:do|did)\s+(?:i|it|we|you|they|this|that|these|those|people|the)\b` +
    String.raw`|^\s*am\s+i\b`,
  'i',
);
const ASKS_INSIDE = /\b(?:should\s+i|can\s+i|could\s+i|may\s+i|do\s+i\s+(?:need|have)|(?:is|are)\b.{0,30}\b(?:normal|ok|okay|safe|common|expected|a\s+side\s+effect)|safe\s+to|ok(?:ay)?\s+to|what\s+(?:dose|happens)|how\s+(?:much|long|often|many)|what\s+if|wondering)\b/i;

/**
 * Whether a message asks something. The bot answers no question at all, medical or not: it has
 * one fixed reply for all of them. The app's own test for dose questions (web/intent.ts) is part
 * of it.
 */
export function isQuestion(text: string): boolean {
  const s = clean(text);
  return routeQuestion(s) !== null || /\?\s*$/.test(s) || OPENS_LIKE_A_QUESTION.test(s) || ASKS_INSIDE.test(s);
}

// ── Time of day ──────────────────────────────────────────────────────────────

export type ParsedTime = { kind: 'time'; time: string } | { kind: 'ampm'; hour: number; minute: number } | null;

const pad = (n: number): string => String(n).padStart(2, '0');

/** "9:00 PM", "9pm", "21:00", "noon". A bare "9" or "9:30" needs AM or PM. */
export function parseTime(text: string): ParsedTime {
  const s = clean(text).toLowerCase().replace(/^(?:at|around|about)\s+/, '').replace(/\./g, '');
  if (s === 'noon') return { kind: 'time', time: '12:00' };
  if (s === 'midnight') return { kind: 'time', time: '00:00' };
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (minute > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    const h24 = m[3].startsWith('p') ? (hour % 12) + 12 : hour % 12;
    return { kind: 'time', time: `${pad(h24)}:${pad(minute)}` };
  }
  if (hour > 23) return null;
  // "21:00", "0:30" and "13" can only be read one way.
  if (hour === 0 || hour > 12) return { kind: 'time', time: `${pad(hour)}:${pad(minute)}` };
  return { kind: 'ampm', hour, minute };
}

// ── A dose typed in setup ────────────────────────────────────────────────────

const UNIT_WORD = String.raw`(mg|milligrams?|units?|ml|milliliters?|clicks?)`;

function unitOf(raw: string | undefined): DoseUnit | null {
  if (!raw) return null;
  const u = raw.toLowerCase();
  if (u.startsWith('unit')) return 'units';
  if (u.startsWith('click')) return 'clicks';
  if (u === 'ml' || u.startsWith('millil')) return 'mL';
  return 'mg';
}

/** "2.5", "2.5 mg", "20 units". Null when it is not a number above zero, alone. */
export function parseDoseAmount(text: string): { amount: number; unit: DoseUnit | null } | null {
  const m = new RegExp(String.raw`^(\d+(?:\.\d+)?)\s*${UNIT_WORD}?$`, 'i').exec(clean(text));
  if (!m) return null;
  const amount = Number(m[1]);
  return amount > 0 && amount < 10000 ? { amount, unit: unitOf(m[2]) } : null;
}

// ── Things to log ────────────────────────────────────────────────────────────

export type Parsed =
  | { kind: 'dose'; amount: number | null; unit: DoseUnit | null; site: Site | null }
  | { kind: 'weight'; kg: number }
  | { kind: 'symptom'; symptom: SymptomKind; grade: number | null }
  /** A number and nothing else: the engine decides, or asks. */
  | { kind: 'number'; value: number }
  | { kind: 'none' };

const NONE: Parsed = { kind: 'none' };

/** Words that turn a sentence into something that did not happen, or has not happened yet. */
const NOT_A_LOG =
  /\b(?:not|no|never|none|nope|didn'?t|did\s?nt|don'?t|dont|haven'?t|havent|hasn'?t|won'?t|wont|can'?t|cant|couldn'?t|without|forgot|forget|missed|miss|skip|skipped|skipping|late|later|tomorrow|will|gonna|going\s+to|about\s+to|should|need\s+to|have\s+to|supposed|maybe|almost|if|instead|stopped|gone|went\s+away|better)\b/i;
/** Someone else's symptom or dose is not the person's own. */
const SOMEONE_ELSE = /\b(?:he|she|they|his|her|their|my\s+(?:mom|mother|dad|father|wife|husband|partner|sister|brother|son|daughter|friend|kid|child|dog|cat))\b/i;

const SIDE_OF = String.raw`\s+(?:side\s+of\s+(?:my\s+|the\s+)?)?`;
const SITES: [RegExp, Site][] = [
  [new RegExp(String.raw`\b(?:left|l)${SIDE_OF}(?:stomach|abdomen|belly|tummy|abs?)\b`, 'i'), 'abd_l'],
  [new RegExp(String.raw`\b(?:right|r)${SIDE_OF}(?:stomach|abdomen|belly|tummy|abs?)\b`, 'i'), 'abd_r'],
  [/\b(?:left|l)\s+(?:thigh|leg)\b/i, 'thigh_l'],
  [/\b(?:right|r)\s+(?:thigh|leg)\b/i, 'thigh_r'],
  [/\b(?:left|l)\s+(?:upper\s+)?arm\b/i, 'arm_l'],
  [/\b(?:right|r)\s+(?:upper\s+)?arm\b/i, 'arm_r'],
];

/** Words that say "I took it". One of them, a site or a unit must be there for a dose. */
const DOSE_SIGNAL = /\b(?:done|took|taken|did|injected|jabbed|logged|dosed)\b/i;
const DOSE_WORDS = /\b(?:took|taken|did|injected|jabbed|jab|pill|tablet|logged|dosed|mine|meds?|medication|medicine|weekly|daily|morning|evening|night|already|finally|here|all|yes|yep|yeah)\b/gi;

const SYMPTOMS: [RegExp, SymptomKind][] = [
  [/\b(?:nausea|nauseous|nauseated|queasy|sick\s+to\s+my\s+stomach)\b/i, 'nausea'],
  [/\b(?:vomit(?:ed|ing|s)?|threw\s+up|throwing\s+up|throw\s+up|puked?|puking)\b/i, 'vomiting'],
  [/\b(?:heartburn|reflux|burp(?:s|ing)?|belch(?:ing)?)\b/i, 'reflux'],
  [/\b(?:constipat(?:ed|ion))\b/i, 'constipation'],
  [/\b(?:diarrh?ea|loose\s+stools?|the\s+runs)\b/i, 'diarrhea'],
  [/\b(?:stomach|belly|tummy|abdominal|abdomen)\s+(?:pain|ache|aches|cramps?|hurts?)\b|\bstomach\s?ache\b/i, 'abdominal_pain'],
  [/\b(?:no\s+appetite|not\s+hungry|lost\s+my\s+appetite)\b/i, 'no_appetite'],
  [/\b(?:tired|tiredness|fatigued?|exhausted|worn\s+out)\b/i, 'fatigue'],
  [/\b(?:dizzy|dizziness|light\s?headed)\b/i, 'dizziness'],
  [/\b(?:hair\s+loss|hair\s+(?:is\s+)?falling\s+out|losing\s+(?:my\s+)?hair)\b/i, 'hair_loss'],
  [/\b(?:injection\s+site|(?:red(?:ness)?|swelling|swollen|itchy|bump|lump)\s+where\s+i\s+inject(?:ed)?)\b/i, 'injection_site'],
  [/\b(?:low\s+mood|feeling\s+(?:down|low|sad)|sad|depressed)\b/i, 'mood'],
  [/\b(?:period|menstrual|spotting)\b/i, 'menstrual'],
];

const GRADES: [RegExp, number][] = [
  [/\bmild\b/i, 1],
  [/\bmoderate\b/i, 2],
  [/\bsevere\b/i, 3],
];

const ONE_NUMBER = /(?<![\d.])(\d+(?:\.\d+)?)(?![\d.])/g;

/**
 * What a message logs, if it is clear. `weightUnit` is the person's unit for a weight typed
 * without one.
 */
export function parseLog(text: string, weightUnit: WeightUnit): Parsed {
  const input = clean(text);
  if (!input || input.length > 200) return NONE;

  // A symptom name can hold a "no" ("no appetite", "not hungry"); look for symptoms first and
  // test the rest of the sentence for the words that undo it.
  const kinds = SYMPTOMS.filter(([re]) => re.test(input));
  if (kinds.length > 0) {
    let rest = input;
    for (const [re] of kinds) rest = rest.replace(re, ' ');
    if (kinds.length > 1 || NOT_A_LOG.test(rest) || SOMEONE_ELSE.test(rest)) return NONE;
    const grades = GRADES.filter(([re]) => re.test(rest));
    return { kind: 'symptom', symptom: kinds[0][1], grade: grades.length === 1 ? grades[0][1] : null };
  }

  if (NOT_A_LOG.test(input) || SOMEONE_ELSE.test(input)) return NONE;

  // The app's parser: a dose with a verb and a unit, a weight with a keyword or a unit.
  const local = parseLocal(input, weightUnit, 'en');
  if (local.events.length === 1 && stripFiller(local.rest) === '') {
    const e = local.events[0];
    if (e.type === 'dose') return { kind: 'dose', amount: e.amount, unit: e.unit, site: e.site };
    if (e.type === 'weight') return { kind: 'weight', kg: e.kg };
  }
  if (local.events.length > 0) return NONE;

  // Short forms: "done", "took my shot", "0.5 left thigh", "2.5 mg", "182.4".
  let rest = input;
  let site: Site | null = null;
  for (const [re, s] of SITES) {
    const m = re.exec(rest);
    if (m) {
      site = s;
      rest = rest.replace(m[0], ' ');
      break;
    }
  }
  let amount: number | null = null;
  let unit: DoseUnit | null = null;
  const withUnit = new RegExp(String.raw`(?<![\d.])(\d+(?:\.\d+)?)\s*${UNIT_WORD}\b`, 'i').exec(rest);
  if (withUnit) {
    amount = Number(withUnit[1]);
    unit = unitOf(withUnit[2]);
    rest = rest.replace(withUnit[0], ' ');
  }
  const numbers = [...rest.matchAll(ONE_NUMBER)].map((m) => m[1]);
  if (numbers.length > 1 || (numbers.length === 1 && amount !== null)) return NONE;
  const bare = numbers.length === 1 ? Number(numbers[0]) : null;
  if (bare !== null) rest = rest.replace(numbers[0], ' ');

  const signal = DOSE_SIGNAL.test(rest) || site !== null || unit !== null;
  const leftover = stripFiller(stripFiller(rest).replace(DOSE_WORDS, ' '));
  if (leftover !== '') return NONE;
  if (signal) {
    const n = amount ?? bare;
    if (n !== null && !(n > 0)) return NONE;
    return { kind: 'dose', amount: n, unit, site };
  }
  if (bare !== null && bare > 0) return { kind: 'number', value: bare };
  return NONE;
}
