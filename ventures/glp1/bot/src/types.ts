/**
 * The shapes the conversation core works with. Everything here is plain JSON: a state can be
 * stored as one row per user and read back as it is.
 */
import type { DoseUnit } from '../../app/src/core/catalog';
import type { Site } from '../../app/src/core/schedule';
import type { SymptomKind } from '../../app/src/core/triage';
import type { DoctorQuestion, DoseEvent, Profile, SymptomLog, WeightLog } from '../../app/src/core/types';
import type { WeightUnit } from '../../app/src/core/units';

/** What comes in: something the person typed, a button they pressed, or the clock. */
export type BotEvent = { type: 'text'; text: string } | { type: 'button'; id: string } | { type: 'tick' };

export interface Button {
  id: string;
  label: string;
}

/** One message to send. A platform adapter turns it into that platform's message. */
export interface Reply {
  text: string;
  buttons?: Button[];
  /** A picture, as SVG source (the chart). `alt` says what it shows. */
  image?: { svg: string; alt: string };
  file?: { name: string; content: string; mime: string };
}

export type SetupStep = 'age' | 'med' | 'name' | 'dose' | 'doseUnit' | 'doseConfirm' | 'freq' | 'weekday' | 'time' | 'ampm' | 'unit' | 'insulin';

/** Answers given so far in setup. Nothing of it is kept if setup ends early. */
export interface SetupDraft {
  step: SetupStep;
  drugId?: string;
  brand?: string | null;
  customName?: string;
  amount?: number;
  doseUnit?: DoseUnit;
  freq?: 'weekly' | 'daily';
  weekday?: number;
  /** A typed hour that needs "AM or PM". */
  hour12?: { hour: number; minute: number };
  time?: string;
  weightUnit?: WeightUnit;
}

/** A question the bot asked and is waiting on. Any other message drops it. */
export type Pending =
  | { kind: 'doseOverMax'; amount: number; unit: DoseUnit; site: Site | null }
  | { kind: 'doseRepeat'; amount: number; unit: DoseUnit; site: Site | null }
  | { kind: 'number'; value: number }
  | { kind: 'severity'; symptom: SymptomKind }
  | { kind: 'symptomPick' }
  | { kind: 'weight' }
  | { kind: 'question' }
  | { kind: 'saveQuestion'; text: string }
  | { kind: 'delete' };

export type RecordTable = 'doses' | 'weights' | 'symptoms' | 'questions';

export interface Records {
  doses: DoseEvent[];
  weights: WeightLog[];
  symptoms: SymptomLog[];
  questions: DoctorQuestion[];
}

export interface ReminderState {
  /** Dose times up to this moment have been looked at. */
  checkedMs: number | null;
  /** The reminder that is waiting for an answer. */
  open: { slotMs: number; laterUsed: boolean; againAtMs: number | null } | null;
  /** The calendar day (YYYY-MM-DD) of the last weekly weigh-in ask. */
  weighAskDay: string | null;
}

export interface BotState {
  v: 1;
  /** new: never spoke. setup: answering the setup questions. under18: setup ended. ready: set up. */
  phase: 'new' | 'setup' | 'under18' | 'ready';
  setup: SetupDraft | null;
  /** The same profile shape the app stores, so an export can be restored in the app. */
  profile: Profile | null;
  records: Records;
  pending: Pending | null;
  /** The last thing logged, for "undo". */
  lastLog: { table: RecordTable; id: string } | null;
  reminders: ReminderState;
  /** "stop" was sent: nothing is sent unless the person writes first. */
  muted: boolean;
  /** Counter for record ids. */
  seq: number;
  /** Buttons of the last reply. A typed message that equals a label counts as that button. */
  buttons: Button[];
}

export interface Result {
  state: BotState;
  replies: Reply[];
}
