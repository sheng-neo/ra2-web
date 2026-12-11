/**
 * The test bench on the command line. Each command acts on one run folder and prints what the
 * person would see; everything is also appended to <run>/transcript.md.
 *
 *   node dist-bench/bench.mjs new <run> [--start 2026-12-14T09:00] [--tz America/New_York] [--model <name>]
 *   node dist-bench/bench.mjs say <run> "<message>"
 *   node dist-bench/bench.mjs wait <run> <30m|3h|1d|next>
 *   node dist-bench/bench.mjs retry <run>
 *   node dist-bench/bench.mjs undo <run>
 *   node dist-bench/bench.mjs know <run>
 *   node dist-bench/bench.mjs forget <run> <note number>
 *   node dist-bench/bench.mjs export <run>
 *   node dist-bench/bench.mjs summary <run>
 *   node dist-bench/bench.mjs clock <run>
 *
 * The model is reached through the Claude command-line tool (`claude -p`), signed in on the
 * machine that runs the bench: the same family of model the test page asks. Each call is kept
 * in <run>/calls/ (what was sent and what came back). Pictures of the cards go to <run>/cards/
 * as SVG, and as PNG where a browser (Playwright) or macOS Quick Look can draw them.
 *
 * The bench differs from the page in one way a tester should know: the page sends the
 * conversation as separate turns; the command-line tool takes one message, so the bench sends
 * the conversation written out in that message.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zonedToUtc } from '../../../app/src/core/tz';
import type { SampleMessage } from '../../src/agent/prompt';
import type { SampleJson } from '../../src/agent/turn';
import type { ChatItem } from '../../src/agent/types';
import { clockLine, exportFiles, forget, newRun, render, retryLast, say, showSummary, undo, wait, whatIKnow, type Run, type Step } from './bench';

interface Config {
  model: string | null;
}

const SYSTEM = 'You are the language model behind a chat page. The message you get holds the page\'s standing instructions and blocks, then the conversation so far, then the new message. Answer the new message exactly as the instructions say.';

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

// ── The run folder ───────────────────────────────────────────────────────────

const runFile = (dir: string): string => join(dir, 'run.json');
const configFile = (dir: string): string => join(dir, 'config.json');

function load(dir: string): { run: Run; config: Config } {
  if (!existsSync(runFile(dir))) fail(`No run in ${dir}. Start one with: new ${dir}`);
  return { run: JSON.parse(readFileSync(runFile(dir), 'utf8')) as Run, config: JSON.parse(readFileSync(configFile(dir), 'utf8')) as Config };
}

function store(dir: string, run: Run): void {
  writeFileSync(runFile(dir), JSON.stringify(run));
}

// ── The model ────────────────────────────────────────────────────────────────

/** The conversation written out in one message. */
export function flatten(turns: SampleMessage[]): string {
  const [leading, ...rest] = turns;
  const last = rest.pop();
  const said = (t: SampleMessage): string => (t.role === 'assistant' ? `[YOU] ${t.content}` : t.content.startsWith('[PAGE NOTE]') ? t.content : `[PERSON] ${t.content}`);
  return [
    leading?.content ?? '',
    '',
    '=== THE CONVERSATION SO FAR, OLDEST FIRST ===',
    rest.length ? rest.map(said).join('\n') : '(nothing yet)',
    '',
    '=== THE NEW MESSAGE ===',
    last ? said(last) : '',
    '',
    'Write your answer to the new message now.',
  ].join('\n');
}

/** Reads a reply as the page runtime's json() does: the whole text, or a fenced block, as one JSON value. */
function readJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
    if (fenced) {
      try {
        return JSON.parse(fenced[1]);
      } catch {
        // fall through
      }
    }
  }
  throw { code: 'invalid_json', message: 'the reply held no JSON value', text };
}

function claudeSample(dir: string, config: Config): SampleJson {
  return async (turns) => {
    const prompt = flatten(turns);
    const args = ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--system-prompt', SYSTEM, ...(config.model ? ['--model', config.model] : [])];
    const started = Date.now();
    // Run outside any project, so no project notes reach the model.
    const r = spawnSync('claude', args, { input: prompt, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000, cwd: tmpdir() });
    const calls = join(dir, 'calls');
    mkdirSync(calls, { recursive: true });
    const n = String(readdirSync(calls).length + 1).padStart(4, '0');
    let text = '';
    let model = '';
    let error: string | null = null;
    if (r.error || r.status !== 0) error = `claude exited ${r.status ?? ''} ${r.error?.message ?? ''} ${r.stderr?.slice(0, 2000) ?? ''}`.trim();
    else {
      try {
        const out = JSON.parse(r.stdout) as { result?: string; is_error?: boolean; modelUsage?: Record<string, unknown> };
        text = out.result ?? '';
        model = Object.keys(out.modelUsage ?? {}).join(', ');
        if (out.is_error) error = `the model call reported an error: ${text.slice(0, 500)}`;
      } catch {
        error = `could not read the output of claude: ${r.stdout.slice(0, 500)}`;
      }
    }
    writeFileSync(join(calls, `${n}.json`), JSON.stringify({ seconds: (Date.now() - started) / 1000, model, prompt, reply: text, error }, null, 2));
    if (error) throw { code: 'upstream_error', message: error };
    return readJson(text);
  };
}

// ── Pictures ─────────────────────────────────────────────────────────────────

