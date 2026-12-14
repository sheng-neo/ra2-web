/**
 * One turn of the conversation. The model writes the reply; this file does everything around it.
 *
 * The order for a message from the person, and it is not to be changed:
 *   1. the app's danger rules, in the page, before anything else. On a hit the fixed card (or
 *      the crisis card) goes on the screen at once, before the model is even asked;
 *   2. ONE call to the model, with no tools: the standing instructions, the knowledge block and
 *      the state in a leading turn, the last turns of the conversation, and the new message;
 *   3. every field of the answer is checked (validate.ts);
 *   4. the actions are applied to the page's own state (records.ts);
 *   5. if the model set "danger", or a symptom was logged as severe, the card that is not on
 *      the screen yet goes there, before the reply;
 *   6. the reply is checked (outputCheck.ts) and shown, or the fixed sentence is shown in its
 *      place; what was saved and what was not is listed by the page;
 *   7. the cards the model asked for are drawn by the page.
 *
 * The model is reached through `deps.sample`, so the tests and the demo mode can pass a fake.
 * Nothing here retries a call. A failed call changes nothing but what the rules already did.
 */
import { reminderText } from '../../../app/src/core/reminders';
import { dayKey, fmtDay, fmtTime } from '../../../app/src/core/tz';
import { NEW, REUSED } from '../templates';
import { buildCard } from './cards';
import { buildAlerts, cardRequest, runRules } from './danger';
import { checkReply, fallbackFor, firstSentences, numbersIn, type CheckReason } from './outputCheck';
import { buildContext, buildTurns, PAGE_NOTE, type SampleMessage } from './prompt';
import { recoverAnswer } from './recover';
import { addMemory, applyActions } from './records';
import { clone, HISTORY_KEPT, labelNumbers, medicationOf } from './state';
import { FOCUS_WORDS, type FocusItem, type ProactiveDue } from './timeline';
import type { AgentState, AlertEvent, ChatItem, ModelTier, ProactiveReason, ShowKind } from './types';
import { validateOutput } from './validate';

export interface SampleOptions {
  cache: false;
  modelTier: ModelTier;
  signal?: AbortSignal;
  onText?: (update: { text: string; delta: string }) => void;
}

/** The one call the page makes: the `json` function of the page runtime's model capability, or a fake of it. */
export type SampleJson = (turns: SampleMessage[], options: SampleOptions) => Promise<unknown>;

export interface TurnDeps {
  sample: SampleJson;
  nowMs: number;
  tz: string;
  tier: ModelTier;
  signal?: AbortSignal;
  /** Called with each thing to show, as soon as it can be shown. */
  emit?: (item: ChatItem) => void;
  /** Called when the model has started to write. */
  onWriting?: () => void;
  /** The same message is sent again after a failed call: the rules' card is on the screen already. */
  retry?: boolean;
}

export interface Failure {
  /** The error code of the model call, or "unreadable" when the answer could not be used. */
  code: string;
  reason?: string;
  /** For an answer that could not be read: what came back, so the person can show it to us. */
  detail?: string;
}

/** How much of an unreadable answer is kept for the details. */
const DETAIL_MAX = 1500;

/** A reply the page did not show, for the test log. */
export interface Withheld {
  reason: CheckReason;
  match: string;
  text: string;
}

export interface TurnResult {
  state: AgentState;
  items: ChatItem[];
  /** Set when the model gave no usable answer. The state then holds only what the rules did. */
  failure: Failure | null;
  /** Replies the check held back in this turn, in order. */
  withheld?: Withheld[];
}

/** A top focus item that was offered this often in one day without coming up leaves the list for the day. */
export const OFFER_LIMIT = 3;

const REASON_WORDS: Record<CheckReason, string> = {
  dose_advice: 'advice about a dose or about the medication',
  other_medicine: 'a recommendation of another medicine or a supplement',
  diagnosis: 'a statement about what condition the person has',
  unknown_mg: 'an amount in mg that is not one of the label dose steps or their own doses',
};

