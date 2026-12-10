// Folds the built script and style into dist-agent/index.html, so the agent test page is one
// file that loads nothing else. Fails when anything external is left, or when the page holds a
// network call of its own: the only way out of the page is the runtime's model capability.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist-agent');
const file = join(dist, 'index.html');
let html = readFileSync(file, 'utf8');

// PAGE_FORM=fragment writes the page without its own doctype, html, head and body tags, for a
// host that wraps a page in its own document. The default is a whole document, which also opens
// from disk. Done before the script is folded in, so no text inside the script is touched.
const fragment = process.env.PAGE_FORM === 'fragment';
if (fragment) {
  html = html
    .replace(/<!doctype html>\s*/i, '')
    .replace(/<\/?(?:html|head|body)\b[^>]*>\s*/gi, '')
    .replace(/<meta charset="[^"]*"\s*\/?>\s*/i, '')
    .replace(/<meta name="viewport"[^>]*>\s*/i, '');
}

html = html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/g, (tag) => {
  const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
  if (!href) throw new Error(`inline-agent: stylesheet without href: ${tag}`);
  return `<style>${readFileSync(join(dist, href), 'utf8')}</style>`;
});
html = html.replace(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/g, (_tag, before, src, after) => {
  const code = readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  const attrs = `${before}${after}`.replace(/\bcrossorigin(="[^"]*")?/g, '').replace(/\s+/g, ' ').trim();
  return `<script ${attrs}>${code}</script>`;
});

const left = [...html.matchAll(/<(?:script|link|img|iframe|video|audio|source|object|embed)\b[^>]*\b(?:src|href|data)="([^"]+)"/g)].map((m) => m[1]);
if (left.length) throw new Error(`inline-agent: still loads ${left.join(', ')}`);
if (/@import|url\(\s*['"]?(?:https?:)?\/\//.test(html)) throw new Error('inline-agent: the style loads something from another address');
for (const call of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'importScripts']) {
  if (html.includes(call)) throw new Error(`inline-agent: the page contains a network call (${call})`);
}
if (!html.includes('<title>PlainDose agent test</title>')) throw new Error('inline-agent: the title is missing');

writeFileSync(file, html);
rmSync(join(dist, 'assets'), { recursive: true, force: true });
console.log(`inline-agent: dist-agent/index.html ok (${Math.round(html.length / 1024)} kB, one file, no network calls${fragment ? ', written as a fragment' : ''})`);
