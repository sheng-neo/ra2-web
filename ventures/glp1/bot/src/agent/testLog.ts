/**
 * The test log: the whole test conversation as plain text, for the person to save and send to
 * the team when something looks wrong. It is only ever made on the person's own click, and it
 * is only offered to them as a file or copied for them: the page sends it nowhere.
 *
 * It holds what the person saw, in order, then what the agent was given and gave back: the
 * profile, the notes, the records counted, the notes waiting for the next turn, and the last
 * turns as the model got them, with its own JSON (danger flag, actions, cards asked for).
 */
import { fmtDay, fmtTime } from '../../../app/src/core/tz';
import type { AgentState, ChatItem, ModelTier } from './types';

export interface TestLogInfo {
  nowMs: number;
  tz: string;
  tier: ModelTier;
  /** "model", "demo", "unavailable" and so on. */
  mode: string;
}

export function line(item: ChatItem): string {
  switch (item.kind) {
    case 'me':
      return `[person] ${item.text}`;
    case 'agent':
      return `[agent${item.replaced ? ', fixed reply shown instead' : ''}${item.first ? `, wrote first: ${item.first}` : ''}] ${item.text}`;
    case 'alert':
      return `[${item.card === 'crisis' ? 'crisis card' : 'warning card'}] ${item.title}: ${item.body}`;
    case 'card':
      return `[card: ${item.card}] ${item.title}`;
    case 'receipt':
      return `[saved] ${item.lines.join(' | ')}`;
    case 'notice':
      return `[page] ${item.text}`;
    case 'stamp':
      return `--- ${item.text} ---`;
    case 'error':
      return `[error] ${item.text}${item.detail ? `\n  details: ${item.detail.replace(/\n/g, '\n  ')}` : ''}`;
  }
}

export function buildTestLog(entries: ChatItem[], s: AgentState, info: TestLogInfo): string {
  const p = s.profile;
  const r = s.records;
  const out: string[] = [];
  out.push('PlainDose agent test log');
  out.push(`Made: ${fmtDay(info.nowMs, info.tz, 'en')}, ${fmtTime(info.nowMs, info.tz, 'en')} (${info.tz}, page clock)`);
  out.push(`Mode: ${info.mode}. Replies: ${info.tier === 'quick' ? 'Faster' : 'Better'}.`);
  out.push('');
  out.push('== What the person saw ==');
  for (const e of entries) out.push(line(e));
  out.push('');
  out.push('== What the page knows ==');
  out.push(
    JSON.stringify({
      adult: p.adult,
      medication: p.medication,
      doseMg: p.doseMg,
      schedule: p.schedule,
      startedOn: p.startedOn,
      weightUnit: p.weightUnit,
      insulinOrSU: p.insulinOrSU,
      otherMeds: p.otherMeds ?? null,
      course: p.course,
      contact: s.contact,
      minor: s.minor,
      turn: s.turn,
      records: { doses: r.doses.length, weights: r.weights.length, symptoms: r.symptoms.length, questions: r.questions.length },
      alerts: s.alerts.length,
    }),
  );
  out.push(`Notes it made: ${s.memory.length ? s.memory.map((m) => m.text).join(' | ') : 'none'}`);
  out.push(`Page notes waiting for the next turn: ${s.pageNotes.length ? s.pageNotes.join(' | ') : 'none'}`);
  out.push('');
  out.push(`== The last ${s.history.length} turns as the model got them ==`);
  for (const t of s.history) out.push(`[${t.role === 'user' ? (t.page ? 'page note' : 'person') : 'model'}] ${t.content}`);
  return `${out.join('\n')}\n`;
}

// ── The shared test log ──────────────────────────────────────────────────────
//
// When the person turns it on, the page also keeps the test log in the page's own database, in
// the "testlog" collection that only the artifact's owner can read or write. One document per
// visit (one opening of the page), rewritten after each turn, in parts when it grows large;
// and one document with everything from before the log was turned on.

/** A document is at most 256 KiB; a part is closed well before that. */
export const PART_BYTES = 180_000;

export interface TurnRecord {
  /** The real time, and the page's moved clock. */
  wall: number;
  clock: number;
  /** What the person saw since the last record, one line each. */
  lines: string[];
  /** The model's own JSON for this turn, as the page keeps it. Null: no new answer. */
  model: string | null;
  failure: { code: string; reason?: string; detail?: string } | null;
  /** Notes waiting for the model's next turn. */
  pageNotes: string[];
  /** Replies the page held back in this turn, with what it read in them. */
  withheld?: { reason: string; match: string; text: string }[];
}

export function turnRecord(seen: ChatItem[], before: AgentState, after: AgentState, failure: TurnRecord['failure'], wall: number, clock: number, withheld?: TurnRecord['withheld']): TurnRecord {
  const last = after.history[after.history.length - 1];
  const prev = before.history[before.history.length - 1];
  const fresh = !failure && last && last.role === 'assistant' && JSON.stringify(last) !== JSON.stringify(prev);
  return { wall, clock, lines: seen.map(line), model: fresh ? last.content : null, failure, pageNotes: [...after.pageNotes], ...(withheld?.length ? { withheld } : {}) };
}

export function visitDoc(visit: { started: number; part: number; turns: TurnRecord[] }, s: AgentState, info: TestLogInfo & { wall: number }): Record<string, unknown> {
  const p = s.profile;
  return {
    kind: 'visit',
    started: visit.started,
    updated: info.wall,
    part: visit.part,
    tz: info.tz,
    mode: info.mode,
    tier: info.tier,
    profile: { adult: p.adult, medication: p.medication, doseMg: p.doseMg, schedule: p.schedule, startedOn: p.startedOn, weightUnit: p.weightUnit, insulinOrSU: p.insulinOrSU, otherMeds: p.otherMeds ?? null, course: p.course },
    records: { doses: s.records.doses.length, weights: s.records.weights.length, symptoms: s.records.symptoms.length, questions: s.records.questions.length },
    memory: s.memory.map((m) => m.text),
    turns: visit.turns,
  };
}

export const byteSize = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/** The log from before it was turned on, kept to the newest part that fits in one document. */
export function earlierDoc(log: string, wall: number): Record<string, unknown> {
  let text = log;
  while (byteSize({ text }) > PART_BYTES) text = text.slice(Math.floor(text.length / 4));
  return { kind: 'earlier', wall, cut: text !== log, text };
}
