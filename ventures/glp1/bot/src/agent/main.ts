/**
 * The agent test page: a phone-sized chat in which a language model carries the conversation,
 * and the page keeps the state and does the safety work around it (turn.ts).
 *
 * The model is reached only through the page runtime's "sample" capability, and only when the
 * viewer does something: sends a message, presses "Try again", or moves the clock. Outside a
 * viewer there is no such capability; the page then says so and offers demo mode, a scripted
 * stand-in (demo.ts).
 *
 * Everything is kept in this browser's storage when that is available. The page itself opens no
 * connection of any kind; what the viewer types goes to the model through the runtime. Only when
 * the viewer turns the test log on does a copy of each turn also go to the page's own database
 * ("db"), which only the artifact's owner can read (testLog.ts).
 */
import { scheduleText } from '../../../app/src/core/schedule';
import { DAY, HOUR } from '../../../app/src/core/tz';
import { buildBackup, buildCsv } from '../exportFiles';
import { buildCard, doctorSummaryText, exportNames, warningCard } from './cards';
import { buildTestLog, byteSize, earlierDoc, PART_BYTES, turnRecord, visitDoc, type TurnRecord } from './testLog';
import { demoSample } from './demo';
import { failureCopy } from './errors';
import { buildKnowledge } from './knowledge';
import { proactiveInput } from './prompt';
import { deleteMemory, medicationName, undoLast } from './records';
import { appProfile, clone, initialState, shownUnit } from './state';
import { firstProactive } from './timeline';
import { runProactiveTurn, runUserTurn, stampText, type Failure, type SampleJson, type TurnDeps, type TurnResult } from './turn';
import type { AgentState, AlertItem, CardItem, ChatItem, ModelTier } from './types';

const STORE = 'plaindose-agent-v1';
const ENTRIES_KEPT = 300;
/** A card with more text than this opens folded. */
const LONG_CARD = 1200;
/** How far ahead "Next check-in" looks. */
const LOOK_AHEAD = 14 * DAY;

type Mode = 'connecting' | 'model' | 'unavailable' | 'demo';

interface Saved {
  state: AgentState;
  offset: number;
  entries: ChatItem[];
  tier: ModelTier;
  demo: boolean;
  /** The test log is on. */
  share?: boolean;
}

/** The collection of the test log. Only the artifact's owner reads or writes it (the page's db rules). */
const LOG_COLLECTION = 'testlog';

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let state: AgentState = initialState();
/** The simulated clock is the real clock plus this. */
let offset = 0;
let entries: ChatItem[] = [];
let tier: ModelTier = 'default';
let demo = false;
let mode: Mode = 'connecting';
let sample: PlainDoseSample | null = null;
let downloads: PlainDoseDownloads | null = null;
let busy = false;
let stopper: AbortController | null = null;
/** The message of a failed call, for "Try again". */
let lastFailed: { text: string } | null = null;
let whyUnavailable = '';
/** The page's own database, for the test log. Null: not in this view. */
let db: PlainDoseDb | null = null;
/** The person turned the test log on. */
let share = false;
/** This opening of the page: one test-log document, in parts. */
const visit = { id: `v${Date.now().toString(36)}`, started: Date.now(), part: 1, turns: [] as TurnRecord[] };
/** What was shown since the last test-log record. */
let unsent: ChatItem[] = [];
/** Test-log writes, one at a time, in order. */
let writing: Promise<void> = Promise.resolve();

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const chat = el<HTMLElement>('chat');
const input = el<HTMLInputElement>('input');

const now = (): number => Date.now() + offset;

// ── Storage ──────────────────────────────────────────────────────────────────

function load(): void {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<Saved>;
    if (saved?.state?.v !== 1 || !Array.isArray(saved.entries)) return;
    state = { ...initialState(), ...saved.state };
    offset = Number(saved.offset) || 0;
    entries = saved.entries;
    tier = saved.tier === 'quick' ? 'quick' : 'default';
    demo = saved.demo === true;
    share = saved.share === true;
  } catch {
    // No storage, or something unreadable in it: start fresh, in memory.
  }
}

