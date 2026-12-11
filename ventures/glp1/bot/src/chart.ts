/**
 * The estimated medication level chart as one SVG picture, to send as an image.
 *
 * The points come from the app's own curve (core/pk.ts, exposureCurve) and the drawing follows
 * the app's chart (web/components/Curve.tsx): a solid line for what has happened, a dashed line
 * for the planned doses ahead, a line at 100, a tick for each logged dose with its day and amount,
 * a line at "now", and one line under the title that says the numbers are a relative level, not mg.
 * The picture carries its own light background, so it reads the same in a light and a dark chat.
 */
import type { CurvePoint } from '../../app/src/core/pk';
import { fmtDay } from '../../app/src/core/tz';
import { NEW, REUSED } from './templates';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function chartSvg(points: CurvePoint[], nowMs: number, doses: { atMs: number; mg: number }[], tz: string): string {
  const W = 360;
  const H = 240;
  const left = 30;
  const right = 12;
  // Room under the title for the line that says what the numbers are, and for the "now" label.
  const top = 60;
  // Two rows under the line: each dose's date and amount, then the first and last day.
  const bottom = 46;
  const t0 = points[0].tMs;
  const t1 = points[points.length - 1].tMs;
  const maxV = Math.max(110, ...points.map((p) => p.index));
  const x = (t: number): number => left + ((t - t0) / (t1 - t0)) * (W - left - right);
  const y = (v: number): number => H - bottom - (v / maxV) * (H - top - bottom);
  const f = (n: number): string => n.toFixed(1);
  const path = (ps: CurvePoint[]): string => ps.map((p, i) => `${i ? 'L' : 'M'}${f(x(p.tMs))},${f(y(p.index))}`).join('');
  const past = points.filter((p) => !p.projected);
  const future = points.filter((p) => p.projected);
  if (past.length && future.length) future.unshift(past[past.length - 1]);
  const base = H - bottom;
  const ink = '#1f2933';
  const soft = '#5b6672';
  const line = '#1d5fbf';
  const font = 'font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif"';
  const nowX = x(nowMs);
  // Each logged dose in the window gets its day and amount under its tick, unless it would run into the one before.
  const shown = doses.filter((d) => d.atMs >= t0 && d.atMs <= t1).sort((a, b) => a.atMs - b.atMs);
  const doseLabels: string[] = [];
  let lastLabelX = -Infinity;
  for (const d of shown) {
    const cx = Math.min(W - right - 30, Math.max(left + 30, x(d.atMs)));
    if (cx - lastLabelX < 64) continue;
    lastLabelX = cx;
    doseLabels.push(`<text x="${f(cx)}" y="${base + 14}" ${font} font-size="9.5" fill="${ink}" text-anchor="middle">${esc(`${shortDay(d.atMs, tz)} · ${fmtMgShort(d.mg)} mg`)}</text>`);
  }
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(REUSED.chartTitle)}">`,
    `<rect width="${W}" height="${H}" rx="10" fill="#ffffff"/>`,
    `<text x="${left}" y="22" ${font} font-size="13" font-weight="600" fill="${ink}">${esc(REUSED.chartTitle)}</text>`,
    `<text x="${left}" y="37" ${font} font-size="10" fill="${soft}">${esc(CHART_SCALE)}</text>`,
    `<line x1="${left}" x2="${W - right}" y1="${f(y(100))}" y2="${f(y(100))}" stroke="#c3cad2" stroke-width="1" stroke-dasharray="2 3"/>`,
    `<text x="${left - 5}" y="${f(y(100) + 3.5)}" ${font} font-size="10" fill="${soft}" text-anchor="end">100</text>`,
    `<text x="${left - 5}" y="${f(base + 3.5)}" ${font} font-size="10" fill="${soft}" text-anchor="end">0</text>`,
    `<line x1="${left}" x2="${W - right}" y1="${base}" y2="${base}" stroke="#c3cad2" stroke-width="1"/>`,
    ...shown.map((d) => `<line x1="${f(x(d.atMs))}" x2="${f(x(d.atMs))}" y1="${base}" y2="${base - 7}" stroke="${ink}" stroke-width="2"/>`),
    ...doseLabels,
    `<line x1="${f(nowX)}" x2="${f(nowX)}" y1="${top - 4}" y2="${base}" stroke="${soft}" stroke-width="1"/>`,
    `<text x="${f(nowX)}" y="${top - 8}" ${font} font-size="10" fill="${soft}" text-anchor="middle">${esc(NEW.chartNow)}</text>`,
    past.length > 1 ? `<path d="${path(past)}" fill="none" stroke="${line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '',
    future.length > 1 ? `<path d="${path(future)}" fill="none" stroke="${line}" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round"/>` : '',
    `<text x="${left}" y="${H - 9}" ${font} font-size="10" fill="${soft}">${esc(fmtDay(t0, tz, 'en'))}</text>`,
    `<text x="${W - right}" y="${H - 9}" ${font} font-size="10" fill="${soft}" text-anchor="end">${esc(fmtDay(t1, tz, 'en'))}</text>`,
    '</svg>',
  ];
  return parts.join('');
}

/** What the numbers on the chart are: a relative level, not an amount. Written for the bot, pending review. */
export const CHART_SCALE = 'Relative level, not mg. 100 = the usual high point on this dose.';

const fmtMgShort = (n: number): string => String(Math.round(n * 100) / 100);

/** "Dec 14", for the label under a dose. */
function shortDay(ms: number, tz: string): string {
  return fmtDay(ms, tz, 'en').split(', ')[1] ?? fmtDay(ms, tz, 'en');
}
