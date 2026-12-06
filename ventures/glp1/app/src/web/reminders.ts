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
 * - Every reschedule reads the profile and dose log first (a read error does nothing at all),
 *   cancels all pending notifications for this app, schedules up to `reminderHorizon(schedule)`
 *   one-shot notifications (never repeating, <= MAX_REMINDERS), and confirms the future pending
 *   batch.
 * - Turning off and wiping record a durable cleanup marker so interrupted cleanups finish on the
 *   next sync.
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
import type { DoseEvent, Profile, Regimen } from '../core/types';
import { db, deviceTz } from './db';
import { isValidClockTime, isValidSchedule } from './derive';

export { isValidClockTime, isValidSchedule as isValidReminderSchedule };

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
  /** Earliest confirmed future fire time (epoch ms), or null when none is confirmed. */
  nextAt: number | null;
  /** Sorted fire times (epoch ms) from the last confirmed pending batch. */
  confirmedTimes: number[];
  lastSyncMs: number;
  busy: boolean;
}

export interface SyncRemindersOptions {
  nowMs?: number;
  /** Clear a prior denied notice when profile.phoneReminders is not true (e.g. after backup restore). */
  resetDeniedIfOff?: boolean;
}

type CleanupIntent = 'off' | 'wipe';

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
  confirmedTimes: [],
  lastSyncMs: 0,
  busy: false,
};

const CLEANUP_MARKER_KEY = 'glp1:reminder-cleanup';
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
let wiping = false;
let memoryCleanup: CleanupIntent | null = null;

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

/** True when a regimen has both a medication and a valid dose schedule/time. */
export function hasValidReminderSchedule(regimen: Regimen | null | undefined): regimen is Regimen {
  if (!regimen || typeof regimen !== 'object') return false;
  if (typeof regimen.drugId !== 'string' || regimen.drugId.trim() === '') return false;
  return isValidSchedule(regimen.schedule);
}

function getStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const s = typeof globalThis !== 'undefined' ? (globalThis as { localStorage?: Storage }).localStorage : undefined;
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function' && typeof s.removeItem === 'function' ? s : null;
  } catch {
    return null;
  }
}

function readCleanup(): CleanupIntent | null {
  const s = getStorage();
  if (s) {
    try {
      const v = s.getItem(CLEANUP_MARKER_KEY);
      if (v === 'off' || v === 'wipe') return v;
      if (v === null) return memoryCleanup;
    } catch {
      return memoryCleanup;
    }
  }
  return memoryCleanup;
}

