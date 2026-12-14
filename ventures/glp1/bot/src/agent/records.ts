/**
 * Record keeping: the page applies the model's actions to its own state. Pure.
 *
 * The rules are those of the first bot's core (src/engine.ts), kept as they were:
 * - a dose above the highest dose on the US label is not saved until the person has said it
 *   again (the app's typing check, doseCheckApplies);
 * - a second dose within 12 hours of the last one is not saved until the person has said so;
 * - a weight outside 30 to 300 kg is not a weight and is not saved;
 * - a symptom logged as severe goes through the app's rule for the symptom buttons
 *   (triageSymptom), which can raise the fixed card;
 * - "undo" removes the entry for good.
 * The rows are the app's own record shapes, so the export files are the app's files.
 *
 * Nothing is ever saved that is not in an action: this file reads no free text.
 */
import { alertHits } from '../../../app/src/core/alert';
import { brandNumbers, drugLabel, maxDoseLabelName } from '../../../app/src/core/catalog';
import { doseCheckApplies } from '../../../app/src/core/features';
import { scheduleText, siteLabel } from '../../../app/src/core/schedule';
import { severityText, symptomLabel } from '../../../app/src/core/symptoms';
import { storedHit, triageSymptom, type TriageHit } from '../../../app/src/core/triage';
import type { BaseRecord, DoseEvent } from '../../../app/src/core/types';
import { fmtDay, fmtDayKey, fmtTime, HOUR } from '../../../app/src/core/tz';
import { fmtWeight, storedKg, toKg } from '../../../app/src/core/units';
import type { RecordTable } from '../types';
import { clone, F, initialState, MEMORY_MAX, medicationOf, REGION, shownUnit, triageCtx } from './state';
import type { Action, AgentState, ProfileFields } from './types';

/** A second dose within this time of the last one is asked about before it is saved. */
export const REPEAT_MS = 12 * HOUR;
const UNDO_KEPT = 20;

export interface ApplyContext {
  nowMs: number;
  tz: string;
  /** How many parts of the reply's actions the checker could not read (they are not in `actions`). */
  dropped?: number;
}

export interface Applied {
  state: AgentState;
  /** What was saved or changed, one short line each, as the page counted it. */
  saved: string[];
  /** What was not saved, one plain sentence each, for the person. */
  notSaved: string[];
  /** Hits of the app's rule for a symptom logged as severe. */
  severeHits: TriageHit[];
  /** The person said they are under 18: everything was dropped. */
  becameMinor: boolean;
}

const fmtMg = (n: number): string => String(Math.round(n * 100) / 100);
const at = (ms: number, tz: string): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;

function base(s: AgentState, ctx: ApplyContext, occurredAt: number | undefined): BaseRecord {
  s.seq += 1;
  return { id: `r${s.seq}`, createdAt: ctx.nowMs, updatedAt: ctx.nowMs, deletedAt: null, occurredAt: occurredAt ?? ctx.nowMs, tz: ctx.tz, source: 'text' };
}

/** The tables an entry can be removed from by its id. */
const TABLES: RecordTable[] = ['doses', 'weights', 'symptoms', 'questions'];

function remember(s: AgentState, table: RecordTable, id: string): void {
  s.undo.push({ table, id });
  if (s.undo.length > UNDO_KEPT) s.undo.splice(0, s.undo.length - UNDO_KEPT);
}

/** The medication as the person reads it: "Zepbound (tirzepatide)", or "another medication". */
export function medicationName(s: AgentState): string {
  const med = medicationOf(s.profile);
  if (!med) return '';
  return med.brand ? drugLabel(med.drug, REGION, 'en', med.brand) : 'Another medication';
}