async function pngOf(svgFile: string, pngFile: string): Promise<boolean> {
  try {
    const require = createRequire(import.meta.url);
    const { chromium } = require('playwright') as { chromium: { launch: (o?: unknown) => Promise<{ newPage: (o?: unknown) => Promise<{ setContent: (h: string) => Promise<void>; locator: (s: string) => { screenshot: (o: unknown) => Promise<void> } }>; close: () => Promise<void> }> } };
    const browser = await chromium.launch();
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><body style="margin:0;background:#fff"><div id="c" style="display:inline-block;padding:12px">${readFileSync(svgFile, 'utf8')}</div></body>`);
    await page.locator('#c').screenshot({ path: pngFile });
    await browser.close();
    return true;
  } catch {
    // No browser here.
  }
  if (process.platform === 'darwin') {
    const out = resolve(pngFile, '..');
    const r = spawnSync('qlmanage', ['-t', '-s', '1200', '-o', out, svgFile], { encoding: 'utf8' });
    const made = `${svgFile.split('/').pop()}.png`;
    if (r.status === 0 && existsSync(join(out, made))) {
      spawnSync('mv', [join(out, made), pngFile]);
      return true;
    }
  }
  return false;
}

async function savePictures(dir: string, run: Run, items: ChatItem[]): Promise<Map<ChatItem, string>> {
  const out = new Map<ChatItem, string>();
  for (const item of items) {
    if (item.kind !== 'card' || !item.svg) continue;
    run.cards += 1;
    const base = join(dir, 'cards', `${String(run.cards).padStart(3, '0')}-${item.card}`);
    mkdirSync(join(dir, 'cards'), { recursive: true });
    writeFileSync(`${base}.svg`, item.svg);
    out.set(item, (await pngOf(`${base}.svg`, `${base}.png`)) ? `${base}.png` : `${base}.svg`);
  }
  return out;
}

// ── Commands ─────────────────────────────────────────────────────────────────

function parseDuration(text: string): number | 'next' {
  if (text === 'next') return 'next';
  const m = /^(\d+(?:\.\d+)?)(m|h|d)$/.exec(text);
  if (!m) fail(`Not a duration: ${text}. Use 30m, 3h, 1d or next.`);
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd'];
}

function option(args: string[], name: string): string | null {
  const at = args.indexOf(name);
  return at >= 0 ? (args[at + 1] ?? null) : null;
}

function print(dir: string, header: string, body: string): void {
  const text = `--- ${header} ---\n${body}`.trimEnd();
  process.stdout.write(`${text}\n`);
  appendFileSync(join(dir, 'transcript.md'), `\n\`\`\`\n${text}\n\`\`\`\n`);
}

async function main(argv: string[]): Promise<void> {
  const [command, dirArg, ...rest] = argv;
  if (!command || !dirArg) fail('Usage: bench <new|say|wait|retry|undo|know|forget|export|summary|clock> <run folder> ...');
  const dir = resolve(dirArg);

  if (command === 'new') {
    if (existsSync(runFile(dir))) fail(`${dir} already holds a run. Use another folder.`);
    mkdirSync(dir, { recursive: true });
    const tz = option(rest, '--tz') ?? 'America/New_York';
    const start = option(rest, '--start') ?? '2026-12-14T09:00';
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(start);
    if (!m) fail('--start is written 2026-12-14T09:00, the time on the run\'s own clock.');
    const run = newRun(zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), tz), tz);
    writeFileSync(configFile(dir), JSON.stringify({ model: option(rest, '--model') } satisfies Config));
    store(dir, run);
    writeFileSync(join(dir, 'transcript.md'), `# Test run\n\nStarted ${clockLine(run)} (${tz}).\n`);
    print(dir, clockLine(run), 'A new conversation. Nothing has been said yet.');
    return;
  }

  const { run, config } = load(dir);
  const sample = claudeSample(dir, config);
  let step: Step | null = null;
  let header = '';
  switch (command) {
    case 'say': {
      const text = rest.join(' ').trim();
      if (!text) fail('say needs a message.');
      step = await say(run, text, sample);
      header = clockLine(run);
      break;
    }
    case 'retry':
      step = await retryLast(run, sample);
      header = `${clockLine(run)} · try again`;
      break;
    case 'wait': {
      const before = clockLine(run);
      step = await wait(run, parseDuration(rest[0] ?? ''), sample);
      header = `${before} → ${clockLine(run)}`;
      break;
    }
    case 'undo':
      step = undo(run);
      header = `${clockLine(run)} · Undo button`;
      break;
    case 'summary':
      step = showSummary(run);
      header = `${clockLine(run)} · Show the summary`;
      break;
    case 'know':
      print(dir, `${clockLine(run)} · What I know`, whatIKnow(run));
      return;
    case 'forget':
      step = forget(run, Number(rest[0]));
      header = `${clockLine(run)} · Delete a note`;
      break;
    case 'export': {
      const out = join(dir, 'exports');
      mkdirSync(out, { recursive: true });
      const files = exportFiles(run);
      for (const f of files) writeFileSync(join(out, f.name), f.text);
      print(dir, `${clockLine(run)} · Export`, files.map((f) => `saved ${join(out, f.name)}`).join('\n'));
      return;
    }
    case 'clock':
      print(dir, clockLine(run), '');
      return;
    default:
      fail(`Unknown command: ${command}`);
  }
  const pictures = await savePictures(dir, run, step.items);
  store(dir, run);
  const body = [render(step.items, pictures), step.note ?? ''].filter(Boolean).join('\n');
  print(dir, header, body || '(nothing shown)');
}

main(process.argv.slice(2)).catch((e) => fail(`The bench broke: ${e instanceof Error ? (e.stack ?? e.message) : JSON.stringify(e)}`));
