/**
 * The conversation core: one pure function.
 *
 *   handle(state, event, nowMs, tz) -> { state, replies }
 *
 * No I/O, no clock, no randomness, no network, no model. The caller stores the state (one JSON
 * object per person), feeds in what the person typed or pressed, and calls it with a "tick"
 * every minute or so, so that reminders can go out. Every text it sends is in templates.ts,
 * or comes whole from the app's core (the danger-symptom cards and the Medication Guide).
 *
 * Order for a typed message, and it is not to be changed (PRD section 6):
 *   1. the danger-symptom rules of the app, on every message, in every phase;
 *   2. only then anything else: setup answers, commands, questions, logging.
 * A medical question is never answered. A message that is not understood logs nothing.
 *
 * The switches are those of the app's launch build (core/features.ts, LAUNCH): one fixed alert
 * card, numbers only from entries that are backed by a US label.
 */
import { alertCards, alertHits } from '../../app/src/core/alert';
import { brandLabel, brandNumbers, brandOptionLabel, brandOptions, doseUnitLabel, drugById, maxDoseLabelName, regimenBrand, regimenLabel, type DoseUnit, type DrugEntry, type Region } from '../../app/src/core/catalog';
import { curveAvailable, doseCheckApplies, doseExample, LAUNCH } from '../../app/src/core/features';
import { guideChoice, guideDated, guideOverdose, type GuideSection } from '../../app/src/core/medGuide';
import { exposureCurve } from '../../app/src/core/pk';
import { newProfile } from '../../app/src/core/profile';
import { reminderText, reminderTimes } from '../../app/src/core/reminders';
import { countdownText, intervalHours, nextDueMs, scheduleText, siteLabel, type Schedule, type Site } from '../../app/src/core/schedule';
import { gradeLabel, SYMPTOM_ORDER, symptomLabel } from '../../app/src/core/symptoms';
import { crisisDial, emergencyDial, emergencyRegion, storedHit, triageSymptom, triageText, type SymptomKind, type TriageContext, type TriageHit } from '../../app/src/core/triage';
import type { BaseRecord, Regimen, Source } from '../../app/src/core/types';
import { fmtClock, fmtDay, fmtDayKey, fmtTime, HOUR, weekdayLabels, zonedParts } from '../../app/src/core/tz';
import { fmtWeight, fmtWeightChange, storedKg, toKg, weightUnitsFor, type WeightUnit } from '../../app/src/core/units';
import { weeklySummary, type WeeklySummary } from '../../app/src/core/weekly';
import { chartSvg } from './chart';
import { buildBackup, buildCsv } from './exportFiles';
import { isQuestion, parseAskDoctor, parseCommand, parseDoseAmount, parseLog, parseTime, type Command } from './parse';
import { NEW, REUSED } from './templates';
import type { BotEvent, BotState, Button, Pending, RecordTable, Reply, Result, SetupDraft } from './types';

/** The switches of the app's launch build. */
const F = LAUNCH;
/** The bot is for people in the United States: US brand list, US Medication Guides. */
const REGION: Region = 'US';
const LANG = 'en';

/** "Later" on a reminder: once, this much later. */
export const LATER_MS = 2 * HOUR;
/** A reminder whose dose time passed longer ago than this is not sent (the bot was not running). */
export const STALE_MS = 12 * HOUR;
/** A second dose within this time of the last one is asked about before it is logged. */
export const REPEAT_MS = 12 * HOUR;
/** The weekly weigh-in ask goes out in these morning hours, local time. */
export const WEIGH_IN_HOURS = { from: 8, to: 12 };

export function initialState(): BotState {
  return {
    v: 1,
    phase: 'new',
    setup: null,
    profile: null,
    records: { doses: [], weights: [], symptoms: [], questions: [] },
    pending: null,
    lastLog: null,
    reminders: { checkedMs: null, open: null, weighAskDay: null },
    muted: false,
    seq: 0,
    buttons: [],
  };
}

interface Turn {
  s: BotState;
  readonly now: number;
  readonly tz: string;
  readonly out: Reply[];
  /** The buttons of the question before this turn stay the ones a typed label is matched to. */
  keepButtons: boolean;
}

export function handle(state: BotState, event: BotEvent, nowMs: number, tz: string): Result {
  const t: Turn = { s: JSON.parse(JSON.stringify(state)) as BotState, now: nowMs, tz, out: [], keepButtons: false };
  if (event.type === 'tick') onTick(t);
  else if (event.type === 'button') onButton(t, event.id);
  else onText(t, event.text);
  if (t.out.length && !t.keepButtons) t.s.buttons = t.out.flatMap((r) => r.buttons ?? []);
  return { state: t.s, replies: t.out };
}

function say(t: Turn, text: string, buttons?: Button[]): void {
  t.out.push(buttons?.length ? { text, buttons } : { text });
}

const btn = (id: string, label: string): Button => ({ id, label });

// ── Small readers of the state ───────────────────────────────────────────────

function isActive(reg: Regimen | null | undefined): reg is Regimen {
  // The same rule as the app (web/derive.ts, isActiveCourse).
  return !!reg && (reg.status === 'escalating' || reg.status === 'maintenance');
}

function lastDoseMs(s: BotState): number | null {
  const drugId = s.profile?.regimen?.drugId;
  let last: number | null = null;
  for (const d of s.records.doses) if (d.drugId === drugId && (last === null || d.occurredAt > last)) last = d.occurredAt;
  return last;
}

