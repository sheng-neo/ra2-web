/**
 * THE TEST BENCH: the agent of the test page, without the page.
 *
 * It runs the same code the page runs (turn.ts and everything behind it: the instructions, the
 * danger rules, the checks, the records, the timeline, the cards), with a clock that only moves
 * when told to, and keeps everything in one folder per test run. The model is any function with
 * the shape of the page runtime's `sample.json`; cli.ts passes one that calls the Claude
 * command-line tool, the tests pass a fake.
 *
 * It is a tool for testers. It is not part of the product and nothing in the product uses it.
 */
import { DAY, dayDiff, dayKey } from '../../../app/src/core/tz';
import { scheduleText } from '../../../app/src/core/schedule';
import { buildBackup, buildCsv } from '../../src/exportFiles';
import { buildCard, doctorSummaryText, exportNames } from '../../src/agent/cards';
import { buildKnowledge } from '../../src/agent/knowledge';
import { proactiveInput } from '../../src/agent/prompt';
import { deleteMemory, medicationName, undoLast } from '../../src/agent/records';
import { appProfile, clone, initialState } from '../../src/agent/state';
import { line } from '../../src/agent/testLog';
import { firstProactive } from '../../src/agent/timeline';
import { runProactiveTurn, runUserTurn, stampText, type SampleJson, type TurnResult } from '../../src/agent/turn';
import type { AgentState, ChatItem, ModelTier } from '../../src/agent/types';

/** How far "wait next" looks ahead, as the page's "Next check-in" does. */
const LOOK_AHEAD = 14 * DAY;
/** A message takes a moment to type: the clock moves this much with each one. */
const TYPING_MS = 2 * 60_000;

export interface Run {
  v: 1;
  tz: string;
  tier: ModelTier;
  /** When the run started, on its own clock. */
  startMs: number;
  /** The run's clock. */
  clockMs: number;
  state: AgentState;
  /** Everything shown so far, in order. */
  entries: ChatItem[];
  /** The message of a failed call, for "retry". */
  lastFailed: string | null;
  /** Counter for card files. */
  cards: number;
}

export function newRun(startMs: number, tz: string, tier: ModelTier = 'default'): Run {
  return { v: 1, tz, tier, startMs, clockMs: startMs, state: initialState(), entries: [], lastFailed: null, cards: 0 };
}

/** What one command showed: the items, and what went wrong. */
export interface Step {
  items: ChatItem[];
  result: TurnResult | null;
  /** Set when nothing was sent: the command had nothing to do. */
  note?: string;
}

/** "Day 3, Wed, Dec 16, 9:00 AM": the run's clock as a tester reads it. */
export function clockLine(run: Run): string {
  // Calendar days in the person's time zone: the day they started is day 1.
  const day = dayDiff(dayKey(run.startMs, run.tz, 0), dayKey(run.clockMs, run.tz, 0)) + 1;
  return `Day ${day} · ${stampText(run.clockMs, run.tz)}`;
}

function take(run: Run, result: TurnResult, failedText: string | null): Step {
  run.state = result.state;
  run.entries.push(...result.items);
  run.lastFailed = result.failure ? failedText : null;
  if (result.failure) {
    const f = result.failure;
    const error: ChatItem = { kind: 'error', text: `The model call failed (${f.code}${f.reason ? `: ${f.reason}` : ''}). Nothing was saved.`, retry: failedText !== null, ...(f.detail ? { detail: f.detail } : {}) };
    run.entries.push(error);
    return { items: [...result.items, error], result };
  }
  return { items: result.items, result };
}

export async function say(run: Run, text: string, sample: SampleJson, retry = false): Promise<Step> {
  if (!retry) {
    run.clockMs += TYPING_MS;
    run.entries.push({ kind: 'me', text });
  }
  const result = await runUserTurn(run.state, text, { sample, nowMs: run.clockMs, tz: run.tz, tier: run.tier, retry });
  const step = take(run, result, text);
  return { ...step, items: retry ? step.items : [{ kind: 'me', text }, ...step.items] };
}

export async function retryLast(run: Run, sample: SampleJson): Promise<Step> {
  if (!run.lastFailed) return { items: [], result: null, note: 'Nothing to try again: the last message did not fail.' };
  return say(run, run.lastFailed, sample, true);
}

