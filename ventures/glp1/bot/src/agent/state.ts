/**
 * The agent's state and the small readers of it that several files share.
 *
 * The records keep the app's own shapes (doses, weights, symptoms, questions), so the export
 * files are the app's files. The profile here is smaller than the app's: it holds only what the
 * person said in the conversation. appProfile() turns it into the app's profile where one is
 * needed (the export, the weekly summary).
 */
import { brandNumbers, brandOptions, drugById, type DrugEntry, type Region } from '../../../app/src/core/catalog';
import { LAUNCH } from '../../../app/src/core/features';
import { newProfile } from '../../../app/src/core/profile';
import type { Schedule } from '../../../app/src/core/schedule';
import type { TriageContext } from '../../../app/src/core/triage';
import type { Profile, Regimen } from '../../../app/src/core/types';
import type { WeightUnit } from '../../../app/src/core/units';
import type { AgentProfile, AgentState } from './types';

/** The switches of the app's launch build: one fixed alert card, numbers only from label-backed entries. */
export const F = LAUNCH;
/** The agent is for people in the United States: US brand list, US Medication Guides. */
export const REGION: Region = 'US';

/** The nine US brand names of the app's list, in its order. */
export const US_BRANDS: string[] = brandOptions(REGION)
  .map((o) => o.brand)
  .filter((b): b is string => b !== null);

export const MEMORY_MAX = 20;
/** How many turns of the conversation the model is given. */
export const HISTORY_TURNS = 12;
/** How many turns are kept in the state at all. */
export const HISTORY_KEPT = 40;

export function emptyProfile(): AgentProfile {
  return { adult: null, medication: null, doseMg: null, schedule: null, startedOn: null, weightUnit: null, insulinOrSU: null, otherMeds: null, course: 'active' };
}

export function initialState(): AgentState {
  return {
    v: 1,
    createdAt: null,
    minor: false,
    profile: emptyProfile(),
    scheduleSetAt: null,
    medicationSetAt: null,
    doseChanges: [],
    records: { doses: [], weights: [], symptoms: [], questions: [] },
    undo: [],
    pending: null,
    seq: 0,
    turn: 0,
    memory: [],
    contact: 'normal',
    history: [],
    pageNotes: [],
    discussed: {},
    offered: null,
    alerts: [],
    proactive: { sent: [], reminderSlotMs: null, followupSlotMs: null, day2DoseId: null, escalationAtMs: null },
  };
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The catalog entry and the stored brand of a medication the person named. Null: none named yet. */
export function medicationOf(p: AgentProfile): { drug: DrugEntry; brand: string | null } | null {
  if (p.medication === null) return null;
  const option = brandOptions(REGION).find((o) => o.brand === p.medication);
  if (option) return { drug: option.entry, brand: option.brand };
  return { drug: drugById('custom'), brand: null };
}

/** The dose steps and the highest dose of the person's brand, where the launch build may use them. */
export function labelNumbers(p: AgentProfile): { stepsMg: number[]; maxMg: number | null } {
  const med = medicationOf(p);
  if (!med || med.brand === null) return { stepsMg: [], maxMg: null };
  const n = brandNumbers(med.drug, med.brand);
  return { stepsMg: n.ladderMg, maxMg: n.maxMg };
}

/** Whether the medication is taken once a week. Null: not known. The person's own schedule wins over the label. */
export function isWeekly(p: AgentProfile): boolean | null {
  if (p.schedule) return p.schedule.kind === 'weekly';
  const med = medicationOf(p);
  if (!med || med.brand === null) return null;
  return med.drug.frequency === 'weekly';
}

export function triageCtx(p: AgentProfile): TriageContext {
  return { insulinOrSU: p.insulinOrSU ?? false, drugId: medicationOf(p)?.drug.id ?? null, region: REGION };
}

/** The weight unit to show weights in. Pounds until the person says otherwise, as for any new US profile of the app. */
export function shownUnit(p: AgentProfile): WeightUnit {
  return p.weightUnit ?? 'lb';
}

/** The doses of the person's current medication, oldest first. */
export function currentDoses(s: AgentState): { id: string; atMs: number; mg: number }[] {
  const drugId = medicationOf(s.profile)?.drug.id;
  return s.records.doses
    .filter((d) => d.drugId === drugId && d.unit === 'mg')
    .map((d) => ({ id: d.id, atMs: d.occurredAt, mg: d.amount }))
    .sort((a, b) => a.atMs - b.atMs);
}

/**
 * The app's schedule for the person's own. Where no dose day and time are known yet, an
 * "every N hours" schedule with the label's rhythm stands in, so that nothing with a clock time
 * is made up.
 */
export function appSchedule(p: AgentProfile): Schedule {
  if (p.schedule) return p.schedule;
  return { kind: 'interval', hours: isWeekly(p) === false ? 24 : 168 };
}

/** The agent's profile as the app's profile, for the export files and the weekly summary. */
export function appProfile(s: AgentState, tz: string): Profile {
  const base = newProfile(tz, 'en');
  const med = medicationOf(s.profile);
  const regimen: Regimen | null = med
    ? {
        drugId: med.drug.id,
        brand: med.brand,
        doseAmount: s.profile.doseMg,
        doseUnit: 'mg',
        schedule: appSchedule(s.profile),
        // "escalating" is what the app itself sets when a first dose is logged.
        status: s.profile.course === 'active' ? 'escalating' : s.profile.course,
        weeksOnDoseAtStart: null,
        stoppedAt: null,
      }
    : null;
  return {
    ...base,
    region: REGION,
    weightUnit: shownUnit(s.profile),
    safety: { ...base.safety, insulinOrSU: s.profile.insulinOrSU ?? false },
    // The agent has no protein target.
    proteinMode: 'off',
    aiConsent: null,
    regimen,
    onboardedAt: s.medicationSetAt,
  };
}
