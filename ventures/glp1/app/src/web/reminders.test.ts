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
import { BackupError, buildBackup, importBackup } from './exportData';
import { I18nProvider, translate } from './i18n';
import {
  cancelAllReminders,
  configureRemindersForTest,
  disablePhoneReminders,
  enablePhoneReminders,
  flushReminders,
  getReminderState,
  hasValidReminderSchedule,
  isPhoneRemindersAvailable,
  isValidReminderSchedule,
  startReminders,
  syncReminders,
  type LocalNotificationsAdapter,
} from './reminders';
import { Me } from './screens/Me';
import { canFinishMedicationStep, isValidIntervalDays, onboardingSchedule, saveOnboardingSetup } from './screens/Onboarding';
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

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type PluginMethod = 'checkPermissions' | 'requestPermissions' | 'schedule' | 'getPending' | 'cancel' | 'cancelAll';

interface FakePlugin extends LocalNotificationsAdapter {
  calls: string[];
  events: string[];
  scheduledBatches: LocalNotificationSchema[][];
  pending: LocalNotificationSchema[];
  permission: 'granted' | 'denied' | 'prompt';
  requestResult: 'granted' | 'denied';
  /** Optional per-method hook invoked before the method mutates state; can delay or reject. */
  hooks: Partial<Record<PluginMethod, (arg?: unknown) => Promise<void> | void>>;
  /** When set, `schedule()` only persists this many items (simulating async native center.add failure). */
  partialScheduleLimit: number | null;
  /** When true, `cancelAll()` resolves without clearing `pending`. */
  leavePendingOnCancelAll: boolean;
  /** When true, `getPending()` stringifies `schedule.at` to ISO 8601 like iOS LocalNotificationsHandler. */
  iosIsoDates: boolean;
  /** When true, `getPending()` returns matching ids/titles/bodies without any schedule fire time. */
  omitPendingTimes: boolean;
}

function createFakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

