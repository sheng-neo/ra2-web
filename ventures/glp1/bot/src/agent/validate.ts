/**
 * Checks every field of the model's reply. Pure: no state, no clock of its own.
 *
 * The model is asked for exactly this JSON:
 *   { "reply": string, "danger": "none"|"contact_doctor"|"emergency"|"crisis",
 *     "actions": [...], "show": [...], "memory_note": string|null }
 * Nothing in it is trusted. A reply that is not a non-empty string makes the whole answer
 * unusable. Everything else is checked piece by piece: a malformed action, or a malformed field
 * of a set_profile action, is dropped, and one plain sentence per dropped part goes into
 * `dropped`, so the page can tell the person that nothing was saved for that part.
 */
import { SITES, type Site } from '../../../app/src/core/schedule';
import { SYMPTOM_ORDER } from '../../../app/src/core/symptoms';
import type { SymptomKind } from '../../../app/src/core/triage';
import { zonedParts, zonedToUtc } from '../../../app/src/core/tz';
import { US_BRANDS } from './state';
import { DANGERS, SHOW_KINDS, type Action, type AgentSchedule, type Danger, type ModelOutput, type ProfileFields, type ShowKind } from './types';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** A time this far ahead of the clock is a plan, not something that happened. */
const FUTURE_SLACK = 5 * MIN;
/** Older than this is taken for a wrong year. */
const OLDEST = 400 * DAY;
export const MAX_ACTIONS = 8;
export const MEMORY_NOTE_MAX = 160;
export const QUESTION_MAX = 400;

export interface ValidateContext {
  nowMs: number;
  tz: string;
}

export type Validated = { ok: true; out: ModelOutput } | { ok: false; why: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const pad = (n: number): string => String(n).padStart(2, '0');

/** "9:00" and "09:00" are both a time; the stored form is "09:00". */
export function cleanTime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? `${pad(hour)}:${pad(minute)}` : null;
}

