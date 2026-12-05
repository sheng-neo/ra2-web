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
 * - Every reschedule cancels all pending notifications for this app first, then schedules up to
 *   `reminderHorizon(schedule)` one-shot notifications (never repeating, <= MAX_REMINDERS).
 * - Notifications carry only title, body, default sound, and fire time — no image, no buttons,
 *   no badge count.
 */
import type {
  CancelOptions,
  LocalNotificationSchema,
  LocalNotificationsPlugin,
  PendingResult,
  PermissionStatus,
  ScheduleOptions,
  ScheduleResult,
} from '@capacitor/local-notifications';
import { useSyncExternalStore } from 'react';
import { drugById } from '../core/catalog';
import { langOrDefault } from '../core/i18n';
import { MAX_REMINDERS, reminderHorizon, reminderText, reminderTimes } from '../core/reminders';
import type { DoseEvent, Profile } from '../core/types';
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
  nextAt: number | null;
  lastSyncMs: number;
  busy: boolean;
}

export interface SyncRemindersOptions {
  nowMs?: number;
  /** Also cancel pending notifications when profile.phoneReminders is not true (e.g. after backup restore). */
  cancelIfOff?: boolean;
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
  nextAt: null,
  lastSyncMs: 0,
  busy: false,
};

let state: ReminderUiState = { ...INITIAL_STATE };
const subs = new Set<() => void>();

/** undefined = detect from window.Capacitor; null = force non-native (browser) for tests; object = fake plugin for tests. */
let pluginOverride: LocalNotificationsAdapter | null | undefined = undefined;
let nowFn: () => number = () => Date.now();
let chain: Promise<void> = Promise.resolve();
let started = false;
let stopListeners: (() => void) | null = null;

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

/** The next reminder moment for `profile`, using the same rule as scheduling. */
export function nextReminderTime(profile: Profile, lastDoseMs: number | null, nowMs: number): number | null {
  const reg = profile.regimen;
  if (!reg?.schedule) return null;
  const tz = profile.tz || deviceTz();
  const times = reminderTimes(reg.schedule, lastDoseMs, nowMs, tz, reminderHorizon(reg.schedule));
  return times[0] ?? null;
}

async function cancelAllPending(plugin: LocalNotificationsAdapter): Promise<void> {
  if (typeof plugin.cancelAll === 'function') {
    await plugin.cancelAll();
    return;
  }
  const pending = await plugin.getPending();
  if (pending.notifications.length > 0) {
    await plugin.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  }
}

async function scheduleForProfile(plugin: LocalNotificationsAdapter, profile: Profile, nowMs: number): Promise<number | null> {
  await cancelAllPending(plugin);
  const reg = profile.regimen;
  if (!reg?.schedule) return null;

  const doses = await db.doses.toArray();
  const lastDoseMs = lastDoseMsFor(doses, reg.drugId);
  const tz = profile.tz || deviceTz();
  const count = reminderHorizon(reg.schedule);
  const times = reminderTimes(reg.schedule, lastDoseMs, nowMs, tz, count).slice(0, MAX_REMINDERS);
  if (times.length === 0) return null;

  const route = drugById(reg.drugId).route;
  const lang = langOrDefault(profile);
  const { title, body } = reminderText(route, lang);
  const notifications: LocalNotificationSchema[] = times.map((atMs, idx) => ({
    id: idx + 1,
    title,
    body,
    sound: 'default',
    schedule: { at: new Date(atMs) },
  }));
  await plugin.schedule({ notifications });
  return times[0] ?? null;
}

/**
 * Re-checks permission (never prompts) and cancels/reschedules pending notifications to match
 * the saved profile and dose log. Safe to call anywhere; no-op in a browser.
 */