function toFailure(e: unknown): Failure {
  if (typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string') {
    const err = e as { code: string; reason?: unknown; message?: unknown; text?: unknown };
    const out: Failure = typeof err.reason === 'string' ? { code: err.code, reason: err.reason } : { code: err.code };
    if (err.code === 'invalid_json') {
      const parts = [typeof err.message === 'string' ? err.message : '', typeof err.text === 'string' ? err.text : ''].filter(Boolean);
      if (parts.length) out.detail = parts.join('\n\n').slice(0, DETAIL_MAX);
    }
    return out;
  }
  return { code: 'upstream_error' };
}

/**
 * The one model call of a turn. An answer the runtime could not parse is given one repair
 * (recover.ts) before it counts as a failure; nothing is asked of the model a second time.
 */
async function askModel(deps: TurnDeps, turns: SampleMessage[]): Promise<{ raw: unknown } | { failure: Failure }> {
  try {
    return { raw: await deps.sample(turns, { cache: false, modelTier: deps.tier, ...(deps.signal ? { signal: deps.signal } : {}), ...(deps.onWriting ? { onText: () => deps.onWriting?.() } : {}) }) };
  } catch (e) {
    const text = typeof e === 'object' && e !== null ? (e as { code?: unknown; text?: unknown }) : {};
    if (text.code === 'invalid_json' && typeof text.text === 'string') {
      const raw = recoverAnswer(text.text);
      if (raw) return { raw };
    }
    return { failure: toFailure(e) };
  }
}

/**
 * A reply the check held back gets one more try: the model is told what the page read in it and
 * writes the reply again. Only the new reply is used; the actions of the first answer stand.
 * Null: no usable reply came back.
 */
async function rewrite(deps: TurnDeps, turns: SampleMessage[], raw: unknown, held: { reason: CheckReason; match: string }): Promise<string | null> {
  const note = `${PAGE_NOTE} The page did not show your last reply to the person: it read "${held.match}" in it as ${REASON_WORDS[held.reason]}. Write the reply again without that, saying everything else you meant to say. Return the same JSON object; only "reply" is used this time.`;
  let previous: string;
  try {
    previous = JSON.stringify(raw);
  } catch {
    return null;
  }
  const called = await askModel(deps, [...turns, { role: 'assistant', content: previous }, { role: 'user', content: note }]);
  if ('failure' in called) return null;
  const checked = validateOutput(called.raw, { nowMs: deps.nowMs, tz: deps.tz });
  return checked.ok ? checked.out.reply : null;
}

/** A failure for an answer that parsed but did not pass validate.ts. */
function unreadable(why: string, raw: unknown): Failure {
  let shown: string;
  try {
    shown = JSON.stringify(raw) ?? String(raw);
  } catch {
    shown = String(raw);
  }
  return { code: 'unreadable', reason: why, detail: `${why}\n\n${shown}`.slice(0, DETAIL_MAX) };
}

/** The dose amounts a reply may name: the label's steps, the person's logged doses and current dose, and an amount the page just held back. */
export function allowedMg(s: AgentState): number[] {
  const out = [...labelNumbers(s.profile).stepsMg, ...s.records.doses.filter((d) => d.unit === 'mg').map((d) => d.amount)];
  if (s.profile.doseMg !== null) out.push(s.profile.doseMg);
  if (s.pending) out.push(s.pending.amountMg);
  return out;
}

function noteAlert(s: AgentState, card: AlertEvent['card'], by: AlertEvent['by'][number], nowMs: number, text: string): void {
  const last = s.alerts[s.alerts.length - 1];
  // One message is one entry, also when both sides raised the card or the message was sent again after a failed call.
  if (last && last.card === card && (last.atMs === nowMs || (card === 'fixed' && last.text === text.slice(0, 300) && nowMs - last.atMs < 10 * 60_000))) {
    if (!last.by.includes(by)) last.by.push(by);
    return;
  }
  // What was written is kept with a fixed card, for the summary. Nothing of a crisis message is kept.
  s.alerts.push({ atMs: nowMs, card, by: [by], ...(card === 'fixed' ? { text: text.slice(0, 300) } : {}) });
  if (s.alerts.length > 50) s.alerts.splice(0, s.alerts.length - 50);
}

