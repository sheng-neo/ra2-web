import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalNotificationSchema } from '@capacitor/local-notifications';
import { langOrDefault } from '../core/i18n';
import { MAX_REMINDERS, reminderHorizon, reminderText, reminderTimes } from '../core/reminders';
import type { Schedule } from '../core/schedule';
import { fmtWhen, zonedToUtc } from '../core/tz';
import type { DoseEvent, Profile } from '../core/types';
import { addDose, deleteRecord, updateProfile } from './actions';
import { db } from './db';
import { derive, type Records } from './derive';
import { buildBackup, importBackup } from './exportData';
import { I18nProvider, translate } from './i18n';
import {
  cancelAllReminders,
  configureRemindersForTest,
  disablePhoneReminders,
  enablePhoneReminders,
  flushReminders,
  getReminderState,
  isPhoneRemindersAvailable,
  startReminders,
  syncReminders,
  type LocalNotificationsAdapter,
} from './reminders';
import { Me } from './screens/Me';
import { setUi, useUi } from './store';
import { wipeAllData } from './wipe';

const NY = 'America/New_York';
const at = (y: number, mo: number, d: number, h: number, mi = 0) => zonedToUtc(y, mo, d, h, mi, NY);
const NOW = at(2026, 12, 2, 10, 0); // Wednesday 10:00 AM New York

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'me',
    lang: 'en',
    script: 'hans',
    region: 'US',
    weightUnit: 'lb',
    heightCm: null,
    startWeightKg: 90,
    goalWeightKg: 78,
    birthYear: null,
    dayStartHour: 4,
    tz: NY,
    safety: { kidneyOrLiver: false, pregnancy: false, insulinOrSU: false, eatingDisorder: false, under18: false },
    proteinMode: 'auto',
    proteinManualG: null,
    aiConsent: null,
    regimen: {
      drugId: 'tirzepatide',
      brand: 'Zepbound',
      doseAmount: 2.5,
      doseUnit: 'mg',
      schedule: { kind: 'weekly', weekday: 0, time: '21:00' }, // Sundays 9:00 PM
      status: 'escalating',
      weeksOnDoseAtStart: 1,
    },
    onboardedAt: NOW - 86_400_000,
    largeText: false,
    ...overrides,
  };
}

interface FakePlugin extends LocalNotificationsAdapter {
  calls: string[];
  pending: LocalNotificationSchema[];
  permission: 'granted' | 'denied' | 'prompt';
  requestResult: 'granted' | 'denied';
}

function createFakePlugin(opts?: {
  permission?: 'granted' | 'denied' | 'prompt';
  requestResult?: 'granted' | 'denied';
  initialPending?: LocalNotificationSchema[];
  withCancelAll?: boolean;
}): FakePlugin {
  const fake: FakePlugin = {
    calls: [],
    pending: [...(opts?.initialPending ?? [])],
    permission: opts?.permission ?? 'prompt',
    requestResult: opts?.requestResult ?? 'granted',
    async checkPermissions() {
      fake.calls.push('checkPermissions');
      return { display: fake.permission };
    },
    async requestPermissions() {
      fake.calls.push('requestPermissions');
      fake.permission = fake.requestResult;
      return { display: fake.requestResult };
    },
    async schedule({ notifications }) {
      fake.calls.push(`schedule:${notifications.length}`);
      fake.pending = [...fake.pending, ...notifications];
      return { notifications: notifications.map((n) => ({ id: n.id })) };
    },
    async getPending() {
      fake.calls.push('getPending');
      return {
        notifications: fake.pending.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          schedule: n.schedule,
        })),
      };
    },
    async cancel({ notifications }) {
      fake.calls.push(`cancel:${notifications.length}`);
      const ids = new Set(notifications.map((n) => n.id));
      fake.pending = fake.pending.filter((n) => !ids.has(n.id));
    },
  };
  if (opts?.withCancelAll !== false) {
    fake.cancelAll = async () => {
      fake.calls.push('cancelAll');
      fake.pending = [];
    };
  }
  return fake;
}

function renderMe(profile: Profile, doses: DoseEvent[] = [], nowMs = NOW): string {
  const rec: Records = { doses, foods: [], weights: [], symptoms: [], workouts: [] };
  const d = derive(profile, rec, nowMs, profile.tz);
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      lang: langOrDefault(profile),
      children: createElement(Me, { profile, d, now: nowMs, onRedoSetup: () => undefined }),
    }),
  );
}

let currentNow = NOW;

