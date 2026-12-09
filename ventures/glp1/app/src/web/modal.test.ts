/**
 * Modal visibility, inert isolation, toast reachability, and Today curve tap target tests
 * in the full build (VITE_BUILD_PROFILE unset -> FULL).
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FULL, LAUNCH } from '../core/features';
import type { Profile } from '../core/types';
import { zonedToUtc } from '../core/tz';
import { addSymptom } from './actions';
import { Screens, visibleModals } from './App';
import { hasCopingCard } from './content/coping';
import { db } from './db';
import { derive, type Records } from './derive';
import { I18nProvider, translate } from './i18n';
import { msg } from './i18n/translate';
import { Today } from './screens/Today';
import { setUi, type UiState } from './store';

const TZ = 'America/New_York';
const NOW = zonedToUtc(2026, 11, 20, 12, 0, TZ);
const DAY = 86_400_000;

const profile: Profile = {
  id: 'me',
  lang: 'en',
  script: 'hans',
  region: 'US',
  weightUnit: 'lb',
  heightCm: 165,
  startWeightKg: 80,
  goalWeightKg: 68,
  birthYear: null,
  dayStartHour: 4,
  tz: TZ,
  safety: { kidneyOrLiver: false, pregnancy: false, insulinOrSU: false, eatingDisorder: false, under18: false },
  proteinMode: 'auto',
  proteinManualG: null,
  aiConsent: false,
  regimen: { drugId: 'tirzepatide', brand: 'Zepbound', doseAmount: 2.5, doseUnit: 'mg', schedule: { kind: 'weekly', weekday: 1, time: '21:00' }, status: 'escalating', weeksOnDoseAtStart: 1 },
  onboardedAt: 1,
  largeText: false,
};

const emptyUi: Pick<UiState, 'triage' | 'sheet' | 'coping' | 'guide' | 'localSheets'> = {
  triage: null,
  sheet: null,
  coping: null,
  guide: false,
  localSheets: 0,
};

afterEach(async () => {
  setUi({ toast: null, triage: null, sheet: null, coping: null, guide: false, localSheets: 0 });
  await db.symptoms.clear();
});

describe('visibleModals: only truly rendered modals mark the page inert', () => {
  it('full build: diarrhea and other symptoms without a coping card do not count as an open modal', () => {
    for (const id of ['diarrhea', 'hair_loss', 'injection_site', 'other', 'nonexistent']) {
      const m = visibleModals({ ...emptyUi, coping: id }, FULL, hasCopingCard);
      expect(m.copingOpen, id).toBe(false);
      expect(m.hasModal, id).toBe(false);
      expect(m.sheetObscured, id).toBe(false);
    }
    for (const id of ['nausea', 'vomiting', 'reflux', 'constipation', 'no_appetite', 'fatigue', 'dizziness']) {
      const m = visibleModals({ ...emptyUi, coping: id }, FULL, hasCopingCard);
      expect(m.copingOpen, id).toBe(true);
      expect(m.hasModal, id).toBe(true);
      expect(m.sheetObscured, id).toBe(false);
    }
  });

  it('launch build: disabled sheets, coping cards, and mild triage hits do not count as an open modal', () => {
    expect(visibleModals({ ...emptyUi, sheet: 'food' }, LAUNCH, hasCopingCard).hasModal).toBe(false);
    expect(visibleModals({ ...emptyUi, sheet: 'workout' }, LAUNCH, hasCopingCard).hasModal).toBe(false);
    expect(visibleModals({ ...emptyUi, coping: 'nausea' }, LAUNCH, hasCopingCard).hasModal).toBe(false);
    expect(visibleModals({ ...emptyUi, triage: { hits: [], rowId: null } }, LAUNCH, hasCopingCard).hasModal).toBe(false);
    expect(visibleModals({ ...emptyUi, triage: { hits: [{ id: 'pregnancy', level: 'contact' }], rowId: null } }, LAUNCH, hasCopingCard)).toMatchObject({
      triageOpen: false,
      hasModal: false,
      sheetObscured: false,
    });
    expect(visibleModals({ ...emptyUi, guide: true }, { ...LAUNCH, guideWarningSigns: false }, hasCopingCard)).toMatchObject({
      guideOpen: false,
      hasModal: false,
      sheetObscured: false,
    });
  });

  it('real modals in both builds count as open and obscure lower layers appropriately', () => {
    for (const sheet of ['dose', 'weight', 'symptom'] as const) {
      expect(visibleModals({ ...emptyUi, sheet }, LAUNCH, hasCopingCard)).toMatchObject({ sheetOpen: true, hasModal: true, sheetObscured: false });
    }
    expect(visibleModals({ ...emptyUi, sheet: 'food' }, FULL, hasCopingCard)).toMatchObject({ sheetOpen: true, hasModal: true, sheetObscured: false });
    expect(visibleModals({ ...emptyUi, sheet: 'workout' }, FULL, hasCopingCard)).toMatchObject({ sheetOpen: true, hasModal: true, sheetObscured: false });
    expect(visibleModals({ ...emptyUi, triage: { hits: [{ id: 'pregnancy', level: 'contact' }], rowId: null } }, FULL, hasCopingCard)).toMatchObject({
      triageOpen: true,
      hasModal: true,
      sheetObscured: true,
    });
    expect(visibleModals({ ...emptyUi, triage: { hits: [{ id: 'chest_or_faint', level: 'emergency' }], rowId: null } }, LAUNCH, hasCopingCard)).toMatchObject({
      triageOpen: true,
      hasModal: true,
      sheetObscured: true,
    });
    expect(visibleModals({ ...emptyUi, guide: true }, LAUNCH, hasCopingCard)).toMatchObject({
      guideOpen: true,
      hasModal: true,
      sheetObscured: true,
    });
    expect(visibleModals({ ...emptyUi, localSheets: 1 }, LAUNCH, hasCopingCard)).toMatchObject({
      hasModal: true,
      sheetObscured: false,
    });
  });
});

describe('full build rendering: mild diarrhea, FoodSheet Undo toast, and Today curve button', () => {
  it('logging mild diarrhea never sets a dead coping modal or marks the page inert', async () => {
    await addSymptom(profile, 'diarrhea', 1);
    const markup = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(markup).toContain('<div class="app-content">');
    expect(markup).not.toMatch(/<div class="app-content"[^>]*aria-hidden/);
    expect(markup).not.toMatch(/<div class="app-content"[^>]*inert/);

    // Even if ui.coping is forced directly to a symptom without a coping card, the page stays interactive.
    setUi({ coping: 'diarrhea' });
    const forced = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(forced).toContain('<div class="app-content">');
    expect(forced).not.toMatch(/<div class="app-content"[^>]*inert/);
  });

  it('logging mild nausea opens the coping sheet and marks the background page inert', async () => {
    await addSymptom(profile, 'nausea', 1);
    const markup = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(markup).toMatch(/<div class="app-content"[^>]*aria-hidden="true"[^>]*inert=""/);
    expect(markup).toContain('Nausea, feeling like throwing up');
  });

  it('isolates the policy from the page and toast, and leaves a covering alert accessible', () => {
    setUi({ sheet: 'privacy' });
    const policy = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(policy).toMatch(/<div class="app-content"[^>]*aria-hidden="true"[^>]*inert=""/);
    expect(policy).toMatch(/<div class="sheets-layer"[^>]*aria-hidden="true"[^>]*inert=""/);
    expect(policy).toContain('<div class="sheet-backdrop privacy">');
    expect(policy).toContain('aria-label="Privacy policy"');

    setUi({ triage: { hits: [{ id: 'chest_or_faint', level: 'emergency' }], rowId: null } });
    const covered = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(covered).toMatch(/<div class="sheet-backdrop privacy"[^>]*inert=""[^>]*aria-hidden="true"/);
    const alert = covered.match(/<div[^>]*role="alertdialog"[^>]*>/)?.[0];
    expect(alert).toBeDefined();
    expect(alert).not.toMatch(/inert|aria-hidden/);
  });

  it('keeps the Undo toast outside the inert page while FoodSheet is open, and hides it behind an alert', () => {
    setUi({
      sheet: 'food',
      toast: { id: 1, msg: msg('toast.food', { food: 'Egg', grams: 6 }), undo: () => undefined },
    });
    const withFood = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(withFood).toMatch(/<div class="app-content"[^>]*aria-hidden="true"[^>]*inert=""/);
    expect(withFood).toContain('<div class="sheets-layer">');
    const sheetsIdx = withFood.indexOf('<div class="sheets-layer">');
    const toastIdx = withFood.indexOf('class="toast"');
    const undoIdx = withFood.indexOf('>Undo</button>');
    expect(sheetsIdx).toBeGreaterThan(-1);
    expect(toastIdx).toBeGreaterThan(sheetsIdx);
    expect(undoIdx).toBeGreaterThan(toastIdx);

    // When a triage alert covers FoodSheet, the whole sheets-layer (including Toast) becomes inert.
    setUi({ triage: { hits: [{ id: 'chest_or_faint', level: 'emergency' }], rowId: null } });
    const withAlert = renderToStaticMarkup(createElement(Screens, { profile }));
    expect(withAlert).toMatch(/<div class="sheets-layer"[^>]*aria-hidden="true"[^>]*inert=""/);
  });

  it('keeps the medication-level disclaimer inside the Today curve button with aria-describedby', () => {
    const rec: Records = {
      doses: [{ id: 'd1', createdAt: NOW - DAY, updatedAt: NOW - DAY, deletedAt: null, occurredAt: NOW - DAY, tz: TZ, source: 'manual', drugId: 'tirzepatide', amount: 2.5, unit: 'mg', site: 'thigh_l' }],
      foods: [],
      weights: [],
      symptoms: [],
      workouts: [],
    };
    const d = derive(profile, rec, NOW, TZ);
    const markup = renderToStaticMarkup(
      createElement(I18nProvider, {
        lang: 'en',
        children: createElement(Today, { profile, d, now: NOW, onOpenTrends: () => undefined, onOpenMe: () => undefined }),
      }),
    );
    const btnMatch = markup.match(/<button type="button" class="card-btn"[^>]*aria-label="See the estimated medication level chart"[^>]*aria-describedby="([^"]+)"[^>]*>([\s\S]*?)<\/button>/);
    expect(btnMatch).not.toBeNull();
    const describedByIds = btnMatch![1].split(/\s+/);
    const btnInner = btnMatch![2];
    expect(btnInner).toContain(translate('en', 'today.curve.note'));
    for (const id of describedByIds) {
      expect(btnInner).toContain(`id="${id}"`);
    }
  });
});