function save(): void {
  try {
    if (entries.length > ENTRIES_KEPT) entries = entries.slice(-ENTRIES_KEPT);
    const saved: Saved = { state, offset, entries, tier, demo, share };
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    // Storage is optional.
  }
}

// ── Drawing ──────────────────────────────────────────────────────────────────

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = node('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function alertNode(item: AlertItem): HTMLElement {
  const box = node('section', item.card === 'crisis' ? 'alert crisis' : 'alert');
  box.setAttribute('role', 'alert');
  box.appendChild(node('h3', '', item.title));
  box.appendChild(node('p', '', item.body));
  if (item.calls.length) box.appendChild(node('p', 'calls', item.calls.join('\n')));
  if (item.warningButton) box.appendChild(button('chip', item.warningButton, () => add(warningCard(state))));
  return box;
}

function cardNode(item: CardItem): HTMLElement {
  const box = node('section', 'card');
  // The chart carries its title inside the picture.
  if (!item.svg) box.appendChild(node('h3', '', item.title));
  if (item.svg) {
    const picture = node('div', 'image');
    // The picture is SVG source made by this page's own code (src/chart.ts) from the person's numbers.
    picture.innerHTML = item.svg;
    picture.setAttribute('role', 'img');
    picture.setAttribute('aria-label', item.title);
    box.appendChild(picture);
  }
  const text = node('p', 'text', item.text);
  box.appendChild(text);
  if (item.text.length > LONG_CARD) {
    // A long card opens folded, with its own button to read all of it.
    text.classList.add('folded');
    const more = button('ctl', 'Show all of it', () => {
      const folded = text.classList.toggle('folded');
      more.textContent = folded ? 'Show all of it' : 'Show less';
    });
    box.appendChild(more);
  }
  if (item.link && item.link.startsWith('https://')) {
    const a = node('a', '', item.link);
    a.href = item.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    box.appendChild(a);
  }
  const file = item.file;
  if (file && downloads) box.appendChild(button('ctl', 'Save as a file', () => void saveFile(file.name, file.content)));
  return box;
}

function entryNode(item: ChatItem, isLastReceipt: boolean): HTMLElement {
  switch (item.kind) {
    case 'me':
      return node('div', 'msg me', item.text);
    case 'agent': {
      const bubble = node('div', item.replaced ? 'msg bot fixed' : 'msg bot');
      if (item.replaced) bubble.appendChild(node('span', 'tag', 'Fixed reply'));
      else if (item.first) bubble.appendChild(node('span', 'tag', item.first === 'reminder' ? 'Reminder' : 'Check-in'));
      bubble.appendChild(document.createTextNode(item.text));
      return bubble;
    }
    case 'alert':
      return alertNode(item);
    case 'card':
      return cardNode(item);
    case 'receipt': {
      const box = node('div', 'receipt');
      box.appendChild(node('span', 'tag', 'Saved by the page'));
      const list = node('ul', '');
      for (const line of item.lines) list.appendChild(node('li', '', line));
      box.appendChild(list);
      if (item.undo && isLastReceipt && state.undo.length > 0) box.appendChild(button('ctl', 'Undo the last entry', undoFromButton)).dataset.role = 'undo';
      return box;
    }
    case 'notice':
      return node('div', 'notice', item.text);
    case 'stamp':
      return node('div', 'stamp', item.text);
    case 'error': {
      const box = node('div', 'error');
      box.appendChild(node('span', '', item.text));
      if (item.retry && lastFailed && entries[entries.length - 1] === item) box.appendChild(button('ctl', 'Try again', () => void retry())).dataset.role = 'retry';
      if (item.detail) {
        // What came back, as plain text, folded: for the person to copy and send to us.
        const more = node('details', 'detail');
        more.appendChild(node('summary', '', 'Details'));
        more.appendChild(node('pre', '', item.detail));
        box.appendChild(more);
      }
      return box;
    }
  }
}

