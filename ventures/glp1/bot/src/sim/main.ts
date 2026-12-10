/**
 * Chat simulator: the conversation core running in the page, for trying the conversations on a
 * phone before any chat platform is connected.
 *
 * The state is kept in memory, and in this browser's own storage when that is available.
 * This file makes no network request of any kind, and neither does the core.
 */
import { fmtDay, fmtTime } from '../../../app/src/core/tz';
import { handle, initialState, nextReminderMs } from '../engine';
import type { BotEvent, BotState, Reply } from '../types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** How far apart the clock ticks are while the clock is being moved forward. */
const STEP = 15 * MIN;
const STORE = 'plaindose-sim-v1';

type Entry = { kind: 'me'; text: string; pressed?: boolean } | { kind: 'bot'; reply: Reply } | { kind: 'stamp'; text: string };

interface Saved {
  state: BotState;
  offset: number;
  entries: Entry[];
}

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let state: BotState = initialState();
/** The simulated clock is the real clock plus this. */
let offset = 0;
let entries: Entry[] = [];

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const chat = el<HTMLElement>('chat');
const clock = el<HTMLElement>('clock');
const input = el<HTMLInputElement>('input');

const now = (): number => Date.now() + offset;
const stampText = (ms: number): string => `${fmtDay(ms, tz, 'en')}, ${fmtTime(ms, tz, 'en')}`;

function load(): void {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    const saved = JSON.parse(raw) as Saved;
    if (saved?.state?.v !== 1 || !Array.isArray(saved.entries)) return;
    state = saved.state;
    offset = Number(saved.offset) || 0;
    entries = saved.entries;
  } catch {
    // No storage, or something unreadable in it: start fresh, in memory.
  }
}

function save(): void {
  try {
    const saved: Saved = { state, offset, entries };
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    // Storage is optional.
  }
}

function download(file: NonNullable<Reply['file']>): void {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function node(tag: string, className: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function renderEntry(e: Entry): void {
  if (e.kind === 'stamp') {
    chat.appendChild(node('div', 'stamp', e.text));
    return;
  }
  if (e.kind === 'me') {
    chat.appendChild(node('div', e.pressed ? 'msg me pressed' : 'msg me', e.text));
    return;
  }
  const { reply } = e;
  if (reply.image) {
    const box = node('div', 'image');
    // The picture is SVG source made by the core (src/chart.ts), not by anyone outside this page.
    box.innerHTML = reply.image.svg;
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', reply.image.alt);
    chat.appendChild(box);
  }
  if (reply.file) {
    const file = reply.file;
    const b = node('button', 'file') as HTMLButtonElement;
    b.type = 'button';
    b.appendChild(node('span', '', file.name));
    b.appendChild(node('small', '', `${Math.max(1, Math.round(file.content.length / 1024))} kB · save`));
    b.addEventListener('click', () => download(file));
    chat.appendChild(b);
  } else {
    chat.appendChild(node('div', 'msg bot', reply.text));
  }
  if (reply.buttons?.length) {
    const row = node('div', 'buttons');
    for (const button of reply.buttons) {
      const b = node('button', 'chip', button.label) as HTMLButtonElement;
      b.type = 'button';
      b.addEventListener('click', () => {
        add({ kind: 'me', text: button.label, pressed: true });
        send({ type: 'button', id: button.id });
      });
      row.appendChild(b);
    }
    chat.appendChild(row);
  }
}

function add(e: Entry): void {
  entries.push(e);
  renderEntry(e);
  chat.scrollTop = chat.scrollHeight;
}

function renderAll(): void {
  chat.textContent = '';
  entries.forEach(renderEntry);
  chat.scrollTop = chat.scrollHeight;
  showClock();
}

function showClock(): void {
  clock.textContent = stampText(now());
}

function send(event: BotEvent): number {
  const result = handle(state, event, now(), tz);
  state = result.state;
  for (const reply of result.replies) add({ kind: 'bot', reply });
  save();
  return result.replies.length;
}

/** Moves the clock to `target`, ticking on the way, so every reminder in between is seen. */
function jumpTo(target: number): void {
  const real = Date.now();
  let t = real + offset;
  let stamped = false;
  while (t < target) {
    t = Math.min(target, t + STEP);
    offset = t - real;
    const sent = handle(state, { type: 'tick' }, t, tz);
    state = sent.state;
    if (sent.replies.length) {
      add({ kind: 'stamp', text: stampText(t) });
      for (const reply of sent.replies) add({ kind: 'bot', reply });
      stamped = t === target;
    }
  }
  if (!stamped) add({ kind: 'stamp', text: stampText(target) });
  save();
  showClock();
}

el('plus-hour').addEventListener('click', () => jumpTo(now() + HOUR));
el('plus-day').addEventListener('click', () => jumpTo(now() + DAY));
el('next-reminder').addEventListener('click', () => {
  // Make sure the core has seen the present before asking it what comes next.
  send({ type: 'tick' });
  const next = nextReminderMs(state, now(), tz);
  if (next === null) add({ kind: 'stamp', text: 'No reminder is planned.' });
  else jumpTo(next);
});
el('reset').addEventListener('click', () => {
  state = initialState();
  offset = 0;
  entries = [];
  try {
    localStorage.removeItem(STORE);
  } catch {
    // Storage is optional.
  }
  renderAll();
  input.focus();
});
el<HTMLFormElement>('composer').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  add({ kind: 'me', text });
  send({ type: 'text', text });
});

load();
renderAll();
// The real clock moves too: a reminder that comes due while the page is open is sent.
setInterval(() => {
  send({ type: 'tick' });
  showClock();
}, 20_000);
