/**
 * The treatment timeline: what matters for this person right now, and when the agent may write
 * first. Pure: the same input gives the same answer; no clock, no storage, no model.
 *
 * focusList() gives the FOCUS list of the state block, most important first. Each item says in
 * a short English sentence what the agent should bring up, and names the passage of the
 * KNOWLEDGE block it rests on (null where it rests on the person's own records only). An item
 * leaves the list for the day once it has been discussed; some stay away longer (QUIET_DAYS),
 * so a standing fact such as "takes insulin" is not brought up every morning.
 *
 * proactiveDue() says whether the agent has a reason to write first at a given moment. The page
 * asks it only when the viewer moves the clock, and sends at most one message per move.
 *
 * Every trigger below is a product rule. None of them is a clinical rule, and all of them are
 * PENDING CLINICAL REVIEW together with the knowledge passages they point to.
 */
import { escalationInfo } from '../../../app/src/core/pk';
import { nextDueMs } from '../../../app/src/core/schedule';
import { DAY, dayDiff, dayKey, fmtDay, fmtTime, HOUR, zonedParts } from '../../../app/src/core/tz';
import type { AgentCourse, AgentSchedule, ContactLevel, ProactiveReason, ProactiveState } from './types';

export type FocusId =
  | 'dehydration_watch'
  | 'dose_due'
  | 'post_dose_stomach'
  | 'dose_increase'
  | 'birth_control'
  | 'low_blood_sugar'
  | 'rapid_weight_loss'
  | 'basics_stomach'
  | 'basics_fluids'
  | 'basics_routine'
  | 'weigh_in'
  | 'long_term_eating'
  | 'doctor_visit';

export interface FocusItem {
  id: FocusId;
  /** What to bring up, for the model. Not shown to the person. */
  text: string;
  /** The passage of the KNOWLEDGE block the item rests on. Null: it rests on the person's records only. */
  knowledgeId: string | null;
}

export interface TimelineInput {
  nowMs: number;
  tz: string;
  course: AgentCourse;
  /** Taken once a week. Null: not known. */
  weekly: boolean | null;
  /** Taken by mouth. */
  oral: boolean;
  schedule: AgentSchedule | null;
  /** When the schedule was set: dose times are counted from here until a dose is logged. */
  scheduleSetAtMs: number | null;
  /** When the medication became known. Null: not yet; then there is nothing to watch. */
  medicationSetAtMs: number | null;
  /** YYYY-MM-DD. */
  startedOn: string | null;
  insulinOrSU: boolean;
  /** Doses of the current medication, oldest first. */
  doses: { id: string; atMs: number; mg: number }[];
  /** Changes of the dose the person reported outside a logged dose. */
  doseChanges: { atMs: number; fromMg: number; toMg: number }[];
  weights: { atMs: number; kg: number }[];
  symptoms: { atMs: number; kind: string; grade: number }[];
  /** The memory notes, as text. */
  memory: string[];
  /** The ids of the passages the KNOWLEDGE block holds for this person. */
  knowledge: string[];
  /** When each focus item was last discussed. */
  discussed: Record<string, number>;
}

/** The app's start of day: the hours before 4 AM belong to the day before. */
const DAY_START = 4;
const FIRST_WEEKS_DAYS = 28;
const INCREASE_WINDOW_DAYS = 14;
const SYMPTOM_WINDOW = 48 * HOUR;
const NO_WEIGHT_DAYS = 7;
const LONG_TERM_DAYS = 84;
/** The Medication Guides speak of 4 weeks after starting and after each increase; the timeline uses 28 days for both. */
const BIRTH_CONTROL_DAYS = 28;

/**
 * PRODUCT HEURISTIC AWAITING CLINICAL REVIEW. Weight down by more than this share of body weight
 * per week, measured over about two weeks, counts as "dropping fast" and brings up the
 * gallbladder signs of the Medication Guide once. The number is the one the app's own coping
 * card uses ("more than 1.5% a week"); no clinician has confirmed it.
 */
export const FAST_LOSS_PER_WEEK = 0.015;
/** The two weigh-ins compared for it are this many days apart. */
const LOSS_SPAN_DAYS = { min: 10, max: 18, ideal: 14 };

/**
 * How many days an item stays off the list after it was discussed. 1: the rest of that day.
 * The longer ones are product choices: a point that was made is not made again the next morning.
 */
