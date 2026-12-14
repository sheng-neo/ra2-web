/**
 * The cards the page draws under a reply: the chart, the weekly summary, the warning signs and
 * the summary for a doctor visit. The model only asks for a card by name ("show"); every word
 * and number on a card comes from here, from the person's own records and the app's own data.
 *
 * - chart: the app's curve (core/pk.ts) drawn by the first bot's chart.ts, with the app's notes.
 * - week: the app's weekly summary, numbers only.
 * - warning_signs: the Medication Guide of the person's brand, the same three parts as the
 *   app's page, word for word, with the app's source line in front.
 * - doctor_summary: the records of the last four weeks put in order. It counts and lists. It
 *   does not interpret.
 */
import { brandLabel, brandNumbers } from '../../../app/src/core/catalog';
import { curveAvailable } from '../../../app/src/core/features';
import { guideChoice, guideDated, guideOverdose, type GuideSection } from '../../../app/src/core/medGuide';
import { exposureCurve } from '../../../app/src/core/pk';
import { intervalHours, nextDueMs, scheduleText, siteLabel } from '../../../app/src/core/schedule';
import { severityText, symptomLabel } from '../../../app/src/core/symptoms';
import { DAY, dayDiff, dayKey, fmtDay, fmtDayKey, fmtTime, zonedParts } from '../../../app/src/core/tz';
import { fmtWeight, fmtWeightChange } from '../../../app/src/core/units';
import { en as APP } from '../../../app/src/web/i18n/en';
import { chartSvg } from '../chart';
import { NEW, REUSED } from '../templates';
import { weekNumbers } from './prompt';
import { medicationName } from './records';
import { appSchedule, currentDoses, F, medicationOf, REGION, shownUnit } from './state';
import type { AgentState, CardItem, ShowKind } from './types';

const fmtMg = (n: number): string => String(Math.round(n * 100) / 100);
const pad = (n: number): string => String(n).padStart(2, '0');
const when = (ms: number, tz: string): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;

function dateKey(ms: number, tz: string): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** The chart, only where the app's launch build would draw one. */
function chartCard(s: AgentState, nowMs: number, tz: string): CardItem {
  const title = REUSED.chartTitle;
  const med = medicationOf(s.profile);
  const pk = med ? brandNumbers(med.drug, med.brand).pk : null;
  if (!med || !pk || !curveAvailable(med.drug, F, med.brand)) return { kind: 'card', card: 'chart', title, text: REUSED.chartUnavailable };
  const doses = currentDoses(s).map((d) => ({ atMs: d.atMs, mg: d.mg }));
  const schedule = appSchedule(s.profile);
  const last = doses.length ? doses[doses.length - 1].atMs : null;
  const next = s.profile.course === 'active' && s.profile.schedule ? nextDueMs(schedule, last, nowMs, tz) : null;
  // A person who started less than two weeks ago gets the chart from the day before their first
  // logged dose, not two weeks of a flat line at zero.
  const first = doses.length ? doses[0].atMs : null;
  const short = first !== null && first - DAY > nowMs - CHART_PAST;
  const fromMs = short && first !== null ? nowMs - Math.floor((nowMs - (first - DAY)) / CURVE_STEP) * CURVE_STEP : undefined;
  const points = doses.length ? exposureCurve({ doses, params: pk, intervalH: intervalHours(schedule), nowMs, nextDueMs: next, fromMs }) : [];
  if (points.length < 2) return { kind: 'card', card: 'chart', title, text: NEW.chartEmpty };
  return { kind: 'card', card: 'chart', title, text: `${REUSED.chartNote}\n\n${short ? chartLinesSinceFirst() : REUSED.chartLines}`, svg: chartSvg(points, nowMs, doses, tz) };
}

/** The app's curve: 14 days back, in steps of 3 hours (core/pk.ts, exposureCurve). */
const CHART_PAST = 14 * DAY;
const CURVE_STEP = 3 * 3_600_000;