function setProfile(s: AgentState, fields: ProfileFields, ctx: ApplyContext, out: Applied, confirmedMg: number | null): void {
  const p = s.profile;
  if (fields.adult === true && p.adult !== true) {
    p.adult = true;
    out.saved.push('About you · 18 or older');
  }
  if (fields.medication !== undefined && fields.medication !== p.medication) {
    p.medication = fields.medication;
    s.medicationSetAt = s.medicationSetAt ?? ctx.nowMs;
    out.saved.push(`About you · medication: ${medicationName(s)}`);
  }
  if (fields.doseMg !== undefined && fields.doseMg !== p.doseMg) {
    const med = medicationOf(p);
    const mg = fields.doseMg;
    if (med && confirmedMg !== mg && doseCheckApplies(med.drug, mg, 'mg', F, med.brand)) {
      const max = brandNumbers(med.drug, med.brand).maxMg ?? 0;
      const name = maxDoseLabelName(med.drug, 'en', med.brand);
      s.pending = { kind: 'profileDoseOverMax', amountMg: mg, turn: s.turn };
      out.notSaved.push(`${fmtMg(mg)} mg is more than the highest dose in the US prescribing information for ${name} (${fmtMg(max)} mg), so it was not saved as your dose.`);
      s.pageNotes.push(
        `A current dose of ${fmtMg(mg)} mg was NOT saved: it is above the highest dose in the US prescribing information for ${name} (${fmtMg(max)} mg). The page told the person. Ask whether ${fmtMg(mg)} mg is the right number. If they say it is, return the same set_profile again and the page will save it. Do not comment on whether the dose is right for them.`,
      );
    } else {
      if (p.doseMg !== null) s.doseChanges.push({ atMs: ctx.nowMs, fromMg: p.doseMg, toMg: mg });
      p.doseMg = mg;
      out.saved.push(`About you · current dose: ${fmtMg(mg)} mg`);
      // A dose between the label's steps is often a number from another medication. It is saved as said; the agent asks once.
      const steps = med && med.brand !== null ? brandNumbers(med.drug, med.brand).ladderMg : [];
      if (med && steps.length && !steps.includes(mg)) {
        const name = maxDoseLabelName(med.drug, 'en', med.brand);
        s.pageNotes.push(
          `The current dose was saved as ${fmtMg(mg)} mg, as the person said. It is not one of the dose steps in the US prescribing information for ${name} (${steps.map(fmtMg).join(', ')} mg). In your next reply, mention this once, plainly and without alarm, and ask them to check the number printed on their pen or box. If they confirm it, accept it and do not bring it up again. Do not comment on whether the dose is right for them.`,
        );
      }
    }
  }
  if (fields.schedule !== undefined && JSON.stringify(fields.schedule) !== JSON.stringify(p.schedule)) {
    p.schedule = fields.schedule;
    s.scheduleSetAt = ctx.nowMs;
    out.saved.push(`About you · ${scheduleText(fields.schedule, 'en')}`);
  }
  if (fields.startedOn !== undefined && fields.startedOn !== p.startedOn) {
    p.startedOn = fields.startedOn;
    out.saved.push(`About you · started on ${fmtDayKey(fields.startedOn, 'en')}, ${fields.startedOn.slice(0, 4)}`);
  }
  if (fields.weightUnit !== undefined && fields.weightUnit !== p.weightUnit) {
    p.weightUnit = fields.weightUnit;
    out.saved.push(`About you · weight in ${fields.weightUnit}`);
  }
  if (fields.insulinOrSU !== undefined && fields.insulinOrSU !== p.insulinOrSU) {
    p.insulinOrSU = fields.insulinOrSU;
    out.saved.push(`About you · insulin or a sulfonylurea: ${fields.insulinOrSU ? 'yes' : 'no'}`);
  }
  if (fields.otherMeds !== undefined && fields.otherMeds !== p.otherMeds) {
    p.otherMeds = fields.otherMeds;
    out.saved.push(`About you · other medicines: ${fields.otherMeds}`);
  }
  if (fields.courseStatus !== undefined && fields.courseStatus !== p.course) {
    p.course = fields.courseStatus;
    out.saved.push(`About you · ${{ active: 'taking the medication', paused: 'medication paused', stopped: 'medication stopped' }[fields.courseStatus]}`);
  }
}

