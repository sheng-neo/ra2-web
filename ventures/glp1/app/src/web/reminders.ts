/**
 * Phone-local dose reminders (native app only).
 *
 * All interaction with `@capacitor/local-notifications` lives here; the rest of the app only calls
 * the functions exported below. In a browser (non-native runtime), every function is a no-op and
 * throws nothing. Only type-only imports from `@capacitor/local-notifications` are used so the
 * launch web build never pulls in Capacitor's web HTTP helper or any network call.
 *
 * Scheduling rules and wording live in `src/core/reminders.ts` and are only called here:
 * - Permission is requested ONLY when the person turns reminders on, never at startup.
 * - Every reschedule cancels all pending notifications for this app and confirms the pending list
 *   is empty first, then schedules up to `reminderHorizon(schedule)` one-shot notifications (never
 *   repeating, <= MAX_REMINDERS) and confirms the scheduled batch is actually pending.
 * - Notifications carry only title, body, default sound, and fire time — no image, no buttons,
 *   no badge count.
 */
import type {
  CancelOptions,
  LocalNotificationSchema,
  LocalNotificationsPlugin,
  PendingLocalNotificationSchema,
  PendingResult,
  PermissionStatus,
  ScheduleOptions,
  ScheduleResult,
} from '@capacitor/local-notifications';
import { useSyncExternalStore } from 'react';
import { drugById } from '../core/catalog';
import { langOrDefault } from '../core/i18n';
import { MAX_REMINDERS, reminderHorizon, reminderText, reminderTimes } from '../core/reminders';
import type { Schedule } from '../core/schedule';
import type { DoseEvent, Profile, Regimen } from '../core/types';
import { db, deviceTz } from './db';

export interface LocalNotificationsAdapter {
  checkPermissions(): Promise<Pick<PermissionStatus, 'display'>>;
  requestPermissions(): Promise<Pick<PermissionStatus, 'display'>>;
  schedule(options: ScheduleOptions): Promise<ScheduleResult | void>;
  getPending(): Promise<PendingResult>;
  cancel(options: CancelOptions): Promise<void>;
  cancelAll?(): Promise<void>;
}

export interface ReminderUiState {
  permission: 'unknown' | 'granted' | 'denied';
  denied: boolean;
  /** True only after the current batch (or empty batch for an unstarted interval schedule) is confirmed pending. */
  confirmed: boolean;
  /** Earliest fire time (epoch ms) of the actually pending confirmed batch, or null when 0 pending. */
  nextAt: number | null;
  lastSyncMs: number;
  busy: boolean;
}

export interface SyncRemindersOptions {
  nowMs?: number;
  /** Clear a prior denied notice when profile.phoneReminders is not true (e.g. after backup restore). */
  resetDeniedIfOff?: boolean;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: { LocalNotifications?: LocalNotificationsAdapter };
  PluginHeaders?: Array<{ name?: string }>;
  nativePromise?: <T = unknown>(pluginName: string, methodName: string, options?: unknown) => Promise<T>;
}

const INITIAL_STATE: ReminderUiState = {
  permission: 'unknown',
  denied: false,
  confirmed: false,
  nextAt: null,
  lastSyncMs: 0,
  busy: false,
};

const MAX_SCHEDULE_ATTEMPTS = 3;
const PENDING_TIME_TOLERANCE_MS = 2_000;

let state: ReminderUiState = { ...INITIAL_STATE };
const subs = new Set<() => void>();

/** undefined = detect from window.Capacitor; null = force non-native (browser) for tests; object = fake plugin for tests. */
let pluginOverride: LocalNotificationsAdapter | null | undefined = undefined;
let nowFn: () => number = () => Date.now();
let chain: Promise<void> = Promise.resolve();
let started = false;
let stopListeners: (() => void) | null = null;
let syncGen = 0;
let wiping = false;

function setState(patch: Partial<ReminderUiState>): void {
  state = { ...state, ...patch };
  subs.forEach((fn) => fn());
}

export function getReminderState(): ReminderUiState {
  return state;
}

export function useReminderState(): ReminderUiState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
    () => state,
  );
}

