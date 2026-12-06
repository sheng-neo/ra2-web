// The iOS bridge injects the plugin at document start. A type-only import keeps
// Capacitor's web HTTP implementation out of the offline launch build.
import type { LocalNotificationsPlugin, ScheduleOptions } from '@capacitor/local-notifications';
import { useSyncExternalStore } from 'react';
import { drugById } from '../core/catalog';
import { langOrDefault } from '../core/i18n';
import { reminderHorizon, reminderText, reminderTimes } from '../core/reminders';
import type { DoseEvent, Profile, Regimen } from '../core/types';
import { db } from './db';
import { isActiveCourse, isValidReminderSchedule } from './derive';

export { isValidReminderSchedule } from './derive';

type Plugin = Pick<LocalNotificationsPlugin, 'checkPermissions' | 'requestPermissions' | 'cancelAll' | 'schedule'>;
interface NativeWindow extends Window {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LocalNotifications?: Plugin } };
}

function nativePlugin() {
  const cap = (globalThis.window as NativeWindow | undefined)?.Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : undefined;
}

export function isPhoneRemindersAvailable(): boolean {
  return !!nativePlugin();
}

// Permission is the only information Me needs from the phone.
type Permission = 'granted' | 'denied' | 'unknown';
let permission: Permission = 'unknown';
const listeners = new Set<() => void>();

function showPermission(value: Permission) {
  permission = value;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useReminderPermission() {
  return useSyncExternalStore(subscribe, () => permission, () => permission);
}

export function canRemind(reg: Regimen | null): reg is Regimen {
  return !!reg && isActiveCourse(reg.status) && isValidReminderSchedule(reg.schedule);
}

export function plannedTimes(reg: Regimen, lastDose: number | null, now: number, tz: string) {
  return reminderTimes(reg.schedule, lastDose, now, tz, reminderHorizon(reg.schedule));
}

async function wanted(plugin: Plugin, profile: Profile | undefined, doses: DoseEvent[]): Promise<ScheduleOptions['notifications']> {
  if (profile?.phoneReminders !== true || !canRemind(profile.regimen)) {
    showPermission('unknown');
    return [];
  }

  const granted = (await plugin.checkPermissions()).display === 'granted';
  showPermission(granted ? 'granted' : 'denied');
  if (!granted) return [];

  const reg = profile.regimen;
  let lastDose: number | null = null;
  for (const dose of doses) {
    if (dose.drugId !== reg.drugId || dose.deletedAt !== null) continue;
    if (lastDose === null || dose.occurredAt > lastDose) lastDose = dose.occurredAt;
  }
  const text = reminderText(drugById(reg.drugId).route, langOrDefault(profile));
  return plannedTimes(reg, lastDose, Date.now(), profile.tz).map((at, i) => ({
    id: i + 1, ...text, sound: 'default', schedule: { at: new Date(at) },
  }));
}

let queue = Promise.resolve();
function enqueue(operation: () => Promise<void>) {
  // A failed read, cancel or schedule ends this operation. The next one starts fresh.
  queue = queue.then(operation).catch(() => undefined);
  return queue;
}

export function sync(): Promise<void> {
  const plugin = nativePlugin();
  if (!plugin) return Promise.resolve();
  return enqueue(async () => {
    const [profile, doses] = await Promise.all([db.profile.get('me'), db.doses.toArray()]);
    const notifications = await wanted(plugin, profile, doses);
    await plugin.cancelAll();
    if (notifications.length) await plugin.schedule({ notifications });
  });
}

export async function turnOn() {
  const plugin = nativePlugin();
  if (!plugin) return;
  if ((await plugin.requestPermissions()).display !== 'granted') {
    return 'denied';
  }
  await db.profile.update('me', { phoneReminders: true });
  await sync();
  return 'on';
}

export async function turnOff() {
  if (!nativePlugin()) return;
  await db.profile.update('me', { phoneReminders: false });
  await sync();
  return 'off';
}

export function cancelAllReminders() {
  const plugin = nativePlugin();
  // A sync already in progress must finish before the wipe cancels its batch.
  return plugin ? enqueue(() => plugin.cancelAll()) : Promise.resolve();
}

export function startReminders() {
  if (!nativePlugin()) return;
  void sync();
  document.addEventListener('resume', sync);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync();
  });
}