function renderAll(): void {
  chat.textContent = '';
  let lastReceipt = -1;
  entries.forEach((e, i) => {
    if (e.kind === 'receipt') lastReceipt = i;
  });
  entries.forEach((e, i) => chat.appendChild(entryNode(e, i === lastReceipt)));
  chat.scrollTop = chat.scrollHeight;
  showClock();
  showMode();
}

/** Shows the newest entry: the end of the list, or the top of the entry when it is taller than the window. */
function reveal(newest: HTMLElement): void {
  if (newest.offsetHeight > chat.clientHeight - 24) chat.scrollTop = newest.offsetTop - chat.offsetTop - 8;
  else chat.scrollTop = chat.scrollHeight;
}

function add(item: ChatItem): void {
  entries.push(item);
  if (share) unsent.push(item);
  // "Try again" belongs to the newest entry only, and "Undo" to the newest list of saved entries.
  for (const old of chat.querySelectorAll(item.kind === 'receipt' ? '[data-role="undo"], [data-role="retry"]' : '[data-role="retry"]')) old.remove();
  const newest = entryNode(item, item.kind === 'receipt');
  chat.appendChild(newest);
  reveal(newest);
  save();
}

function showClock(): void {
  el('clock').textContent = stampText(now(), tz);
}

function showMode(): void {
  const status = el('status');
  el('unavailable').hidden = mode !== 'unavailable';
  el('demo-banner').hidden = mode !== 'demo';
  el('unavailable-text').textContent = `The model is unavailable here${whyUnavailable ? ` (${whyUnavailable})` : ''}, so the agent cannot reply. Danger signs still show their card. Demo mode runs the rest of the page with scripted replies.`;
  status.textContent =
    mode === 'connecting'
      ? 'Looking for the model...'
      : mode === 'model'
        ? `A test of a conversational agent. What you type is sent to a language model. Records stay in this browser${share && db ? ', and each turn is copied to the test log' : ''}. Drafts, not medical advice.`
        : mode === 'demo'
          ? 'A test of a conversational agent. Nothing leaves this page in demo mode.'
          : 'A test of a conversational agent. Records stay in this browser.';
  el('tier-quick').setAttribute('aria-pressed', String(tier === 'quick'));
  el('tier-default').setAttribute('aria-pressed', String(tier === 'default'));
  showShare();
}

// ── The test log ─────────────────────────────────────────────────────────────

function showShare(): void {
  const bar = el('share-bar');
  bar.hidden = db === null || mode === 'connecting' || mode === 'unavailable';
  el('share-text').textContent = share
    ? 'Test log on: each turn is copied for Claude to review. Only you, the page owner, can read it.'
    : 'Test log off: Claude cannot see this conversation. Turn it on to let Claude review it. Only you, the page owner, can read the log.';
  el('share-toggle').textContent = share ? 'Turn off' : 'Turn on';
}

/** Writes one test-log document. A passing fault is tried once more; anything else turns the log off. */
async function putDoc(id: string, body: Record<string, unknown>): Promise<void> {
  const store = db;
  if (!store || !share) return;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await store.collection(LOG_COLLECTION).doc(id).set(body);
      return;
    } catch (e) {
      const code = typeof e === 'object' && e !== null ? String((e as { code?: unknown }).code ?? '') : '';
      if (code === 'unavailable' && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 1000));
        continue;
      }
      share = false;
      unsent = [];
      save();
      showMode();
      add({ kind: 'notice', text: `The test log could not be saved${code ? ` (${code})` : ''}, so it is off now. Export, then "Copy the test log", still works.` });
      return;
    }
  }
}

async function writeVisit(): Promise<void> {
  if (!db || !share) return;
  const info = { nowMs: now(), tz, tier, mode, wall: Date.now() };
  let body = visitDoc(visit, state, info);
  // The turns before the newest are already in the current part: the newest starts the next one.
  if (byteSize(body) > PART_BYTES && visit.turns.length > 1) {
    const newest = visit.turns.pop() as TurnRecord;
    visit.part += 1;
    visit.turns = [newest];
    body = visitDoc(visit, state, info);
  }
  await putDoc(`${visit.id}-p${visit.part}`, body);
}