export const QUIET_DAYS: Record<FocusId, number> = {
  dehydration_watch: 1,
  dose_due: 1,
  post_dose_stomach: 1,
  dose_increase: 4,
  birth_control: BIRTH_CONTROL_DAYS,
  low_blood_sugar: 14,
  rapid_weight_loss: 14,
  basics_stomach: FIRST_WEEKS_DAYS,
  basics_fluids: FIRST_WEEKS_DAYS,
  basics_routine: FIRST_WEEKS_DAYS,
  weigh_in: 3,
  long_term_eating: 14,
  doctor_visit: 2,
};

const day = (ms: number, tz: string): string => dayKey(ms, tz, DAY_START);
const daysBetween = (fromMs: number, toMs: number, tz: string): number => dayDiff(day(fromMs, tz), day(toMs, tz));
const when = (ms: number, tz: string): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;
const fmtMg = (n: number): string => String(Math.round(n * 100) / 100);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── Readers shared by the focus list and the proactive messages ──────────────

function lastDose(inp: TimelineInput): { id: string; atMs: number; mg: number } | null {
  return inp.doses.length ? inp.doses[inp.doses.length - 1] : null;
}

/** The latest dose increase in the last 14 days, from the logged doses or from what the person reported. */
export function recentIncrease(inp: TimelineInput): { atMs: number; fromMg: number; toMg: number } | null {
  const found: { atMs: number; fromMg: number; toMg: number }[] = [];
  const info = escalationInfo(inp.doses, inp.nowMs);
  if (info && info.previousMg !== null && info.currentMg > info.previousMg + 1e-9) found.push({ atMs: info.sinceMs, fromMg: info.previousMg, toMg: info.currentMg });
  for (const c of inp.doseChanges) if (c.toMg > c.fromMg + 1e-9) found.push(c);
  const recent = found.filter((c) => c.atMs <= inp.nowMs && inp.nowMs - c.atMs < INCREASE_WINDOW_DAYS * DAY).sort((a, b) => a.atMs - b.atMs);
  if (!recent.length) return null;
  // The same step is often reported and then logged: the earliest mention of the newest dose counts.
  const top = recent[recent.length - 1].toMg;
  return recent.find((c) => Math.abs(c.toMg - top) < 1e-9) ?? null;
}

/**
 * The dose time that has come without a dose logged for it, by the person's own schedule.
 * Null: nothing is due (no schedule, the course is not active, or the next dose time is ahead).
 */
export function dueSlot(inp: TimelineInput): number | null {
  if (inp.course !== 'active' || !inp.schedule) return null;
  const last = lastDose(inp);
  const from = inp.scheduleSetAtMs ?? inp.medicationSetAtMs ?? inp.nowMs;
  const slot = nextDueMs(inp.schedule, last ? last.atMs : null, from, inp.tz);
  return slot <= inp.nowMs ? slot : null;
}

/** Per-week loss as a share of body weight over about two weeks. Null: not enough weigh-ins. */
export function weeklyLossRate(inp: TimelineInput): { rate: number; fromKg: number; toKg: number; days: number } | null {
  const weights = [...inp.weights].filter((w) => w.atMs <= inp.nowMs).sort((a, b) => a.atMs - b.atMs);
  if (weights.length < 2) return null;
  const latest = weights[weights.length - 1];
  // The latest weigh-in has to be fresh, or the comparison says nothing about now.
  if (inp.nowMs - latest.atMs > 3 * DAY) return null;
  let best: { atMs: number; kg: number } | null = null;
  for (const w of weights) {
    const span = (latest.atMs - w.atMs) / DAY;
    if (span < LOSS_SPAN_DAYS.min || span > LOSS_SPAN_DAYS.max) continue;
    if (!best || Math.abs(span - LOSS_SPAN_DAYS.ideal) < Math.abs((latest.atMs - best.atMs) / DAY - LOSS_SPAN_DAYS.ideal)) best = w;
  }
  if (!best || best.kg <= 0) return null;
  const days = (latest.atMs - best.atMs) / DAY;
  return { rate: ((best.kg - latest.kg) / best.kg) * (7 / days), fromKg: best.kg, toKg: latest.kg, days: Math.round(days) };
}

function daysSinceStart(inp: TimelineInput): number | null {
  if (!inp.startedOn) return null;
  return dayDiff(inp.startedOn, day(inp.nowMs, inp.tz));
}

