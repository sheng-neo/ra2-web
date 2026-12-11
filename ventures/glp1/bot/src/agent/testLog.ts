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

function line(item: ChatItem): string {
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