/** After each turn: one record of what was shown and what the model gave back. */
function recordTurn(before: AgentState, failure: Failure | null, withheld?: TurnResult['withheld']): void {
  if (!share || !db) return;
  visit.turns.push(turnRecord(unsent, before, state, failure, Date.now(), now(), withheld));
  unsent = [];
  writing = writing.then(writeVisit);
}

function shareOn(): void {
  if (!db || busy) return;
  share = true;
  unsent = [];
  save();
  showMode();
  // Everything from before, in one document of its own.
  if (entries.length) {
    const log = buildTestLog(entries, state, { nowMs: now(), tz, tier, mode });
    writing = writing.then(() => putDoc(`${visit.id}-earlier`, earlierDoc(log, Date.now())));
  }
  add({ kind: 'notice', text: 'The test log is on. Claude can review this conversation, including what came before.' });
  recordTurn(state, null);
}

function shareOff(): void {
  share = false;
  unsent = [];
  save();
  showMode();
  add({ kind: 'notice', text: 'The test log is off. What was already copied stays in it.' });
}

function setBusy(on: boolean, text = 'Thinking...'): void {
  busy = on;
  el('busy').hidden = !on;
  el('busy-text').textContent = text;
  for (const id of ['send', 'plus-hour', 'next-checkin', 'plus-day', 'reset', 'tier-quick', 'tier-default', 'demo-on', 'demo-off']) el<HTMLButtonElement>(id).disabled = on;
  if (on) chat.scrollTop = chat.scrollHeight;
}

// ── The model ────────────────────────────────────────────────────────────────

/** Stands in while there is no model: the call fails at once, and the page says why. */
const noModel: SampleJson = () => Promise.reject({ code: 'capability_disabled', message: 'no model in this view' });

function currentSample(): SampleJson {
  if (mode === 'demo') return demoSample;
  const real = sample;
  if (mode === 'model' && real) return (turns, options) => real.json(turns, options);
  return noModel;
}

let connected: Promise<void> = Promise.resolve();

/**
 * The call the turn code makes. A message sent while the page is still looking for the model
 * waits here, after the danger rules have already run and shown their card. Stop ends the wait.
 */
const viaConnection: SampleJson = async (turns, options) => {
  const cancelled = { code: 'cancelled', message: 'stopped' };
  const stopped = new Promise<never>((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(cancelled)));
  await Promise.race([connected, stopped]);
  if (options.signal?.aborted) throw cancelled;
  return currentSample()(turns, options);
};

function connect(): void {
  const runtime = window.claude;
  if (!runtime || typeof runtime.use !== 'function') {
    whyUnavailable = 'this page is open outside its viewer';
    mode = demo ? 'demo' : 'unavailable';
    showMode();
    return;
  }
  mode = demo ? 'demo' : 'connecting';
  connected = runtime
    .use('sample')
    .then((fn) => {
      sample = fn && typeof fn.json === 'function' ? fn : null;
    })
    .catch(() => {
      sample = null;
    })
    .then(() => {
      if (!sample) whyUnavailable = 'this view cannot reach it';
      if (mode !== 'demo') mode = sample ? 'model' : 'unavailable';
      showMode();
    });
  runtime
    .use('db')
    .then((d) => {
      db = d && typeof d.collection === 'function' ? d : null;
    })
    .catch(() => {
      db = null;
    })
    .then(() => showMode());
  runtime
    .use('downloads')
    .then((d) => {
      downloads = d && typeof d.save === 'function' ? d : null;
    })
    .catch(() => {
      downloads = null;
    })
    .then(() => renderAll());
}

function deps(extra: Partial<TurnDeps> = {}): TurnDeps {
  stopper = new AbortController();
  return { sample: viaConnection, nowMs: now(), tz, tier, signal: stopper.signal, emit: (item) => add(item), onWriting: () => setBusy(true, 'Writing...'), ...extra };
}