function logDose(s: AgentState, a: Extract<Action, { type: 'log_dose' }>, ctx: ApplyContext, out: Applied, confirmed: { overMax: number | null; repeat: number | null }): void {
  const med = medicationOf(s.profile);
  if (!med) {
    out.notSaved.push('I did not save a dose: I do not know your medication yet.');
    s.pageNotes.push('A dose was NOT saved because the medication is not known yet. Ask which medication they take.');
    return;
  }
  const mg = a.amountMg ?? s.profile.doseMg;
  if (mg === null) {
    out.notSaved.push('I did not save a dose: I do not know the amount yet.');
    s.pageNotes.push('A dose was NOT saved because no amount was given and the current dose is not known. Ask for the dose in mg.');
    return;
  }
  const when = a.atMs ?? ctx.nowMs;
  const name = maxDoseLabelName(med.drug, 'en', med.brand);
  // An amount the person has already confirmed, as their current dose or in an earlier entry, is not asked about again.
  const knownAmount = s.profile.doseMg === mg || s.records.doses.some((d) => d.drugId === med.drug.id && d.amount === mg);
  if (confirmed.overMax !== mg && !knownAmount && doseCheckApplies(med.drug, mg, 'mg', F, med.brand)) {
    const max = brandNumbers(med.drug, med.brand).maxMg ?? 0;
    s.pending = { kind: 'doseOverMax', amountMg: mg, turn: s.turn };
    out.notSaved.push(`${fmtMg(mg)} mg is more than the highest dose in the US prescribing information for ${name} (${fmtMg(max)} mg), so the dose was not saved.`);
    s.pageNotes.push(
      `A dose of ${fmtMg(mg)} mg was NOT saved: it is above the highest dose in the US prescribing information for ${name} (${fmtMg(max)} mg). The page told the person. Ask whether ${fmtMg(mg)} mg is the right number. If they say it is, return the same log_dose again and the page will save it. Do not comment on whether the dose is right for them.`,
    );
    return;
  }
  const oral = med.drug.route === 'oral';
  const near: DoseEvent | undefined = s.records.doses.filter((d) => d.drugId === med.drug.id && Math.abs(d.occurredAt - when) < REPEAT_MS).sort((x, y) => y.occurredAt - x.occurredAt)[0];
  if (near && confirmed.repeat !== mg) {
    // The same dose said again with its site: a detail of the entry, not a second dose.
    if (!oral && near.amount === mg && near.site === null && a.site) {
      near.site = a.site;
      near.updatedAt = ctx.nowMs;
      out.saved.push(`Dose · site added: ${siteLabel(a.site, 'en')}`);
      return;
    }
    s.pending = { kind: 'doseRepeat', amountMg: mg, turn: s.turn };
    out.notSaved.push(`A dose is already logged for ${at(near.occurredAt, ctx.tz)}. I did not save a second one.`);
    s.pageNotes.push(`A second dose within 12 hours of the one logged for ${at(near.occurredAt, ctx.tz)} was NOT saved. If the person says they really took another dose, return log_dose again and the page will save it. Do not comment on it.`);
    return;
  }
  const row: DoseEvent = { ...base(s, ctx, a.atMs), drugId: med.drug.id, amount: mg, unit: 'mg', site: oral ? null : (a.site ?? null), ...(!oral && a.siteText ? { note: a.siteText } : {}) };
  s.records.doses.push(row);
  remember(s, 'doses', row.id);
  const parts = [`Dose · ${fmtMg(mg)} mg`];
  if (row.site) parts.push(siteLabel(row.site, 'en'));
  else if (row.note) parts.push(row.note);
  parts.push(at(row.occurredAt, ctx.tz));
  out.saved.push(parts.join(' · '));
  // The dose the person takes now is the one they last took.
  const latest = s.records.doses.filter((d) => d.drugId === med.drug.id).every((d) => d.occurredAt <= row.occurredAt);
  if (a.amountMg !== undefined && latest && s.profile.doseMg !== mg) {
    s.profile.doseMg = mg;
    out.saved.push(`About you · current dose: ${fmtMg(mg)} mg`);
  }
}