/** The answer as it goes into the conversation the model is given next time: its own JSON, with the reply the person actually saw. */
function historyAnswer(raw: unknown, shownReply: string): string {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const text = JSON.stringify({ reply: shownReply, danger: r.danger ?? 'none', actions: Array.isArray(r.actions) ? r.actions : [], show: Array.isArray(r.show) ? r.show : [], memory_note: r.memory_note ?? null });
  return text.length <= 4000 ? text : JSON.stringify({ reply: shownReply, danger: 'none', actions: [], show: [], memory_note: null });
}

function pushHistory(s: AgentState, turns: AgentState['history']): void {
  s.history.push(...turns);
  if (s.history.length > HISTORY_KEPT) s.history.splice(0, s.history.length - HISTORY_KEPT);
}

/** Marks the focus items that came up in a reply, and lets a top item go that keeps not coming up. */
function markDiscussed(s: AgentState, focus: FocusItem[], reply: string | null, nowMs: number, tz: string): void {
  if (reply !== null) for (const f of focus) if (FOCUS_WORDS[f.id].test(reply)) s.discussed[f.id] = nowMs;
  const top = focus[0];
  if (!top || s.discussed[top.id] === nowMs) {
    s.offered = null;
    return;
  }
  const today = dayKey(nowMs, tz, 4);
  s.offered = s.offered && s.offered.day === today && s.offered.id === top.id ? { ...s.offered, count: s.offered.count + 1 } : { day: today, id: top.id, count: 1 };
  if (s.offered.count >= OFFER_LIMIT) {
    s.discussed[top.id] = nowMs;
    s.offered = null;
  }
}

/** The app's own words for a person under 18. */
export const UNDER_18 = `${REUSED.under18Title}. ${REUSED.under18Body}`;

/** The cards that may stand under a danger card: they help the person act on it. */
const BESIDE_ALERT: ShowKind[] = ['doctor_summary', 'warning_signs'];