function triageCtx(s: BotState): TriageContext {
  return { insulinOrSU: s.profile?.safety.insulinOrSU ?? false, drugId: s.profile?.regimen?.drugId ?? s.setup?.drugId ?? null, region: REGION };
}

function base(t: Turn, source: Source): BaseRecord {
  t.s.seq += 1;
  return { id: `r${t.s.seq}`, createdAt: t.now, updatedAt: t.now, deletedAt: null, occurredAt: t.now, tz: t.tz, source };
}

const dayAndTime = (ms: number, tz: string): string => `${fmtDay(ms, tz, LANG)}, ${fmtTime(ms, tz, LANG)}`;

function calendarDay(ms: number, tz: string): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

// ── Typed messages ───────────────────────────────────────────────────────────

function onText(t: Turn, raw: string): void {
  const text = raw.trim();
  if (!text) return;
  // 1. Danger signs first, on every message.
  if (danger(t, text)) return;
  // A typed message that is the label of a button of the last reply counts as that button.
  const pressed = t.s.buttons.find((b) => b.label.toLowerCase() === text.toLowerCase());
  if (pressed) return onButton(t, pressed.id);
  const cmd = parseCommand(text);
  if (cmd === 'delete' && t.s.phase !== 'new') return askDelete(t);
  switch (t.s.phase) {
    case 'new':
      return startSetup(t);
    case 'under18':
      return sayUnder18(t);
    case 'setup':
      t.s.pending = null;
      if (cmd) {
        say(t, NEW.finishSetupFirst);
        return askStep(t);
      }
      return setupAnswer(t, { text });
    case 'ready':
      return readyText(t, text, cmd);
  }
}

/**
 * The danger-symptom rules of the app, with detail cards off, as in its launch build.
 *
 * What is stored on a hit. The app has two behaviours (web/actions.ts):
 * - checkTextTriage, for a note typed into the log box: a symptom entry is logged (kind
 *   "other", grade 3, the text as its note, the rule that fired) and the card says "What you
 *   logged";
 * - addQuestionFromList, for a question typed into the list for the doctor: the question is
 *   saved, no symptom is logged, and the card says "What you wrote".
 * A chat message is a note unless the person marks it as a question, so the bot does this:
 * - a message sent as a question for the doctor ("ask doctor: ...", or the answer to "Send your
 *   question"): as addQuestionFromList;
 * - any other message from a person who is set up: as checkTextTriage;
 * - before setup is done there is no record to add to: nothing is stored, "What you wrote";
 * - a crisis hit: nothing is stored at all and nothing else is asked (PRD 6.6). This is the one
 *   place the bot stores less than the app would; a sentence about self-harm is not kept on a
 *   server for the sake of a log.
 * The reply is the card and nothing else: its title and body, the "Call" lines on the crisis
 * card, and the button that opens the whole warning-signs list where the app shows it (not on a
 * crisis card, and only when there is a Medication Guide for the person's medication).
 */
function danger(t: Turn, text: string): boolean {
  const hits = alertHits(triageText(text, triageCtx(t.s)), F.triageDetailCards);
  if (!hits.length) return false;
  const pending = t.s.pending;
  t.s.pending = null;
  const crisis = hits.some((h) => h.id === 'crisis');
  let wrote = true;
  if (t.s.phase === 'ready' && !crisis) {
    const asked = parseAskDoctor(text);
    if (asked !== null || pending?.kind === 'question') {
      addQuestion(t, asked ?? text);
    } else {
      const row = { ...base(t, 'text'), kind: 'other' as const, grade: 3, note: text, ...storedHit(hits[0]) };
      t.s.records.symptoms.push(row);
      t.s.lastLog = { table: 'symptoms', id: row.id };
      wrote = false;
    }
  }
  sayCards(t, hits, wrote);
  // In setup the question that was open stays open, and so do its buttons.
  if (t.s.phase === 'setup') t.keepButtons = true;
  return true;
}

function sayCards(t: Turn, hits: TriageHit[], wrote: boolean): void {
  const where = emergencyRegion(t.tz, REGION);
  const cards = alertCards(hits, where, LANG, F.triageDetailCards, wrote);
  cards.forEach(({ key, card }, i) => {
    const lines = [card.title, '', card.body];
    if (key === 'crisis') {
      const numbers = [crisisDial(where), emergencyDial(where)].filter((n): n is string => n !== null);
      if (numbers.length) lines.push('', ...numbers.map((n) => REUSED.call(n)));
    }
    const last = i === cards.length - 1;
    const guide = last && cards.some((c) => c.key !== 'crisis') && guideChoice(t.s.profile?.regimen, REGION).kind !== 'none';
    say(t, lines.join('\n'), guide ? [btn('cmd:warning', REUSED.seeWarningSigns)] : undefined);
  });
}

// ── Setup (PRD 5.1) ──────────────────────────────────────────────────────────

function startSetup(t: Turn): void {
  t.s.phase = 'setup';
  t.s.setup = { step: 'age' };
  t.s.pending = null;
  say(t, `${REUSED.welcomeTitle}\n${REUSED.welcomeBody}`);
  askStep(t);
}

function sayUnder18(t: Turn): void {
  say(t, `${REUSED.under18Title}\n${REUSED.under18Body}`, [btn('restart', REUSED.startOver)]);
}

function setupDrug(d: SetupDraft): DrugEntry {
  return drugById(d.drugId ?? 'custom');
}