/** Matches `parseHHMM` in `src/core/tz.ts`: HH:MM with hour 0..23 and minute 0..59. */
export function isValidClockTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return false;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** Shared schedule validity check used by Onboarding, backup restore, Me, and scheduling entry points. */
export function isValidReminderSchedule(schedule: unknown): schedule is Schedule {
  if (!schedule || typeof schedule !== 'object') return false;
  const s = schedule as Partial<Schedule>;
  if (s.kind === 'weekly') {
    return (
      typeof s.weekday === 'number' &&
      Number.isInteger(s.weekday) &&
      s.weekday >= 0 &&
      s.weekday <= 6 &&
      isValidClockTime(s.time)
    );
  }
  if (s.kind === 'daily') {
    return isValidClockTime(s.time);
  }
  if (s.kind === 'interval') {
    if (typeof s.hours !== 'number' || !Number.isFinite(s.hours) || s.hours <= 0) return false;
    if (s.time !== undefined && s.time !== '' && !isValidClockTime(s.time)) return false;
    return true;
  }
  return false;
}

/** True when a regimen has both a medication and a valid dose schedule/time. */
export function hasValidReminderSchedule(regimen: Regimen | null | undefined): regimen is Regimen {
  if (!regimen || typeof regimen !== 'object') return false;
  if (typeof regimen.drugId !== 'string' || regimen.drugId.trim() === '') return false;
  return isValidReminderSchedule(regimen.schedule);
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap && typeof cap === 'object' ? cap : null;
}

function getNativePlugin(): LocalNotificationsAdapter | null {
  if (pluginOverride !== undefined) return pluginOverride;
  const cap = getCapacitor();
  if (!cap?.isNativePlatform?.()) return null;

  const direct = cap.Plugins?.LocalNotifications;
  if (direct && typeof direct.checkPermissions === 'function' && typeof direct.schedule === 'function') {
    return direct;
  }

  const hasHeader = Array.isArray(cap.PluginHeaders) && cap.PluginHeaders.some((h) => h?.name === 'LocalNotifications');
  const nativePromise = cap.nativePromise;
  if (hasHeader && typeof nativePromise === 'function') {
    return {
      checkPermissions: () => nativePromise<PermissionStatus>('LocalNotifications', 'checkPermissions'),
      requestPermissions: () => nativePromise<PermissionStatus>('LocalNotifications', 'requestPermissions'),
      schedule: (options) => nativePromise<ScheduleResult>('LocalNotifications', 'schedule', options),
      getPending: () => nativePromise<PendingResult>('LocalNotifications', 'getPending'),
      cancel: (options) => nativePromise<void>('LocalNotifications', 'cancel', options),
      cancelAll: () => nativePromise<void>('LocalNotifications', 'cancelAll'),
    } satisfies Pick<
      LocalNotificationsPlugin,
      'checkPermissions' | 'requestPermissions' | 'schedule' | 'getPending' | 'cancel' | 'cancelAll'
    >;
  }

  return null;
}