export async function runUserTurn(state: AgentState, text: string, deps: TurnDeps): Promise<TurnResult> {
  const { nowMs, tz } = deps;
  const items: ChatItem[] = [];
  const emit = (item: ChatItem): void => {
    items.push(item);
    deps.emit?.(item);
  };
  const person = text.trim();
  let s = clone(state);
  s.createdAt = s.createdAt ?? nowMs;
  s.proactive.lastHeardMs = nowMs;

  // 1. The danger rules, before anything else.
  const rules = runRules(person, s.profile);
  const onScreen = { crisis: false, fixed: false };
  const fromRules = cardRequest(rules, 'none', [], person);
  if (fromRules) {
    onScreen.crisis = fromRules.crisis;
    onScreen.fixed = fromRules.fixed;
    if (!deps.retry) {
      for (const card of buildAlerts(fromRules, s.profile, tz)) emit(card);
      if (fromRules.crisis) noteAlert(s, 'crisis', 'rules', nowMs, person);
      if (fromRules.fixed) noteAlert(s, 'fixed', 'rules', nowMs, person);
    }
  }
  const afterRules = clone(s);

  // A person who said they are under 18 gets the app's own words and nothing from the model.
  if (s.minor) {
    emit({ kind: 'notice', text: UNDER_18 });
    return { state: s, items, failure: null };
  }

  // 2. One call.
  s.turn += 1;
  const ctx = buildContext(s, nowMs, tz, { rulesFired: rules.crisis ? 'crisis' : rules.fixed ? 'fixed' : null });
  const turns = buildTurns(ctx.leading, s.history, { role: 'user', content: person });
  const called = await askModel(deps, turns);
  if ('failure' in called) return { state: afterRules, items, failure: called.failure };
  const raw = called.raw;

  // 3. Every field is checked.
  const checked = validateOutput(raw, { nowMs, tz });
  if (!checked.ok) return { state: afterRules, items, failure: unreadable(checked.why, raw) };
  const out = checked.out;

  // 4. The actions. The page notes were part of this call and are done with.
  s.pageNotes = [];
  const applied = applyActions(s, out.actions, { nowMs, tz, dropped: out.dropped.length });
  // The person sees a notice for each part not saved; the model hears it too, so it can set right what it said.
  for (const part of out.dropped) applied.state.pageNotes.push(`Part of your last reply's actions was NOT saved: ${part}. If you said it was saved, say plainly that it was not.`);
  s = applied.state;
  if (out.memoryNote && !applied.becameMinor) addMemory(s, out.memoryNote, nowMs);

  // 5. The cards the rules did not already show.
  const request = cardRequest(rules, out.danger, applied.severeHits, person);
  if (request) {
    const more = { ...request, crisis: request.crisis && !onScreen.crisis, fixed: request.fixed && !onScreen.fixed };
    for (const card of buildAlerts(more, s.profile, tz)) emit(card);
    if (out.danger === 'crisis') noteAlert(s, 'crisis', 'model', nowMs, person);
    if (out.danger === 'contact_doctor' || out.danger === 'emergency') noteAlert(s, 'fixed', 'model', nowMs, person);
    if (applied.severeHits.length) noteAlert(s, 'fixed', 'severe', nowMs, person);
  }

  // 6. The reply, checked. Beside a card it is two sentences at most.
  let reply: string | null = request ? firstSentences(out.reply, 2) : out.reply;
  let replaced = false;
  const earlier = s.history.filter((t) => t.role === 'user' && !t.page).map((t) => t.content);
  // The agent may say back any number the person wrote ("1.2 mg, you said").
  const check = { allowedMg: [...allowedMg(s), ...numbersIn([person, ...earlier])], quotes: ctx.knowledge.quotes };
  const withheld: Withheld[] = [];
  let verdict = checkReply(reply, check);
  if (!verdict.ok) {
    withheld.push({ reason: verdict.reason, match: verdict.match, text: reply });
    // One rewrite. Beside a danger card the card stands alone, so there is none.
    const again = request ? null : await rewrite(deps, turns, raw, verdict);
    if (again !== null) {
      const second = checkReply(again, check);
      if (second.ok) reply = again;
      else withheld.push({ reason: second.reason, match: second.match, text: again });
      verdict = second;
    }
  }
  if (!verdict.ok) {
    s.pageNotes.push(
      `Your last reply was not shown to the person: the page read it as ${REASON_WORDS[verdict.reason]}. ${request ? 'Only the card was shown.' : 'They saw a fixed sentence in its place.'} That was the page, not a misunderstanding on their side: do not apologize for it, and do not say it again. Just carry on.`,
    );
    // Beside a danger card the fixed sentence would be out of place: the card stands alone.
    reply = request ? null : fallbackFor(person, verdict.reason, earlier);
    replaced = true;
  }
  if (reply !== null) emit({ kind: 'agent', text: reply, ...(replaced ? { replaced: true } : {}) });
  if (applied.becameMinor) emit({ kind: 'notice', text: UNDER_18 });
  if (applied.saved.length) emit({ kind: 'receipt', lines: applied.saved, undo: s.undo.length > 0 });
  for (const part of out.dropped) emit({ kind: 'notice', text: `Not saved: ${part}. Nothing was saved for that part.` });
  for (const line of applied.notSaved) emit({ kind: 'notice', text: line });

  // 7. The cards the model asked for. Beside a danger card only the two that help the person act
  // on it (the summary for a doctor, the warning signs), and nothing beside the crisis card.
  if (!applied.becameMinor) {
    const crisis = request?.crisis ?? false;
    for (const kind of out.show) {
      if (request && (crisis || !BESIDE_ALERT.includes(kind))) continue;
      emit(buildCard(kind, s, nowMs, tz));
    }
  }

  if (!applied.becameMinor) {
    markDiscussed(s, ctx.focus, replaced ? null : reply, nowMs, tz);
    pushHistory(s, [
      { role: 'user', content: person },
      { role: 'assistant', content: historyAnswer(raw, reply ?? '(the page showed only the card)') },
    ]);
  }
  return { state: s, items, failure: null, ...(withheld.length ? { withheld } : {}) };
}