const BIRTH_CONTROL_NOTE = /birth\s*control|contracepti|\bthe\s+pill\b|\boral\s+contracepti|避孕/i;
const DOCTOR_VISIT_NOTE = /\b(?:appointment|doctor(?:'s)?\s+(?:visit|appointment)|visit\s+(?:with|to)\s+(?:my|the|her|his)\s+\w+|see(?:s|ing)?\s+(?:my|the|her|his)\s+(?:doctor|prescriber|endocrinologist|nurse|provider|pcp|gp)|follow[- ]?up|check[- ]?up|next\s+visit)\b|复诊|看医生|门诊|预约/i;

function quiet(inp: TimelineInput, id: FocusId, since = 0): boolean {
  const at = inp.discussed[id];
  if (at === undefined || at < since) return false;
  return daysBetween(at, inp.nowMs, inp.tz) < QUIET_DAYS[id];
}

// ── The FOCUS list ───────────────────────────────────────────────────────────

/**
 * What matters right now, most important first:
 * a symptom that can dry a person out, a dose time that has come, the days after a shot, a
 * dose increase, then the standing points and the housekeeping.
 */
export function focusList(inp: TimelineInput): FocusItem[] {
  const out: FocusItem[] = [];
  if (inp.medicationSetAtMs === null) return out;
  const has = (id: string): boolean => inp.knowledge.includes(id);
  const add = (id: FocusId, text: string, knowledgeId: string | null, since = 0): void => {
    if (!quiet(inp, id, since)) out.push({ id, text, knowledgeId });
  };
  const { nowMs, tz } = inp;
  const active = inp.course === 'active';

  // Vomiting or diarrhea in the last 48 hours: fluids, urine, the guide's item on dehydration and the kidneys.
  const upset = inp.symptoms.filter((s) => (s.kind === 'vomiting' || s.kind === 'diarrhea') && s.atMs <= nowMs && nowMs - s.atMs <= SYMPTOM_WINDOW);
  if (upset.length) {
    const kinds = [...new Set(upset.map((s) => s.kind))].join(' and ');
    const latest = upset.reduce((a, b) => (b.atMs > a.atMs ? b : a));
    add(
      'dehydration_watch',
      `${kinds === 'vomiting' ? 'Vomiting' : kinds === 'diarrhea' ? 'Diarrhea' : 'Vomiting and diarrhea'} logged in the last 48 hours (latest: ${when(latest.atMs, tz)}). Ask how much they are drinking and whether they pass urine as usual. The Medication Guide passage on dehydration and kidney problems applies: use its words for when to tell the healthcare provider.`,
      has('guide.kidney_dehydration') ? 'guide.kidney_dehydration' : has('coping.nausea') ? 'coping.nausea' : null,
    );
  }

  // A dose time that has come: ask whether it was taken. Never tell them to take it.
  const slot = dueSlot(inp);
  if (slot !== null) {
    const late = nowMs - slot > 12 * HOUR;
    add(
      'dose_due',
      `The dose time the person set has come (${when(slot, tz)}${late ? `, ${plural(Math.max(1, daysBetween(slot, nowMs, tz)), 'day')} ago` : ''}) and no dose is logged for it. Ask whether they took it, so you can log it. Never tell them to take it, and say nothing about what to do with a late dose.`,
      has('label.frequency') ? 'label.frequency' : null,
      slot,
    );
  }

  // Days 1 to 3 after a weekly shot: ask about the stomach and about eating.
  const last = lastDose(inp);
  if (active && inp.weekly === true && !inp.oral && last) {
    const n = daysBetween(last.atMs, nowMs, tz);
    if (n >= 1 && n <= 3) {
      add('post_dose_stomach', `Today is day ${n} after the weekly shot (logged ${when(last.atMs, tz)}). Ask how the stomach is and how eating is going.`, has('label.tmaxH') ? 'label.tmaxH' : has('coping.nausea') ? 'coping.nausea' : null);
    }
  }

  // A dose increase in the last 14 days: side effects can come back.
  const increase = active ? recentIncrease(inp) : null;
  if (increase) {
    const n = daysBetween(increase.atMs, nowMs, tz);
    add(
      'dose_increase',
      `The dose went up ${n === 0 ? 'today' : `${plural(n, 'day')} ago`} (${fmtMg(increase.fromMg)} mg to ${fmtMg(increase.toMg)} mg). Stomach side effects can come back after an increase: ask how it has been since.`,
      has('label.ladderMg') ? 'label.ladderMg' : has('coping.nausea') ? 'coping.nausea' : null,
      increase.atMs,
    );
  }

  // Birth control pills: where the person's Medication Guide has a passage on them, after starting and after an increase.
  if (active && has('guide.other.birth_control') && inp.memory.some((m) => BIRTH_CONTROL_NOTE.test(m))) {
    const started = daysSinceStart(inp);
    const justStarted = started !== null && started >= 0 && started < BIRTH_CONTROL_DAYS;
    if (increase || justStarted) {
      add(
        'birth_control',
        `The person said they take birth control pills, and ${increase ? 'their dose went up in the last two weeks' : 'they started in the last 4 weeks'}. Tell them, once, what their Medication Guide says about birth control pills, and that it is a point to raise with their healthcare provider.`,
        'guide.other.birth_control',
        increase?.atMs ?? 0,
      );
    }
  }

  // Insulin or a sulfonylurea: the signs of low blood sugar.
  if (active && inp.insulinOrSU) {
    add('low_blood_sugar', 'The person also takes insulin or a sulfonylurea. Make sure they know the signs of low blood sugar that their Medication Guide lists.', has('guide.low_blood_sugar') ? 'guide.low_blood_sugar' : null);
  }

  // Weight dropping fast: the gallbladder signs, once. FAST_LOSS_PER_WEEK is a product heuristic awaiting clinical review.
  const loss = weeklyLossRate(inp);
  if (loss && loss.rate > FAST_LOSS_PER_WEEK && has('guide.gallbladder')) {
    add(
      'rapid_weight_loss',
      `Weight is down about ${(loss.rate * 100).toFixed(1)}% a week over the last ${plural(loss.days, 'day')}. Mention, once, the signs of gallbladder problems that the Medication Guide lists, as something to know about. Do not suggest they have a gallbladder problem.`,
      'guide.gallbladder',
    );
  }

  // The first 4 weeks: the basics, one at a time.
  const started = daysSinceStart(inp);
  if (active && started !== null && started >= 0 && started < FIRST_WEEKS_DAYS) {
    const week = Math.floor(started / 7) + 1;
    if (has('coping.nausea')) add('basics_stomach', `Week ${week} of treatment. Ask whether they have had stomach effects (nausea, vomiting, diarrhea, constipation), and if so share one or two of the self-care tips.`, 'coping.nausea');
    if (has('guide.kidney_dehydration')) add('basics_fluids', `Week ${week} of treatment. Tell them what the Medication Guide says about drinking fluids, and ask how much they are drinking.`, 'guide.kidney_dehydration');
    if (has('label.frequency')) {
      add('basics_routine', `Week ${week} of treatment. Ask how the ${inp.oral ? 'daily pill' : inp.weekly === false ? 'daily injection' : 'weekly injection'} routine is going. You may say what the prescribing information says about when to take it.`, 'label.frequency');
    }
  }

  // No weight for 7 days: ask for one.
  const weights = inp.weights.filter((w) => w.atMs <= nowMs);
  const lastWeight = weights.length ? Math.max(...weights.map((w) => w.atMs)) : null;
  const sinceWeight = lastWeight !== null ? daysBetween(lastWeight, nowMs, tz) : null;
  if (sinceWeight === null || sinceWeight >= NO_WEIGHT_DAYS) {
    add('weigh_in', sinceWeight === null ? 'No weight has been logged yet. Ask for a current weight, once, without pressing.' : `No weight has been logged for ${plural(sinceWeight, 'day')}. Ask for a current weight, once, without pressing.`, null);
  }

  // More than 12 weeks on treatment: eating enough, protein. Only where the knowledge block has text for it.
  if (active && started !== null && started > LONG_TERM_DAYS && has('coping.no_appetite')) {
    add('long_term_eating', `More than 12 weeks on treatment (week ${Math.floor(started / 7) + 1}). Ask whether they are eating enough and getting protein. Use only the self-care tips.`, 'coping.no_appetite');
  }

  // A doctor visit in the memory notes: offer the summary.
  const visit = inp.memory.find((m) => DOCTOR_VISIT_NOTE.test(m));
  if (visit) add('doctor_visit', `A memory note mentions a doctor visit ("${visit}"). Offer to prepare the summary of their records for it.`, null);

  return out;
}

/**
 * Words that show a focus item came up in a reply, in English and Chinese. The model is not
 * asked to report which item it used; the page reads the reply. A reply in another language is
 * not read, and the item then leaves the list after it has been offered a few times.
 */
export const FOCUS_WORDS: Record<FocusId, RegExp> = {
  dehydration_watch: /\b(?:fluids?|drink(?:ing)?|water|urin\w*|pee(?:ing)?|dehydrat\w*|hydrat\w*)\b|喝水|水分|补水|尿|脱水/i,
  dose_due: /\b(?:dose|shot|injection|pill|tablet|took|taken|take\s+it)\b|打了|打针|这一针|吃药|用药|剂/i,
  post_dose_stomach: /\b(?:stomach|nause\w*|queasy|eat(?:ing)?|appetite|meals?|food)\b|胃|恶心|吃|胃口|食欲/i,
  dose_increase: /\b(?:increase|higher\s+dose|new\s+dose|went\s+up|stepp?ed\s+up|moved\s+up|step\s+up|since\s+(?:the|your)\s+(?:change|increase))\b|加量|加到|加了|新剂量/i,
  birth_control: /birth\s*control|contracepti|避孕/i,
  low_blood_sugar: /low\s+blood\s+sugar|hypoglyc|低血糖/i,
  rapid_weight_loss: /gall\s?bladder|胆/i,
  basics_stomach: /\b(?:stomach|nause\w*|vomit\w*|diarrh\w*|constipat\w*|queasy)\b|胃|恶心|呕吐|腹泻|便秘/i,
  basics_fluids: /\b(?:fluids?|drink(?:ing)?|water|hydrat\w*)\b|喝水|水分|补水/i,
  basics_routine: /\b(?:routine|same\s+day|each\s+week|every\s+week|once\s+(?:a\s+week|weekly|daily)|time\s+of\s+day|with\s+or\s+without\s+(?:meals|food))\b|同一天|固定时间|规律|随餐/i,
  weigh_in: /\b(?:weigh\w*|weight|scale)\b|体重|称/i,
  long_term_eating: /\b(?:protein|eating\s+enough|enough\s+to\s+eat|meals?)\b|蛋白|吃够|吃得够/i,
  doctor_visit: /\b(?:summary|visit|appointment)\b|小结|总结|复诊/i,
};

// ── Proactive messages ───────────────────────────────────────────────────────

/** Messages the agent may start per rolling 7 days. "normal" is fixed by the design; the other two are product choices. */
export const WEEKLY_CAP: Record<ContactLevel, number> = { less: 2, normal: 4, more: 7 };
/** A dose reminder is not sent once its dose time is this far behind. */
export const REMINDER_STALE = 12 * HOUR;
/** Check-ins go out in these hours of the person's day; the weigh-in ask in the morning. */
export const CHECKIN_HOURS = { from: 10, to: 21 };
export const WEIGH_IN_HOURS = { from: 8, to: 12 };
/** After this many messages in a row with no answer, the agent writes first only for a dose reminder. */
export const UNANSWERED_STOP = 2;
/** After the crisis card, the agent starts nothing but the dose reminders for this long. */
export const CRISIS_QUIET = 7 * DAY;
/** The agent does not start a conversation this soon after the person last wrote ("talk later"). */
export const QUIET_AFTER_HEARD = 3 * HOUR;
/** The check-in after a dose increase goes out this many days after it. */
const ESCALATION_CHECKIN = { fromDay: 4, toDay: 7 };

export interface ProactiveInput extends TimelineInput {
  contact: ContactLevel;
  proactive: ProactiveState;
  /** When the crisis card was last shown. */
  lastCrisisMs?: number | null;
}

export interface ProactiveDue {
  reason: ProactiveReason;
  /** What to tell the model, in one or two sentences. */
  brief: string;
  /** What to remember once the message has been sent. */
  mark: Partial<Pick<ProactiveState, 'reminderSlotMs' | 'followupSlotMs' | 'day2DoseId' | 'escalationAtMs'>>;
  /** The focus item the message stands for. */
  focus: FocusId;
}

/**
 * Whether a message of this kind counts towards the weekly cap. Everything counts, with one
 * exception: the dose reminder of a medication taken every day. Seven of those a week would use
 * up the whole allowance, and the person set that time themselves.
 */
export function countsTowardsCap(reason: ProactiveReason, weekly: boolean | null): boolean {
  return !(reason === 'dose_reminder' && weekly === false);
}

function sentThisWeek(inp: ProactiveInput): number {
  return inp.proactive.sent.filter((p) => p.atMs <= inp.nowMs && inp.nowMs - p.atMs < 7 * DAY && countsTowardsCap(p.reason, inp.weekly)).length;
}

/** The point already came up in today's conversation: the agent does not write first about it on the same day. */
function talkedToday(inp: ProactiveInput, id: FocusId): boolean {
  const at = inp.discussed[id];
  return at !== undefined && day(at, inp.tz) === day(inp.nowMs, inp.tz);
}

/** The latest dose time that has come and is still fresh, for a reminder. */
function reminderSlot(inp: ProactiveInput): number | null {
  if (inp.course !== 'active' || !inp.schedule) return null;
  const last = lastDose(inp);
  const from = inp.scheduleSetAtMs ?? inp.medicationSetAtMs ?? inp.nowMs;
  let slot = nextDueMs(inp.schedule, last ? last.atMs : null, from, inp.tz);
  if (slot > inp.nowMs) return null;
  // After a gap only the latest dose time counts: the agent never comments on one that passed.
  for (let i = 0; i < 400; i++) {
    const next = nextDueMs(inp.schedule, null, slot + 60_000, inp.tz);
    if (next > inp.nowMs) break;
    slot = next;
  }
  return inp.nowMs - slot <= REMINDER_STALE ? slot : null;
}

/**
 * The one reason, if any, for the agent to write first at this moment: a dose reminder at the
 * dose time, then, the day after a weekly reminder with nothing logged, one question whether it
 * is done, then a day-2 check-in after a weekly shot, then a check-in in the week after a
 * dose increase, then the weekly weigh-in ask. Nothing once the weekly cap is used up; nothing
 * but a reminder while messages go unanswered, in the week after the crisis card, or within a
 * few hours of the person's last message. At contact level "less", no routine check-ins.
 */
export function proactiveDue(inp: ProactiveInput): ProactiveDue | null {
  if (inp.medicationSetAtMs === null) return null;
  const { nowMs, tz } = inp;
  const capLeft = WEEKLY_CAP[inp.contact] - sentThisWeek(inp);
  const allowed = (reason: ProactiveReason): boolean => capLeft > 0 || !countsTowardsCap(reason, inp.weekly);
  const hour = zonedParts(nowMs, tz).hour;
  const active = inp.course === 'active';

  const slot = reminderSlot(inp);
  if (slot !== null && (inp.proactive.reminderSlotMs === null || slot > inp.proactive.reminderSlotMs) && allowed('dose_reminder')) {
    return {
      reason: 'dose_reminder',
      brief: `It is the dose time the person set (${when(slot, tz)}). Write a reminder that it is time to log their ${inp.oral ? 'pill' : 'shot'}. Do not name the medication or the dose, and do not tell them to take it.`,
      mark: { reminderSlotMs: slot },
      focus: 'dose_due',
    };
  }
  if (capLeft <= 0) return null;
  // After the crisis card the routine questions wait: the person decides when to pick them up.
  if (inp.lastCrisisMs != null && nowMs - inp.lastCrisisMs < CRISIS_QUIET) return null;
  // The person does not answer: no second message the same day, and after two in a row, only
  // the dose reminders until they write again.
  const heard = inp.proactive.lastHeardMs;
  if (heard !== undefined) {
    const unanswered = inp.proactive.sent.filter((p) => p.atMs > heard && p.atMs <= nowMs);
    if (unanswered.length >= UNANSWERED_STOP || unanswered.some((p) => day(p.atMs, tz) === day(nowMs, tz))) return null;
    // They just wrote, maybe "talk later": the agent does not start a new topic so soon.
    if (nowMs - heard < QUIET_AFTER_HEARD) return null;
  }
  // "Less" means the dose reminders, the question about a dose not logged, and the check-in after
  // an increase: no routine stomach check-ins and no weigh-in asks.
  const less = inp.contact === 'less';
  const inCheckinHours = hour >= CHECKIN_HOURS.from && hour < CHECKIN_HOURS.to;

  const last = lastDose(inp);
  // The day after a weekly reminder with nothing logged for it: one light question, whether it
  // is done and only not logged. Never a second one for the same dose time.
  const reminded = inp.proactive.reminderSlotMs;
  if (active && inp.weekly === true && inp.schedule && reminded !== null && inCheckinHours && (inp.proactive.followupSlotMs ?? null) !== reminded) {
    const from = inp.scheduleSetAtMs ?? inp.medicationSetAtMs ?? reminded;
    const open = nextDueMs(inp.schedule, last ? last.atMs : null, from, tz) <= reminded;
    const n = daysBetween(reminded, nowMs, tz);
    if (open && (n === 1 || n === 2) && !talkedToday(inp, 'dose_due')) {
      return {
        reason: 'dose_followup',
        brief: `The dose time on ${when(reminded, tz)} has passed and nothing is logged for it. Ask, once and lightly, whether they took it and only did not tell you; if they did, you will log it with when and where. Do not tell them to take it, do not say what to do about a missed dose, and do not make them feel bad about it. Do not name the medication or the dose.`,
        mark: { followupSlotMs: reminded },
        focus: 'dose_due',
      };
    }
  }

  if (active && !less && inp.weekly === true && !inp.oral && last && inCheckinHours && inp.proactive.day2DoseId !== last.id) {
    const n = daysBetween(last.atMs, nowMs, tz);
    if ((n === 2 || n === 3) && !talkedToday(inp, 'post_dose_stomach')) {
      return {
        reason: 'day2_checkin',
        brief: `It is day ${n} after their weekly shot. Ask how their stomach is today and whether they are eating and drinking.`,
        mark: { day2DoseId: last.id },
        focus: 'post_dose_stomach',
      };
    }
  }

  const increase = active ? recentIncrease(inp) : null;
  if (increase && inCheckinHours && inp.proactive.escalationAtMs !== increase.atMs) {
    const n = daysBetween(increase.atMs, nowMs, tz);
    if (n >= ESCALATION_CHECKIN.fromDay && n <= ESCALATION_CHECKIN.toDay && !talkedToday(inp, 'dose_increase')) {
      return {
        reason: 'escalation_checkin',
        brief: `Their dose went up ${plural(n, 'day')} ago (${fmtMg(increase.fromMg)} mg to ${fmtMg(increase.toMg)} mg). Ask how they have been since the increase.`,
        mark: { escalationAtMs: increase.atMs },
        focus: 'dose_increase',
      };
    }
  }

  // No weigh-in asks while the person has paused or stopped.
  if (active && !less && hour >= WEIGH_IN_HOURS.from && hour < WEIGH_IN_HOURS.to && nowMs - inp.medicationSetAtMs >= DAY) {
    const weights = inp.weights.filter((w) => w.atMs <= nowMs);
    const lastWeight = weights.length ? Math.max(...weights.map((w) => w.atMs)) : null;
    const since = lastWeight !== null ? daysBetween(lastWeight, nowMs, tz) : null;
    const asked = inp.proactive.sent.filter((p) => p.reason === 'weigh_in').map((p) => p.atMs);
    const lastAsk = asked.length ? Math.max(...asked) : null;
    const askedLately = (lastAsk !== null && nowMs - lastAsk < 7 * DAY) || ((inp.discussed.weigh_in ?? 0) > 0 && nowMs - inp.discussed.weigh_in < 7 * DAY);
    if ((since === null || since >= NO_WEIGHT_DAYS) && !askedLately) {
      return {
        reason: 'weigh_in',
        brief: since === null ? 'No weight has been logged yet. Ask whether they want to log a weight today.' : `No weight has been logged for ${plural(since, 'day')}. Ask whether they want to log a weight today.`,
        mark: {},
        focus: 'weigh_in',
      };
    }
  }
  return null;
}

/** How far apart the moments are that are looked at while the clock is moved. */
export const SCAN_STEP = 15 * 60_000;

/**
 * The first moment after `fromMs`, up to `toMs`, at which the agent has a reason to write first,
 * with that reason. `at(t)` gives the input for a moment (the state does not change on the way).
 */
export function firstProactive(at: (nowMs: number) => ProactiveInput, fromMs: number, toMs: number): { atMs: number; due: ProactiveDue } | null {
  if (toMs <= fromMs) return null;
  // The moments looked at are the quarter hours of the clock, so a message goes out on the dot, and then the end itself.
  for (let t = Math.min(toMs, (Math.floor(fromMs / SCAN_STEP) + 1) * SCAN_STEP); ; t = Math.min(toMs, t + SCAN_STEP)) {
    const due = proactiveDue(at(t));
    if (due) return { atMs: t, due };
    if (t >= toMs) return null;
  }
}