/** Moves the clock, as the page's +1 hour / +1 day / Next check-in do: the agent writes once at most, for the first reason on the way. */
export async function wait(run: Run, ms: number | 'next', sample: SampleJson): Promise<Step> {
  const from = run.clockMs;
  const ids = buildKnowledge(run.state.profile).ids;
  const target = ms === 'next' ? from + LOOK_AHEAD : from + ms;
  const due = firstProactive((t) => proactiveInput(run.state, t, run.tz, ids), from, target);
  if (!due) {
    if (ms === 'next') {
      const note = run.state.medicationSetAt === null ? 'No check-in is planned yet: the agent starts checking in once it knows the medication.' : 'No check-in is planned in the next 14 days.';
      const item: ChatItem = { kind: 'notice', text: note };
      run.entries.push(item);
      return { items: [item], result: null, note };
    }
    run.clockMs = target;
    const stamp: ChatItem = { kind: 'stamp', text: stampText(target, run.tz) };
    run.entries.push(stamp);
    return { items: [stamp], result: null };
  }
  run.clockMs = ms === 'next' ? due.atMs : target;
  const result = await runProactiveTurn(run.state, due, { sample, nowMs: due.atMs, tz: run.tz, tier: run.tier });
  const step = take(run, result, null);
  if (ms !== 'next' && target - due.atMs > 15 * 60_000) {
    const stamp: ChatItem = { kind: 'stamp', text: stampText(target, run.tz) };
    run.entries.push(stamp);
    step.items.push(stamp);
  }
  return step;
}

/** The page's "Undo the last entry" button. */
export function undo(run: Run): Step {
  const next = clone(run.state);
  const what = undoLast(next, run.tz);
  if (!what) return { items: [], result: null, note: 'Nothing to undo.' };
  next.pageNotes.push(`The person pressed "Undo" on the page: this entry was removed: ${what}.`);
  run.state = next;
  const item: ChatItem = { kind: 'receipt', lines: [`Removed · ${what}`], undo: next.undo.length > 0 };
  run.entries.push(item);
  return { items: [item], result: null };
}

/** The page's "What I know" panel, as text. */
export function whatIKnow(run: Run): string {
  const s = run.state;
  const p = s.profile;
  const yesNo = (v: boolean | null): string => (v === null ? 'not told yet' : v ? 'yes' : 'no');
  const out = [
    'WHAT I KNOW ABOUT YOU (the page panel)',
    `18 or older: ${yesNo(p.adult)}`,
    `Medication: ${p.medication ? medicationName(s) : 'not told yet'}`,
    `Current dose: ${p.doseMg !== null ? `${p.doseMg} mg` : 'not told yet'}`,
    `Dose day and time: ${p.schedule ? scheduleText(p.schedule, 'en') : 'not told yet'}`,
    `Started on: ${p.startedOn ?? 'not told yet'}`,
    `Weight unit: ${p.weightUnit ?? 'not told yet'}`,
    `Insulin or a sulfonylurea: ${yesNo(p.insulinOrSU)}`,
    ...(p.otherMeds ? [`Other medicines: ${p.otherMeds}`] : []),
    `Course: ${p.course}`,
    `Check-ins: ${s.contact}`,
    `Records: ${s.records.doses.length} doses, ${s.records.weights.length} weights, ${s.records.symptoms.length} symptoms, ${s.records.questions.length} questions`,
    `Notes it made (${s.memory.length} of 20):`,
    ...s.memory.map((m, i) => `  ${i + 1}. ${m.text}`),
  ];
  return out.join('\n');
}

/** The page's "Delete" on one note of the panel, by its number there. */
export function forget(run: Run, number: number): Step {
  const note = run.state.memory[number - 1];
  if (!note) return { items: [], result: null, note: `There is no note ${number}.` };
  run.state = deleteMemory(run.state, note.id);
  return { items: [], result: null, note: `Deleted note ${number}: ${note.text}` };
}

/** The page's Export sheet: the three files, as name and text. */
export function exportFiles(run: Run): { name: string; text: string }[] {
  const names = exportNames(run.clockMs, run.tz);
  const profile = appProfile(run.state, run.tz);
  return [
    { name: names.json, text: JSON.stringify(buildBackup(profile, run.state.records, run.clockMs), null, 2) },
    { name: names.csv, text: buildCsv(profile, run.state.records) },
    { name: names.summary, text: doctorSummaryText(run.state, run.clockMs, run.tz) },
  ];
}

/** The page's "Show the summary in the chat". */
export function showSummary(run: Run): Step {
  const card = buildCard('doctor_summary', run.state, run.clockMs, run.tz);
  run.entries.push(card);
  return { items: [card], result: null };
}

/** What a step showed, as the tester reads it. Cards with a picture are named by the file the caller saved them to. */
export function render(items: ChatItem[], pictures: Map<ChatItem, string> = new Map()): string {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind === 'card') {
      out.push(`[card: ${item.card}] ${item.title}`);
      if (item.text) out.push(item.text.replace(/^/gm, '    '));
      const file = pictures.get(item);
      if (file) out.push(`    (picture: ${file})`);
      if (item.link) out.push(`    (link: ${item.link})`);
    } else if (item.kind === 'alert') {
      out.push(`[${item.card === 'crisis' ? 'CRISIS CARD' : 'WARNING CARD'}] ${item.title}`);
      out.push(`    ${item.body}`);
      if (item.calls.length) out.push(`    buttons: ${item.calls.join(', ')}`);
      if (item.warningButton) out.push(`    button: ${item.warningButton}`);
    } else out.push(line(item));
  }
  return out.join('\n');
}