/** The app's note under the chart, with its first sentence ("The last 14 days and the next 7 days.") for a shorter window. */
export function chartLinesSinceFirst(): string {
  const cut = REUSED.chartLines.indexOf('. ');
  return `${CHART_SINCE_FIRST} ${REUSED.chartLines.slice(cut + 2)}`;
}
const CHART_SINCE_FIRST = 'From the day before the first dose logged here to 7 days ahead. Only doses logged here are counted.';
/** The week's weight change with the readings it comes from, or what the week holds when there is no change to give. */
function weekWeightLine(s: AgentState, w: { fromDay: string; toDay: string }, nowMs: number, tz: string): string {
  const unit = shownUnit(s.profile);
  // The same days as the app's weekly numbers (a day starts at 4 AM).
  const inWeek = s.records.weights
    .filter((x) => x.occurredAt <= nowMs && dayKey(x.occurredAt, tz, 4) >= w.fromDay && dayKey(x.occurredAt, tz, 4) <= w.toDay)
    .sort((a, b) => a.occurredAt - b.occurredAt);
  const reading = (x: { kg: number; occurredAt: number }): string => `${fmtWeight(x.kg, unit, 'en')} on ${fmtDay(x.occurredAt, tz, 'en')}`;
  if (!inWeek.length) return 'no weigh-in this week';
  const first = inWeek[0];
  const last = inWeek[inWeek.length - 1];
  if (inWeek.length === 1) return `one weigh-in this week (${reading(first)}), so no change yet`;
  return `${fmtWeightChange(first.kg, last.kg, unit, 'en')} (from ${reading(first)} to ${reading(last)})`;
}

const SINCE_FIRST_WEIGHT = (day: string): string => `Since your first weigh-in (${day})`;
const SINCE_FIRST_NOTE = 'The change since your first weigh-in is your last weigh-in minus the first one you logged here.';

function weekCard(s: AgentState, nowMs: number, tz: string): CardItem {
  const w = weekNumbers(s, nowMs, tz);
  const unit = shownUnit(s.profile);
  const lines = [
    REUSED.weeklyRange(fmtDayKey(w.fromDay, 'en'), fmtDayKey(w.toDay, 'en')),
    `${REUSED.weeklyDoses}${REUSED.colon}${w.dosesScheduled !== null ? REUSED.weeklyDosesOf(w.dosesLogged, w.dosesScheduled) : w.dosesLogged}`,
    `${REUSED.weeklyWeight}${REUSED.colon}${weekWeightLine(s, w, nowMs, tz)}`,
    `${REUSED.weeklySymptomDays}${REUSED.colon}${w.symptomDays}`,
  ];
  // The week alone often holds one weigh-in, and then shows no change. The change since the very
  // first weigh-in is the number people ask about, so it goes under it when that one is older.
  const weights = s.records.weights.filter((x) => x.occurredAt <= nowMs).sort((a, b) => a.occurredAt - b.occurredAt);
  const since = weights.length >= 2 && dayKey(weights[0].occurredAt, tz) < w.fromDay ? weights[0] : null;
  if (since) lines.push(`${SINCE_FIRST_WEIGHT(fmtDay(since.occurredAt, tz, 'en'))}${REUSED.colon}${fmtWeightChange(since.kg, weights[weights.length - 1].kg, unit, 'en')}`);
  lines.push('', since ? `${REUSED.weeklyNote} ${SINCE_FIRST_NOTE}` : REUSED.weeklyNote);
  return { kind: 'card', card: 'week', title: REUSED.weeklyTitle, text: lines.join('\n') };
}

function guidePart(section: GuideSection): string {
  const lines = [section.question, section.intro, ''];
  for (const item of section.items) {
    lines.push(`• ${item.text}`);
    for (const b of item.bullets) lines.push(`   ◦ ${b}`);
    if (item.after !== undefined) lines.push(`   ${item.after}`);
  }
  return lines.join('\n');
}

/** The title of the warning-signs card: the app's own. */
export const WARNING_TITLE: string = APP['guide.title'];