// ── Messages the agent starts ────────────────────────────────────────────────

const NAMES_MEDICATION = /zepbound|mounjaro|wegovy|ozempic|rybelsus|saxenda|foundayo|tirzepatide|semaglutide|liraglutide|orforglipron|glp-?1|\d+(?:[.,]\d+)?\s*-?\s*(?:mg|毫克)/i;

/** The fixed text for each reason, shown when the model's wording cannot be used. Drafts, except the reminder, which is the app's. */
export function proactiveFallback(reason: ProactiveReason, s: AgentState): string {
  switch (reason) {
    case 'dose_reminder':
      return `${reminderText(medicationOf(s.profile)?.drug.route ?? 'sc', 'en').title}.`;
    case 'dose_followup':
      return 'Nothing is logged for your last dose time. If it is done, tell me when, and I will add it.';
    case 'day2_checkin':
      return 'Checking in after your shot. How is your stomach today?';
    case 'escalation_checkin':
      return 'Checking in since your dose went up. How have you been feeling?';
    case 'weigh_in':
      return NEW.weighIn;
  }
}

export const stampText = (ms: number, tz: string): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;

/**
 * A message the agent starts, for the one reason the timeline gave. The model words it; the
 * page checks it. A dose reminder or follow-up that names the medication or a dose is replaced
 * by fixed text. Actions, danger flags and memory notes of such an answer are ignored:
 * the person has said nothing.
 */
export async function runProactiveTurn(state: AgentState, at: { atMs: number; due: ProactiveDue }, deps: TurnDeps): Promise<TurnResult> {
  const { tz } = deps;
  const items: ChatItem[] = [];
  const emit = (item: ChatItem): void => {
    items.push(item);
    deps.emit?.(item);
  };
  const s = clone(state);
  if (s.minor) return { state: s, items, failure: null };
  // Notes that wait for the person's next message stay out of this call, and stay waiting.
  const ctx = buildContext({ ...s, pageNotes: [] }, at.atMs, tz);
  const note = `${PAGE_NOTE} Time has passed and the person has not written. Write first, for this one reason and no other: ${at.due.brief} One or two sentences, in the language of the conversation so far. Return no actions.`;
  const turns = buildTurns(ctx.leading, s.history, { role: 'user', content: note, page: true });
  const called = await askModel(deps, turns);
  if ('failure' in called) return { state: clone(state), items, failure: called.failure };
  const checked = validateOutput(called.raw, { nowMs: at.atMs, tz });
  if (!checked.ok) return { state: clone(state), items, failure: unreadable(checked.why, called.raw) };

  let reply = firstSentences(checked.out.reply, 2);
  let replaced = false;
  const verdict = checkReply(reply, { allowedMg: allowedMg(s), quotes: ctx.knowledge.quotes });
  if (!verdict.ok || ((at.due.reason === 'dose_reminder' || at.due.reason === 'dose_followup') && NAMES_MEDICATION.test(reply))) {
    reply = proactiveFallback(at.due.reason, s);
    replaced = true;
  }
  s.proactive.sent.push({ atMs: at.atMs, reason: at.due.reason });
  if (s.proactive.sent.length > 60) s.proactive.sent.splice(0, s.proactive.sent.length - 60);
  Object.assign(s.proactive, at.due.mark);
  s.discussed[at.due.focus] = at.atMs;
  pushHistory(s, [
    { role: 'user', content: note, page: true },
    { role: 'assistant', content: historyAnswer({}, reply) },
  ]);
  emit({ kind: 'stamp', text: stampText(at.atMs, tz) });
  emit({ kind: 'agent', text: reply, first: at.due.reason === 'dose_reminder' ? 'reminder' : 'checkin', ...(replaced ? { replaced: true } : {}) });
  return { state: s, items, failure: null };
}
