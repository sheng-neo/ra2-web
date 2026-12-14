/**
 * The two export files, in the app's formats (app/src/web/exportData.ts): the JSON backup the
 * app can restore, and the English CSV.
 *
 * The app's own functions cannot be called from here: they read the app's browser database.
 * So the two shapes are built again from the same core functions and the same column words.
 * A change to the app's export has to be repeated here; exportFiles.test.ts pins the shape.
 */
import { alertTitle, showsAlert } from '../../app/src/core/alert';
import { doseUnitLabel, regimenLabel } from '../../app/src/core/catalog';
import { siteLabel } from '../../app/src/core/schedule';
import { severityText, symptomLabel } from '../../app/src/core/symptoms';
import { hitOf } from '../../app/src/core/triage';
import type { Profile } from '../../app/src/core/types';
import { zonedParts } from '../../app/src/core/tz';
import { fromKg, unitLabel } from '../../app/src/core/units';
import { REUSED } from './templates';
import type { Records } from './types';

/** The app's backup file. The bot has no food and no workout records; their lists are empty. */
export interface Backup {
  app: 'glp1-companion';
  version: 1;
  exportedAt: number;
  profile: Profile | null;
  tables: { doses: unknown[]; foods: unknown[]; weights: unknown[]; symptoms: unknown[]; workouts: unknown[]; questions: unknown[] };
}

export function buildBackup(profile: Profile | null, rec: Records, nowMs: number): Backup {
  return {
    app: 'glp1-companion',
    version: 1,
    exportedAt: nowMs,
    profile,
    tables: { doses: rec.doses, foods: [], weights: rec.weights, symptoms: rec.symptoms, workouts: [], questions: rec.questions },
  };
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** All records as a spreadsheet: the app's English CSV, row for row. */
export function buildCsv(profile: Profile, rec: Records): string {
  const c = REUSED.csv;
  const rows: string[][] = [[c.date, c.time, c.tz, c.type, c.item, c.value, c.unit, c.note]];
  const pad = (n: number): string => String(n).padStart(2, '0');
  const when = (ms: number, tz: string): string[] => {
    const p = zonedParts(ms, tz);
    return [`${p.year}-${pad(p.month)}-${pad(p.day)}`, `${pad(p.hour)}:${pad(p.minute)}`];
  };
  const push = (r: { occurredAt: number; tz: string }, type: string, label: string, value: unknown, unit: string, note = ''): void => {
    rows.push([...when(r.occurredAt, r.tz), r.tz, type, label, String(value ?? ''), unit, note]);
  };
  const drugName = profile.regimen ? regimenLabel(profile.regimen, profile.region, 'en') : '';
  for (const r of rec.doses) push(r, c.dose, drugName, r.amount, doseUnitLabel(r.unit, 'en'), r.site ? siteLabel(r.site, 'en') : (r.note ?? ''));
  for (const r of rec.weights) push(r, c.weight, c.weight, Math.round(fromKg(r.kg, profile.weightUnit) * 10) / 10, unitLabel(profile.weightUnit, 'en'));
  for (const r of rec.symptoms) {
    // The title of the alert card that was shown (detail cards are off, as in the launch build).
    const hit = hitOf(r);
    const note = hit && showsAlert(hit, false) ? c.alert(alertTitle(hit, profile.region, 'en', false) ?? String(r.triageId)) : '';
    push(r, c.symptom, r.kind === 'other' ? String(r.note ?? '') : symptomLabel(r.kind, 'en'), r.gradeUnknown ? '' : r.grade, c.grade, r.gradeUnknown ? [severityText(r, 'en'), note].filter(Boolean).join('; ') : note);
  }
  for (const r of rec.questions) push(r, c.question, r.text, r.asked ? c.asked : c.notAsked, '');
  const [header, ...data] = rows;
  data.sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
  return '﻿' + [header, ...data].map((r) => r.map(csvCell).join(',')).join('\n');
}