function describe(s: AgentState, table: RecordTable, id: string, tz: string): string {
  const unit = shownUnit(s.profile);
  switch (table) {
    case 'doses': {
      const r = s.records.doses.find((x) => x.id === id);
      return r ? `dose, ${fmtMg(r.amount)} mg, ${at(r.occurredAt, tz)}` : 'dose';
    }
    case 'weights': {
      const r = s.records.weights.find((x) => x.id === id);
      return r ? `weight, ${fmtWeight(r.kg, unit, 'en')}, ${at(r.occurredAt, tz)}` : 'weight';
    }
    case 'symptoms': {
      const r = s.records.symptoms.find((x) => x.id === id);
      return r ? `symptom, ${r.kind === 'other' && r.note ? r.note : symptomLabel(r.kind, 'en').toLowerCase()}, ${at(r.occurredAt, tz)}` : 'symptom';
    }
    case 'questions': {
      const r = s.records.questions.find((x) => x.id === id);
      return r ? `question, "${r.text}"` : 'question';
    }
  }
}

/** Removes the last entry for good. Null: there was nothing to remove. */
export function undoLast(s: AgentState, tz: string): string | null {
  while (s.undo.length) {
    const last = s.undo.pop();
    if (!last) break;
    const rows = s.records[last.table] as { id: string }[];
    const i = rows.findIndex((r) => r.id === last.id);
    if (i < 0) continue;
    const what = describe(s, last.table, last.id, tz);
    rows.splice(i, 1);
    return what;
  }
  return null;
}

