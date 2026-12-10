// Folds the built script and style into dist-sim/index.html, so the simulator is one file
// that opens from disk and loads nothing else. Fails when anything external is left.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist-sim');
const file = join(dist, 'index.html');
let html = readFileSync(file, 'utf8');

html = html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/g, (tag) => {
  const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
  if (!href) throw new Error(`inline-sim: stylesheet without href: ${tag}`);
  return `<style>${readFileSync(join(dist, href), 'utf8')}</style>`;
});
html = html.replace(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/g, (_tag, before, src, after) => {
  const code = readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  const attrs = `${before}${after}`.replace(/\bcrossorigin(="[^"]*")?/g, '').replace(/\s+/g, ' ').trim();
  return `<script ${attrs}>${code}</script>`;
});

const left = [...html.matchAll(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
if (left.length) throw new Error(`inline-sim: still loads ${left.join(', ')}`);
for (const call of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource']) {
  if (html.includes(call)) throw new Error(`inline-sim: the page contains a network call (${call})`);
}
if (!html.includes('<title>PlainDose chat test</title>')) throw new Error('inline-sim: the title is missing');

writeFileSync(file, html);
rmSync(join(dist, 'assets'), { recursive: true, force: true });
console.log(`inline-sim: dist-sim/index.html ok (${Math.round(html.length / 1024)} kB, one file, no network calls)`);