/** The Medication Guide of the person's own brand, whole and in the guide's order. Which guide follows the app's rule (guideChoice). */
export function warningCard(s: AgentState): CardItem {
  const med = medicationOf(s.profile);
  const choice = med ? guideChoice({ drugId: med.drug.id, brand: med.brand }, REGION) : { kind: 'none' as const };
  if (!med || choice.kind !== 'guide') return { kind: 'card', card: 'warning_signs', title: WARNING_TITLE, text: REUSED.guideNone };
  const { guide, brand } = choice;
  const parts = [`${REUSED.guideSource(brandLabel(med.drug, brand, 'en'), guideDated(guide, 'en'))}`, guidePart(guide.mostImportant), guidePart(guide.seriousSideEffects)];
  const overdose = guideOverdose(guide);
  if (overdose) parts.push(`${overdose.under}\n\n• ${overdose.text}`);
  parts.push(REUSED.guideParts);
  return { kind: 'card', card: 'warning_signs', title: WARNING_TITLE, text: parts.join('\n\n'), link: guide.url };
}

export const SUMMARY_DAYS = 28;

/**
 * The summary for a doctor visit, built from the records: the medication and the schedule, the
 * doses, the symptoms in order (with the day after the last dose before them), the weights and
 * their change, the warnings the chat showed, and the saved questions. It lists and counts.
 */