function writeCleanup(intent: CleanupIntent | null): void {
  const s = getStorage();
  if (s) {
    try {
      if (intent === null) s.removeItem(CLEANUP_MARKER_KEY);
      else s.setItem(CLEANUP_MARKER_KEY, intent);
      memoryCleanup = null;
      return;
    } catch {
      /* Fall back to in-memory marker when localStorage cannot be written. */
    }
  }
  memoryCleanup = intent;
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
 * Completes a durable turn-off or wipe cleanup intention: cancels all, confirms the pending list
 * is empty, finishes the intention (writing `phoneReminders: false` for `'off'`, or nothing for
 * `'wipe'`), and clears the durable marker.
 */
async function finishCleanup(plugin: LocalNotificationsAdapter, intent: CleanupIntent): Promise<void> {
  await cancelAllPending(plugin);
  setState({ nextAt: null, confirmedTimes: [] });
  if (intent === 'off') {
    const profile = await db.profile.get('me');
    if (profile && profile.phoneReminders !== false) {
      await db.profile.update('me', { phoneReminders: false });
    }
  }
  writeCleanup(null);
  setState({
    ...(intent === 'wipe' ? { permission: 'unknown' as const } : {}),
    denied: false,
    nextAt: null,
    confirmedTimes: [],
    lastSyncMs: nowFn(),
  });
}

/**
 * Confirms that every pending notification still in the future at the moment of the check has the
 * expected id, title, body, and fire time, and that no unexpected or timeless entry is pending.
 * Notifications whose time passed between submit and check are no longer expected.
 */
async function confirmPendingBatch(
  plugin: LocalNotificationsAdapter,
  expected: LocalNotificationSchema[],
  readNow: () => number,
): Promise<number[]> {
  const pending = await plugin.getPending();
  const items = Array.isArray(pending?.notifications) ? pending.notifications : [];
  const checkNow = readNow();

  const expectedById = new Map<number, LocalNotificationSchema>();
  for (const exp of expected) {
    expectedById.set(exp.id, exp);
  }

  const seenIds = new Set<number>();
  const confirmedTimes: number[] = [];

  for (const item of items) {
    const id = Number(item.id);
    const exp = expectedById.get(id);
    if (!exp || seenIds.has(id)) {
      throw new Error(`unexpected or duplicate pending notification id ${String(item.id)}`);
    }
    seenIds.add(id);

    if (item.title !== exp.title) {
      throw new Error(`pending notification ${id} title mismatch`);
    }
    if (item.body !== exp.body) {
      throw new Error(`pending notification ${id} body mismatch`);
    }

    const expMs = exp.schedule?.at?.getTime() ?? null;
    const actualMs = pendingAtMs(item);
    if (expMs === null || actualMs === null) {
      throw new Error(`pending notification ${id} missing fire time`);
    }
    if (Math.abs(actualMs - expMs) > PENDING_TIME_TOLERANCE_MS) {
      throw new Error(`pending notification ${id} fire time mismatch`);
    }
    if (actualMs > checkNow) {
      confirmedTimes.push(actualMs);
    }
  }

  for (const exp of expected) {
    const expMs = exp.schedule?.at?.getTime() ?? 0;
    if (expMs > checkNow && !seenIds.has(exp.id)) {
      throw new Error(`missing scheduled notification id ${exp.id}`);
    }
  }

  confirmedTimes.sort((a, b) => a - b);
  return confirmedTimes;
}

async function scheduleAndConfirm(
  plugin: LocalNotificationsAdapter,
  profile: Profile,
  doses: DoseEvent[],
  readNow: () => number,
): Promise<{ confirmedTimes: number[]; syncedAt: number }> {
  await cancelAllPending(plugin);
  const reg = profile.regimen;
  if (!hasValidReminderSchedule(reg)) {
    return { confirmedTimes: [], syncedAt: readNow() };
  }

  const lastDoseMs = lastDoseMsFor(doses, reg.drugId);
  const tz = profile.tz || deviceTz();
  const count = reminderHorizon(reg.schedule);
  const route = drugById(reg.drugId).route;
  const lang = langOrDefault(profile);
  const { title, body } = reminderText(route, lang);

  // Read the clock AFTER permission returned, dose records read, and old batch cancelled.
  // Re-check right before submitting; if the first fire time is no longer in the future,
  // recompute the entire batch so no past notification is ever submitted.
  let syncedAt = readNow();
  let times: number[] = [];
  let notifications: LocalNotificationSchema[] = [];

  for (let attempt = 0; attempt < MAX_SCHEDULE_ATTEMPTS; attempt++) {
    syncedAt = readNow();
    times = reminderTimes(reg.schedule, lastDoseMs, syncedAt, tz, count).slice(0, MAX_REMINDERS);
    if (times.length === 0) {
      return { confirmedTimes: [], syncedAt };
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
  const confirmedTimes = await confirmPendingBatch(plugin, notifications, readNow);
  return { confirmedTimes, syncedAt };
}

/**
 * Re-checks permission (never prompts) and cancels/reschedules pending notifications to match
 * the saved profile and dose log. While a durable cleanup marker is set, finishes that cleanup
 * instead. If reading the profile or doses throws, does nothing at all. Safe to call anywhere;
 * no-op in a browser.
 */
export function syncReminders(options: SyncRemindersOptions = {}): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  const readNow = () => options.nowMs ?? nowFn();
  return enqueue(async () => {
    if (wiping) return;
    const plugin = getNativePlugin();
    if (!plugin) return;

    const cleanup = readCleanup();
    if (cleanup) {
      await finishCleanup(plugin, cleanup);
      return;
    }

    // Never treat a DB read error as "profile is gone": let it abort without touching notifications.
    const profile = await db.profile.get('me');

    // Profile read succeeded and is absent: clean up any leftover notifications.
    if (!profile) {
      await ensureNoPending(plugin);
      setState({ permission: 'unknown', denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
      return;
    }

    // While redoing setup with reminders on, leave existing notifications until setup commits.
    if (profile.onboardedAt === null) {
      if (profile.phoneReminders !== true) {
        await ensureNoPending(plugin);
        setState({ nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
      }
      return;
    }

    // Profile read succeeded and switch is off (or legacy profile without the field): ensure 0 pending.
    if (profile.phoneReminders !== true) {
      await ensureNoPending(plugin);
      const keepDenied = !options.resetDeniedIfOff && hasValidReminderSchedule(profile.regimen) && state.denied;
      setState({ nextAt: null, confirmedTimes: [], denied: keepDenied, lastSyncMs: readNow() });
      return;
    }

    // Medication missing or dose schedule/time invalid: never throw, ensure 0 pending.
    if (!hasValidReminderSchedule(profile.regimen)) {
      await ensureNoPending(plugin);
      setState({ denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
      return;
    }

    // Never request permission outside the explicit turn-on toggle.
    const perm = await plugin.checkPermissions();
    if (perm.display !== 'granted') {
      await ensureNoPending(plugin);
      setState({ permission: 'denied', denied: true, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
      return;
    }

    // Read dose records BEFORE cancelling so a DB read error leaves existing reminders untouched.
    const doses = await db.doses.toArray();

    try {
      const { confirmedTimes, syncedAt } = await scheduleAndConfirm(plugin, profile, doses, readNow);
      setState({
        permission: 'granted',
        denied: false,
        nextAt: confirmedTimes[0] ?? null,
        confirmedTimes,
        lastSyncMs: syncedAt,
      });
    } catch {
      // Cancel any partial batch, leave the saved switch as it was before this attempt, and stop.
      await cancelAllPending(plugin).catch(() => undefined);
      setState({ permission: 'granted', denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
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
  const readNow = () => nowMs ?? nowFn();
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return 'unavailable' as const;

      let initialProfile: Profile | undefined;
      try {
        initialProfile = await db.profile.get('me');
      } catch {
        return 'failed' as const;
      }
      if (!initialProfile || !hasValidReminderSchedule(initialProfile.regimen)) {
        await ensureNoPending(plugin).catch(() => undefined);
        setState({ denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
        return 'unavailable' as const;
      }

      let perm: Pick<PermissionStatus, 'display'>;
      try {
        perm = await plugin.requestPermissions();
      } catch {
        return 'failed' as const;
      }

      if (perm.display !== 'granted') {
        await cancelAllPending(plugin).catch(() => undefined);
        if (initialProfile.phoneReminders === true) {
          await db.profile.update('me', { phoneReminders: false }).catch(() => undefined);
        }
        setState({ permission: 'denied', denied: true, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
        return 'denied' as const;
      }

      // Re-read profile and doses after permission dialog closes; a read error leaves state untouched.
      let freshProfile: Profile | undefined;
      let doses: DoseEvent[];
      try {
        freshProfile = await db.profile.get('me');
        if (!freshProfile || !hasValidReminderSchedule(freshProfile.regimen)) {
          await ensureNoPending(plugin).catch(() => undefined);
          setState({ permission: 'granted', denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
          return 'unavailable' as const;
        }
        doses = await db.doses.toArray();
      } catch {
        return 'failed' as const;
      }

      try {
        const { confirmedTimes, syncedAt } = await scheduleAndConfirm(plugin, freshProfile, doses, readNow);
        await db.profile.update('me', { phoneReminders: true });
        writeCleanup(null);
        setState({
          permission: 'granted',
          denied: false,
          nextAt: confirmedTimes[0] ?? null,
          confirmedTimes,
          lastSyncMs: syncedAt,
        });
        return 'on' as const;
      } catch {
        // First turn-on failed: cancel any partial batch, leave switch off, and stop.
        await cancelAllPending(plugin).catch(() => undefined);
        if (freshProfile.phoneReminders === true) {
          await db.profile.update('me', { phoneReminders: false }).catch(() => undefined);
        }
        setState({ permission: 'granted', denied: false, nextAt: null, confirmedTimes: [], lastSyncMs: readNow() });
        return 'failed' as const;
      }
    } finally {
      setState({ busy: false });
    }
  });
}

/**
 * Turns phone reminders off: records the off intention durably first, cancels all pending
 * notifications, confirms pending is empty, saves `phoneReminders: false`, and clears the marker.
 * Reports `'off'` ONLY when pending is empty and the switch is saved as off.
 */
export function disablePhoneReminders(): Promise<'off' | 'failed' | 'unavailable'> {
  if (!getNativePlugin()) return Promise.resolve('unavailable');
  writeCleanup('off');
  setState({ busy: true });
  return enqueue(async () => {
    try {
      const plugin = getNativePlugin();
      if (!plugin) return 'unavailable' as const;
      await finishCleanup(plugin, 'off');
      return 'off' as const;
    } catch {
      setState({ nextAt: null, confirmedTimes: [], lastSyncMs: nowFn() });
      return 'failed' as const;
    } finally {
      setState({ busy: false });
    }
  });
}

/**
 * Cancels all pending notifications and confirms 0 remain. No-op in a browser.
 */
export function cancelAllReminders(): Promise<void> {
  if (!getNativePlugin()) return Promise.resolve();
  return enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await cancelAllPending(plugin);
    setState({ denied: false, nextAt: null, confirmedTimes: [], busy: false, lastSyncMs: nowFn() });
  });
}

/**
 * Starts a wipe: records the wipe intention durably, pauses reminder rescheduling, and cancels
 * all pending notifications before the database is deleted. No-op in a browser.
 */
export async function beginWipeReminders(): Promise<void> {
  if (!getNativePlugin()) return;
  writeCleanup('wipe');
  wiping = true;
  await enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await cancelAllPending(plugin);
    setState({ denied: false, nextAt: null, confirmedTimes: [], busy: false, lastSyncMs: nowFn() });
  });
}

/**
 * Finishes a wipe after the database is deleted: confirms 0 pending notifications remain and
 * clears the durable wipe marker. If this throws, the marker remains set so the next start
 * finishes cancelling. No-op in a browser.
 */
export async function finishWipeReminders(): Promise<void> {
  if (!getNativePlugin()) return;
  await enqueue(async () => {
    const plugin = getNativePlugin();
    if (!plugin) return;
    await ensureNoPending(plugin);
    writeCleanup(null);
    setState({ permission: 'unknown', denied: false, nextAt: null, confirmedTimes: [], busy: false, lastSyncMs: nowFn() });
  });
}

/** Unpauses reminder syncing after a wipe attempt finishes (used in `finally`). */
export function endWipeReminders(): void {
  wiping = false;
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
  memoryCleanup = null;
  chain = Promise.resolve();
  pluginOverride = options?.plugin;
  nowFn = options?.now ?? (() => Date.now());
  state = { ...INITIAL_STATE };
  subs.forEach((fn) => fn());
}
