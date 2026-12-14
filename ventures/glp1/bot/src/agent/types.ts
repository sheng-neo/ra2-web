/**
 * The shapes the conversational agent works with. Everything in the state is plain JSON, so it
 * can be kept in the browser's storage and read back as it is.
 */
import type { Site } from '../../../app/src/core/schedule';
import type { SymptomKind } from '../../../app/src/core/triage';
import type { Records, RecordTable } from '../types';

export type AgentSchedule = { kind: 'weekly'; weekday: number; time: string } | { kind: 'daily'; time: string };
export type AgentWeightUnit = 'lb' | 'kg';
export type AgentCourse = 'active' | 'paused' | 'stopped';
export type ContactLevel = 'less' | 'normal' | 'more';
export type Danger = 'none' | 'contact_doctor' | 'emergency' | 'crisis';
export type ShowKind = 'chart' | 'week' | 'warning_signs' | 'doctor_summary';
export type ModelTier = 'quick' | 'default';

export const SHOW_KINDS: readonly ShowKind[] = ['chart', 'week', 'warning_signs', 'doctor_summary'];
export const DANGERS: readonly Danger[] = ['none', 'contact_doctor', 'emergency', 'crisis'];

/** What the person has told the agent about themselves. Null: not known yet. Nothing here is ever guessed. */
export interface AgentProfile {
  adult: boolean | null;
  /** One of the nine US brand names of the app's list, or "other". */
  medication: string | null;
  doseMg: number | null;
  schedule: AgentSchedule | null;
  /** The day treatment started, YYYY-MM-DD. */
  startedOn: string | null;
  weightUnit: AgentWeightUnit | null;
  insulinOrSU: boolean | null;
  /** Other medicines the person named, in their words. Missing in states saved before it existed. */
  otherMeds?: string | null;
  course: AgentCourse;
}

/** The fields of a set_profile action, after validation. */
export interface ProfileFields {
  adult?: boolean;
  medication?: string;
  doseMg?: number;
  schedule?: AgentSchedule;
  startedOn?: string;
  weightUnit?: AgentWeightUnit;
  insulinOrSU?: boolean;
  otherMeds?: string;
  courseStatus?: AgentCourse;
}

/** One action of the model's reply, after validation. Times are already UTC milliseconds. */
export type Action =
  | { type: 'set_profile'; fields: ProfileFields }
  | { type: 'log_dose'; amountMg?: number; site?: Site | null; siteText?: string; atMs?: number }
  | { type: 'log_weight'; value: number; unit: AgentWeightUnit; atMs?: number }
  | { type: 'log_symptom'; kind: SymptomKind | 'other'; grade: 1 | 2 | 3 | null; text?: string; atMs?: number }
  | { type: 'save_question'; text: string }
  | { type: 'undo_last' }
  | { type: 'set_contact'; level: ContactLevel }
  | { type: 'remove_entry'; id: string }
  | { type: 'question_answered'; id: string };

/** The model's reply after every field has been checked. */
export interface ModelOutput {
  reply: string;
  danger: Danger;
  actions: Action[];
  /** One plain sentence per part that was malformed and dropped. */
  dropped: string[];
  show: ShowKind[];
  memoryNote: string | null;
}

export interface MemoryNote {
  id: string;
  text: string;
  atMs: number;
}

/** One turn as the model is given it. `page`: written by the page, not typed by the person. */
export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  page?: true;
}

/** An entry the page did not save and is waiting to hear about again. Lives for one more turn. */
export type PendingEntry =
  | { kind: 'doseOverMax'; amountMg: number; turn: number }
  | { kind: 'doseRepeat'; amountMg: number; turn: number }
  | { kind: 'profileDoseOverMax'; amountMg: number; turn: number };