export function doctorSummaryText(s: AgentState, nowMs: number, tz: string): string {
  const p = s.profile;
  const unit = shownUnit(p);
  const from = nowMs - SUMMARY_DAYS * DAY;
  const lines: string[] = ['Summary for a doctor visit', `Made on ${when(nowMs, tz)} from what was logged in this chat. Period: the last ${SUMMARY_DAYS} days.`, ''];

  lines.push('Medication');
  lines.push(`- ${medicationOf(p) ? medicationName(s) : 'not given'}${p.doseMg !== null ? `, current dose ${fmtMg(p.doseMg)} mg` : ''}`);
  if (p.schedule) lines.push(`- ${scheduleText(p.schedule, 'en')}`);
  if (p.startedOn) lines.push(`- started on ${p.startedOn}`);
  if (p.course !== 'active') lines.push(`- ${p.course === 'paused' ? 'paused at the moment' : 'stopped'}`);
  if (p.insulinOrSU !== null) lines.push(`- also takes insulin or a sulfonylurea: ${p.insulinOrSU ? 'yes' : 'no'}`);
  if (p.otherMeds) lines.push(`- other medicines, in the person's words: ${p.otherMeds}`);
  // When some entries are older than the period, the totals since the first one, so the list is not read as everything.
  const all = [...s.records.doses, ...s.records.weights, ...s.records.symptoms].map((r) => r.occurredAt);
  if (all.length && Math.min(...all) < from) {
    const n = (k: number, w: string): string => `${k} ${w}${k === 1 ? '' : 's'}`;
    lines.push(`- logged in this chat since ${fmtDay(Math.min(...all), tz, 'en')}: ${n(s.records.doses.length, 'dose')}, ${n(s.records.weights.length, 'weigh-in')}, ${n(s.records.symptoms.length, 'symptom')} (the lists below show the last ${SUMMARY_DAYS} days)`);
  }

  const doses = s.records.doses.filter((d) => d.occurredAt >= from).sort((a, b) => a.occurredAt - b.occurredAt);
  lines.push('', `Doses logged (${doses.length})`);
  if (!doses.length) lines.push('- none');
  for (const d of doses) lines.push(`- ${when(d.occurredAt, tz)}: ${fmtMg(d.amount)} ${d.unit}${d.site ? `, ${siteLabel(d.site, 'en').toLowerCase()}` : d.note ? `, ${d.note}` : ''}`);
  const amounts = [...new Set(doses.map((d) => d.amount))];
  if (amounts.length > 1) lines.push(`- dose amounts in this period: ${amounts.map(fmtMg).join(', ')} mg`);

  const symptoms = s.records.symptoms.filter((x) => x.occurredAt >= from).sort((a, b) => a.occurredAt - b.occurredAt);
  const allDoses = [...s.records.doses].sort((a, b) => a.occurredAt - b.occurredAt);
  const symptomDays = new Set(symptoms.map((x) => dateKey(x.occurredAt, tz))).size;
  lines.push('', `Symptoms logged (${symptoms.length}, on ${symptomDays} ${symptomDays === 1 ? 'day' : 'days'})`);
  if (!symptoms.length) lines.push('- none');
  for (const x of symptoms) {
    const before = allDoses.filter((d) => d.occurredAt <= x.occurredAt);
    const last = before.length ? before[before.length - 1] : null;
    const n = last ? dayDiff(dayKey(last.occurredAt, tz, 4), dayKey(x.occurredAt, tz, 4)) : null;
    const name = x.kind === 'other' ? (x.note ?? symptomLabel('other', 'en')) : symptomLabel(x.kind, 'en');
    lines.push(`- ${when(x.occurredAt, tz)}: ${name}, ${severityText(x, 'en')}${n !== null ? ` (${n === 0 ? 'the day of a dose' : `day ${n} after a dose`})` : ''}`);
  }

  // Next to the symptoms: what the person wrote when the card came up, in their words.
  const alerts = s.alerts.filter((a) => a.atMs >= from && a.card === 'fixed');
  if (alerts.length) {
    lines.push('', `Times the chat showed "Contact your doctor right away" (${alerts.length})`);
    for (const a of alerts) lines.push(`- ${when(a.atMs, tz)}${a.text ? `: after the message "${a.text}"` : ''}`);
  }

  const weights = s.records.weights.filter((w) => w.occurredAt >= from).sort((a, b) => a.occurredAt - b.occurredAt);
  lines.push('', `Weight (${weights.length} ${weights.length === 1 ? 'weigh-in' : 'weigh-ins'})`);
  if (!weights.length) lines.push('- none');
  for (const w of weights) lines.push(`- ${when(w.occurredAt, tz)}: ${fmtWeight(w.kg, unit, 'en')}`);
  if (weights.length >= 2) {
    const first = weights[0];
    const last = weights[weights.length - 1];
    const span = Math.max(1, Math.round((last.occurredAt - first.occurredAt) / DAY));
    lines.push(`- change from the first to the last of these: ${fmtWeightChange(first.kg, last.kg, unit, 'en')} in ${span} ${span === 1 ? 'day' : 'days'}`);
  }

  const questions = s.records.questions.filter((q) => !q.asked);
  lines.push('', `Questions for the doctor (${questions.length})`);
  if (!questions.length) lines.push('- none');
  questions.forEach((q, i) => lines.push(`${i + 1}. ${q.text}`));

  lines.push('', 'This is a list of what was logged. It is not a medical record and it draws no conclusions.');
  return lines.join('\n');
}

function summaryCard(s: AgentState, nowMs: number, tz: string): CardItem {
  const text = doctorSummaryText(s, nowMs, tz);
  return { kind: 'card', card: 'doctor_summary', title: 'Summary for a doctor visit', text: text.split('\n').slice(1).join('\n'), file: { name: `plaindose-summary-${dateKey(nowMs, tz)}.txt`, content: text } };
}

export function buildCard(kind: ShowKind, s: AgentState, nowMs: number, tz: string): CardItem {
  switch (kind) {
    case 'chart':
      return chartCard(s, nowMs, tz);
    case 'week':
      return weekCard(s, nowMs, tz);
    case 'warning_signs':
      return warningCard(s);
    case 'doctor_summary':
      return summaryCard(s, nowMs, tz);
  }
}

/** The two export files of the first bot, in the app's formats, and the summary as text. */
export function exportNames(nowMs: number, tz: string): { json: string; csv: string; summary: string; log: string } {
  const date = dateKey(nowMs, tz);
  return { json: REUSED.jsonName(date), csv: REUSED.csvName(date), summary: `plaindose-summary-${date}.txt`, log: `plaindose-test-log-${date}.txt` };
}