export function syncReminders(options: SyncRemindersOptions = {}): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  return enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    const nowMs = options.nowMs ?? nowFn();
    const profile = await db.profile.get('me');
    // Before setup finishes or while redoing setup, do not prompt or touch notifications.
    if (!profile || profile.onboardedAt === null) {
      if (!profile) {
        if (options.cancelIfOff) await cancelAllPending(plugin);
        setState({ permission: 'unknown', denied: false, nextAt: null, lastSyncMs: nowMs });
      }
      return;
    }

    if (profile.phoneReminders !== true) {
      if (options.cancelIfOff) await cancelAllPending(plugin);
      const keepDenied = !options.resetDeniedIfOff && Boolean(profile.regimen?.schedule) && state.denied;
      setState({ nextAt: null, denied: keepDenied, lastSyncMs: nowMs });
      return;
    }

    if (!profile.regimen?.schedule) {
      await cancelAllPending(plugin);
      setState({ denied: false, nextAt: null, lastSyncMs: nowMs });
      return;
    }

    // Never request permission outside the explicit turn-on toggle.
    const perm = await plugin.checkPermissions();
    if (perm.display !== 'granted') {
      await cancelAllPending(plugin);
      setState({ permission: 'denied', denied: true, nextAt: null, lastSyncMs: nowMs });
      return;
    }

    const nextAt = await scheduleForProfile(plugin, profile, nowMs);
    setState({ permission: 'granted', denied: false, nextAt, lastSyncMs: nowMs });
  }).catch(() => undefined);
}

/**
 * Turns phone reminders on: requests system notification permission (only here), persists the
 * switch when granted, and schedules the batch. When denied, leaves the switch off with 0 pending.
 */
export function enablePhoneReminders(nowMs?: number): Promise<'on' | 'denied' | 'unavailable'> {
  if (!getNativePlugin()) return Promise.resolve('unavailable');
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return 'unavailable' as const;
      const resolvedNow = nowMs ?? nowFn();
      const profile = await db.profile.get('me');
      if (!profile || !profile.regimen?.schedule) {
        await cancelAllPending(plugin);
        setState({ denied: false, nextAt: null, lastSyncMs: resolvedNow });
        return 'unavailable' as const;
      }

      const perm = await plugin.requestPermissions();
      if (perm.display !== 'granted') {
        await cancelAllPending(plugin);
        if (profile.phoneReminders === true) {
          await db.profile.update('me', { phoneReminders: false });
        }
        setState({ permission: 'denied', denied: true, nextAt: null, lastSyncMs: resolvedNow });
        return 'denied' as const;
      }

      await db.profile.update('me', { phoneReminders: true });
      const updated = (await db.profile.get('me')) ?? { ...profile, phoneReminders: true };
      const nextAt = await scheduleForProfile(plugin, updated, resolvedNow);
      setState({ permission: 'granted', denied: false, nextAt, lastSyncMs: resolvedNow });
      return 'on' as const;
    } catch {
      const plugin = getNativePlugin();
      if (plugin) await cancelAllPending(plugin).catch(() => undefined);
      setState({ permission: 'denied', denied: true, nextAt: null });
      return 'denied' as const;
    } finally {
      setState({ busy: false });
    }
  });
}

/** Turns phone reminders off and cancels all pending notifications for this app. */
export function disablePhoneReminders(): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return;
      const profile = await db.profile.get('me');
      if (profile) {
        await db.profile.update('me', { phoneReminders: false });
      }
      await cancelAllPending(plugin);
      setState({ denied: false, nextAt: null, lastSyncMs: nowFn() });
    } catch {
      /* Turning off still leaves the UI off even if the native call fails. */
    } finally {
      setState({ busy: false });
    }
  });
}

/** Cancels all pending notifications (used by "Delete all data"). No-op in a browser. */
export function cancelAllReminders(): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  return enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await cancelAllPending(plugin);
    setState({ denied: false, nextAt: null, busy: false });
  }).catch(() => undefined);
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
  chain = Promise.resolve();
  pluginOverride = options?.plugin;
  nowFn = options?.now ?? (() => Date.now());
  state = { ...INITIAL_STATE };
  subs.forEach((fn) => fn());
}
