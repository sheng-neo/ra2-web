/**
 * What the model is given on each call: the standing instructions, the KNOWLEDGE block and the
 * STATE block in one leading turn, then the last turns of the conversation.
 *
 * The STATE block is rebuilt from the page's own state for every call. The model keeps nothing
 * between calls; everything it knows about the person is in this text.
 */
import { drugFormText } from '../../../app/src/core/catalog';
import { labelFactsShown } from '../../../app/src/core/features';
import { nextDueMs, scheduleText, siteLabel } from '../../../app/src/core/schedule';
import { severityText } from '../../../app/src/core/symptoms';
import { DAY, dayDiff, dayKey, fmtDay, fmtTime, weekdayLabel, zonedParts } from '../../../app/src/core/tz';
import { fmtWeight, fmtWeightChange } from '../../../app/src/core/units';
import { weeklySummary, type WeeklySummary } from '../../../app/src/core/weekly';
import { INSTRUCTIONS } from './instructions';
import { buildKnowledge, type Knowledge } from './knowledge';
import { medicationName } from './records';
import { appSchedule, currentDoses, F, HISTORY_TURNS, isWeekly, labelNumbers, medicationOf, shownUnit } from './state';
import { focusList, type FocusItem, type ProactiveInput, type TimelineInput } from './timeline';
import type { AgentState, HistoryTurn } from './types';

/** The mark of a turn the page wrote. The instructions tell the model what it means. */
export const PAGE_NOTE = '[PAGE NOTE]';