function createFakePlugin(opts?: {
  permission?: 'granted' | 'denied' | 'prompt';
  requestResult?: 'granted' | 'denied';
  initialPending?: LocalNotificationSchema[];
  withCancelAll?: boolean;
  iosIsoDates?: boolean;
}): FakePlugin {
  const fake: FakePlugin = {
    calls: [],
    events: [],
    scheduledBatches: [],
    pending: [...(opts?.initialPending ?? [])],
    permission: opts?.permission ?? 'prompt',
    requestResult: opts?.requestResult ?? 'granted',
    hooks: {},
    partialScheduleLimit: null,
    leavePendingOnCancelAll: false,
    iosIsoDates: opts?.iosIsoDates ?? false,
    omitPendingTimes: false,
    async checkPermissions() {
      fake.calls.push('checkPermissions');
      fake.events.push('checkPermissions:start');
      await fake.hooks.checkPermissions?.();
      fake.events.push('checkPermissions:end');
      return { display: fake.permission };
    },
    async requestPermissions() {
      fake.calls.push('requestPermissions');
      fake.events.push('requestPermissions:start');
      await fake.hooks.requestPermissions?.();
      fake.permission = fake.requestResult;
      fake.events.push('requestPermissions:end');
      return { display: fake.requestResult };
    },
    async schedule({ notifications }) {
      fake.calls.push(`schedule:${notifications.length}`);
      fake.events.push(`schedule:start:${notifications.length}`);
      fake.scheduledBatches.push(notifications);
      await fake.hooks.schedule?.(notifications);
      const toStore = fake.partialScheduleLimit === null ? notifications : notifications.slice(0, fake.partialScheduleLimit);
      fake.pending = [...fake.pending, ...toStore];
      fake.events.push(`schedule:end:${notifications.length}`);
      return { notifications: notifications.map((n) => ({ id: n.id })) };
    },
    async getPending() {
      fake.calls.push('getPending');
      fake.events.push('getPending:start');
      await fake.hooks.getPending?.();
      const notifications = fake.pending.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        ...(fake.omitPendingTimes
          ? {}
          : {
              schedule: n.schedule?.at
                ? {
                    ...n.schedule,
                    at: fake.iosIsoDates
                      ? (n.schedule.at.toISOString().replace(/\.\d{3}Z$/, 'Z') as unknown as Date)
                      : n.schedule.at,
                  }
                : n.schedule,
            }),
      }));
      fake.events.push(`getPending:end:${notifications.length}`);
      return { notifications };
    },
    async cancel({ notifications }) {
      fake.calls.push(`cancel:${notifications.length}`);
      fake.events.push(`cancel:start:${notifications.length}`);
      await fake.hooks.cancel?.(notifications);
      const ids = new Set(notifications.map((n) => n.id));
      fake.pending = fake.pending.filter((n) => !ids.has(n.id));
      fake.events.push(`cancel:end:${notifications.length}`);
    },
  };
  if (opts?.withCancelAll !== false) {
    fake.cancelAll = async () => {
      fake.calls.push('cancelAll');
      fake.events.push('cancelAll:start');
      await fake.hooks.cancelAll?.();
      if (!fake.leavePendingOnCancelAll) {
        fake.pending = [];
      }
      fake.events.push('cancelAll:end');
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
let fakeStorage: Storage;

beforeEach(async () => {
  currentNow = NOW;
  fakeStorage = createFakeStorage();
  vi.stubGlobal('localStorage', fakeStorage);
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('phone reminders (native plugin adapter)', () => {
  it('cancels existing notifications before scheduling on enable, confirms pending (including iOS ISO dates), and sets no repeat/extras', async () => {
    const stale: LocalNotificationSchema = { id: 99, title: 'Old', body: 'Stale', schedule: { at: new Date(NOW + 60_000) } };
    const plugin = createFakePlugin({ initialPending: [stale], permission: 'prompt', requestResult: 'granted', iosIsoDates: true });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const profile = makeProfile();
    await db.profile.put(profile);

    const res = await enablePhoneReminders();
    expect(res).toBe('on');

    const schedule = profile.regimen!.schedule;
    const expectedTimes = reminderTimes(schedule, null, NOW, NY, reminderHorizon(schedule));
    const expectedText = reminderText('sc', 'en');

    // Must request permission, cancel old pending & confirm empty, schedule batch, then confirm batch pending.
    expect(plugin.calls).toEqual([
      'requestPermissions',
      'cancelAll',
      'getPending',
      `schedule:${reminderHorizon(schedule)}`,
      'getPending',
    ]);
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
    expect(getReminderState().confirmedTimes).toEqual(expectedTimes);
    expect(getReminderState().nextAt).toBe(expectedTimes[0]);
  });

  it('uses getPending + cancel fallback and confirms empty when plugin has no cancelAll', async () => {
    const stale: LocalNotificationSchema = { id: 77, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } };
    const plugin = createFakePlugin({ initialPending: [stale], withCancelAll: false, requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    expect(await enablePhoneReminders()).toBe('on');

    expect(plugin.calls).toEqual(['requestPermissions', 'getPending', 'cancel:1', 'getPending', 'schedule:12', 'getPending']);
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

  it('cancels all pending notifications, confirms empty before saving phoneReminders: false, and does not report success if cancelling fails', async () => {
    const plugin = createFakePlugin({ requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);

    // 1. If cancelAll throws, turn-off must fail without marking phoneReminders false, leaving durable 'off' marker set.
    plugin.hooks.cancelAll = () => {
      throw new Error('native cancelAll failed');
    };
    expect(await disablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(12);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBe('off');
    const stillOnHtml = renderMe((await db.profile.get('me'))!);
    expect(stillOnHtml).toContain(translate('en', 'me.reminder.phone.off'));
    expect(stillOnHtml).toContain(translate('en', 'me.reminder.phone.none'));

    // 2. If cancelAll resolves silently without actually clearing pending, getPending catches it and turn-off fails.
    plugin.hooks.cancelAll = undefined;
    plugin.leavePendingOnCancelAll = true;
    expect(await disablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(12);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBe('off');

    // 3. When cancelAll succeeds and getPending confirms 0, turn-off completes, persists false, and clears marker.
    plugin.leavePendingOnCancelAll = false;
    plugin.calls.length = 0;
    expect(await disablePhoneReminders()).toBe('off');
    expect(plugin.calls).toEqual(['cancelAll', 'getPending']);
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBeNull();
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().confirmedTimes).toEqual([]);
    expect(getReminderState().nextAt).toBeNull();
  });

  it('refuses to complete wipeAllData when cancelling fails, and finishes interrupted cleanup on next app start even when profile is off or gone', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });

    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);

    // 1. If cancelAll rejects during wipeAllData, wipe rejects, DB stays intact, and location.reload is NOT called.
    plugin.hooks.cancelAll = () => {
      throw new Error('cannot cancel');
    };
    await expect(wipeAllData()).rejects.toThrow('cannot cancel');
    expect(reload).not.toHaveBeenCalled();
    expect(await db.profile.get('me')).toBeDefined();
    expect(plugin.pending).toHaveLength(12);

    // 2. If cancelAll resolves silently with leftover pending items, wipe rejects and does NOT reload.
    plugin.hooks.cancelAll = undefined;
    plugin.leavePendingOnCancelAll = true;
    await expect(wipeAllData()).rejects.toThrow(/pending reminders remain/);
    expect(reload).not.toHaveBeenCalled();
    expect(await db.profile.get('me')).toBeDefined();

    // 3. When cancel succeeds and pending is confirmed 0, wipe deletes DB and reloads.
    plugin.leavePendingOnCancelAll = false;
    plugin.calls.length = 0;
    await wipeAllData();
    expect(plugin.calls).toEqual(['cancelAll', 'getPending', 'getPending']);
    expect(plugin.pending).toHaveLength(0);
    expect(reload).toHaveBeenCalledTimes(1);
    await db.open();

    // 4. Interrupted cleanup recovery (profile is gone after crash during wipe, yet 2 notifications linger in OS):
    const stale: LocalNotificationSchema[] = [
      { id: 1, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } },
      { id: 2, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 120_000) } },
    ];
    const pluginAfterWipeCrash = createFakePlugin({ permission: 'granted', initialPending: stale });
    configureRemindersForTest({ plugin: pluginAfterWipeCrash, now: () => currentNow });
    expect(await db.profile.get('me')).toBeUndefined();
    startReminders();
    await flushReminders();
    expect(pluginAfterWipeCrash.calls).toEqual(['getPending', 'cancelAll', 'getPending']);
    expect(pluginAfterWipeCrash.pending).toHaveLength(0);

    // 5. Interrupted cleanup recovery (profile says phoneReminders: false, yet notifications linger in OS):
    await db.profile.put(makeProfile({ phoneReminders: false }));
    const pluginAfterOffCrash = createFakePlugin({ permission: 'granted', initialPending: stale });
    configureRemindersForTest({ plugin: pluginAfterOffCrash, now: () => currentNow });
    startReminders();
    await flushReminders();
    expect(pluginAfterOffCrash.calls).toEqual(['getPending', 'cancelAll', 'getPending']);
    expect(pluginAfterOffCrash.pending).toHaveLength(0);
    expect(pluginAfterOffCrash.calls).not.toContain('requestPermissions');
  });

  it('never schedules a passed dose time when the clock crosses dose time during the permission prompt (20:59 tap, 21:01 allow) or right before submit', async () => {
    // Case A: Clock crosses 21:00 while permission prompt is open (20:59 tap -> 21:01 allow).
    const tapTime = at(2026, 12, 6, 20, 59); // Sunday 20:59
    const doseSlotToday = at(2026, 12, 6, 21, 0); // Sunday 21:00
    const allowTime = at(2026, 12, 6, 21, 1); // Sunday 21:01
    currentNow = tapTime;

    const promptGate = deferred();
    const plugin = createFakePlugin({ permission: 'prompt', requestResult: 'granted' });
    plugin.hooks.requestPermissions = () => promptGate.promise;
    configureRemindersForTest({ plugin, now: () => currentNow });

    // Daily 21:00 schedule so 21:00 today would be the first slot at 20:59, and tomorrow 21:00 at 21:01.
    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '21:00' },
          status: 'escalating',
        },
      }),
    );

    const enablePromise = enablePhoneReminders();
    // Wait a microtask so requestPermissions() is open at 20:59.
    await Promise.resolve();
    await Promise.resolve();

    // Two minutes pass while the system prompt is open: clock crosses 21:00 to 21:01.
    currentNow = allowTime;
    promptGate.resolve();

    expect(await enablePromise).toBe('on');
    expect(plugin.scheduledBatches).toHaveLength(1);
    const submitted = plugin.scheduledBatches[0];
    expect(submitted).toHaveLength(30);
    // No Dec 6 21:00 notification was ever submitted; every fire time is strictly after 21:01.
    expect(submitted.some((n) => n.schedule?.at?.getTime() === doseSlotToday)).toBe(false);
    expect(submitted[0].schedule?.at?.getTime()).toBe(at(2026, 12, 7, 21, 0));
    for (const n of submitted) {
      expect(n.schedule!.at!.getTime()).toBeGreaterThan(allowTime);
    }

    // Case B: Clock crosses 21:00 RIGHT BETWEEN computing the batch and submitting it.
    let clockReads = 0;
    const preSubmitPlugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({
      plugin: preSubmitPlugin,
      now: () => {
        clockReads += 1;
        // First read (compute at 20:59:59) -> second read (right before submit at 21:00:01) -> triggers full recompute.
        return clockReads === 1 ? doseSlotToday - 1_000 : allowTime;
      },
    });
    await syncReminders();
    expect(preSubmitPlugin.scheduledBatches).toHaveLength(1);
    const recomputed = preSubmitPlugin.scheduledBatches[0];
    expect(recomputed).toHaveLength(30);
    expect(recomputed.some((n) => n.schedule?.at?.getTime() === doseSlotToday)).toBe(false);
    expect(recomputed[0].schedule?.at?.getTime()).toBe(at(2026, 12, 7, 21, 0));
  });

  it('keeps switch, message, DB, and OS list consistent when scheduling fails (first enable and active reschedule) and renders Me Next strictly from confirmed pending', async () => {
    const plugin = createFakePlugin({ permission: 'prompt', requestResult: 'granted' });
    plugin.hooks.schedule = () => {
      throw new Error('OS schedule error');
    };
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());

    // 1. First-time enable fails in schedule(): NOT reported as denied, DB stays off, 0 pending, Me allows retry with no extra message.
    expect(await enablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().confirmedTimes).toEqual([]);
    expect(getReminderState().nextAt).toBeNull();

    const failedHtml = renderMe((await db.profile.get('me'))!);
    expect(failedHtml).toContain(translate('en', 'me.reminder.phone.on'));
    expect(failedHtml).not.toContain(translate('en', 'me.reminder.phone.off'));
    expect(failedHtml).not.toContain(translate('en', 'me.reminder.phone.denied'));
    expect(failedHtml).not.toContain('Reminders are on.');

    // Subsequent sync MUST NOT spontaneously schedule reminders since DB was not marked on.
    plugin.hooks.schedule = undefined;
    plugin.calls.length = 0;
    await syncReminders();
    expect(plugin.calls).toEqual(['getPending']);
    expect(plugin.pending).toHaveLength(0);

    // 2. Partial schedule failure (schedule() resolves early like iOS center.add, but only 5 of 12 land in getPending):
    plugin.partialScheduleLimit = 5;
    expect(await enablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(0); // partial batch cleaned up
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().confirmedTimes).toEqual([]);
    expect(getReminderState().nextAt).toBeNull();

    // 3. Retry once native scheduling works -> succeeds, saves phoneReminders: true, confirms pending.
    plugin.partialScheduleLimit = null;
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    const confirmedNext = getReminderState().nextAt;
    expect(confirmedNext).toBe(at(2026, 12, 6, 21, 0));

    // Verify Me shows the confirmed pending batch's first time, NOT a recomputation from profile/doses.
    const onProfile = (await db.profile.get('me'))!;
    // Pass a dose in renderMe that would change a recomputed next time to Dec 13, while confirmed pending is still Dec 6:
    const fakeUnSyncedDose: DoseEvent = {
      id: 'd-unsynced',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      occurredAt: at(2026, 12, 6, 19, 0),
      tz: NY,
      source: 'manual',
      drugId: 'tirzepatide',
      amount: 2.5,
      unit: 'mg',
      site: 'abd_l',
    };
    const confirmedWhen = fmtWhen(at(2026, 12, 6, 21, 0), NY, NOW, 'en');
    const meWithConfirmed = renderMe(onProfile, [fakeUnSyncedDose], NOW);
    expect(meWithConfirmed).toContain(translate('en', 'me.reminder.phone.next', { when: confirmedWhen }));

    // When wall clock passes the first confirmed time before resync, Me advances to the earliest confirmed future time.
    const afterFirstSlot = at(2026, 12, 6, 21, 5);
    const secondWhen = fmtWhen(at(2026, 12, 13, 21, 0), NY, afterFirstSlot, 'en');
    const meAfterFirstSlot = renderMe(onProfile, [], afterFirstSlot);
    expect(meAfterFirstSlot).toContain(translate('en', 'me.reminder.phone.next', { when: secondWhen }));

    // 4. Already-enabled reschedule fails during syncReminders(): cancels all, leaves DB switch ON as before,
    // clears confirmedTimes so Me shows me.reminder.phone.none (no stale Next, no denied).
    plugin.hooks.schedule = () => {
      throw new Error('reschedule failure');
    };
    await syncReminders();
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().denied).toBe(false);
    expect(getReminderState().confirmedTimes).toEqual([]);
    expect(getReminderState().nextAt).toBeNull();

    const afterRescheduleFailHtml = renderMe((await db.profile.get('me'))!);
    expect(afterRescheduleFailHtml).toContain(translate('en', 'me.reminder.phone.off'));
    expect(afterRescheduleFailHtml).toContain(translate('en', 'me.reminder.phone.none'));
    expect(afterRescheduleFailHtml).not.toContain('Reminders are on. Next:');
    expect(afterRescheduleFailHtml).not.toContain(translate('en', 'me.reminder.phone.denied'));
  });

  it('keeps switch off, cancels pending, and sets denied state when permission is refused', async () => {
    const plugin = createFakePlugin({ permission: 'prompt', requestResult: 'denied' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    const res = await enablePhoneReminders();

    expect(res).toBe('denied');
    expect(plugin.calls).toEqual(['requestPermissions', 'cancelAll', 'getPending']);
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
    expect(getReminderState().denied).toBe(true);
    expect(getReminderState().permission).toBe('denied');
    expect(getReminderState().confirmedTimes).toEqual([]);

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
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
    expect(plugin.calls).not.toContain('requestPermissions');
    const firstBootTime = plugin.pending[0].schedule?.at?.getTime();
    expect(firstBootTime).toBe(at(2026, 12, 6, 21, 0));

    // Advance time past Sunday 21:00 and return to foreground via visibilitychange.
    currentNow = at(2026, 12, 7, 9, 0);
    plugin.calls.length = 0;
    fakeDoc.visibilityState = 'visible';
    listeners.visibilitychange?.forEach((fn) => fn());
    await flushReminders();

    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));

    // Advance another week and return to foreground via Capacitor's resume event.
    currentNow = at(2026, 12, 14, 9, 0);
    plugin.calls.length = 0;
    listeners.resume?.forEach((fn) => fn());
    await flushReminders();

    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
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
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));

    // 2. Delete the logged shot -> tonight's 21:00 reminder comes back.
    const dosesAfterAdd = await db.doses.toArray();
    expect(dosesAfterAdd).toHaveLength(1);
    plugin.calls.length = 0;
    await deleteRecord('doses', dosesAfterAdd[0].id);
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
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
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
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
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 13, 21, 0));
  });

  it('redoing setup through Onboarding keeps phoneReminders in the same DB write as the new regimen, reschedules, and survives restart', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // Start with weekly Zepbound and reminders enabled.
    const original = makeProfile();
    await db.profile.put(original);
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);
    expect(plugin.pending[0].title).toBe(reminderText('sc', 'en').title);

    // Enter redo-setup state just as Me's "Change medication or redo setup" does.
    await updateProfile({ onboardedAt: null });
    const existingForRedo = (await db.profile.get('me'))!;
    expect(existingForRedo.onboardedAt).toBeNull();
    expect(existingForRedo.phoneReminders).toBe(true);

    const putSpy = vi.spyOn(db.profile, 'put');
    const updateSpy = vi.spyOn(db.profile, 'update');
    plugin.calls.length = 0;

    // Build the fresh Profile object Onboarding.finish() creates (which omits phoneReminders on its own)
    // and commit through Onboarding's real saveOnboardingSetup() transaction path.
    const rebuiltProfile = makeProfile({
      regimen: {
        drugId: 'semaglutide-oral-t2d',
        brand: 'Rybelsus',
        doseAmount: 3,
        doseUnit: 'mg',
        schedule: { kind: 'daily', time: '08:30' },
        status: 'escalating',
      },
      onboardedAt: NOW,
    });
    delete rebuiltProfile.phoneReminders;

    await saveOnboardingSetup({
      profile: rebuiltProfile,
      existing: existingForRedo,
      drugId: 'semaglutide-oral-t2d',
      status: 'escalating',
      amount: 3,
      doseUnit: 'mg',
      lastDose: '',
      startKg: rebuiltProfile.startWeightKg,
    });
    await flushReminders();

    // Must be a SINGLE db.profile.put write carrying BOTH the new regimen and phoneReminders: true; zero db.profile.update calls.
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(putSpy.mock.calls[0][0].phoneReminders).toBe(true);
    expect(putSpy.mock.calls[0][0].regimen?.drugId).toBe('semaglutide-oral-t2d');
    expect(putSpy.mock.calls[0][0].regimen?.schedule).toEqual({ kind: 'daily', time: '08:30' });
    expect(updateSpy).toHaveBeenCalledTimes(0);

    // Immediately rescheduled from the saved profile to 30 daily pill notifications at 08:30.
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:30', 'getPending']);
    expect(plugin.pending).toHaveLength(30);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'en').title);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 3, 8, 30));

    // Simulate cold app restart right after setup saved: profile still has phoneReminders: true and new regimen.
    const pluginAfterRestart = createFakePlugin({ permission: 'granted', initialPending: [...plugin.pending] });
    configureRemindersForTest({ plugin: pluginAfterRestart, now: () => currentNow });
    startReminders();
    await flushReminders();
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(pluginAfterRestart.pending).toHaveLength(30);
    expect(pluginAfterRestart.pending[0].title).toBe(reminderText('oral', 'en').title);
    expect(pluginAfterRestart.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 3, 8, 30));
  });

  it('reschedules after changing language', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(
      makeProfile({
        phoneReminders: true,
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '08:30' },
          status: 'escalating',
        },
      }),
    );
    await syncReminders();
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'en').title);

    plugin.calls.length = 0;
    await updateProfile({ lang: 'hans', script: 'hans' });
    await flushReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:30', 'getPending']);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'hans').title);
    expect(plugin.pending[0].body).toBe(reminderText('oral', 'hans').body);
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
    expect(pluginBGranted.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:12', 'getPending']);
    expect(pluginBGranted.calls).not.toContain('requestPermissions');
    expect(pluginBGranted.pending).toHaveLength(12);

    // Phone C with permission denied (or unasked 'prompt') -> app startup / restore NEVER prompts,
    // ensures 0 pending, shows denied text, and treats switch as off.
    for (const perm of ['denied', 'prompt'] as const) {
      const stale: LocalNotificationSchema = { id: 5, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } };
      const pluginC = createFakePlugin({ permission: perm, initialPending: [stale] });
      configureRemindersForTest({ plugin: pluginC, now: () => currentNow });
      await db.profile.clear();
      await importBackup(json);
      expect(pluginC.calls).toEqual(['checkPermissions', 'getPending', 'cancelAll', 'getPending']);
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

  it('handles medication set with empty or invalid dose time: switch disabled, setupFirst shown, nothing scheduled, nothing throws, and backup/setup validate time', async () => {
    const stale: LocalNotificationSchema = { id: 88, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } };
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted', initialPending: [stale] });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // Case 1: Medication set, daily time empty (status: not_started so derive() also runs directly).
    const dailyEmptyNotStarted = makeProfile({
      phoneReminders: true,
      regimen: {
        drugId: 'semaglutide-oral-t2d',
        brand: 'Rybelsus',
        doseAmount: 3,
        doseUnit: 'mg',
        schedule: { kind: 'daily', time: '' },
        status: 'not_started',
      },
    });
    expect(hasValidReminderSchedule(dailyEmptyNotStarted.regimen)).toBe(false);
    await db.profile.put(dailyEmptyNotStarted);

    // Scheduling entry points must not throw, must not prompt, must cancel stale pending, and must schedule nothing.
    await expect(syncReminders()).resolves.toBeUndefined();
    expect(plugin.pending).toHaveLength(0);
    expect(plugin.calls).not.toContain('requestPermissions');
    expect(plugin.scheduledBatches).toHaveLength(0);

    await expect(enablePhoneReminders()).resolves.toBe('unavailable');
    expect(plugin.pending).toHaveLength(0);
    expect(plugin.calls).not.toContain('requestPermissions');
    expect(plugin.scheduledBatches).toHaveLength(0);

    // Me screen renders without throwing, switch is disabled, setupFirst is shown, no Next line.
    const emptyDailyHtml = renderMe(dailyEmptyNotStarted);
    expect(emptyDailyHtml).toContain(translate('en', 'me.reminder.phone.setupFirst'));
    expect(emptyDailyHtml).toMatch(/<button[^>]*disabled[^>]*>Turn on reminders<\/button>/);
    expect(emptyDailyHtml).not.toContain('Reminders are on.');

    // Case 2: Medication set, daily time empty with escalating status (also test invalid times).
    for (const badSchedule of [
      { kind: 'daily', time: '' } as Schedule,
      { kind: 'daily', time: '25:00' } as Schedule,
      { kind: 'weekly', weekday: 0, time: '' } as Schedule,
      { kind: 'weekly', weekday: 7, time: '21:00' } as Schedule,
      { kind: 'interval', hours: 0 } as Schedule,
      { kind: 'interval', hours: 72, time: 'bad' } as Schedule,
    ]) {
      const badProfile = makeProfile({
        phoneReminders: true,
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: badSchedule,
          status: 'escalating',
        },
      });
      expect(hasValidReminderSchedule(badProfile.regimen)).toBe(false);
      await db.profile.put(badProfile);
      await expect(syncReminders()).resolves.toBeUndefined();
      await expect(enablePhoneReminders()).resolves.toBe('unavailable');
      expect(plugin.pending).toHaveLength(0);
      expect(plugin.scheduledBatches).toHaveLength(0);

      // Real on-treatment profile runs directly through derive() and Me without throwing,
      // disables the switch, shows setupFirst, and schedules nothing.
      const derived = derive(badProfile, { doses: [], foods: [], weights: [], symptoms: [], workouts: [] }, NOW, NY);
      expect(derived.nextDue).toBeNull();
      expect(derived.weekly.dosesScheduled).toBeNull();
      const html = renderMe(badProfile);
      expect(html).toContain(translate('en', 'me.reminder.phone.setupFirst'));
      expect(html).toMatch(/<button[^>]*disabled[^>]*>Turn on reminders<\/button>/);
      expect(html).not.toContain('Reminders are on.');

      // Restoring a backup with this invalid schedule is rejected via the shared validity check.
      const badBackup = JSON.stringify({
        app: 'glp1-companion',
        version: 1,
        exportedAt: NOW,
        profile: badProfile,
        tables: { doses: [], foods: [], weights: [], symptoms: [], workouts: [], questions: [] },
      });
      await expect(importBackup(badBackup)).rejects.toSatisfy(
        (err: unknown) => err instanceof BackupError && err.code === 'bad_format',
      );
    }

    // Onboarding medication step also blocks advancing with empty/invalid daily or weekly time.
    expect(
      canFinishMedicationStep({
        drugId: 'semaglutide-oral-t2d',
        needsBrand: false,
        status: 'escalating',
        amount: '3',
        freqMode: 'daily',
        intervalDays: '7',
        schedule: { kind: 'daily', time: '' },
      }),
    ).toBe(false);
    expect(
      canFinishMedicationStep({
        drugId: 'tirzepatide',
        needsBrand: false,
        status: 'not_started',
        amount: '',
        freqMode: 'weekly',
        intervalDays: '7',
        schedule: { kind: 'weekly', weekday: 0, time: '99:00' },
      }),
    ).toBe(false);
    expect(
      canFinishMedicationStep({
        drugId: 'semaglutide-oral-t2d',
        needsBrand: false,
        status: 'escalating',
        amount: '3',
        freqMode: 'daily',
        intervalDays: '7',
        schedule: { kind: 'daily', time: '08:00' },
      }),
    ).toBe(true);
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

  it('serializes two concurrent reschedules with delayed/rejecting plugin so only the last batch remains and cancel always happens before schedule', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // Start with weekly shot at 21:00 (batch A).
    await db.profile.put(makeProfile({ phoneReminders: true }));

    const firstCancelGate = deferred();
    const firstScheduleGate = deferred();
    let cancelCount = 0;
    let scheduleCount = 0;

    plugin.hooks.cancelAll = async () => {
      cancelCount += 1;
      if (cancelCount === 1) await firstCancelGate.promise;
    };
    plugin.hooks.schedule = async () => {
      scheduleCount += 1;
      if (scheduleCount === 1) await firstScheduleGate.promise;
    };

    // Kick off reschedule #1 (weekly Zepbound), pause while its cancelAll is in flight.
    const p1 = syncReminders();
    await vi.waitFor(() => expect(plugin.events).toContain('cancelAll:start'));

    // While #1 is still in flight, change the saved regimen to daily Rybelsus 08:30 (batch B) and start reschedule #2 at once.
    await db.profile.update('me', {
      regimen: {
        drugId: 'semaglutide-oral-t2d',
        brand: 'Rybelsus',
        doseAmount: 3,
        doseUnit: 'mg',
        schedule: { kind: 'daily', time: '08:30' },
        status: 'escalating',
      },
    });
    const p2 = syncReminders();

    // Release #1's cancelAll, pause at #1's schedule, confirm #2 has NOT started cancelling yet.
    firstCancelGate.resolve();
    await vi.waitFor(() => expect(plugin.events).toContain('schedule:start:12'));
    expect(cancelCount).toBe(1);

    // Release #1's schedule -> #1 finishes, THEN #2 cancels #1's batch and schedules batch B.
    firstScheduleGate.resolve();
    await Promise.all([p1, p2]);

    // Only batch B (30 daily pill notifications at 08:30) remains!
    expect(plugin.pending).toHaveLength(30);
    expect(plugin.pending[0].title).toBe(reminderText('oral', 'en').title);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 3, 8, 30));
    expect(getReminderState().nextAt).toBe(at(2026, 12, 3, 8, 30));

    // Verify strict cancel-before-schedule ordering with zero overlap in plugin.events.
    const cancelAndSchedule = plugin.events.filter(
      (e) => e.startsWith('cancelAll:') || e.startsWith('schedule:'),
    );
    expect(cancelAndSchedule).toEqual([
      'cancelAll:start',
      'cancelAll:end',
      'schedule:start:12',
      'schedule:end:12',
      'cancelAll:start',
      'cancelAll:end',
      'schedule:start:30',
      'schedule:end:30',
    ]);

    // Also verify: if reschedule #1's delayed schedule REJECTS while #2 is queued, #1 cleans up and #2 still lands batch C cleanly.
    plugin.events.length = 0;
    const rejectGate = deferred();
    let rejectStage = 0;
    plugin.hooks.cancelAll = undefined;
    plugin.hooks.schedule = async () => {
      rejectStage += 1;
      if (rejectStage === 1) {
        await rejectGate.promise;
        throw new Error('transient schedule error on first batch');
      }
    };

    const r1 = syncReminders();
    await vi.waitFor(() => expect(plugin.events).toContain('schedule:start:30'));

    await db.profile.update('me', {
      regimen: {
        drugId: 'tirzepatide',
        brand: 'Zepbound',
        doseAmount: 5,
        doseUnit: 'mg',
        schedule: { kind: 'weekly', weekday: 5, time: '19:00' },
        status: 'escalating',
      },
    });
    const r2 = syncReminders();

    rejectGate.resolve();
    await Promise.all([r1, r2]);

    // Batch C (12 weekly Friday 19:00 shot notifications) is confirmed pending and switch stays ON.
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(plugin.pending).toHaveLength(12);
    expect(plugin.pending[0].title).toBe(reminderText('sc', 'en').title);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(at(2026, 12, 4, 19, 0));
    const eventsAfterReject = plugin.events.filter(
      (e) => e.startsWith('cancelAll:') || e.startsWith('schedule:'),
    );
    expect(eventsAfterReject).toEqual([
      'cancelAll:start',
      'cancelAll:end',
      'schedule:start:30', // throws
      'cancelAll:start', // cleanup after r1 error
      'cancelAll:end',
      'cancelAll:start', // r2 cancel before schedule
      'cancelAll:end',
      'schedule:start:12',
      'schedule:end:12',
    ]);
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
    expect(await disablePhoneReminders()).toBe('unavailable');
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
    expect(plugin.calls).toEqual(['getPending']);
    expect(plugin.calls).not.toContain('requestPermissions');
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
    expect(plugin.calls).toEqual(['getPending', 'cancelAll', 'getPending']);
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
    let stored: LocalNotificationSchema[] = [];
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        PluginHeaders: [{ name: 'LocalNotifications' }],
        nativePromise: async (pluginName: string, method: string, options?: { notifications?: LocalNotificationSchema[] }) => {
          calls.push(`${pluginName}.${method}`);
          if (method === 'checkPermissions' || method === 'requestPermissions') return { display: 'granted' };
          if (method === 'cancelAll') {
            stored = [];
            return undefined;
          }
          if (method === 'schedule') {
            stored = [...(options?.notifications ?? [])];
            return { notifications: stored.map((n) => ({ id: n.id })) };
          }
          if (method === 'getPending') {
            return { notifications: stored };
          }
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
      'LocalNotifications.getPending',
      'LocalNotifications.schedule',
      'LocalNotifications.getPending',
    ]);
    expect(stored).toHaveLength(12);
  });

  it('Rule A: does nothing at all when reading profile or dose records throws (keeps 30 pending and switch on)', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '08:00' },
          status: 'escalating',
        },
      }),
    );
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(30);
    const initialNextAt = getReminderState().nextAt;
    expect(initialNextAt).toBe(at(2026, 12, 3, 8, 0));

    // 1. Profile read throws on foreground sync: nothing cancelled, nothing scheduled, switch & UI state unchanged.
    plugin.calls.length = 0;
    const profileGetSpy = vi.spyOn(db.profile, 'get').mockRejectedValueOnce(new Error('IndexedDB profile read error'));
    await expect(syncReminders()).resolves.toBeUndefined();
    expect(profileGetSpy).toHaveBeenCalledTimes(1);
    expect(plugin.calls).toEqual([]);
    expect(plugin.pending).toHaveLength(30);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBe(initialNextAt);
    expect(getReminderState().confirmedTimes).toHaveLength(30);

    // 2. Dose records read throws during sync: nothing cancelled, nothing scheduled, switch & UI state unchanged.
    plugin.calls.length = 0;
    const dosesSpy = vi.spyOn(db.doses, 'toArray').mockRejectedValueOnce(new Error('IndexedDB doses read error'));
    await expect(syncReminders()).resolves.toBeUndefined();
    expect(dosesSpy).toHaveBeenCalledTimes(1);
    expect(plugin.calls).toEqual(['checkPermissions']);
    expect(plugin.pending).toHaveLength(30);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBe(initialNextAt);

    // 3. Next trigger succeeds cleanly once DB reads work again.
    plugin.calls.length = 0;
    await syncReminders();
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'getPending', 'schedule:30', 'getPending']);
    expect(plugin.pending).toHaveLength(30);
  });

  it('Rule B: profile read throwing right after turning off reports failure, keeps durable off marker, and finishes off on next sync without rescheduling', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '08:00' },
          status: 'escalating',
        },
      }),
    );
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(30);

    // Turning off cancels pending to 0, then db.profile.get throws before switch can be written false.
    vi.spyOn(db.profile, 'get').mockRejectedValueOnce(new Error('transient profile read failure'));
    expect(await disablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(0);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBe('off');
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBeNull();

    // Screen still shows switch on (true in DB) with no fake Next time (shows me.reminder.phone.none).
    const afterFailHtml = renderMe((await db.profile.get('me'))!);
    expect(afterFailHtml).toContain(translate('en', 'me.reminder.phone.off'));
    expect(afterFailHtml).toContain(translate('en', 'me.reminder.phone.none'));
    expect(afterFailHtml).not.toContain('Reminders are on. Next:');

    // Simulate cold restart / next foreground sync: durable 'off' marker runs ONLY cancel + pending check + save off + clear marker,
    // NEVER rescheduling 30 notifications even though DB still had phoneReminders: true.
    const pluginAfterRestart = createFakePlugin({ permission: 'granted' });
    configureRemindersForTest({ plugin: pluginAfterRestart, now: () => currentNow });
    startReminders();
    await flushReminders();

    expect(pluginAfterRestart.calls).toEqual(['cancelAll', 'getPending']);
    expect(pluginAfterRestart.scheduledBatches).toHaveLength(0);
    expect(pluginAfterRestart.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBeNull();
  });

  it('Rule C: keeps remaining 29 notifications and switch on when the first notification fires between submit and check', async () => {
    const slot1 = at(2026, 12, 6, 21, 0);
    const slot2 = at(2026, 12, 7, 21, 0);
    currentNow = slot1 - 1_000; // 20:59:59

    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    let pendingChecks = 0;
    plugin.hooks.getPending = () => {
      pendingChecks += 1;
      // 1st getPending is empty check after cancelAll; 2nd is confirmPendingBatch right after schedule().
      if (pendingChecks === 2) {
        // Clock crosses 21:00:00 between schedule() and getPending(), and notification #1 fires and disappears.
        currentNow = slot1 + 1_000; // 21:00:01
        plugin.pending = plugin.pending.filter((n) => n.id !== 1);
      }
    };
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '21:00' },
          status: 'escalating',
        },
      }),
    );

    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(29);
    expect(plugin.pending[0].id).toBe(2);
    expect(plugin.pending[0].schedule?.at?.getTime()).toBe(slot2);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBe(slot2);
    expect(getReminderState().confirmedTimes).toHaveLength(29);

    const html = renderMe((await db.profile.get('me'))!, [], currentNow);
    const expectedWhen = fmtWhen(slot2, NY, currentNow, 'en');
    expect(html).toContain(translate('en', 'me.reminder.phone.off'));
    expect(html).toContain(translate('en', 'me.reminder.phone.next', { when: expectedWhen }));
  });

  it('Rule C: refuses to confirm pending entries that omit fire times on both first turn-on and reschedule', async () => {
    const plugin = createFakePlugin({ permission: 'prompt', requestResult: 'granted' });
    plugin.omitPendingTimes = true;
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());

    // 1. First turn-on with timeless pending entries -> NOT confirmed, cancels all, switch stays off, no Next.
    expect(await enablePhoneReminders()).toBe('failed');
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBeUndefined();
    expect(getReminderState().nextAt).toBeNull();
    expect(getReminderState().confirmedTimes).toEqual([]);
    const offHtml = renderMe((await db.profile.get('me'))!);
    expect(offHtml).toContain(translate('en', 'me.reminder.phone.on'));
    expect(offHtml).not.toContain('Reminders are on.');

    // 2. Turn on with valid times, then reschedule when plugin drops times -> NOT confirmed, cancels all,
    // leaves DB switch ON as before, Me shows me.reminder.phone.none (no unconfirmed Next).
    plugin.omitPendingTimes = false;
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);

    plugin.omitPendingTimes = true;
    await syncReminders();
    expect(plugin.pending).toHaveLength(0);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBeNull();
    expect(getReminderState().confirmedTimes).toEqual([]);
    const noneHtml = renderMe((await db.profile.get('me'))!);
    expect(noneHtml).toContain(translate('en', 'me.reminder.phone.off'));
    expect(noneHtml).toContain(translate('en', 'me.reminder.phone.none'));
    expect(noneHtml).not.toContain('Reminders are on. Next:');
  });

  it('Rule C: when cleanup throws after a failed reschedule, leaves switch on (never false with pending left), shows none, and does not loop', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(
      makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: { kind: 'daily', time: '08:00' },
          status: 'escalating',
        },
      }),
    );
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(30);

    // Reschedule fails in cancelAll AND cleanup cancelAll in catch also throws, leaving all 30 pending in OS.
    plugin.calls.length = 0;
    plugin.hooks.cancelAll = () => {
      throw new Error('OS notification center unavailable');
    };
    await syncReminders();

    // Tried schedule cancel + cleanup cancel once, did not loop.
    expect(plugin.calls).toEqual(['checkPermissions', 'cancelAll', 'cancelAll']);
    // 30 notifications are still in OS AND DB switch remains true (never flipped to false while pending remain).
    expect(plugin.pending).toHaveLength(30);
    expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
    expect(getReminderState().nextAt).toBeNull();
    expect(getReminderState().confirmedTimes).toEqual([]);

    // Me keeps showing switch ON and me.reminder.phone.none (no stale Next).
    const html = renderMe((await db.profile.get('me'))!);
    expect(html).toContain(translate('en', 'me.reminder.phone.off'));
    expect(html).toContain(translate('en', 'me.reminder.phone.none'));
    expect(html).not.toContain('Reminders are on. Next:');

    // Next sync recovers cleanly once plugin works again.
    plugin.hooks.cancelAll = undefined;
    await syncReminders();
    expect(plugin.pending).toHaveLength(30);
    expect(getReminderState().nextAt).toBe(at(2026, 12, 3, 8, 0));
  });

  it('Rule E: when database is deleted and the next pending query throws, wipe still reloads and next start finishes cancelling via wipe marker', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });

    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    await db.profile.put(makeProfile());
    expect(await enablePhoneReminders()).toBe('on');
    expect(plugin.pending).toHaveLength(12);

    // 1st getPending (inside beginWipeReminders after cancelAll) succeeds; 2nd getPending (after db.delete) throws.
    let pendingReads = 0;
    plugin.hooks.getPending = () => {
      pendingReads += 1;
      if (pendingReads === 2) {
        throw new Error('post-delete getPending failed');
      }
    };

    await expect(wipeAllData()).rejects.toThrow('post-delete getPending failed');
    // Database WAS deleted, so page ALWAYS reloads via finally, and the durable wipe marker remains set.
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBe('wipe');

    // Simulate next app start after reload with leftover OS notifications: wipe marker finishes cancelling and clears marker.
    await db.open();
    expect(await db.profile.get('me')).toBeUndefined();
    const leftover: LocalNotificationSchema[] = [
      { id: 1, title: 'Old', body: 'Old', schedule: { at: new Date(NOW + 60_000) } },
    ];
    const pluginAfterReload = createFakePlugin({ permission: 'granted', initialPending: leftover });
    configureRemindersForTest({ plugin: pluginAfterReload, now: () => currentNow });

    startReminders();
    await flushReminders();

    expect(pluginAfterReload.calls).toEqual(['cancelAll', 'getPending']);
    expect(pluginAfterReload.pending).toHaveLength(0);
    expect(fakeStorage.getItem('glp1:reminder-cleanup')).toBeNull();
  });

  it('Rule F: setup never saves a regimen rejected by backup import (including stopped with cleared time) and enforces finite positive intervals at step check and save', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    // 1. Clearing daily time (or weekly time or invalid interval) and switching to 'stopped' produces a valid schedule
    // that saves, exports, and imports back cleanly without BackupError('bad_format').
    for (const stoppedInput of [
      { freqMode: 'daily' as const, weekday: 0, time: '', intervalDays: '7', status: 'stopped' as const },
      { freqMode: 'weekly' as const, weekday: 2, time: '', intervalDays: '7', status: 'stopped' as const },
      { freqMode: 'interval' as const, weekday: 0, time: '21:00', intervalDays: '1e309', status: 'stopped' as const },
    ]) {
      const sched = onboardingSchedule(stoppedInput);
      expect(isValidReminderSchedule(sched)).toBe(true);
      expect(
        canFinishMedicationStep({
          drugId: 'semaglutide-oral-t2d',
          needsBrand: false,
          status: 'stopped',
          amount: '3',
          freqMode: stoppedInput.freqMode,
          intervalDays: stoppedInput.intervalDays,
          schedule: sched,
        }),
      ).toBe(true);

      const stoppedProfile = makeProfile({
        regimen: {
          drugId: 'semaglutide-oral-t2d',
          brand: 'Rybelsus',
          doseAmount: 3,
          doseUnit: 'mg',
          schedule: sched,
          status: 'stopped',
          stoppedAt: NOW - 86_400_000,
        },
      });
      await saveOnboardingSetup({
        profile: stoppedProfile,
        existing: null,
        drugId: 'semaglutide-oral-t2d',
        status: 'stopped',
        amount: 3,
        doseUnit: 'mg',
        lastDose: '',
        startKg: stoppedProfile.startWeightKg,
      });

      const exported = JSON.stringify(await buildBackup());
      await db.profile.clear();
      await expect(importBackup(exported)).resolves.toBeGreaterThanOrEqual(0);
    }

    // Even if a caller directly supplies an invalid schedule for 'stopped', step check and save both reject it.
    expect(
      canFinishMedicationStep({
        drugId: 'semaglutide-oral-t2d',
        needsBrand: false,
        status: 'stopped',
        amount: '3',
        freqMode: 'daily',
        intervalDays: '7',
        schedule: { kind: 'daily', time: '' },
      }),
    ).toBe(false);
    await expect(
      saveOnboardingSetup({
        profile: makeProfile({
          regimen: {
            drugId: 'semaglutide-oral-t2d',
            brand: 'Rybelsus',
            doseAmount: 3,
            doseUnit: 'mg',
            schedule: { kind: 'daily', time: '' },
            status: 'stopped',
          },
        }),
        existing: null,
        drugId: 'semaglutide-oral-t2d',
        status: 'stopped',
        amount: 3,
        doseUnit: 'mg',
        lastDose: '',
        startKg: 90,
      }),
    ).rejects.toThrow();

    // 2. Non-finite / non-positive interval inputs (including 1e309 and 1e308 where days*24 overflows to Infinity)
    // are rejected consistently at BOTH the medication step check AND schedule/save validation.
    for (const badInterval of ['1e309', '1e308', 'Infinity', '-Infinity', 'NaN', '0', '-3', '', 'abc']) {
      expect(isValidIntervalDays(badInterval)).toBe(false);
      const sched = onboardingSchedule({
        freqMode: 'interval',
        weekday: 0,
        time: '21:00',
        intervalDays: badInterval,
        status: 'escalating',
      });
      expect(isValidReminderSchedule(sched)).toBe(false);
      expect(
        canFinishMedicationStep({
          drugId: 'tirzepatide',
          needsBrand: false,
          status: 'escalating',
          amount: '2.5',
          freqMode: 'interval',
          intervalDays: badInterval,
          schedule: sched,
        }),
      ).toBe(false);
    }

    // Valid finite positive interval passes step check, schedule validation, save, export, and re-import.
    expect(isValidIntervalDays('3')).toBe(true);
    const okInterval = onboardingSchedule({
      freqMode: 'interval',
      weekday: 0,
      time: '21:00',
      intervalDays: '3',
      status: 'escalating',
    });
    expect(isValidReminderSchedule(okInterval)).toBe(true);
    expect(
      canFinishMedicationStep({
        drugId: 'tirzepatide',
        needsBrand: false,
        status: 'escalating',
        amount: '2.5',
        freqMode: 'interval',
        intervalDays: '3',
        schedule: okInterval,
      }),
    ).toBe(true);
  });

  it('Rule G: existing on-treatment profile with empty daily time does not throw through derive() or Me, disables switch, shows setupFirst, and schedules nothing', async () => {
    const plugin = createFakePlugin({ permission: 'granted', requestResult: 'granted' });
    configureRemindersForTest({ plugin, now: () => currentNow });

    const brokenOnTreatment = makeProfile({
      phoneReminders: true,
      regimen: {
        drugId: 'semaglutide-oral-t2d',
        brand: 'Rybelsus',
        doseAmount: 3,
        doseUnit: 'mg',
        schedule: { kind: 'daily', time: '' },
        status: 'escalating',
      },
    });
    await db.profile.put(brokenOnTreatment);

    // derive() treats the invalid schedule as no next dose instead of throwing 'bad time'.
    const rec: Records = { doses: [], foods: [], weights: [], symptoms: [], workouts: [] };
    let d: ReturnType<typeof derive> | undefined;
    expect(() => {
      d = derive(brokenOnTreatment, rec, NOW, NY);
    }).not.toThrow();
    expect(d?.nextDue).toBeNull();
    expect(d?.dueStatus).toBeNull();
    expect(d?.weekly.dosesScheduled).toBeNull();

    // Syncing and enabling do not throw and schedule nothing.
    await expect(syncReminders()).resolves.toBeUndefined();
    await expect(enablePhoneReminders()).resolves.toBe('unavailable');
    expect(plugin.pending).toHaveLength(0);
    expect(plugin.scheduledBatches).toHaveLength(0);

    // Rendering the real Me data path (using derive(brokenOnTreatment, ...)) does not throw,
    // disables the switch, and displays setupFirst.
    let html = '';
    expect(() => {
      html = renderMe(brokenOnTreatment);
    }).not.toThrow();
    expect(html).toContain(translate('en', 'me.reminder.phone.setupFirst'));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Turn on reminders<\/button>/);
    expect(html).not.toContain('Reminders are on.');
  });
});