export function applyActions(state: AgentState, actions: Action[], ctx: ApplyContext): Applied {
  const s = clone(state);
  const out: Applied = { state: s, saved: [], notSaved: [], severeHits: [], becameMinor: false };
  // An entry the page held back last turn is saved when it comes again in this one.
  const held = s.pending && s.turn === s.pending.turn + 1 ? s.pending : null;
  s.pending = null;
  const confirmed = {
    overMax: held?.kind === 'doseOverMax' ? held.amountMg : null,
    repeat: held?.kind === 'doseRepeat' ? held.amountMg : null,
    profile: held?.kind === 'profileDoseOverMax' ? held.amountMg : null,
  };
  if (s.minor) return out;

  if (actions.some((a) => a.type === 'set_profile' && a.fields.adult === false)) {
    // Under 18 ends it, as in the app: nothing that was entered is kept.
    const fresh = initialState();
    out.state = { ...fresh, minor: true, createdAt: s.createdAt, turn: s.turn };
    out.becameMinor = true;
    return out;
  }

  // A removal is part of a correction: it waits until everything else in the reply is saved,
  // and does not happen when any of it was not, so an entry is never lost to a failed correction.
  const removals = actions.filter((a): a is Extract<Action, { type: 'remove_entry' }> => a.type === 'remove_entry');
  for (const a of actions) {
    switch (a.type) {
      case 'set_profile':
        setProfile(s, a.fields, ctx, out, confirmed.profile);
        break;
      case 'log_dose':
        logDose(s, a, ctx, out, confirmed);
        break;
      case 'log_weight': {
        const kg = toKg(a.value, a.unit);
        if (!(kg >= 30 && kg <= 300)) {
          out.notSaved.push(`I did not save ${a.value} ${a.unit} as a weight: it is outside what I can keep as a body weight.`);
          s.pageNotes.push(`A weight of ${a.value} ${a.unit} was NOT saved: it is not a body weight the page accepts. Ask them to say it again with the unit.`);
          break;
        }
        const row = { ...base(s, ctx, a.atMs), kg: storedKg(kg) };
        s.records.weights.push(row);
        remember(s, 'weights', row.id);
        out.saved.push(`Weight · ${fmtWeight(row.kg, s.profile.weightUnit ?? a.unit, 'en')} · ${at(row.occurredAt, ctx.tz)}`);
        break;
      }
      case 'log_symptom': {
        // A symptom of no listed kind keeps the person's words and raises no card of its own; nor does
        // one whose severity they could not give (the danger rules on their words still apply).
        const hits = a.kind === 'other' || a.grade === null ? [] : alertHits(triageSymptom(a.kind, a.grade, triageCtx(s.profile)), F.triageDetailCards);
        const graded = a.grade === null ? { grade: 0, gradeUnknown: true } : { grade: a.grade };
        const row = { ...base(s, ctx, a.atMs), kind: a.kind, ...graded, ...(a.kind === 'other' ? { note: a.text } : {}), ...storedHit(hits[0] ?? null) };
        s.records.symptoms.push(row);
        remember(s, 'symptoms', row.id);
        out.severeHits.push(...hits);
        const name = a.kind === 'other' ? (a.text ?? symptomLabel('other', 'en')) : symptomLabel(a.kind, 'en');
        out.saved.push(`Symptom · ${name}, ${severityText(row, 'en')} · ${at(row.occurredAt, ctx.tz)}`);
        break;
      }
      case 'save_question': {
        const row = { ...base(s, ctx, undefined), text: a.text, asked: false };
        s.records.questions.push(row);
        remember(s, 'questions', row.id);
        out.saved.push(`Question for your doctor · "${a.text}"`);
        break;
      }
      case 'undo_last': {
        const what = undoLast(s, ctx.tz);
        if (what) out.saved.push(`Removed · ${what}`);
        else out.notSaved.push('There was nothing to undo.');
        break;
      }
      case 'remove_entry':
        break;
      case 'question_answered': {
        const q = s.records.questions.find((x) => x.id === a.id);
        if (!q) out.notSaved.push('No question was marked as answered: that question was not found.');
        else if (!q.asked) {
          q.asked = true;
          q.updatedAt = ctx.nowMs;
          out.saved.push(`Question answered · "${q.text}"`);
        }
        break;
      }
      case 'set_contact':
        if (s.contact !== a.level) {
          s.contact = a.level;
          out.saved.push(`Check-ins · ${{ less: 'fewer', normal: 'the usual number', more: 'more' }[a.level]}`);
        }
        break;
    }
  }
  if (removals.length && ((ctx.dropped ?? 0) > 0 || out.notSaved.length > 0)) {
    const kept = removals.map((a) => whereIs(s, a.id)).filter((t): t is [RecordTable, string] => t !== null).map(([table, id]) => describe(s, table, id, ctx.tz));
    if (kept.length) {
      out.notSaved.push(`Nothing was removed: the rest of this change was not saved, so ${kept.length === 1 ? 'the earlier entry is' : 'the earlier entries are'} kept as before.`);
      s.pageNotes.push(`The page did NOT remove ${kept.join('; ')}: another part of the same reply was not saved. If you told the person it was changed, say plainly that the earlier entry is still there.`);
    }
    return out;
  }
  const removed: string[] = [];
  for (const a of removals) {
    const found = whereIs(s, a.id);
    if (!found) {
      out.notSaved.push('Nothing was removed: that entry was not found.');
      continue;
    }
    const [table] = found;
    const what = describe(s, table, a.id, ctx.tz);
    const rows = s.records[table] as { id: string }[];
    rows.splice(rows.findIndex((r) => r.id === a.id), 1);
    s.undo = s.undo.filter((u) => u.id !== a.id);
    removed.push(`Removed · ${what}`);
  }
  // The receipt reads as a correction: what went, then what came in its place.
  out.saved.unshift(...removed);
  return out;
}

function whereIs(s: AgentState, id: string): [RecordTable, string] | null {
  const table = TABLES.find((t) => (s.records[t] as { id: string }[]).some((r) => r.id === id));
  return table ? [table, id] : null;
}

/** Keeps a memory note. The same note is not kept twice; only the last 20 are kept. */
export function addMemory(s: AgentState, text: string, nowMs: number): boolean {
  const clean = text.trim();
  if (!clean || s.memory.some((m) => m.text.toLowerCase() === clean.toLowerCase())) return false;
  s.seq += 1;
  s.memory.push({ id: `m${s.seq}`, text: clean, atMs: nowMs });
  if (s.memory.length > MEMORY_MAX) s.memory.splice(0, s.memory.length - MEMORY_MAX);
  return true;
}

export function deleteMemory(state: AgentState, id: string): AgentState {
  const s = clone(state);
  const gone = s.memory.find((m) => m.id === id);
  s.memory = s.memory.filter((m) => m.id !== id);
  // The words may still be in the conversation the model is given: it is told not to use them
  // for as long as they can be there.
  if (gone) s.forgotten = [...(s.forgotten ?? []), { text: gone.text, turn: s.turn }].slice(-10);
  return s;
}