/** A calendar day that exists, YYYY-MM-DD. */
export function cleanDay(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function todayKey(nowMs: number, tz: string): string {
  const p = zonedParts(nowMs, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * When something happened. A time without a zone is the person's own clock time. A day without
 * a time is noon of that day, or now when the day is today.
 */
export function parseAt(v: unknown, ctx: ValidateContext): { ms: number } | { error: 'unreadable' | 'future' | 'too_old' } {
  if (typeof v !== 'string') return { error: 'unreadable' };
  const s = v.trim();
  let ms: number;
  const day = cleanDay(s);
  if (day) {
    const [y, mo, d] = day.split('-').map(Number);
    ms = day === todayKey(ctx.nowMs, ctx.tz) ? ctx.nowMs : zonedToUtc(y, mo, d, 12, 0, ctx.tz);
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
    if (!m || !cleanDay(`${m[1]}-${m[2]}-${m[3]}`) || Number(m[4]) > 23 || Number(m[5]) > 59) return { error: 'unreadable' };
    if (m[6]) {
      ms = Date.parse(s.replace(' ', 'T'));
      if (!Number.isFinite(ms)) return { error: 'unreadable' };
    } else {
      ms = zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), ctx.tz);
    }
  }
  if (ms > ctx.nowMs + FUTURE_SLACK) return { error: 'future' };
  if (ms < ctx.nowMs - OLDEST) return { error: 'too_old' };
  return { ms: Math.min(ms, ctx.nowMs) };
}

const SIDE = String.raw`\s+(?:side\s+of\s+(?:my\s+|the\s+)?)?(?:upper\s+|lower\s+)?`;
const SITE_WORDS: [RegExp, Site][] = [
  [new RegExp(String.raw`\bleft${SIDE}(?:stomach|abdomen|belly|tummy|abs?)\b`, 'i'), 'abd_l'],
  [new RegExp(String.raw`\bright${SIDE}(?:stomach|abdomen|belly|tummy|abs?)\b`, 'i'), 'abd_r'],
  [new RegExp(String.raw`\bleft${SIDE}(?:thigh|leg)\b`, 'i'), 'thigh_l'],
  [new RegExp(String.raw`\bright${SIDE}(?:thigh|leg)\b`, 'i'), 'thigh_r'],
  [new RegExp(String.raw`\bleft${SIDE}arm\b`, 'i'), 'arm_l'],
  [new RegExp(String.raw`\bright${SIDE}arm\b`, 'i'), 'arm_r'],
];

/** An injection site the app has a name for, from the app's own id or from plain words. Null: some other words. */
export function readSite(text: string): Site | null {
  const s = text.trim();
  if ((SITES as readonly string[]).includes(s)) return s as Site;
  return SITE_WORDS.find(([re]) => re.test(s))?.[1] ?? null;
}

function cleanSchedule(v: unknown): AgentSchedule | null {
  if (!isObject(v)) return null;
  const time = cleanTime(v.time);
  if (!time) return null;
  if (v.kind === 'daily') return { kind: 'daily', time };
  if (v.kind === 'weekly' && Number.isInteger(v.weekday) && (v.weekday as number) >= 0 && (v.weekday as number) <= 6) return { kind: 'weekly', weekday: v.weekday as number, time };
  return null;
}

/** The longest "otherMeds" and the longest words of an "other" symptom that are kept. */
export const OTHER_MEDS_MAX = 120;
export const SYMPTOM_TEXT_MAX = 60;

const FIELD_WORDS: Record<string, string> = {
  adult: 'whether you are 18 or older',
  medication: 'your medication',
  doseMg: 'your dose',
  schedule: 'your dose day and time',
  startedOn: 'the day you started',
  weightUnit: 'your weight unit',
  insulinOrSU: 'whether you take insulin or a sulfonylurea',
  otherMeds: 'your other medicines',
  courseStatus: 'whether you are taking the medication at the moment',
};

function cleanProfileFields(raw: unknown, ctx: ValidateContext, dropped: string[]): ProfileFields | null {
  if (!isObject(raw)) {
    dropped.push('a change to what I know about you');
    return null;
  }
  const out: ProfileFields = {};
  const bad = (key: string): void => {
    dropped.push(FIELD_WORDS[key] ?? 'a detail about you');
  };
  for (const [key, v] of Object.entries(raw)) {
    switch (key) {
      case 'adult':
      case 'insulinOrSU':
        if (typeof v === 'boolean') out[key] = v;
        else bad(key);
        break;
      case 'medication':
        if (typeof v === 'string' && (v === 'other' || US_BRANDS.includes(v))) out.medication = v;
        else bad(key);
        break;
      case 'doseMg':
        if (isNumber(v) && v > 0 && v < 1000) out.doseMg = v;
        else bad(key);
        break;
      case 'schedule': {
        const s = cleanSchedule(v);
        if (s) out.schedule = s;
        else bad(key);
        break;
      }
      case 'startedOn': {
        const day = cleanDay(v);
        // A start day in the future, or before these medications existed, is not a fact about the person.
        if (day && day <= todayKey(ctx.nowMs, ctx.tz) && day >= '2005-01-01') out.startedOn = day;
        else bad(key);
        break;
      }
      case 'weightUnit':
        if (v === 'lb' || v === 'kg') out.weightUnit = v;
        else bad(key);
        break;
      case 'courseStatus':
        if (v === 'active' || v === 'paused' || v === 'stopped') out.courseStatus = v;
        else bad(key);
        break;
      case 'otherMeds':
        if (typeof v === 'string' && v.trim() && v.trim().length <= OTHER_MEDS_MAX) out.otherMeds = v.trim();
        else bad(key);
        break;
      default:
        bad(key);
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Reads the optional time of an entry. `false`: the entry is dropped. */
function entryTime(raw: Record<string, unknown>, ctx: ValidateContext, what: string, dropped: string[]): number | undefined | false {
  if (raw.at === undefined || raw.at === null) return undefined;
  const at = parseAt(raw.at, ctx);
  if ('ms' in at) return at.ms;
  dropped.push(at.error === 'future' ? `${what}: its time is in the future` : `${what}: its time could not be read`);
  return false;
}

function cleanAction(raw: unknown, ctx: ValidateContext, dropped: string[]): Action | null {
  if (!isObject(raw) || typeof raw.type !== 'string') {
    dropped.push('an entry I could not read');
    return null;
  }
  switch (raw.type) {
    case 'set_profile': {
      const fields = cleanProfileFields(raw.fields, ctx, dropped);
      return fields ? { type: 'set_profile', fields } : null;
    }
    case 'log_dose': {
      const action: Action = { type: 'log_dose' };
      if (raw.amountMg !== undefined && raw.amountMg !== null) {
        if (!isNumber(raw.amountMg) || raw.amountMg <= 0 || raw.amountMg >= 1000) {
          dropped.push('a dose: the amount could not be read');
          return null;
        }
        action.amountMg = raw.amountMg;
      }
      if (raw.site !== undefined && raw.site !== null) {
        if (typeof raw.site !== 'string') {
          dropped.push('a dose: the injection site could not be read');
          return null;
        }
        const words = raw.site.trim().slice(0, 60);
        if (words) {
          action.site = readSite(words);
          if (action.site === null) action.siteText = words;
        }
      }
      const at = entryTime(raw, ctx, 'a dose', dropped);
      if (at === false) return null;
      if (at !== undefined) action.atMs = at;
      return action;
    }
    case 'log_weight': {
      if (!isNumber(raw.value) || raw.value <= 0 || (raw.unit !== 'lb' && raw.unit !== 'kg')) {
        dropped.push('a weight: the number or the unit could not be read');
        return null;
      }
      const at = entryTime(raw, ctx, 'a weight', dropped);
      if (at === false) return null;
      return { type: 'log_weight', value: raw.value, unit: raw.unit, ...(at !== undefined ? { atMs: at } : {}) };
    }
    case 'log_symptom': {
      const other = raw.kind === 'other';
      const text = typeof raw.text === 'string' ? raw.text.trim() : '';
      const known = typeof raw.kind === 'string' && (SYMPTOM_ORDER as string[]).includes(raw.kind);
      // No grade (null or left out) is kept as "not known": better than losing the symptom.
      const grade = raw.grade === undefined || raw.grade === null ? null : raw.grade;
      if ((!known && !other) || (other && (!text || text.length > SYMPTOM_TEXT_MAX)) || (grade !== null && grade !== 1 && grade !== 2 && grade !== 3)) {
        dropped.push('a symptom: its kind or how bad it is could not be read');
        return null;
      }
      const at = entryTime(raw, ctx, 'a symptom', dropped);
      if (at === false) return null;
      return { type: 'log_symptom', kind: other ? 'other' : (raw.kind as SymptomKind), grade, ...(other ? { text } : {}), ...(at !== undefined ? { atMs: at } : {}) };
    }
    case 'save_question': {
      const text = typeof raw.text === 'string' ? raw.text.trim() : '';
      if (!text) {
        dropped.push('a question for your doctor: it was empty');
        return null;
      }
      return { type: 'save_question', text: text.slice(0, QUESTION_MAX) };
    }
    case 'undo_last':
      return { type: 'undo_last' };
    case 'set_contact':
      if (raw.level !== 'less' && raw.level !== 'normal' && raw.level !== 'more') {
        dropped.push('how often I should check in');
        return null;
      }
      return { type: 'set_contact', level: raw.level };
    case 'remove_entry':
    case 'question_answered':
      if (typeof raw.id !== 'string' || !/^r\d{1,7}$/.test(raw.id)) {
        dropped.push(raw.type === 'remove_entry' ? 'removing an entry: which one could not be read' : 'marking a question as answered: which one could not be read');
        return null;
      }
      return { type: raw.type, id: raw.id };
    default:
      dropped.push('an entry of a kind I do not know');
      return null;
  }
}

/**
 * The danger flag. A value the model made up ("urgent", "high") is not "none", so it counts as
 * "contact_doctor": when in doubt the fixed card is shown. A missing flag is "none"; the page's
 * own rules have run on the message either way.
 */
function cleanDanger(v: unknown): Danger {
  if (typeof v !== 'string') return 'none';
  const s = v.trim().toLowerCase();
  if ((DANGERS as readonly string[]).includes(s)) return s as Danger;
  return s === '' ? 'none' : 'contact_doctor';
}

export function validateOutput(raw: unknown, ctx: ValidateContext): Validated {
  if (!isObject(raw)) return { ok: false, why: 'the reply is not a JSON object' };
  if (typeof raw.reply !== 'string' || !raw.reply.trim()) return { ok: false, why: 'the reply has no text' };
  const dropped: string[] = [];
  const actions: Action[] = [];
  if (raw.actions !== undefined && raw.actions !== null) {
    if (!Array.isArray(raw.actions)) dropped.push('the entries: they were not a list');
    else {
      for (const a of raw.actions.slice(0, MAX_ACTIONS)) {
        const action = cleanAction(a, ctx, dropped);
        if (action) actions.push(action);
      }
      if (raw.actions.length > MAX_ACTIONS) dropped.push('some entries: there were too many at once');
    }
  }
  const show: ShowKind[] = [];
  if (Array.isArray(raw.show)) {
    for (const s of raw.show) if ((SHOW_KINDS as readonly unknown[]).includes(s) && !show.includes(s as ShowKind)) show.push(s as ShowKind);
  }
  const note = typeof raw.memory_note === 'string' ? raw.memory_note.replace(/\s+/g, ' ').trim().slice(0, MEMORY_NOTE_MAX) : '';
  return { ok: true, out: { reply: raw.reply.trim(), danger: cleanDanger(raw.danger), actions, dropped, show, memoryNote: note || null } };
}
