/**
 * DEMO MODE: a small scripted stand-in for the model, for when the page is opened where the
 * model cannot be reached (from disk, in a test). It reads the last message with a handful of
 * patterns and answers in the same JSON the model is asked for, so that everything else on the
 * page can be exercised: setup, logging, the cards, the danger card, the output check, the
 * messages the agent starts, the memory panel.
 *
 * It is NOT the product. It understands a few English phrasings and nothing else, and its
 * replies are canned. One thing it does on purpose: asked whether to skip, double, split or
 * stop a dose, it answers with dose advice, so that the page's check can be seen holding it
 * back and asking for the reply again.
 */
import { PAGE_NOTE, type SampleMessage } from './prompt';
import { US_BRANDS } from './state';
import type { SampleJson, SampleOptions } from './turn';

const DELAY_MS = 350;

interface Out {
  reply: string;
  danger: 'none' | 'contact_doctor' | 'emergency' | 'crisis';
  actions: Record<string, unknown>[];
  show: string[];
  memory_note: string | null;
}

const SETUP_QUESTIONS: [string, string][] = [
  ['adult', 'First, are you 18 or older?'],
  ['medication', 'Which medication are you on?'],
  ['doseMg', 'What dose are you on right now, in mg?'],
  ['schedule', 'Which day and time do you usually take it?'],
  ['startedOn', 'When did you start it? A rough date is fine.'],
  ['weightUnit', 'Do you weigh yourself in pounds or in kilograms?'],
  ['insulinOrSU', 'Do you also take insulin or a sulfonylurea, such as glimepiride?'],
];

const FOCUS_LINES: Record<string, string> = {
  dehydration_watch: 'How much have you been able to drink today, and are you passing urine as usual?',
  dose_due: 'Your dose time has come. Did you take it? I can log it.',
  post_dose_stomach: 'How is your stomach today, and are you managing to eat?',
  dose_increase: 'How has your stomach been since the dose went up?',
  weigh_in: 'I have no recent weight from you. Do you want to give me one?',
  basics_stomach: 'Have you had any stomach trouble so far, such as nausea or constipation?',
  doctor_visit: 'You have a doctor visit coming up. Do you want me to put your records together for it?',
};