/** Sends the question of the current setup step. */
function askStep(t: Turn): void {
  const d = t.s.setup;
  if (!d) return;
  switch (d.step) {
    case 'age':
      return say(t, NEW.askAge, [btn('age:yes', NEW.yes18), btn('age:no', NEW.no18)]);
    case 'med':
      return say(t, REUSED.askMedication, brandOptions(REGION).map((o, i) => btn(`med:${i}`, brandOptionLabel(o, REGION, LANG))));
    case 'name':
      return say(t, NEW.askCustomName);
    case 'dose': {
      if (d.drugId === 'custom') return say(t, NEW.askDoseCustom);
      // The first step of the label's schedule, shown as an example of the format, where the build may show it.
      const example = doseExample(setupDrug(d), F, d.brand);
      return say(t, example !== null ? `${NEW.askDoseMg} ${REUSED.doseExample(example)}` : NEW.askDoseMg);
    }
    case 'doseUnit':
      return say(t, NEW.askDoseUnit, (['mg', 'units', 'mL', 'clicks'] as DoseUnit[]).map((u) => btn(`dunit:${u}`, doseUnitLabel(u, LANG))));
    case 'doseConfirm': {
      const drug = setupDrug(d);
      const max = brandNumbers(drug, d.brand).maxMg ?? 0;
      return say(t, NEW.overMax(d.amount ?? 0, doseUnitLabel(d.doseUnit ?? 'mg', LANG), maxDoseLabelName(drug, LANG, d.brand), max), [btn('over:yes', NEW.doseCorrect), btn('over:no', NEW.doseChange)]);
    }
    case 'freq':
      return say(t, NEW.askFrequency, [btn('freq:weekly', REUSED.everyWeek), btn('freq:daily', REUSED.everyDay)]);
    case 'weekday':
      return say(t, NEW.askWeekday, weekdayLabels(LANG, 'long').map((label, i) => btn(`day:${i}`, label)));
    case 'time':
      return say(t, NEW.askTime);
    case 'ampm': {
      const h = d.hour12 ?? { hour: 9, minute: 0 };
      return say(t, NEW.askAmPm, [btn('ampm:am', fmtClock(h.hour % 12, h.minute, LANG)), btn('ampm:pm', fmtClock((h.hour % 12) + 12, h.minute, LANG))]);
    }
    case 'unit':
      return say(t, REUSED.askWeightUnit, weightUnitsFor(LANG).map((u) => btn(`unit:${u}`, u)));
    case 'insulin':
      return say(t, NEW.askInsulin, [btn('ins:yes', NEW.yes), btn('ins:no', NEW.no)]);
  }
}