/** True only inside the native app where the LocalNotifications plugin is available. */
export function isPhoneRemindersAvailable(): boolean {
  return getNativePlugin() !== null;
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function lastDoseMsFor(doses: DoseEvent[], drugId: string): number | null {
  let latest: number | null = null;
  for (const d of doses) {
    if (d.deletedAt !== null || d.drugId !== drugId) continue;
    if (latest === null || d.occurredAt > latest) latest = d.occurredAt;
  }
  return latest;
}

function pendingAtMs(item: PendingLocalNotificationSchema): number | null {
  const at: unknown = item.schedule?.at;
  if (at instanceof Date) {
    const ms = at.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof at === 'string' && at.length > 0) {
    const ms = Date.parse(at);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function earliestPendingMs(items: PendingLocalNotificationSchema[]): number | null {
  let earliest: number | null = null;
  for (const item of items) {
    const ms = pendingAtMs(item);
    if (ms !== null && (earliest === null || ms < earliest)) earliest = ms;
  }
  return earliest;
}

/** Cancels all pending notifications and confirms `getPending()` is empty; throws if any remain. */
async function cancelAllPending(plugin: LocalNotificationsAdapter): Promise<void> {
  if (typeof plugin.cancelAll === 'function') {
    await plugin.cancelAll();
  } else {
    const pending = await plugin.getPending();
    const list = Array.isArray(pending?.notifications) ? pending.notifications : [];
    if (list.length === 0) return;
    await plugin.cancel({ notifications: list.map((n) => ({ id: n.id })) });
  }
  const remaining = await plugin.getPending();
  const after = Array.isArray(remaining?.notifications) ? remaining.notifications : [];
  if (after.length > 0) {
    throw new Error(`pending reminders remain after cancel (${after.length})`);
  }
}

/** Confirms 0 pending notifications exist, cancelling if any leftover notifications are present. */
async function ensureNoPending(plugin: LocalNotificationsAdapter): Promise<void> {
  const pending = await plugin.getPending();
  const list = Array.isArray(pending?.notifications) ? pending.notifications : [];
  if (list.length === 0) return;
  await cancelAllPending(plugin);
}

/**
 * Verifies with `getPending()` that the exact scheduled batch landed in the OS notification center
 * (catching async native `center.add` errors and partial schedules). Returns the earliest fire time
 * of the confirmed pending batch.
 */
async function confirmPendingBatch(
  plugin: LocalNotificationsAdapter,
  expected: LocalNotificationSchema[],
): Promise<number | null> {
  const pending = await plugin.getPending();
  const items = Array.isArray(pending?.notifications) ? pending.notifications : [];
  if (items.length !== expected.length) {
    throw new Error(`pending notification count mismatch: expected ${expected.length}, got ${items.length}`);
  }
  if (expected.length === 0) return null;

  const byId = new Map<number, PendingLocalNotificationSchema>();
  for (const item of items) {
    byId.set(Number(item.id), item);
  }
  if (byId.size !== expected.length) {
    throw new Error('duplicate or missing pending notification ids');
  }

  let earliest: number | null = null;
  for (const exp of expected) {
    const found = byId.get(exp.id);
    if (!found) {
      throw new Error(`missing scheduled notification id ${exp.id}`);
    }
    if (typeof found.title === 'string' && found.title !== exp.title) {
      throw new Error(`pending notification ${exp.id} title mismatch`);
    }
    if (typeof found.body === 'string' && found.body !== exp.body) {
      throw new Error(`pending notification ${exp.id} body mismatch`);
    }
    const expMs = exp.schedule?.at?.getTime() ?? null;
    const actualMs = pendingAtMs(found);
    if (expMs !== null) {
      if (actualMs !== null && Math.abs(actualMs - expMs) > PENDING_TIME_TOLERANCE_MS) {
        throw new Error(`pending notification ${exp.id} fire time mismatch`);
      }
      const effectiveMs = actualMs ?? expMs;
      if (earliest === null || effectiveMs < earliest) earliest = effectiveMs;
    }
  }
  return earliest;
}

async function scheduleAndConfirm(
  plugin: LocalNotificationsAdapter,
  profile: Profile,
  readNow: () => number,
): Promise<{ nextAt: number | null; syncedAt: number }> {
  await cancelAllPending(plugin);
  const reg = profile.regimen;
  if (!hasValidReminderSchedule(reg)) {
    return { nextAt: null, syncedAt: readNow() };
  }

  const doses = await db.doses.toArray();
  const lastDoseMs = lastDoseMsFor(doses, reg.drugId);
  const tz = profile.tz || deviceTz();
  const count = reminderHorizon(reg.schedule);
  const route = drugById(reg.drugId).route;
  const lang = langOrDefault(profile);
  const { title, body } = reminderText(route, lang);

  // Read the clock AFTER permission returned, old batch cancelled, and dose records read.
  // Re-check right before submitting; if the first fire time is no longer in the future,
  // recompute the entire batch so no past notification is ever submitted.
  let syncedAt = readNow();
  let times: number[] = [];
  let notifications: LocalNotificationSchema[] = [];

  for (let attempt = 0; attempt < MAX_SCHEDULE_ATTEMPTS; attempt++) {
    syncedAt = readNow();
    times = reminderTimes(reg.schedule, lastDoseMs, syncedAt, tz, count).slice(0, MAX_REMINDERS);
    if (times.length === 0) {
      return { nextAt: null, syncedAt };
    }
    notifications = times.map((atMs, idx) => ({
      id: idx + 1,
      title,
      body,
      sound: 'default',
      schedule: { at: new Date(atMs) },
    }));
    const beforeSubmit = readNow();
    if (times[0] > beforeSubmit) {
      syncedAt = beforeSubmit;
      break;
    }
    if (attempt === MAX_SCHEDULE_ATTEMPTS - 1) {
      throw new Error('reminder fire time passed before submission');
    }
  }

  await plugin.schedule({ notifications });
  const nextAt = await confirmPendingBatch(plugin, notifications);
  return { nextAt, syncedAt };
}

async function readProfileSafe(): Promise<Profile | undefined> {
  try {
    return await db.profile.get('me');
  } catch {
    return undefined;
  }
}

/**
 * Re-checks permission (never prompts) and cancels/reschedules pending notifications to match
 * the saved profile and dose log. Also finishes interrupted cleanups whenever the profile says
 * off or is gone. Safe to call anywhere; no-op in a browser.
 */
export function syncReminders(options: SyncRemindersOptions = {}): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  const myGen = ++syncGen;
  const readNow = () => options.nowMs ?? nowFn();
  return enqueue(async () => {
    if (wiping) return;
    const plugin = getNativePlugin();
    if (!plugin) return;
    const profile = await readProfileSafe();

    // No profile (fresh install or after interrupted wipe): finish any pending cleanup.
    if (!profile) {
      await ensureNoPending(plugin);
      setState({ permission: 'unknown', denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
      return;
    }

    // While redoing setup with reminders on, leave existing notifications until setup commits.
    if (profile.onboardedAt === null) {
      if (profile.phoneReminders !== true) {
        await ensureNoPending(plugin);
        setState({ confirmed: false, nextAt: null, lastSyncMs: readNow() });
      }
      return;
    }

    // Profile says off (or legacy profile without the field): always finish any interrupted cleanup.
    if (profile.phoneReminders !== true) {
      await ensureNoPending(plugin);
      const keepDenied = !options.resetDeniedIfOff && hasValidReminderSchedule(profile.regimen) && state.denied;
      setState({ confirmed: false, nextAt: null, denied: keepDenied, lastSyncMs: readNow() });
      return;
    }

    // Medication missing or dose schedule/time invalid: never throw, ensure 0 pending.
    if (!hasValidReminderSchedule(profile.regimen)) {
      await ensureNoPending(plugin);
      setState({ denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
      return;
    }

    // Never request permission outside the explicit turn-on toggle.
    const perm = await plugin.checkPermissions();
    if (perm.display !== 'granted') {
      await ensureNoPending(plugin);
      setState({ permission: 'denied', denied: true, confirmed: false, nextAt: null, lastSyncMs: readNow() });
      return;
    }

    try {
      const { nextAt, syncedAt } = await scheduleAndConfirm(plugin, profile, readNow);
      setState({ permission: 'granted', denied: false, confirmed: true, nextAt, lastSyncMs: syncedAt });
    } catch {
      // Scheduling or confirmation failed: clear any partial batch and leave the switch off so
      // the person can try again, without showing the permission-denied message.
      await cancelAllPending(plugin).catch(() => undefined);
      if (myGen === syncGen) {
        await db.profile.update('me', { phoneReminders: false }).catch(() => undefined);
      }
      setState({ permission: 'granted', denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
    }
  }).catch(() => undefined);
}

/**
 * Turns phone reminders on: requests system notification permission (only here), schedules and
 * confirms the pending batch, and ONLY THEN saves `phoneReminders: true`. Distinguishes refused
 * permission (`'denied'`) from a failed schedule (`'failed'`).
 */
export function enablePhoneReminders(nowMs?: number): Promise<'on' | 'denied' | 'failed' | 'unavailable'> {
  if (!getNativePlugin()) return Promise.resolve('unavailable');
  ++syncGen;
  const readNow = () => nowMs ?? nowFn();
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return 'unavailable' as const;
      const initialProfile = await readProfileSafe();
      if (!initialProfile || !hasValidReminderSchedule(initialProfile.regimen)) {
        await ensureNoPending(plugin).catch(() => undefined);
        setState({ denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
        return 'unavailable' as const;
      }

      let perm: Pick<PermissionStatus, 'display'>;
      try {
        perm = await plugin.requestPermissions();
      } catch {
        setState({ confirmed: false, nextAt: null, denied: false, lastSyncMs: readNow() });
        return 'failed' as const;
      }

      if (perm.display !== 'granted') {
        await cancelAllPending(plugin).catch(() => undefined);
        if (initialProfile.phoneReminders === true) {
          await db.profile.update('me', { phoneReminders: false }).catch(() => undefined);
        }
        setState({ permission: 'denied', denied: true, confirmed: false, nextAt: null, lastSyncMs: readNow() });
        return 'denied' as const;
      }

      // Re-read the saved profile after the permission dialog closes (it may have changed).
      const freshProfile = await readProfileSafe();
      if (!freshProfile || !hasValidReminderSchedule(freshProfile.regimen)) {
        await ensureNoPending(plugin).catch(() => undefined);
        setState({ permission: 'granted', denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
        return 'unavailable' as const;
      }

      try {
        const { nextAt, syncedAt } = await scheduleAndConfirm(plugin, freshProfile, readNow);
        await db.profile.update('me', { phoneReminders: true });
        setState({ permission: 'granted', denied: false, confirmed: true, nextAt, lastSyncMs: syncedAt });
        return 'on' as const;
      } catch {
        // Scheduling, confirmation, or saving failed: clear any partial batch and leave switch off.
        await cancelAllPending(plugin).catch(() => undefined);
        if (freshProfile.phoneReminders === true) {
          await db.profile.update('me', { phoneReminders: false }).catch(() => undefined);
        }
        setState({ permission: 'granted', denied: false, confirmed: false, nextAt: null, lastSyncMs: readNow() });
        return 'failed' as const;
      }
    } finally {
      setState({ busy: false });
    }
  });
}

/**
 * Turns phone reminders off: cancels all pending notifications and confirms the pending list is
 * empty BEFORE saving `phoneReminders: false`. Returns `'failed'` without marking the switch off
 * if cancelling fails or any notification remains pending.
 */
export function disablePhoneReminders(): Promise<'off' | 'failed' | 'unavailable'> {
  if (!getNativePlugin()) return Promise.resolve('unavailable');
  ++syncGen;
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return 'unavailable' as const;
      await cancelAllPending(plugin);
      const profile = await readProfileSafe();
      if (profile) {
        await db.profile.update('me', { phoneReminders: false });
      }
      setState({ denied: false, confirmed: false, nextAt: null, lastSyncMs: nowFn() });
      return 'off' as const;
    } catch {
      // Cancelling failed or notifications remain pending: do NOT save phoneReminders: false or
      // report success. Refresh nextAt from whatever is actually pending if readable.
      const plugin = getNativePlugin();
      if (plugin) {
        try {
          const pending = await plugin.getPending();
          const list = Array.isArray(pending?.notifications) ? pending.notifications : [];
          if (list.length > 0) {
            setState({ nextAt: earliestPendingMs(list), lastSyncMs: nowFn() });
          }
        } catch {
          /* Keep existing state when pending list cannot be read. */
        }
      }
      return 'failed' as const;
    } finally {
      setState({ busy: false });
    }
  });
}

/**
 * Cancels all pending notifications and confirms 0 remain (used by "Delete all data").
 * Rejects if cancelling fails or any notification remains pending. No-op in a browser.
 */
export function cancelAllReminders(): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  ++syncGen;
  return enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await cancelAllPending(plugin);
    setState({ denied: false, confirmed: false, nextAt: null, busy: false, lastSyncMs: nowFn() });
  });
}

/**
 * Runs a destructive wipe body with reminder rescheduling paused: cancels and confirms 0 pending
 * notifications BEFORE the wipe body runs, and re-confirms 0 pending AFTER before returning.
 * Throws without finishing if cancelling fails at either step. No-op wrapper in a browser.
 */
export async function runWithRemindersCleared(wipeBody: () => Promise<void>): Promise<void> {
  if (!getNativePlugin()) {
    await wipeBody();
    return;
  }
  ++syncGen;
  await enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await cancelAllPending(plugin);
    wiping = true;
    setState({ denied: false, confirmed: false, nextAt: null, busy: false, lastSyncMs: nowFn() });
  });
  try {
    await wipeBody();
    await enqueue(async () => {
      const plugin = getNativePlugin();
      if (!plugin) return;
      await ensureNoPending(plugin);
      setState({ denied: false, confirmed: false, nextAt: null, busy: false, lastSyncMs: nowFn() });
    });
  } finally {
    wiping = false;
  }
}

/**
 * Starts phone reminder syncing once at app boot and whenever the app returns to the foreground.
 * Never requests notification permission. No-op in a browser.
 */
export function startReminders(): void {
  if (started || !getNativePlugin()) return;
  started = true;
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void syncReminders();
    }
  };
  const onResume = () => {
    void syncReminders();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('resume', onResume);
  }
  stopListeners = () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('resume', onResume);
    }
  };
  void syncReminders();
}

/** Waits for any queued reminder operation to finish (for tests). */
export function flushReminders(): Promise<void> {
  return chain;
}

/** Test hook: injects a fake plugin (or null for browser), custom clock, and resets internal state. */
export function configureRemindersForTest(options?: {
  plugin?: LocalNotificationsAdapter | null | undefined;
  now?: () => number;
}): void {
  if (stopListeners) {
    stopListeners();
    stopListeners = null;
  }
  started = false;
  wiping = false;
  syncGen = 0;
  chain = Promise.resolve();
  pluginOverride = options?.plugin;
  nowFn = options?.now ?? (() => Date.now());
  state = { ...INITIAL_STATE };
  subs.forEach((fn) => fn());
}