beforeEach(async () => {
  currentNow = NOW;
  await db.open();
  await Promise.all([
    db.profile.clear(),
    db.doses.clear(),
    db.foods.clear(),
    db.weights.clear(),
    db.symptoms.clear(),
    db.workouts.clear(),
    db.questions.clear(),
  ]);
  setUi({ toast: null, triage: null, sheet: null, coping: null, guide: false });
  configureRemindersForTest({ plugin: undefined, now: () => currentNow });
});

afterEach(() => {
  configureRemindersForTest({ plugin: undefined });
  vi.unstubAllGlobals();
});

describe('phone reminders (native plugin adapter)', () => {
  it('cancels existing notifications before scheduling on enable, matches reminderHorizon and reminderText, and sets no repeat/extras', async () => {
    const stale: LocalNotificationSchema = { id: 99, title: 'Old', body: 'Stale', schedule: { at: new Date(NOW + 60_000) } };
    const plugin = createFakePlugin({ initialPending: [stale], permission: 'prompt', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile();
    await db.profile.put(profile);

    const res = await enablePhoneReminders();
    expect(res).toBe('on');

    const schedule = profile.regimen!.schedule;
    const expectedTimes = reminderTimes(schedule, null, NOW, NY, reminderHorizon(schedule));
    const expectedText = reminderText('sc', 'en');

    // Must request permission, cancel old pending first, then schedule the exact horizon batch.
    expect(plugin.calls).toEqual(['requestPermissions', 'cancelAll', `schedule:${reminderHorizon(schedule)}`]);
    expect(plugin.pending).toHaveLength(12);
    expect(plugin.pending.length).toBeLessThanOrEqual(MAX_REMINDERS);

    for (let i = 0; i < plugin.pending.length; i++) {
      const n = plugin.pending[i];
      expect(n.title).toBe(expectedText.title);
      expect(n.body).toBe(expectedText.body);
      expect(n.sound).toBe('default');
      expect(n.schedule?.at?.getTime()).toBe(expectedTimes[i]);
      // No repeating, no image/attachments, no buttons/actions, no badge.
      expect(n.schedule?.repeats).toBeUndefined();
      expect(n.schedule?.every).toBeUndefined();
      expect(n.schedule?.on).toBeUndefined();
      expect(n.attachments).toBeUndefined();
      expect(n.actionTypeId).toBeUndefined();
      expect((n as unknown as Record<string, unknown>).badge).toBeUndefined();
    }

    const saved = await db.profile.get('me');
    expect(saved?.phoneReminders).toBe(true);
    expect(getReminderState().permission).toBe('granted');
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().nextAt).toBe(expectedTimes[0]);
  });

  it('uses getPending + cancel fallback when plugin has no cancelAll', async () => {
    const stale: LocalNotificationSchema = { id: 77, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } };
    const plugin = createFakePlugin({ initialPending: [stale], withCancelAll: false, requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    await enablePhoneReminders();

    expect(plugin.calls).toEqual(['requestPermissions', 'getPending', 'cancel:1', 'schedule:12']);
    expect(plugin.pending).toHaveLength(12);
    expect(plugin.pending.some((n) => n.id === 77)).toBe(false);
  });

  it('schedules reminderHorizon(daily) = 30 notifications for daily oral medication with pill text', async () => {
    const plugin = createFakePlugin({ requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const daily: Schedule = { kind: 'daily', time: '08:00' };
    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: daily,
          status: 'escalating',
        },
      }),
    );

    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(reminderHorizon(daily));
    expect(plugin.pending).toHaveLength(30);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'en').title);
    expect(plugin.pending[0].body).toBe(reminderText('oral', 'en').body);
  });

  it('cancels all pending notifications when turned off and persists phoneReminders: false', async () => {
    const plugin = createFakePlugin({ requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    await enablePhoneReminders();
    expect(plugin.pending).toHaveLength(12);

    plugin.calls.length = 0;
    await disablePhoneReminders();

    expect(plugin.calls).toEqual(['cancelAll']);
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().nextAt).toBeNull();
  });

  it('keeps switch off, cancels pending, and sets denied state when permission is refused', async () => {
    const plugin = createFakePlugin({ permission: 'prompt', requestResult: 'denied' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    const res = await enablePhoneReminders();

    expect(res).toBe('denied');
    expect(plugin.calls).toEqual(['requestPermissions', 'cancelAll']);
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
    expect(getReminderState().denied).toBe(true);
    expect(getReminderState().permission).toBe('denied');

    const html = renderMe((await db.profile.get('me'))!);
    expect(html).toContain(translate('en', 'me.reminder.phone.denied'));
    expect(html).toContain(translate('en', 'me.reminder.phone.on'));
    expect(html).not.toContain(translate('en', 'me.reminder.phone.off'));
  });

  it('never requests permission on startup; reschedules on boot and on foreground return when granted', async () => {
    const listeners: Record<string, Array<() => void>> = {};
    const fakeDoc = {
      visibilityState: 'hidden',
      addEventListener(event: string, fn: () => void) {
        (listeners[event] ??= []).push(fn);
      },
      removeEventListener(event: string, fn: () => void) {
        listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn);
      },
    };
    vi.stubGlobal('document', fakeDoc);

    const plugin = createFakePlugin({ permission: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile({ phoneReminders: true });
    await db.profile.put(profile);

    startReminders();
    await flushReminders();

    // Startup uses checkPermissions only, never requestPermissions.
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.calls).not.toContain('requestPermissions');
    const firstBootTime = plugin.pending[0].schedule?.at?.getTime();
    expect(firstBootTime).toBe(at(2026, 12, 6, 21, 0));

    // Advance time past Sunday 21:00 and return to foreground via visibilitychange.
    currentNow = at(2026, 12, 7, 9, 0);
    plugin.calls.length = 0;
    fakeDoc.visibilityState = 'visible';
    listeners.visibilitychange?.forEach((fn) => fn());
    await flushReminders();

    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));

    // Advance another week and return to foreground via Capacitor's resume event.
    currentNow = at(2026, 12, 14, 9, 0);
    plugin.calls.length = 0;
    listeners.resume?.forEach((fn) => fn());
    await flushReminders();

    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 20, 21, 0));
  });

  it('reschedules after logging a dose, undoing a dose, deleting a dose, and restoring a deleted dose', async () => {
    // Sunday 20:00, one hour before the Sunday 21:00 dose slot.
    currentNow = at(2026, 12, 6, 20, 0);
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile({ phoneReminders: true });
    await db.profile.put(profile);
    await syncReminders();
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 6, 21, 0));

    // 1. Log today's shot at 19:30 -> tonight's 21:00 reminder disappears; next is Dec 13 21:00.
    plugin.calls.length = 0;
    await addDose(profile, {
      drugId: 'tirzepatide',
      amount: 2.5,
      unit: 'mg',
      site: 'abd_l',
      occurredAt: at(2026, 12, 6, 19, 30),
      source: 'manual',
    });
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));

    // 2. Delete the logged shot -> tonight's 21:00 reminder comes back.
    const dosesAfterAdd = await db.doses.toArray();
    expect(dosesAfterAdd).toHaveLength(1);
    plugin.calls.length = 0;
    await deleteRecord('doses', dosesAfterAdd[0].id);
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 6, 21, 0));
  });

  it('reschedules when addDose Undo toast or deleteRecord Undo toast is triggered', async () => {
    currentNow = at(2026, 12, 6, 20, 0);
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile({ phoneReminders: true });
    await db.profile.put(profile);

    let undoFn: (() => void) | undefined;
    function Peek() {
      undoFn = useUi().toast?.undo;
      return null;
    }

    await addDose(profile, {
      drugId: 'tirzepatide',
      amount: 2.5,
      unit: 'mg',
      site: 'abd_l',
      occurredAt: at(2026, 12, 6, 19, 30),
      source: 'manual',
    });
    await flushReminders();
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));

    renderToStaticMarkup(createElement(Peek));
    expect(typeof undoFn).toBe('function');

    // Undo the newly logged dose -> tonight's Dec 6 21:00 slot returns.
    plugin.calls.length = 0;
    undoFn!();
    await new Promise((r) => setTimeout(r, 10));
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 6, 21, 0));

    // Add again, delete it, then undo the delete (restore) -> Dec 13 21:00 returns.
    await addDose(profile, {
      drugId: 'tirzepatide',
      amount: 2.5,
      unit: 'mg',
      site: 'abd_r',
      occurredAt: at(2026, 12, 6, 19, 45),
      source: 'manual',
    });
    await flushReminders();
    const activeDose = (await db.doses.toArray()).find((d) => d.deletedAt === null)!;
    await deleteRecord('doses', activeDose.id);
    await flushReminders();
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 6, 21, 0));

    undoFn = undefined;
    renderToStaticMarkup(createElement(Peek));
    expect(typeof undoFn).toBe('function');

    plugin.calls.length = 0;
    undoFn!();
    await new Promise((r) => setTimeout(r, 10));
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));
  });

  it('reschedules after changing medication/schedule and after changing language', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile({ phoneReminders: true });
    await db.profile.put(profile);
    await syncReminders();
    expect(plugin.pending).toHaveLength(12);
    expect(plugin.pending[0].title).toBe(reminderText('sc', 'en').title);

    // Change medication & schedule (weekly injection -> daily oral pill at 08:30).
    plugin.calls.length = 0;
    await updateProfile({
      regimen: {
        drugId: 'semaglutide-oral-t2d',
        brand: 'Rybelsus',
        doseAmount: 3,
        doseUnit: 'mg',
        schedule: { kind: 'daily', time: '08:30' },
        status: 'escalating',
      },
    });
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:30']);
    expect(plugin.pending).toHaveLength(30);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'en').title);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 3, 8, 30));

    // Change language to Simplified Chinese -> title and body switch to Chinese.
    plugin.calls.length = 0;
    await updateProfile({ lang: 'hans', script: 'hans' });
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:30']);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'hans').title);
    expect(plugin.pending[0].body).toBe(reminderText('oral', 'hans').body);
  });

  it('cancels all notifications on wipeAllData', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });

    await db.profile.put(makeProfile());
    await enablePhoneReminders();
    expect(plugin.pending).toHaveLength(12);

    plugin.calls.length = 0;
    await wipeAllData();

    expect(plugin.calls).toEqual(['cancelAll']);
    expect(plugin.pending).toHaveLength(0);
    expect(getReminderState().permission).toBe('granted');
    expect(getReminderState().nextAt).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    await db.open();
  });

  it('preserves phoneReminders in backup/restore and handles granted vs denied permission on another phone', async () => {
    const pluginA = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin: pluginA, now: () => currentNow });

    await db.profile.put(makeProfile());
    await enablePhoneReminders();
    const backup = await buildBackup();
    expect(backup.profile?.phoneReminders).toBe(true);
    const json = JSON.stringify(backup);

    // Phone B with permission already granted -> restore schedules notifications without prompting.
    const pluginBGranted = createFakePlugin({ permission: 'granted' });
    configureRemindersForTest({ plugin: pluginBGranted, now: () => currentNow });
    await db.profile.clear();
    await importBackup(json);
    expect(pluginBGranted.calls).toEqual(['checkPermissions', 'cancelAll', 'schedule:12']);
    expect(pluginBGranted.calls).not.toContain('requestPermissions');
    expect(pluginBGranted.pending).toHaveLength(12);

    // Phone C with permission denied (or unasked 'prompt') -> app startup / restore NEVER prompts,
    // cancels pending, shows denied text, and treats switch as off.
    for (const perm of ['denied', 'prompt'] as const) {
      const pluginC = createFakePlugin({ permission: perm });
      configureRemindersForTest({ plugin: pluginC, now: () => currentNow });
      await db.profile.clear();
      await importBackup(json);
      expect(pluginC.calls).toEqual(['checkPermissions', 'cancelAll']);
      expect(pluginC.calls).not.toContain('requestPermissions');
      expect(pluginC.pending).toHaveLength(0);
      expect(getReminderState().denied).toBe(true);

      const restoredProfile = (await db.profile.get('me'))!;
      const html = renderMe(restoredProfile);
      expect(html).toContain(translate('en', 'me.reminder.phone.denied'));
      expect(html).toContain(translate('en', 'me.reminder.phone.on'));
      expect(html).not.toContain(translate('en', 'me.reminder.phone.off'));
    }
  });

  it('renders setupFirst when no medication, none when interval schedule has no dose, and next when scheduled', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // No medication -> button disabled, setupFirst shown.
    const noMed = makeProfile({ regimen: null });
    await db.profile.put(noMed);
    const noMedHtml = renderMe(noMed);
    expect(noMedHtml).toContain(translate('en', 'me.reminder.phone.setupFirst'));
    expect(noMedHtml).toMatch(/<button[^>]*disabled[^>]*>Turn on reminders<\/button>/);

    // Interval schedule with no dose logged -> reminderTimes is empty -> no schedule() call, shows none.
    const intervalProfile = makeProfile({
      regimen: {
        drugId: 'tirzepatide',
        brand: 'Zepbound',
        doseAmount: 2.5,
        doseUnit: 'mg',
        schedule: { kind: 'interval', hours: 72 },
        status: 'escalating',
      },
    });
    await db.profile.put(intervalProfile);
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(0);
    const savedInterval = (await db.profile.get('me'))!;
    const noneHtml = renderMe(savedInterval);
    expect(noneHtml).toContain(translate('en', 'me.reminder.phone.none'));
    expect(noneHtml).toContain(translate('en', 'me.reminder.phone.off'));

    // Weekly schedule with reminders on -> shows next with app's fmtWhen format.
    const weeklyProfile = makeProfile();
    await db.profile.put(weeklyProfile);
    expect(await enablePhoneReminders()).toBe('on');
    const savedWeekly = (await db.profile.get('me'))!;
    const expectedWhen = fmtWhen(at(2026, 12, 6, 21, 0), NY, NOW, 'en');
    const nextHtml = renderMe(savedWeekly);
    expect(nextHtml).toContain(translate('en', 'me.reminder.phone.next', { when: expectedWhen }));
    expect(nextHtml).toContain(translate('en', 'me.reminder.phone.off'));
  });

  it('makes zero plugin calls and hides phone reminder UI in a browser environment', async () => {
    const spyPlugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    // Simulate a browser where Capacitor is either absent or reports isNativePlatform() === false.
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => false,
        Plugins: { LocalNotifications: spyPlugin },
      },
    });
    configureRemindersForTest({ plugin: undefined, now: () => currentNow });

    expect(isPhoneRemindersAvailable()).toBe(false);

    const profile = makeProfile({ phoneReminders: true });
    await db.profile.put(profile);

    startReminders();
    await syncReminders();
    expect(await enablePhoneReminders()).toBe('unavailable');
    await disablePhoneReminders();
    await cancelAllReminders();
    await addDose(profile, {
      drugId: 'tirzepatide',
      amount: 2.5,
      unit: 'mg',
      site: 'abd_l',
      occurredAt: NOW - 3_600_000,
      source: 'manual',
    });
    await updateProfile({ lang: 'hans', script: 'hans' });
    await flushReminders();

    expect(spyPlugin.calls).toEqual([]);
    expect(spyPlugin.pending).toHaveLength(0);

    // Me screen in browser hides the phone reminders section while keeping the calendar button.
    const html = renderMe(profile);
    expect(html).toContain(translate('en', 'me.reminder.add'));
    expect(html).not.toContain(translate('en', 'me.reminder.phone.title'));
    expect(html).not.toContain(translate('en', 'me.reminder.phone.on'));
    expect(html).not.toContain(translate('en', 'me.reminder.phone.off'));
  });

  it('treats legacy profiles without phoneReminders as off and cancels stale reminders when restoring a legacy backup', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // Legacy profile (phoneReminders omitted) -> startup sync neither prompts nor schedules.
    const legacy = makeProfile();
    delete legacy.phoneReminders;
    await db.profile.put(legacy);
    await syncReminders();
    expect(plugin.calls).toEqual([]);
    expect(plugin.pending).toHaveLength(0);

    // Turn on reminders (12 pending), then restore a legacy backup without phoneReminders -> cancelled to 0.
    await enablePhoneReminders();
    expect(plugin.pending).toHaveLength(12);
    plugin.calls.length = 0;

    const legacyBackup = JSON.stringify({
      app: 'glp1-companion',
      version: 1,
      exportedAt: NOW,
      profile: legacy,
      tables: { doses: [], foods: [], weights: [], symptoms: [], workouts: [], questions: [] },
    });
    await importBackup(legacyBackup);
    expect(plugin.calls).toEqual(['cancelAll']);
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
  });

  it('detects Capacitor native runtime via window.Capacitor.Plugins and nativePromise fallback', async () => {
    const spyPlugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { LocalNotifications: spyPlugin },
      },
    });
    configureRemindersForTest({ plugin: undefined, now: () => currentNow });
    expect(isPhoneRemindersAvailable()).toBe(true);

    await db.profile.put(makeProfile());
    expect(await enablePhoneReminders()).toBe('on');
    expect(spyPlugin.pending).toHaveLength(12);

    // Also verify nativePromise + PluginHeaders fallback.
    const calls: string[] = [];
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        PluginHeaders: [{ name: 'LocalNotifications' }],
        nativePromise: async (pluginName: string, method: string) => {
          calls.push(`${pluginName}.${method}`);
          if (method === 'checkPermissions' || method === 'requestPermissions') return { display: 'granted' };
          if (method === 'getPending') return { notifications: [] };
          return { notifications: [] };
        },
      },
    });
    configureRemindersForTest({ plugin: undefined, now: () => currentNow });
    expect(isPhoneRemindersAvailable()).toBe(true);
    await syncReminders();
    expect(calls).toEqual([
      'LocalNotifications.checkPermissions',
      'LocalNotifications.cancelAll',
      'LocalNotifications.schedule',
    ]);
  });
});