const YES = /^(?:yes|y|yeah|yep|i am|i do)\b/i;
const NO = /^(?:no|n|nope|i am not|i do not|i don'?t)\b/i;

function setupAnswer(t: Turn, input: { text?: string; button?: string }): void {
  const d = t.s.setup;
  if (!d) return;
  const text = input.text?.trim() ?? '';
  const [kind, value] = (input.button ?? '').split(':');
  const go = (step: SetupDraft['step']): void => {
    d.step = step;
    askStep(t);
  };
  const again = (why: string): void => {
    say(t, why);
    askStep(t);
  };
  const afterDose = (): void => {
    const drug = setupDrug(d);
    if (drug.id === 'custom') return go('freq');
    d.freq = drug.frequency;
    go(d.freq === 'weekly' ? 'weekday' : 'time');
  };
  const checkDose = (): void => {
    if (doseCheckApplies(setupDrug(d), d.amount ?? 0, d.doseUnit ?? 'mg', F, d.brand)) return go('doseConfirm');
    afterDose();
  };
  const yesNo = (yesId: string): boolean | null => (kind && value ? `${kind}:${value}` === yesId : YES.test(text) ? true : NO.test(text) ? false : null);

  switch (d.step) {
    case 'age': {
      const adult = kind === 'age' ? value === 'yes' : YES.test(text) ? true : NO.test(text) ? false : null;
      if (adult === null) return again(NEW.tapButton);
      if (!adult) {
        // Under 18 ends setup, with the app's own wording. Nothing that was entered is kept.
        t.s.phase = 'under18';
        t.s.setup = null;
        return sayUnder18(t);
      }
      return go('med');
    }
    case 'med': {
      const options = brandOptions(REGION);
      const picked = kind === 'med' ? options[Number(value)] : options.find((o) => o.brand !== null && o.brand.toLowerCase() === text.toLowerCase());
      if (!picked) return again(NEW.tapButton);
      d.drugId = picked.drugId;
      d.brand = picked.brand;
      return go(picked.drugId === 'custom' ? 'name' : 'dose');
    }
    case 'name':
      if (!text) return again(NEW.tapButton);
      d.customName = text.slice(0, 60);
      return go('dose');
    case 'dose': {
      const dose = parseDoseAmount(text);
      if (!dose) return again(NEW.doseNotRead);
      d.amount = dose.amount;
      if (dose.unit === null && d.drugId === 'custom') return go('doseUnit');
      d.doseUnit = dose.unit ?? 'mg';
      return checkDose();
    }
    case 'doseUnit':
      if (kind !== 'dunit') return again(NEW.tapButton);
      d.doseUnit = value as DoseUnit;
      return checkDose();
    case 'doseConfirm':
      if (kind !== 'over') return again(NEW.tapButton);
      return value === 'yes' ? afterDose() : go('dose');
    case 'freq':
      if (kind !== 'freq') return again(NEW.tapButton);
      d.freq = value === 'daily' ? 'daily' : 'weekly';
      return go(d.freq === 'weekly' ? 'weekday' : 'time');
    case 'weekday': {
      const short = text.toLowerCase().slice(0, 3);
      const typed = text.length >= 3 ? weekdayLabels(LANG, 'short').findIndex((w) => w.toLowerCase() === short) : -1;
      const day = kind === 'day' ? Number(value) : typed;
      if (!(day >= 0 && day <= 6)) return again(NEW.tapButton);
      d.weekday = day;
      return go('time');
    }
    case 'time': {
      const time = parseTime(text);
      if (!time) return again(NEW.timeNotRead);
      if (time.kind === 'ampm') {
        d.hour12 = { hour: time.hour, minute: time.minute };
        return go('ampm');
      }
      d.time = time.time;
      return go('unit');
    }
    case 'ampm': {
      if (kind !== 'ampm' || !d.hour12) return again(NEW.tapButton);
      const hour = (d.hour12.hour % 12) + (value === 'pm' ? 12 : 0);
      d.time = `${String(hour).padStart(2, '0')}:${String(d.hour12.minute).padStart(2, '0')}`;
      return go('unit');
    }
    case 'unit': {
      const unit = kind === 'unit' ? value : text.toLowerCase();
      if (unit !== 'lb' && unit !== 'kg') return again(NEW.tapButton);
      d.weightUnit = unit;
      return go('insulin');
    }
    case 'insulin': {
      const answer = yesNo('ins:yes');
      if (answer === null) return again(NEW.tapButton);
      return finishSetup(t, d, answer);
    }
  }
}

function finishSetup(t: Turn, d: SetupDraft, insulinOrSU: boolean): void {
  const time = d.time ?? '09:00';
  const schedule: Schedule = d.freq === 'daily' ? { kind: 'daily', time } : { kind: 'weekly', weekday: d.weekday ?? 0, time };
  const regimen: Regimen = {
    drugId: d.drugId ?? 'custom',
    brand: d.brand ?? null,
    ...(d.customName ? { customName: d.customName } : {}),
    doseAmount: d.amount ?? null,
    doseUnit: d.doseUnit ?? 'mg',
    schedule,
    // Setup does not ask where the person is in their course. Reminders need an active course,
    // and "escalating" is what the app itself sets when a first dose is logged.
    status: 'escalating',
    weeksOnDoseAtStart: null,
    stoppedAt: null,
  };
  const profile = newProfile(t.tz, LANG);
  t.s.profile = {
    ...profile,
    region: REGION,
    weightUnit: d.weightUnit ?? 'lb',
    safety: { ...profile.safety, insulinOrSU },
    // The bot has no protein target and calls no model.
    proteinMode: 'off',
    aiConsent: false,
    regimen,
    onboardedAt: t.now,
  };
  t.s.phase = 'ready';
  t.s.setup = null;
  t.s.reminders = { checkedMs: t.now, open: null, weighAskDay: null };
  const dose = regimen.doseAmount !== null ? `${regimen.doseAmount} ${doseUnitLabel(regimen.doseUnit, LANG)}` : '';
  say(t, NEW.setupDone(regimenLabel(regimen, REGION, LANG), dose, scheduleText(schedule, LANG)));
  // The three plain facts (PRD 5.1), and where the warning signs are (PRD 6.5).
  say(t, [REUSED.loggingToolNotice, NEW.factStored, NEW.factDelete, NEW.factWarningSigns].join('\n\n'));
  say(t, NEW.howToLog);
}

// ── Messages from a person who is set up ─────────────────────────────────────

function takePending(t: Turn): Pending | null {
  const p = t.s.pending;
  t.s.pending = null;
  return p;
}

function readyText(t: Turn, text: string, cmd: Command | null): void {
  const pending = takePending(t);
  const profile = t.s.profile;
  if (!profile) return;
  if (cmd) return command(t, cmd);

  const asked = parseAskDoctor(text);
  if (asked !== null) return saveQuestion(t, asked);
  if (pending?.kind === 'question') return saveQuestion(t, text);

  // A question is never answered (PRD 6.3). One fixed reply, and an offer to save it.
  if (isQuestion(text)) {
    t.s.pending = { kind: 'saveQuestion', text };
    return say(t, NEW.doctorReply, [btn('q:save', REUSED.saveIt), btn('q:cancel', REUSED.neverMindButton)]);
  }

  const parsed = parseLog(text, profile.weightUnit);
  if (pending?.kind === 'weight') {
    const kg = parsed.kind === 'weight' ? parsed.kg : parsed.kind === 'number' ? toKg(parsed.value, profile.weightUnit) : null;
    if (kg !== null && logWeight(t, kg)) return;
    t.s.pending = { kind: 'weight' };
    return say(t, NEW.weightNotRead(profile.weightUnit));
  }
  switch (parsed.kind) {
    case 'dose':
      return tryDose(t, parsed.amount, parsed.unit, parsed.site, 'text');
    case 'weight':
      if (!logWeight(t, parsed.kg)) notUnderstood(t);
      return;
    case 'symptom':
      if (parsed.grade !== null) return logSymptom(t, parsed.symptom, parsed.grade, 'text');
      return askSeverity(t, parsed.symptom);
    case 'number':
      return bareNumber(t, parsed.value);
    case 'none':
      return notUnderstood(t);
  }
}

/** Not understood: nothing is logged, and the bot asks with buttons (PRD 5.2). */
function notUnderstood(t: Turn): void {
  const oral = t.s.profile?.regimen ? drugById(t.s.profile.regimen.drugId).route === 'oral' : false;
  say(t, NEW.notUnderstood, [
    btn('log:dose', oral ? REUSED.logPill : REUSED.logShot),
    btn('log:weight', REUSED.weight),
    btn('log:symptom', REUSED.symptom),
    btn('log:question', NEW.questionForDoctor),
    btn('cmd:help', NEW.help),
  ]);
}

/** A number and nothing else. A weight when it can only be one; otherwise the bot asks. */
function bareNumber(t: Turn, value: number): void {
  const profile = t.s.profile;
  const reg = profile?.regimen;
  if (!profile || !reg) return notUnderstood(t);
  const kg = toKg(value, profile.weightUnit);
  const weightLike = kg >= 30 && kg <= 300;
  const steps = brandNumbers(drugById(reg.drugId), regimenBrand(reg, REGION)).ladderMg;
  const doseLike = value === reg.doseAmount || (reg.doseUnit === 'mg' && steps.includes(value));
  if (weightLike && !doseLike) {
    logWeight(t, kg);
    return;
  }
  t.s.pending = { kind: 'number', value };
  const buttons = [btn('num:dose', NEW.numberIsDose(value, doseUnitLabel(reg.doseUnit, LANG)))];
  if (weightLike) buttons.push(btn('num:weight', NEW.numberIsWeight(fmtWeight(kg, profile.weightUnit, LANG))));
  buttons.push(btn('num:no', NEW.neither));
  say(t, NEW.whatIsNumber(value), buttons);
}

// ── Logging ──────────────────────────────────────────────────────────────────

function tryDose(t: Turn, amount: number | null, unit: DoseUnit | null, site: Site | null, source: Source, confirmed = false): void {
  const reg = t.s.profile?.regimen;
  if (!reg) return notUnderstood(t);
  const drug = drugById(reg.drugId);
  const brand = regimenBrand(reg, REGION);
  const a = amount ?? reg.doseAmount;
  const u = unit ?? reg.doseUnit;
  if (a === null) return notUnderstood(t);
  if (!confirmed) {
    // The app's typing check: more than the highest dose on the US label is asked about first.
    if (doseCheckApplies(drug, a, u, F, brand)) {
      t.s.pending = { kind: 'doseOverMax', amount: a, unit: u, site };
      return say(t, NEW.overMax(a, doseUnitLabel(u, LANG), maxDoseLabelName(drug, LANG, brand), brandNumbers(drug, brand).maxMg ?? 0), [btn('dose:confirm', REUSED.doseCorrectLogIt), btn('dose:cancel', REUSED.doNotLog)]);
    }
    const last = lastDoseMs(t.s);
    if (last !== null && t.now >= last && t.now - last < REPEAT_MS) {
      t.s.pending = { kind: 'doseRepeat', amount: a, unit: u, site };
      const ago = countdownText(last, t.now, LANG);
      return say(t, NEW.doseRepeat(ago === 'now' ? NEW.justNow : ago), [btn('dose:confirm', REUSED.logIt), btn('dose:cancel', REUSED.doNotLog)]);
    }
  }
  const oral = drug.route === 'oral';
  const row = { ...base(t, source), drugId: reg.drugId, amount: a, unit: u, site: oral ? null : site };
  t.s.records.doses.push(row);
  t.s.lastLog = { table: 'doses', id: row.id };
  // A logged dose answers the open reminder.
  t.s.reminders.open = null;
  const lines = [oral ? REUSED.loggedPill(a, doseUnitLabel(u, LANG)) : REUSED.loggedShot(a, doseUnitLabel(u, LANG))];
  if (row.site) lines.push(NEW.site(siteLabel(row.site, LANG)));
  if (isActive(reg)) lines.push(NEW.nextDose(dayAndTime(nextDueMs(reg.schedule, t.now, t.now, t.tz), t.tz)));
  lines.push(NEW.undoHint);
  say(t, lines.join('\n'));
}

/** False when the number is not a weight a person can have; nothing is logged then. */
function logWeight(t: Turn, kg: number): boolean {
  const profile = t.s.profile;
  if (!profile || !(kg >= 30 && kg <= 300)) return false;
  const row = { ...base(t, 'text'), kg: storedKg(kg) };
  t.s.records.weights.push(row);
  t.s.lastLog = { table: 'weights', id: row.id };
  say(t, `${REUSED.weightLogged}${REUSED.colon}${NEW.weightValue(fmtWeight(row.kg, profile.weightUnit, LANG))}\n${NEW.undoHint}`);
  return true;
}

function askSeverity(t: Turn, symptom: SymptomKind): void {
  t.s.pending = { kind: 'severity', symptom };
  say(t, `${NEW.askSeverity(symptomLabel(symptom, LANG))}\n${REUSED.severeNote}`, [1, 2, 3].map((g) => btn(`sev:${g}`, gradeLabel(g, LANG))));
}

/** A symptom with its grade. "Severe" goes through the app's rule for the symptom buttons (triageSymptom). */
function logSymptom(t: Turn, kind: SymptomKind, grade: number, source: Source): void {
  const hits = alertHits(triageSymptom(kind, grade, triageCtx(t.s)), F.triageDetailCards);
  const row = { ...base(t, source), kind, grade, ...storedHit(hits[0] ?? null) };
  t.s.records.symptoms.push(row);
  t.s.lastLog = { table: 'symptoms', id: row.id };
  if (hits.length) return sayCards(t, hits, false);
  say(t, `${REUSED.logged}${REUSED.colon}${NEW.symptomLogged(symptomLabel(kind, LANG), gradeLabel(grade, LANG))}\n${NEW.undoHint}`);
}

function addQuestion(t: Turn, text: string): void {
  const row = { ...base(t, 'text'), text, asked: false };
  t.s.records.questions.push(row);
  t.s.lastLog = { table: 'questions', id: row.id };
}

function saveQuestion(t: Turn, text: string): void {
  addQuestion(t, text);
  say(t, REUSED.questionSaved);
}

function undo(t: Turn): void {
  const last = t.s.lastLog;
  if (!last) return say(t, NEW.nothingToUndo);
  const table: RecordTable = last.table;
  const rows = t.s.records[table] as { id: string }[];
  const i = rows.findIndex((r) => r.id === last.id);
  t.s.lastLog = null;
  if (i < 0) return say(t, NEW.nothingToUndo);
  // Removed for good, not marked: nothing of an undone entry stays stored.
  rows.splice(i, 1);
  const what = { doses: NEW.aDose, weights: NEW.aWeight, symptoms: NEW.aSymptom, questions: NEW.aQuestion }[table];
  say(t, `${REUSED.undone}. ${NEW.undoneWhat(what)}`);
}

// ── Commands (PRD 5.4, 5.5) ──────────────────────────────────────────────────

function command(t: Turn, cmd: Command): void {
  switch (cmd) {
    case 'help':
      return say(t, NEW.helpText);
    case 'status':
      return status(t);
    case 'chart':
      return chart(t);
    case 'week':
      return week(t);
    case 'warning':
      return warningSigns(t);
    case 'questions':
      return questions(t);
    case 'export':
      return exportFiles(t);
    case 'delete':
      return askDelete(t);
    case 'stop':
      t.s.muted = true;
      t.s.reminders.open = null;
      return say(t, NEW.stopped);
    case 'start':
      t.s.muted = false;
      t.s.reminders.checkedMs = t.now;
      return say(t, NEW.started);
    case 'undo':
      return undo(t);
  }
}

function summary(t: Turn): WeeklySummary | null {
  const profile = t.s.profile;
  if (!profile) return null;
  const reg = profile.regimen;
  const doses = t.s.records.doses.filter((d) => !reg || d.drugId === reg.drugId).map((d) => d.occurredAt);
  const first = doses.length ? Math.min(...doses) : null;
  const since = profile.onboardedAt === null ? first : first === null ? profile.onboardedAt : Math.min(profile.onboardedAt, first);
  return weeklySummary({
    nowMs: t.now,
    tz: t.tz,
    dayStartHour: profile.dayStartHour,
    schedule: reg?.schedule ?? null,
    active: isActive(reg),
    sinceMs: since,
    doseTimes: doses,
    weights: t.s.records.weights.map((w) => ({ atMs: w.occurredAt, kg: w.kg })),
    symptomTimes: t.s.records.symptoms.map((s) => s.occurredAt),
  });
}

function summaryLines(w: WeeklySummary, unit: WeightUnit): string[] {
  return [
    `${REUSED.weeklyDoses}${REUSED.colon}${w.dosesScheduled !== null ? REUSED.weeklyDosesOf(w.dosesLogged, w.dosesScheduled) : w.dosesLogged}`,
    `${REUSED.weeklyWeight}${REUSED.colon}${w.firstWeightKg !== null && w.lastWeightKg !== null ? fmtWeightChange(w.firstWeightKg, w.lastWeightKg, unit, LANG) : REUSED.weeklyNone}`,
  ];
}

function status(t: Turn): void {
  const profile = t.s.profile;
  const w = summary(t);
  if (!profile || !w) return;
  const reg = profile.regimen;
  const lines: string[] = [];
  if (isActive(reg)) {
    // The dose time that is due: looked for from a little before now, so one that has just passed is found.
    const due = nextDueMs(reg.schedule, lastDoseMs(t.s), Math.max(t.now - STALE_MS, profile.onboardedAt ?? 0), t.tz);
    if (due >= t.now) lines.push(NEW.statusNext(dayAndTime(due, t.tz), countdownText(due, t.now, LANG)));
    else if (t.now - due <= STALE_MS) lines.push(NEW.statusDue(dayAndTime(due, t.tz), countdownText(due, t.now, LANG)));
    else {
      // Longer ago than that, the bot says nothing about the dose time that passed; it names the next one.
      const next = nextDueMs(reg.schedule, null, t.now, t.tz);
      lines.push(NEW.statusNext(dayAndTime(next, t.tz), countdownText(next, t.now, LANG)));
    }
  } else lines.push(NEW.statusNoSchedule);
  lines.push('', NEW.last7Days, ...summaryLines(w, profile.weightUnit));
  say(t, lines.join('\n'));
}

function week(t: Turn): void {
  const profile = t.s.profile;
  const w = summary(t);
  if (!profile || !w) return;
  say(
    t,
    [
      REUSED.weeklyTitle,
      REUSED.weeklyRange(fmtDayKey(w.fromDay, LANG), fmtDayKey(w.toDay, LANG)),
      ...summaryLines(w, profile.weightUnit),
      `${REUSED.weeklySymptomDays}${REUSED.colon}${w.symptomDays}`,
      '',
      REUSED.weeklyNote,
    ].join('\n'),
  );
}

/** The chart, only where the app's launch build would draw one, with the app's notes under it. */
function chart(t: Turn): void {
  const reg = t.s.profile?.regimen;
  if (!reg) return;
  const drug = drugById(reg.drugId);
  const brand = regimenBrand(reg, REGION);
  const pk = brandNumbers(drug, brand).pk;
  if (!pk || !curveAvailable(drug, F, brand)) return say(t, REUSED.chartUnavailable);
  const doses = t.s.records.doses.filter((d) => d.drugId === reg.drugId && d.unit === 'mg').sort((a, b) => a.occurredAt - b.occurredAt);
  const mg = doses.map((d) => ({ atMs: d.occurredAt, mg: d.amount }));
  const active = isActive(reg);
  const points = mg.length
    ? exposureCurve({ doses: mg, params: pk, intervalH: intervalHours(reg.schedule), nowMs: t.now, nextDueMs: active ? nextDueMs(reg.schedule, lastDoseMs(t.s), t.now, t.tz) : null })
    : [];
  if (points.length < 2) return say(t, NEW.chartEmpty);
  t.out.push({
    text: `${REUSED.chartNote}\n\n${REUSED.chartLines}`,
    image: { svg: chartSvg(points, t.now, mg.map((d) => d.atMs), t.tz), alt: REUSED.chartTitle },
  });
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

/**
 * The warning signs, in the words of the Medication Guide of the person's own brand: the same
 * three parts as the app's page, whole and in the guide's order, with the source line and the
 * address in front. Which guide is shown follows the app's rule (guideChoice).
 */
function warningSigns(t: Turn): void {
  const reg = t.s.profile?.regimen;
  const choice = guideChoice(reg, REGION);
  if (!reg || choice.kind !== 'guide') return say(t, REUSED.guideNone);
  const { guide, brand } = choice;
  say(t, `${REUSED.guideSource(brandLabel(drugById(reg.drugId), brand, LANG), guideDated(guide, LANG))}\n\n${REUSED.guideParts} ${guide.url}`);
  say(t, guidePart(guide.mostImportant));
  say(t, guidePart(guide.seriousSideEffects));
  const overdose = guideOverdose(guide);
  if (overdose) say(t, `${overdose.under}\n\n• ${overdose.text}`);
}

function questions(t: Turn): void {
  const list = t.s.records.questions;
  if (!list.length) return say(t, REUSED.questionsEmpty);
  say(t, [REUSED.questionsTitle, ...list.map((q, i) => `${i + 1}. ${q.text}`)].join('\n'));
}

function exportFiles(t: Turn): void {
  const profile = t.s.profile;
  if (!profile) return;
  const date = calendarDay(t.now, t.tz);
  say(t, NEW.exportIntro);
  const json = REUSED.jsonName(date);
  const csv = REUSED.csvName(date);
  t.out.push({ text: json, file: { name: json, content: JSON.stringify(buildBackup(profile, t.s.records, t.now)), mime: 'application/json' } });
  t.out.push({ text: csv, file: { name: csv, content: buildCsv(profile, t.s.records), mime: 'text/csv' } });
}

function askDelete(t: Turn): void {
  t.s.pending = { kind: 'delete' };
  say(t, NEW.deleteAsk, [btn('del:yes', NEW.deleteYes), btn('del:no', NEW.deleteNo)]);
}

// ── Buttons ──────────────────────────────────────────────────────────────────

function onButton(t: Turn, id: string): void {
  const pending = takePending(t);
  const [kind, value, extra] = id.split(':');

  // Delete works the same in every phase. It needs the question to be the open one.
  if (kind === 'del') {
    if (value !== 'yes') return say(t, NEW.deleteKept);
    if (pending?.kind !== 'delete') return askDelete(t);
    // Everything goes: the state is the same as that of a person who never wrote.
    t.s = initialState();
    return say(t, `${REUSED.deleted}. ${NEW.deleteDone}`);
  }

  if (t.s.phase === 'new') return startSetup(t);
  if (t.s.phase === 'under18') return kind === 'restart' ? startSetup(t) : sayUnder18(t);
  if (t.s.phase === 'setup') return setupAnswer(t, { button: id });

  const reg = t.s.profile?.regimen;
  switch (kind) {
    case 'cmd':
      return command(t, value === 'warning' ? 'warning' : 'help');
    case 'log':
      if (value === 'dose') return tryDose(t, null, null, null, 'quick');
      if (value === 'weight') {
        t.s.pending = { kind: 'weight' };
        return say(t, NEW.askWeight(t.s.profile?.weightUnit ?? 'lb'));
      }
      if (value === 'symptom') {
        t.s.pending = { kind: 'symptomPick' };
        return say(t, NEW.askSymptom, SYMPTOM_ORDER.map((k) => btn(`sym:${k}`, symptomLabel(k, LANG))));
      }
      t.s.pending = { kind: 'question' };
      return say(t, NEW.askQuestion);
    case 'sym':
      if (pending?.kind === 'symptomPick' && (SYMPTOM_ORDER as string[]).includes(value)) return askSeverity(t, value as SymptomKind);
      break;
    case 'sev':
      if (pending?.kind === 'severity' && ['1', '2', '3'].includes(value)) return logSymptom(t, pending.symptom, Number(value), 'quick');
      break;
    case 'num':
      if (pending?.kind !== 'number' || !reg) break;
      if (value === 'dose') return tryDose(t, pending.value, null, null, 'text');
      if (value === 'weight' && logWeight(t, toKg(pending.value, t.s.profile?.weightUnit ?? 'lb'))) return;
      return say(t, NEW.nothingLogged);
    case 'dose':
      if (pending?.kind !== 'doseOverMax' && pending?.kind !== 'doseRepeat') break;
      if (value === 'confirm') return tryDose(t, pending.amount, pending.unit, pending.site, 'text', true);
      return say(t, NEW.nothingLogged);
    case 'q':
      if (pending?.kind !== 'saveQuestion') break;
      if (value === 'save') return saveQuestion(t, pending.text);
      return say(t, NEW.nothingSaved);
    case 'rem':
      return reminderButton(t, value, Number(extra));
  }
  say(t, NEW.buttonExpired);
}

// ── Reminders and check-ins, on clock ticks (PRD 5.3) ────────────────────────

function reminderButtons(slotMs: number, withLater: boolean): Button[] {
  const out = [btn(`rem:logged:${slotMs}`, REUSED.logged)];
  if (withLater) out.push(btn(`rem:later:${slotMs}`, NEW.later));
  out.push(btn(`rem:skip:${slotMs}`, NEW.skipToday));
  return out;
}

/** The reminder text is the app's (core/reminders.ts): it names no medication and no dose. */
function sayReminder(t: Turn, reg: Regimen, slotMs: number, withLater: boolean): void {
  say(t, NEW.reminder(reminderText(drugById(reg.drugId).route, LANG).title), reminderButtons(slotMs, withLater));
}

function reminderButton(t: Turn, action: string, slotMs: number): void {
  const open = t.s.reminders.open;
  if (!open || open.slotMs !== slotMs) return say(t, NEW.reminderClosed);
  if (action === 'logged') {
    t.s.reminders.open = null;
    return tryDose(t, null, null, null, 'quick', true);
  }
  if (action === 'later' && !open.laterUsed) {
    // Once, two hours later. The second reminder has no "Later".
    open.laterUsed = true;
    open.againAtMs = t.now + LATER_MS;
    return say(t, NEW.reminderLater);
  }
  if (action === 'skip') {
    t.s.reminders.open = null;
    return say(t, NEW.reminderSkipped);
  }
  say(t, NEW.reminderClosed);
}

/**
 * One reminder per dose, at the person's own dose time (core/reminders.ts, reminderTimes).
 * Nothing while the course is not active, nothing after "stop", nothing before setup is done.
 * After a gap in the ticks only the latest dose time counts, and only if it is still fresh:
 * the bot never sends a pile of reminders and never comments on a dose time that passed.
 */
function onTick(t: Turn): void {
  const s = t.s;
  const reg = s.profile?.regimen;
  if (s.phase !== 'ready' || !s.profile) return;
  const from = s.reminders.checkedMs ?? s.profile.onboardedAt ?? t.now;
  s.reminders.checkedMs = Math.max(from, t.now);
  if (s.muted || !isActive(reg)) {
    s.reminders.open = null;
    return;
  }
  const open = s.reminders.open;
  if (open && open.againAtMs !== null && t.now >= open.againAtMs) {
    open.againAtMs = null;
    sayReminder(t, reg, open.slotMs, false);
  }
  // Only the dose times between the last tick and now are needed: one on a normal tick.
  const span = Math.min(40, Math.ceil((t.now - from) / (intervalHours(reg.schedule) * HOUR)) + 1);
  const due = t.now > from ? reminderTimes(reg.schedule, lastDoseMs(s), from, t.tz, span).filter((ms) => ms <= t.now) : [];
  if (due.length) {
    const slot = due[due.length - 1];
    if (t.now - slot <= STALE_MS) {
      s.reminders.open = { slotMs: slot, laterUsed: false, againAtMs: null };
      sayReminder(t, reg, slot, true);
    }
  }
  weighInAsk(t, reg);
}

/**
 * The weekly weigh-in ask: once a week at most, in the morning of the dose day (for a daily
 * medication, the weekday setup was finished on). Not sent when a weight is already logged
 * that day, and not on the day of setup.
 */
function weighInAsk(t: Turn, reg: Regimen): void {
  const s = t.s;
  const p = zonedParts(t.now, t.tz);
  const weekday = reg.schedule.kind === 'weekly' ? reg.schedule.weekday : zonedParts(s.profile?.onboardedAt ?? t.now, t.tz).weekday;
  if (p.weekday !== weekday || p.hour < WEIGH_IN_HOURS.from || p.hour >= WEIGH_IN_HOURS.to) return;
  const today = calendarDay(t.now, t.tz);
  if (s.reminders.weighAskDay === today) return;
  s.reminders.weighAskDay = today;
  // Not on the day setup was done: the person has only just arrived.
  if (calendarDay(s.profile?.onboardedAt ?? 0, t.tz) === today) return;
  if (s.records.weights.some((w) => calendarDay(w.occurredAt, t.tz) === today)) return;
  say(t, NEW.weighIn);
}

/** When the next reminder would go out, for a scheduler or the simulator. Null: none is planned. */
export function nextReminderMs(state: BotState, nowMs: number, tz: string): number | null {
  const reg = state.profile?.regimen;
  if (state.phase !== 'ready' || state.muted || !isActive(reg)) return null;
  const times = reminderTimes(reg.schedule, lastDoseMs(state), nowMs, tz, 1);
  const again = state.reminders.open?.againAtMs ?? null;
  const all = [...times, ...(again !== null && again > nowMs ? [again] : [])];
  return all.length ? Math.min(...all) : null;
}