function showFailure(f: Failure, canRetry: boolean): void {
  const copy = failureCopy(f.code, f.reason);
  if (copy.kind === 'unavailable') {
    // The model cannot be used in this view: say so once, in the header, and stop offering it.
    sample = null;
    mode = 'unavailable';
    whyUnavailable = f.code === 'not_granted' ? 'it was not allowed for this page' : 'this view cannot use it';
    add({ kind: 'error', text: copy.text, retry: false });
    return;
  }
  if (copy.kind === 'stopped') add({ kind: 'notice', text: copy.text });
  else add({ kind: 'error', text: copy.text, retry: canRetry && copy.kind === 'retry', ...(f.detail ? { detail: f.detail } : {}) });
}

async function finish(run: Promise<TurnResult>, failed: { text: string } | null): Promise<void> {
  const before = state;
  let result: TurnResult;
  try {
    result = await run;
  } catch {
    // The turn code itself broke. Nothing was saved; the person can go on.
    setBusy(false);
    add({ kind: 'error', text: 'Something went wrong inside this page. Nothing was saved.', retry: false });
    recordTurn(before, { code: 'page_error' });
    return;
  }
  state = result.state;
  setBusy(false);
  lastFailed = result.failure ? failed : null;
  if (result.failure) {
    if (result.failure.code === 'cancelled' && failed && !input.value) input.value = failed.text;
    showFailure(result.failure, failed !== null);
  }
  showMode();
  save();
  recordTurn(before, result.failure, result.withheld);
  input.focus();
}

async function send(text: string, again = false): Promise<void> {
  if (busy) return;
  if (!again) add({ kind: 'me', text });
  setBusy(true);
  await finish(runUserTurn(state, text, deps({ retry: again })), { text });
}

async function retry(): Promise<void> {
  const failed = lastFailed;
  if (!failed || busy) return;
  await send(failed.text, true);
}

// ── The clock ────────────────────────────────────────────────────────────────

/** Moves the clock to `target`. If the agent has a reason to write first on the way, it writes once. */
async function jumpTo(target: number): Promise<void> {
  if (busy) return;
  const from = now();
  const ids = buildKnowledge(state.profile).ids;
  const due = firstProactive((t) => proactiveInput(state, t, tz, ids), from, target);
  offset += target - from;
  showClock();
  if (!due) {
    add({ kind: 'stamp', text: stampText(target, tz) });
    return;
  }
  setBusy(true);
  await finish(runProactiveTurn(state, due, deps({ nowMs: due.atMs })), null);
  if (target - due.atMs > 15 * 60_000) add({ kind: 'stamp', text: stampText(target, tz) });
}

async function nextCheckIn(): Promise<void> {
  if (busy) return;
  const from = now();
  const ids = buildKnowledge(state.profile).ids;
  const due = firstProactive((t) => proactiveInput(state, t, tz, ids), from, from + LOOK_AHEAD);
  if (!due) {
    add({ kind: 'notice', text: state.medicationSetAt === null ? 'No check-in is planned yet. The agent starts checking in once it knows your medication.' : 'No check-in is planned in the next 14 days.' });
    return;
  }
  await jumpTo(due.atMs);
}

// ── Page actions that need no model ──────────────────────────────────────────

function undoFromButton(): void {
  if (busy) return;
  const next = clone(state);
  const what = undoLast(next, tz);
  if (!what) return;
  next.pageNotes.push(`The person pressed "Undo" on the page: this entry was removed: ${what}.`);
  state = next;
  add({ kind: 'receipt', lines: [`Removed · ${what}`], undo: state.undo.length > 0 });
}

async function saveFile(filename: string, data: string): Promise<void> {
  if (!downloads) return;
  try {
    await downloads.save({ filename, data });
  } catch (e) {
    const code = typeof e === 'object' && e !== null ? String((e as { code?: unknown }).code) : '';
    // "declined" is the viewer's own choice: nothing to say.
    if (code !== 'declined') add({ kind: 'notice', text: code === 'rate_limited' ? 'A save is already waiting for your answer. Finish that one first.' : 'The file could not be saved from this view.' });
  }
}