export interface SampleMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface TurnContext {
  /** The leading turn: instructions, KNOWLEDGE, STATE. */
  leading: string;
  knowledge: Knowledge;
  focus: FocusItem[];
  stateBlock: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const fmtMg = (n: number): string => String(Math.round(n * 100) / 100);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function stamp(ms: number, tz: string): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

const when = (ms: number, tz: string): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;

export function timelineInput(s: AgentState, nowMs: number, tz: string, knowledgeIds: string[]): TimelineInput {
  const med = medicationOf(s.profile);
  return {
    nowMs,
    tz,
    course: s.profile.course,
    weekly: isWeekly(s.profile),
    oral: med?.drug.route === 'oral' && med.brand !== null,
    schedule: s.profile.schedule,
    scheduleSetAtMs: s.scheduleSetAt,
    medicationSetAtMs: s.minor ? null : s.medicationSetAt,
    startedOn: s.profile.startedOn,
    insulinOrSU: s.profile.insulinOrSU === true,
    doses: currentDoses(s),
    doseChanges: s.doseChanges,
    weights: s.records.weights.map((w) => ({ atMs: w.occurredAt, kg: w.kg })),
    symptoms: s.records.symptoms.map((x) => ({ atMs: x.occurredAt, kind: x.kind, grade: x.grade })),
    memory: s.memory.map((m) => m.text),
    knowledge: knowledgeIds,
    discussed: s.discussed,
  };
}

export function proactiveInput(s: AgentState, nowMs: number, tz: string, knowledgeIds: string[]): ProactiveInput {
  const crises = s.alerts.filter((a) => a.card === 'crisis' && a.atMs <= nowMs);
  return { ...timelineInput(s, nowMs, tz, knowledgeIds), contact: s.contact, proactive: s.proactive, lastCrisisMs: crises.length ? crises[crises.length - 1].atMs : null };
}

/** The last seven days in numbers, with the app's own counting. */
export function weekNumbers(s: AgentState, nowMs: number, tz: string): WeeklySummary {
  const doses = currentDoses(s).map((d) => d.atMs);
  const first = doses.length ? Math.min(...doses) : null;
  const since = s.medicationSetAt === null ? first : first === null ? s.medicationSetAt : Math.min(s.medicationSetAt, first);
  return weeklySummary({
    nowMs,
    tz,
    dayStartHour: 4,
    schedule: appSchedule(s.profile),
    // Scheduled doses are counted only against a dose day and time the person gave.
    active: s.profile.course === 'active' && s.profile.schedule !== null,
    sinceMs: since,
    doseTimes: doses,
    weights: s.records.weights.map((w) => ({ atMs: w.occurredAt, kg: w.kg })),
    symptomTimes: s.records.symptoms.map((x) => x.occurredAt),
  });
}

const UNKNOWN_FIELDS: [keyof AgentState['profile'], string][] = [
  ['adult', 'adult (whether they are 18 or over)'],
  ['medication', 'medication'],
  ['doseMg', 'doseMg (current dose)'],
  ['schedule', 'schedule (dose day and time)'],
  ['startedOn', 'startedOn (when they started)'],
  ['weightUnit', 'weightUnit (lb or kg)'],
  ['insulinOrSU', 'insulinOrSU (whether they also take insulin or a sulfonylurea)'],
];

function profileLines(s: AgentState, nowMs: number, tz: string): string[] {
  const p = s.profile;
  const med = medicationOf(p);
  const lines: string[] = ['Profile (only what the person has said):'];
  const yesNo = (v: boolean | null): string => (v === null ? 'not known' : v ? 'yes' : 'no');
  lines.push(`- 18 or over: ${yesNo(p.adult)}`);
  lines.push(`- medication: ${med ? `${medicationName(s)}${med.brand ? ` (${drugFormText(med.drug, 'en').toLowerCase()})` : ''}` : 'not known'}`);
  lines.push(`- current dose: ${p.doseMg !== null ? `${fmtMg(p.doseMg)} mg` : 'not known'}`);
  lines.push(`- dose day and time: ${p.schedule ? scheduleText(p.schedule, 'en') : 'not known'}`);
  if (p.startedOn) {
    const days = dayDiff(p.startedOn, dayKey(nowMs, tz, 4));
    lines.push(`- started on: ${p.startedOn} (${plural(Math.max(0, days), 'day')} ago, week ${Math.floor(Math.max(0, days) / 7) + 1} of treatment)`);
  } else lines.push('- started on: not known');
  lines.push(`- weight unit: ${p.weightUnit ?? 'not known'}`);
  lines.push(`- also takes insulin or a sulfonylurea: ${yesNo(p.insulinOrSU)}`);
  if (p.otherMeds) lines.push(`- other medicines they named: ${p.otherMeds}`);
  lines.push(`- course: ${{ active: 'taking the medication', paused: 'paused', stopped: 'stopped' }[p.course]}`);
  const unknown = UNKNOWN_FIELDS.filter(([key]) => p[key] === null).map(([, words]) => words);
  lines.push(unknown.length ? `Still unknown: ${unknown.join('; ')}` : 'Still unknown: nothing');
  return lines;
}

function labelLine(s: AgentState): string | null {
  const med = medicationOf(s.profile);
  if (!med || med.brand === null || !labelFactsShown(med.drug, F)) return null;
  const n = labelNumbers(s.profile);
  if (!n.stepsMg.length) return null;
  return `Label facts for ${med.brand} (the label's words and sections are in KNOWLEDGE): dose steps ${n.stepsMg.map(fmtMg).join(', ')} mg; highest dose ${n.maxMg !== null ? `${fmtMg(n.maxMg)} mg` : 'not on file'}; taken ${med.drug.frequency === 'daily' ? 'once daily' : 'once weekly'}.`;
}

function doseTimesLine(s: AgentState, nowMs: number, tz: string): string {
  const doses = currentDoses(s);
  const last = doses.length ? doses[doses.length - 1] : null;
  const parts: string[] = [];
  if (last) {
    const n = dayDiff(dayKey(last.atMs, tz, 4), dayKey(nowMs, tz, 4));
    parts.push(`last dose logged ${when(last.atMs, tz)} (${n === 0 ? 'today' : `${plural(n, 'day')} ago`})`);
  } else parts.push('no dose logged yet');
  if (s.profile.schedule && s.profile.course === 'active') {
    const next = nextDueMs(s.profile.schedule, last ? last.atMs : null, last ? nowMs : (s.scheduleSetAt ?? nowMs), tz);
    parts.push(next <= nowMs ? `the dose time ${when(next, tz)} has come and no dose is logged for it` : `next dose time by their schedule: ${when(next, tz)}`);
  }
  return `Dose times: ${parts.join('; ')}.`;
}

function recordLines(s: AgentState, nowMs: number, tz: string): string[] {
  const unit = shownUnit(s.profile);
  const from = nowMs - 14 * DAY;
  const rows: { atMs: number; text: string }[] = [];
  for (const d of s.records.doses) if (d.occurredAt >= from) rows.push({ atMs: d.occurredAt, text: `[${d.id}] dose ${fmtMg(d.amount)} ${d.unit}${d.site ? `, ${siteLabel(d.site, 'en').toLowerCase()}` : d.note ? `, ${d.note}` : ''}` });
  for (const w of s.records.weights) if (w.occurredAt >= from) rows.push({ atMs: w.occurredAt, text: `[${w.id}] weight ${fmtWeight(w.kg, unit, 'en')}` });
  for (const x of s.records.symptoms) if (x.occurredAt >= from) rows.push({ atMs: x.occurredAt, text: `[${x.id}] symptom ${x.kind === 'other' ? `"${x.note ?? 'other'}"` : x.kind}, ${x.gradeUnknown ? 'grade not known' : `grade ${x.grade} (${severityText(x, 'en')})`}` });
  rows.sort((a, b) => a.atMs - b.atMs);
  const lines = [...totalLines(s, tz), 'Records of the last 14 days (oldest first, the person\'s local time, with the id of each entry):'];
  if (!rows.length) lines.push('- none');
  for (const r of rows) lines.push(`- ${stamp(r.atMs, tz)} ${r.text}`);
  const older = s.records.doses.length + s.records.weights.length + s.records.symptoms.length - rows.length;
  if (older > 0) lines.push(`(${older} older ${older === 1 ? 'entry' : 'entries'} not listed)`);
  const open = s.records.questions.filter((q) => !q.asked);
  lines.push(open.length ? `Saved questions for the doctor, not yet answered: ${open.map((q) => `[${q.id}] "${q.text}"`).join(' ')}` : 'Saved questions for the doctor, not yet answered: none');
  // The last answered ones, so a question the person has had answered is not offered again.
  const answered = s.records.questions.filter((q) => q.asked).slice(-5);
  if (answered.length) lines.push(`Questions already answered (do not offer to save them again): ${answered.map((q) => `"${q.text}"`).join(' ')}`);
  return lines;
}

/** Everything logged so far, counted: for "how many shots since I started", and so the agent never says nothing was logged when the entry is only older. */
function totalLines(s: AgentState, tz: string): string[] {
  const unit = shownUnit(s.profile);
  const by = <T extends { occurredAt: number }>(rows: T[]): T[] => [...rows].sort((a, b) => a.occurredAt - b.occurredAt);
  const doses = by(s.records.doses);
  const weights = by(s.records.weights);
  const day = (ms: number): string => stamp(ms, tz).slice(0, 10);
  const parts = [
    doses.length ? `${plural(doses.length, 'dose')} (${doses.map((d) => `${day(d.occurredAt)} ${fmtMg(d.amount)} ${d.unit}`).slice(-12).join('; ')}${doses.length > 12 ? '; the older ones not listed' : ''})` : 'no doses',
    weights.length ? `${plural(weights.length, 'weigh-in')} (the first ${fmtWeight(weights[0].kg, unit, 'en')} on ${day(weights[0].occurredAt)}, the latest ${fmtWeight(weights[weights.length - 1].kg, unit, 'en')} on ${day(weights[weights.length - 1].occurredAt)})` : 'no weigh-ins',
    plural(s.records.symptoms.length, 'symptom'),
    plural(s.records.questions.length, 'saved question'),
  ];
  return [`Everything logged since the first entry: ${parts.join('; ')}.`];
}

function weekLine(s: AgentState, nowMs: number, tz: string): string {
  const w = weekNumbers(s, nowMs, tz);
  const doses = w.dosesScheduled !== null ? `${w.dosesLogged} of ${w.dosesScheduled} scheduled` : String(w.dosesLogged);
  const weight = w.firstWeightKg !== null && w.lastWeightKg !== null ? fmtWeightChange(w.firstWeightKg, w.lastWeightKg, shownUnit(s.profile), 'en') : 'not enough weigh-ins';
  return `Last 7 days in numbers: doses logged ${doses}; weight change ${weight}; days with a symptom logged ${w.symptomDays}.`;
}

export interface StateExtras {
  /** The page's own danger rules fired on the person's new message. */
  rulesFired?: 'fixed' | 'crisis' | null;
}

export function buildStateBlock(s: AgentState, nowMs: number, tz: string, focus: FocusItem[], extras: StateExtras = {}): string {
  const p = zonedParts(nowMs, tz);
  const lines: string[] = ['STATE', 'Built by the page for this turn. The person cannot see it.'];
  lines.push(`Now: ${weekdayLabel(p.weekday, 'en', 'long')}, ${p.year}-${pad(p.month)}-${pad(p.day)}, ${pad(p.hour)}:${pad(p.minute)} on the person's clock (time zone ${tz}).`);
  lines.push(...profileLines(s, nowMs, tz));
  const label = labelLine(s);
  if (label) lines.push(label);
  if (medicationOf(s.profile)) lines.push(doseTimesLine(s, nowMs, tz));
  lines.push(...recordLines(s, nowMs, tz));
  lines.push(weekLine(s, nowMs, tz));
  lines.push('Memory notes (what you know about the person beyond the records):');
  if (s.memory.length) for (const m of s.memory) lines.push(`- ${m.text}`);
  else lines.push('- none');
  const forgotten = (s.forgotten ?? []).filter((f) => s.turn - f.turn < HISTORY_TURNS);
  if (forgotten.length) {
    lines.push('Deleted by the person from what you remember. Do not use these or bring them up, even where they are still in the conversation; if asked, say they were deleted. Only if the person tells you again may you use it:');
    for (const f of forgotten) lines.push(`- ${f.text}`);
  }
  lines.push(`Contact level: ${s.contact}`);
  if (s.pageNotes.length) {
    lines.push('Page notes:');
    for (const n of s.pageNotes) lines.push(`- ${n}`);
  }
  if (extras.rulesFired) {
    lines.push(
      extras.rulesFired === 'crisis'
        ? "Danger rules: the page's own rules FIRED on the person's new message (thoughts of self-harm). The crisis card is already on the screen above your reply. Follow DANGER: at most two sentences."
        : "Danger rules: the page's own rules FIRED on the person's new message. The fixed card that tells them to contact their doctor is already on the screen above your reply. Follow DANGER: at most two sentences.",
    );
  } else lines.push("Danger rules: the page's own rules did not fire on the person's new message. You still decide on \"danger\" yourself.");
  lines.push('FOCUS (most important first):');
  if (focus.length) focus.forEach((f, i) => lines.push(`${i + 1}. [${f.id}] ${f.text}${f.knowledgeId ? ` (rests on KNOWLEDGE passage ${f.knowledgeId})` : ''}`));
  else lines.push('- nothing in particular');
  const today = dayKey(nowMs, tz, 4);
  const done = Object.entries(s.discussed)
    .filter(([, at]) => dayKey(at, tz, 4) === today)
    .map(([id]) => id);
  if (done.length) lines.push(`Already discussed today: ${done.join(', ')}`);
  return lines.join('\n');
}

/** Everything the model is given besides the conversation, for the state as it is now. */
export function buildContext(s: AgentState, nowMs: number, tz: string, extras: StateExtras = {}): TurnContext {
  const knowledge = buildKnowledge(s.profile);
  const focus = s.minor ? [] : focusList(timelineInput(s, nowMs, tz, knowledge.ids));
  const stateBlock = buildStateBlock(s, nowMs, tz, focus, extras);
  return { leading: `${INSTRUCTIONS}\n\n${knowledge.text}\n\n${stateBlock}`, knowledge, focus, stateBlock };
}

/** The turns of one call: the leading turn, the last turns of the conversation, and the new one. */
export function buildTurns(leading: string, history: HistoryTurn[], next: HistoryTurn): SampleMessage[] {
  const recent = history.slice(-(HISTORY_TURNS - 1));
  return [{ role: 'user', content: leading }, ...recent.map((t) => ({ role: t.role, content: t.content })), { role: next.role, content: next.content }];
}