/** A danger card that was shown. No text is kept for a crisis card. */
export interface AlertEvent {
  atMs: number;
  card: 'fixed' | 'crisis';
  /** Which side raised it: the page's rules, the model, or a symptom logged as severe. */
  by: ('rules' | 'model' | 'severe')[];
  /** What the person wrote. Never kept for a crisis card. */
  text?: string;
}

export type ProactiveReason = 'dose_reminder' | 'dose_followup' | 'day2_checkin' | 'escalation_checkin' | 'weigh_in';

export interface ProactiveState {
  /** Messages the agent started, newest last. */
  sent: { atMs: number; reason: ProactiveReason }[];
  /** The dose time the last reminder was for. */
  reminderSlotMs: number | null;
  /** The dose time the last "is it done?" follow-up was for. Missing in states saved before it existed. */
  followupSlotMs?: number | null;
  /** When the person last wrote. Missing in states saved before it existed: then nothing is held back for it. */
  lastHeardMs?: number;
  /** The dose the last day-2 check-in was for. */
  day2DoseId: string | null;
  /** The dose increase (its time) the last check-in was for. */
  escalationAtMs: number | null;
}

export interface AgentState {
  v: 1;
  /** When the person first wrote. */
  createdAt: number | null;
  /** The person said they are under 18: the service stops and nothing is kept. */
  minor: boolean;
  profile: AgentProfile;
  /** When the schedule was last set, for counting dose times before any dose is logged. */
  scheduleSetAt: number | null;
  /** When the medication became known. */
  medicationSetAt: number | null;
  /** Changes of the profile dose after it was first set. */
  doseChanges: { atMs: number; fromMg: number; toMg: number }[];
  records: Records;
  /** The entries that "undo" removes, newest last. */
  undo: { table: RecordTable; id: string }[];
  pending: PendingEntry | null;
  /** Counter for record ids. */
  seq: number;
  /** Counter of the person's turns. */
  turn: number;
  memory: MemoryNote[];
  /** Notes the person deleted, while their words may still be in the history the model gets. Missing in older states. */
  forgotten?: { text: string; turn: number }[];
  contact: ContactLevel;
  /** The conversation as the model is given it, oldest first. Only the last turns are sent. */
  history: HistoryTurn[];
  /** Notes from the page for the model's next turn. Cleared when they have been sent. */
  pageNotes: string[];
  /** When each focus item was last discussed. */
  discussed: Record<string, number>;
  /** How often the top focus item was offered today without being taken up. */
  offered: { day: string; id: string; count: number } | null;
  alerts: AlertEvent[];
  proactive: ProactiveState;
}

// ── What the page shows ──────────────────────────────────────────────────────

export interface AlertItem {
  kind: 'alert';
  card: 'fixed' | 'crisis';
  title: string;
  body: string;
  /** "Call 988", "Call 911": on the crisis card only. */
  calls: string[];
  /** The label of the button that opens the warning signs. Null: no button (always on the crisis card). */
  warningButton: string | null;
}

export interface CardItem {
  kind: 'card';
  card: ShowKind;
  title: string;
  /** Plain text, shown as it is. */
  text: string;
  /** The chart, as SVG source made by the page. */
  svg?: string;
  /** A web address shown under the text. */
  link?: string;
  /** Offered as a file when the page can save files. */
  file?: { name: string; content: string };
}

export type ChatItem =
  | { kind: 'me'; text: string }
  /** `first`: the agent wrote first, as a dose reminder or as a check-in. */
  | { kind: 'agent'; text: string; replaced?: boolean; first?: 'reminder' | 'checkin' }
  | AlertItem
  | CardItem
  /** What was saved, as the page counted it. */
  | { kind: 'receipt'; lines: string[]; undo: boolean }
  /** A line from the page itself: something was not saved, the service stopped, and so on. */
  | { kind: 'notice'; text: string }
  | { kind: 'stamp'; text: string }
  /** `detail`: what came back when an answer could not be read, shown folded, for the person to pass on to us. */
  | { kind: 'error'; text: string; retry: boolean; detail?: string };