function openSheet(title: string, fill: (content: HTMLElement) => void): void {
  el('sheet-title').textContent = title;
  const content = el('sheet-content');
  content.textContent = '';
  fill(content);
  el('sheet').hidden = false;
  el<HTMLButtonElement>('sheet-close').focus();
}

function closeSheet(): void {
  el('sheet').hidden = true;
}

function fact(list: HTMLElement, label: string, value: string): void {
  const li = node('li', '');
  li.appendChild(node('span', '', label));
  li.appendChild(node('span', '', value));
  list.appendChild(li);
}

function fillKnow(content: HTMLElement): void {
  const p = state.profile;
  const yesNo = (v: boolean | null): string => (v === null ? 'not told yet' : v ? 'yes' : 'no');
  content.appendChild(node('p', '', 'Before each reply the agent is given this list, your records and the last few messages. It knows nothing else about you.'));
  content.appendChild(node('h3', '', 'From our conversation'));
  const facts = node('ul', 'facts');
  fact(facts, '18 or older', yesNo(p.adult));
  fact(facts, 'Medication', p.medication ? medicationName(state) : 'not told yet');
  fact(facts, 'Current dose', p.doseMg !== null ? `${p.doseMg} mg` : 'not told yet');
  fact(facts, 'Dose day and time', p.schedule ? scheduleText(p.schedule, 'en') : 'not told yet');
  fact(facts, 'Started on', p.startedOn ?? 'not told yet');
  fact(facts, 'Weight unit', p.weightUnit ?? `not told yet (shown in ${shownUnit(p)})`);
  fact(facts, 'Insulin or a sulfonylurea', yesNo(p.insulinOrSU));
  if (p.otherMeds) fact(facts, 'Other medicines', p.otherMeds);
  fact(facts, 'Course', { active: 'taking it', paused: 'paused', stopped: 'stopped' }[p.course]);
  fact(facts, 'Check-ins', { less: 'fewer', normal: 'the usual number', more: 'more' }[state.contact]);
  const many = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  fact(facts, 'Records', `${many(state.records.doses.length, 'dose')}, ${many(state.records.weights.length, 'weight')}, ${many(state.records.symptoms.length, 'symptom')}, ${many(state.records.questions.length, 'question')}`);
  content.appendChild(facts);
  content.appendChild(node('p', 'note', 'To change one of these, tell the agent in the chat.'));
  content.appendChild(node('h3', '', `Notes it made (${state.memory.length} of 20)`));
  if (!state.memory.length) content.appendChild(node('p', '', 'No notes yet.'));
  const notes = node('ul', 'notes');
  for (const m of [...state.memory].reverse()) {
    const li = node('li', '');
    li.appendChild(node('span', '', m.text));
    li.appendChild(
      button('ctl', 'Delete', () => {
        // While a reply is on its way the state belongs to that turn.
        if (busy) return;
        state = deleteMemory(state, m.id);
        save();
        openSheet('What I know about you', fillKnow);
      }),
    );
    notes.appendChild(li);
  }
  if (state.memory.length) content.appendChild(notes);
}