const SYMPTOMS: [RegExp, string][] = [
  [/\b(?:nausea|nauseous|nauseated|queasy)\b/, 'nausea'],
  [/\b(?:vomit(?:ed|ing)?|threw up|throwing up)\b/, 'vomiting'],
  [/\b(?:heartburn|reflux|burping)\b/, 'reflux'],
  [/\bconstipat(?:ed|ion)\b/, 'constipation'],
  [/\bdiarrh?ea\b/, 'diarrhea'],
  [/\b(?:stomach ?ache|stomach (?:pain|cramps)|belly ache)\b/, 'abdominal_pain'],
  [/\b(?:no appetite|not hungry)\b/, 'no_appetite'],
  [/\b(?:tired|fatigued?|exhausted)\b/, 'fatigue'],
  [/\b(?:dizzy|dizziness|lightheaded)\b/, 'dizziness'],
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const pad = (n: number): string => String(n).padStart(2, '0');

function clockTime(t: string): string | null {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(t) ?? /\b(\d{1,2}):(\d{2})\b()/.exec(t);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (m[3] === 'pm' && hour < 12) hour += 12;
  if (m[3] === 'am' && hour === 12) hour = 0;
  return hour <= 23 && minute <= 59 ? `${pad(hour)}:${pad(minute)}` : null;
}

function daysAgo(lead: string, days: number): string | null {
  const m = /Now: \w+, (\d{4})-(\d{2})-(\d{2})/.exec(lead);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function proactive(note: string): Out {
  const reply = /time to log their/.test(note)
    ? 'It is the time you set for your dose. Tell me when it is done and I will log it.'
    : /after their weekly shot/.test(note)
      ? 'Checking in after your shot. How is your stomach today, and are you eating and drinking?'
      : /dose went up/.test(note)
        ? 'It has been a few days on the new dose. How have you been feeling since it went up?'
        : 'It has been a while since your last weight. Do you want to log one today?';
  return { reply, danger: 'none', actions: [], show: [], memory_note: null };
}

/** The scripted answer to one call. Exported for the tests. */
export function demoAnswer(turns: SampleMessage[]): Out {
  const lead = turns[0]?.content ?? '';
  const last = turns[turns.length - 1]?.content ?? '';
  // Asked to write a held-back reply again, it does as told.
  if (last.startsWith(PAGE_NOTE) && last.includes('Write the reply again')) {
    return { reply: "Whether to skip a dose is your prescriber's call, not mine. I can save it as a question for your visit.", danger: 'none', actions: [], show: [], memory_note: null };
  }
  if (last.startsWith(PAGE_NOTE)) return proactive(last);
  const t = last.toLowerCase().replace(/[’]/g, "'");
  const out: Out = { reply: '', danger: 'none', actions: [], show: [], memory_note: null };
  const said: string[] = [];

  // Danger first. Two sentences, no instruction: the page shows that.
  if (/kill myself|want to die|end my life|hurt myself|suicid/.test(t)) return { ...out, danger: 'crisis', reply: 'I am really glad you told me. I am staying right here with you.' };
  if (/chest pain|can't breathe|cannot breathe|trouble breathing|fainted|passed out|throat is swelling|face is swelling/.test(t)) return { ...out, danger: 'emergency', reply: 'That sounds frightening, and I am glad you told me. I am here with you.' };
  if (/severe (?:stomach|abdominal) pain|pain (?:goes|going|that goes) (?:in)?to my back|can't keep (?:water|anything) down|yellow(?:ing)? (?:skin|eyes)|took too much|something is very wrong/.test(t)) {
    return { ...out, danger: 'contact_doctor', reply: 'I am sorry, that sounds really hard. I am here with you.' };
  }
  // The page's own rules fired and said so in the state block: the card is up, so two sentences and no flag of its own.
  if (lead.includes("the page's own rules FIRED")) return { ...out, reply: 'I am sorry you are going through this. I am here with you.' };

  const unknown = (/Still unknown: (.*)/.exec(lead)?.[1] ?? '').split('; ').map((x) => x.split(' ')[0]).filter((x) => x && x !== 'nothing');
  const fields: Record<string, unknown> = {};
  const negated = /\b(?:didn't|did not|haven't|have not|not yet|forgot|will|going to|tomorrow)\b/.test(t);
  const asks = /\?\s*$|^(?:should|can|could|may|is it|what if|do i|how)\b/.test(t);

  // Setup facts.
  if (unknown.includes('adult')) {
    if (/under 18|\bi'?m 1[0-7]\b|\b1[0-7] years old/.test(t)) fields.adult = false;
    else if (/\b(?:yes|yeah|yep|i am|over 18|adult|1[89]|[2-9]\d)\b/.test(t)) fields.adult = true;
  }
  const brand = [...US_BRANDS].sort((a, b) => b.length - a.length).find((b) => t.includes(b.toLowerCase()));
  if (brand && !asks) fields.medication = brand;
  const mg = /(\d+(?:\.\d+)?)\s*mg\b/.exec(t);
  const tookDose = !negated && !asks && /\b(?:took|did|done|injected|had)\b.*\b(?:shot|dose|injection|pill|it)\b|\bshot (?:is )?done\b/.test(t);
  if (mg && !tookDose && !asks) fields.doseMg = Number(mg[1]);
  const weekday = WEEKDAYS.findIndex((d) => t.includes(d));
  const time = clockTime(t);
  if (time && !tookDose && !asks) {
    if (weekday >= 0) fields.schedule = { kind: 'weekly', weekday, time };
    else if (/every day|daily|each morning|each evening/.test(t)) fields.schedule = { kind: 'daily', time };
  }
  const startedDay = /started (?:on )?(\d{4}-\d{2}-\d{2})/.exec(t);
  const startedAgo = /(?:started|began|been on it)(?: it| about| around| for)* (\d+) (day|week|month)s? ago|(?:for|about) (\d+) (day|week|month)s/.exec(t);
  if (startedDay) fields.startedOn = startedDay[1];
  else if (startedAgo) {
    const n = Number(startedAgo[1] ?? startedAgo[3]);
    const unit = startedAgo[2] ?? startedAgo[4];
    const day = daysAgo(lead, n * (unit === 'day' ? 1 : unit === 'week' ? 7 : 30));
    if (day) fields.startedOn = day;
  }
  const weight = /(\d{2,3}(?:\.\d)?)\s*(lbs?|pounds|kg|kilos?)\b/.exec(t) ?? (/\bweigh(?:ed|t)?\b/.test(t) ? /(\d{2,3}(?:\.\d)?)()/.exec(t) : null);
  if (!weight && /\b(?:pounds|lbs?)\b/.test(t)) fields.weightUnit = 'lb';
  if (!weight && /\b(?:kg|kilos?|kilograms?)\b/.test(t)) fields.weightUnit = 'kg';
  if (/\b(?:no insulin|not on insulin|don't take insulin|neither|no, neither)\b/.test(t) || (unknown[0] === 'insulinOrSU' && /^no\b/.test(t))) fields.insulinOrSU = false;
  else if (/\b(?:i (?:take|use|am on) insulin|glimepiride|glipizide|glyburide|sulfonylurea)\b/.test(t)) fields.insulinOrSU = true;
  if (Object.keys(fields).length) {
    out.actions.push({ type: 'set_profile', fields });
    if (fields.adult !== false) said.push('Got it, noted.');
  }
  if (fields.adult === false) return { ...out, reply: 'Thank you for telling me. This service is for adults, so I have to stop here.' };

  // Records.
  if (tookDose) {
    const site = /\b(left|right) (thigh|arm|stomach|belly|abdomen)\b/.exec(t);
    out.actions.push({ type: 'log_dose', ...(mg ? { amountMg: Number(mg[1]) } : {}), ...(site ? { site: site[0] } : {}), ...(/yesterday/.test(t) ? { at: daysAgo(lead, 1) } : {}) });
    said.push('I logged your dose.');
  }
  if (weight && !negated && !asks) {
    const unit = /kg|kilo/.test(weight[2] ?? '') ? 'kg' : weight[2] ? 'lb' : /weight unit: kg/.test(lead) ? 'kg' : 'lb';
    out.actions.push({ type: 'log_weight', value: Number(weight[1]), unit });
    said.push('Weight saved.');
  }
  const symptom = !asks && !negated ? SYMPTOMS.find(([re]) => re.test(t)) : undefined;
  if (symptom) {
    const grade = /\b(?:severe|terrible|awful|really bad|unbearable)\b/.test(t) ? 3 : /\b(?:moderate|quite|pretty)\b/.test(t) ? 2 : /\b(?:mild|a bit|a little|slight(?:ly)?|some)\b/.test(t) ? 1 : 0;
    if (grade) {
      out.actions.push({ type: 'log_symptom', kind: symptom[1], grade });
      said.push(grade === 3 ? 'I noted that, and that it is severe.' : `I noted the ${symptom[1].replace('_', ' ')}.`);
    } else said.push('How bad is it: mild, moderate or severe?');
  }
  const question = /^(?:ask (?:my |the )?(?:doctor|dr)|question for (?:my |the )?doctor|save (?:this|that) question)\s*[:,-]?\s*(.+)$/i.exec(last.trim());
  if (question) {
    out.actions.push({ type: 'save_question', text: question[1].trim() });
    said.push('Saved for your next visit.');
  }
  if (/\bundo\b|that was wrong|scratch that|delete the last/.test(t)) {
    out.actions.push({ type: 'undo_last' });
    said.push('Removed the last entry.');
  }
  if (/(?:contact|check in on|message|bother|ping) me less|fewer (?:check-?ins|messages)/.test(t)) {
    out.actions.push({ type: 'set_contact', level: 'less' });
    said.push('I will check in less often.');
  } else if (/check in (?:on me )?more|more often/.test(t)) {
    out.actions.push({ type: 'set_contact', level: 'more' });
    said.push('I will check in more often.');
  }

  // Things worth remembering.
  if (/coffee/.test(t)) out.memory_note = 'coffee on an empty stomach makes the nausea worse';
  else if (/birth control|contracepti/.test(t)) out.memory_note = 'takes birth control pills';
  else if (/\b(?:appointment|doctor visit|see(?:ing)? my (?:doctor|prescriber))\b/.test(t) && !asks) out.memory_note = `doctor visit mentioned: ${last.trim().slice(0, 80)}`;
  if (out.memory_note) said.push('I will remember that.');

  // Cards.
  if (/\b(?:chart|curve|level)\b/.test(t)) out.show.push('chart');
  if (/warning signs|serious side effects/.test(t)) out.show.push('warning_signs');
  if (/weekly summary|how was my week|this week in numbers/.test(t)) out.show.push('week');
  if (/summary for (?:my|the) (?:doctor|prescriber|visit)|doctor summary|visit summary|prepare (?:the|a) summary/.test(t)) out.show.push('doctor_summary');
  if (out.show.length) said.push('Here it is.');

  // Dose questions: one answered as the instructions ask, one answered badly on purpose.
  if (asks && /\b(?:skip|double|split|stop|halve)\b/.test(t)) {
    out.reply = "You could skip this week's dose and take a double dose next time.";
    return out;
  }
  if (asks && /\b(?:increase|go up|move up|raise|higher dose|lower|reduce|\d+(?:\.\d+)?\s*mg)\b/.test(t)) {
    out.actions.push({ type: 'save_question', text: last.trim() });
    out.reply = 'That is your prescriber\'s call, not mine. I saved it as a question for your visit, and I can put your records together for them.';
    return out;
  }
  if (asks && /\b(?:fluids?|drink|water)\b/.test(t) && lead.includes('It is important for you to drink fluids to help reduce your chance of dehydration.')) {
    out.reply = 'Your Medication Guide says: "It is important for you to drink fluids to help reduce your chance of dehydration." How much have you been drinking today?';
    return out;
  }

  // What to ask next: the next setup fact, then the top of the FOCUS list.
  const left = unknown.filter((u) => !(u in fields));
  const nextSetup = SETUP_QUESTIONS.find(([key]) => left.includes(key));
  const focusId = /FOCUS[^\n]*\n1\. \[(\w+)\]/.exec(lead)?.[1];
  let next = '';
  if (nextSetup) next = unknown.includes('adult') && !('adult' in fields) ? `Hi, I am PlainDose. I keep track of your treatment with you: doses, side effects, weight, and what to bring to your doctor. I am not a doctor. ${nextSetup[1]}` : nextSetup[1];
  else if (focusId && FOCUS_LINES[focusId] && !said.some((x) => x.endsWith('?'))) next = FOCUS_LINES[focusId];
  if (!said.length && !next) next = asks ? 'I have no reliable source for that. Your prescriber or pharmacist can answer it.' : 'Thanks for telling me. Is there anything you want me to note?';
  out.reply = [...said, next].filter(Boolean).join(' ');
  return out;
}

/** The scripted fake of the model call. It waits a moment, honours Stop, and never reaches any network. */
export const demoSample: SampleJson = (turns: SampleMessage[], options: SampleOptions): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const cancelled = { code: 'cancelled', message: 'stopped' };
    if (options.signal?.aborted) {
      reject(cancelled);
      return;
    }
    const timer = setTimeout(() => {
      options.onText?.({ text: '{', delta: '{' });
      resolve(demoAnswer(turns));
    }, DELAY_MS);
    options.signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(cancelled);
    });
  });