function fillExport(content: HTMLElement): void {
  const names = exportNames(now(), tz);
  const profile = appProfile(state, tz);
  if (downloads) {
    content.appendChild(node('p', '', 'Each file is offered to you to save. Nothing is sent anywhere.'));
    content.appendChild(button('ctl', `Backup (${names.json})`, () => void saveFile(names.json, JSON.stringify(buildBackup(profile, state.records, now())))));
    content.appendChild(button('ctl', `Spreadsheet (${names.csv})`, () => void saveFile(names.csv, buildCsv(profile, state.records))));
    content.appendChild(button('ctl', `Summary for a doctor visit (${names.summary})`, () => void saveFile(names.summary, doctorSummaryText(state, now(), tz))));
  }
  content.appendChild(button('ctl', 'Show the summary in the chat', () => {
    closeSheet();
    add(buildCard('doctor_summary', state, now(), tz));
  }));

  // The test log: everything in this test conversation, for the person to send to the team.
  content.appendChild(node('h3', '', 'Test log'));
  content.appendChild(node('p', 'note', 'This whole conversation and what the agent was given, as text. It holds everything you wrote: send it only to people you want to read it.'));
  const log = buildTestLog(entries, state, { nowMs: now(), tz, tier, mode });
  const box = node('textarea', 'log') as HTMLTextAreaElement;
  box.readOnly = true;
  box.value = log;
  box.setAttribute('aria-label', 'Test log');
  const copied = node('p', 'note', '');
  const copy = button('ctl', 'Copy the test log', () => {
    // Copying can be blocked in this view; the text can then be selected by hand.
    box.focus();
    box.select();
    box.setSelectionRange(0, log.length);
    const done = (ok: boolean): void => {
      copied.textContent = ok ? 'Copied. Paste it where you want to send it.' : 'Copying is blocked here. Press and hold in the box, choose Select All, then Copy.';
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(log).then(() => done(true), () => done(document.execCommand?.('copy') ?? false));
    else done(document.execCommand?.('copy') ?? false);
  });
  content.appendChild(copy);
  if (downloads) content.appendChild(button('ctl', `Save the test log (${names.log})`, () => void saveFile(names.log, log)));
  content.appendChild(copied);
  content.appendChild(box);
}

// ── Wiring ───────────────────────────────────────────────────────────────────

el('plus-hour').addEventListener('click', () => void jumpTo(now() + HOUR));
el('plus-day').addEventListener('click', () => void jumpTo(now() + DAY));
el('next-checkin').addEventListener('click', () => void nextCheckIn());
el('stop').addEventListener('click', () => stopper?.abort());
el('know').addEventListener('click', () => openSheet('What I know about you', fillKnow));
el('export').addEventListener('click', () => openSheet('Export', fillExport));
el('sheet-close').addEventListener('click', closeSheet);
el('sheet').addEventListener('click', (ev) => {
  if (ev.target === el('sheet')) closeSheet();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeSheet();
});
el('reset').addEventListener('click', () => {
  el('reset-confirm').hidden = false;
});
el('reset-no').addEventListener('click', () => {
  el('reset-confirm').hidden = true;
});
el('reset-yes').addEventListener('click', () => {
  state = initialState();
  offset = 0;
  entries = [];
  lastFailed = null;
  try {
    localStorage.removeItem(STORE);
  } catch {
    // Storage is optional.
  }
  el('reset-confirm').hidden = true;
  renderAll();
  save();
  input.focus();
});
el('share-toggle').addEventListener('click', () => (share ? shareOff() : shareOn()));
el('demo-on').addEventListener('click', () => {
  demo = true;
  mode = 'demo';
  showMode();
  add({ kind: 'notice', text: 'Demo mode is on. Replies are scripted, not from a model. Try: "hi", "yes I am 34", "Zepbound 2.5 mg, Mondays at 9 pm", "took my shot, left thigh", "182.4 lb", "a bit nauseous", "show my chart", "can I skip a dose?".' });
});
el('demo-off').addEventListener('click', () => {
  demo = false;
  mode = sample ? 'model' : 'unavailable';
  showMode();
  add({ kind: 'notice', text: sample ? 'Demo mode is off. Replies now come from the model.' : 'Demo mode is off.' });
});
for (const [id, value] of [
  ['tier-quick', 'quick'],
  ['tier-default', 'default'],
] as const) {
  el(id).addEventListener('click', () => {
    tier = value;
    showMode();
    save();
  });
}
el<HTMLFormElement>('composer').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  input.value = '';
  void send(text);
});

load();
connect();
renderAll();
// Only the clock on the screen moves by itself. The agent never writes without the viewer doing something.
setInterval(showClock, 20_000);
