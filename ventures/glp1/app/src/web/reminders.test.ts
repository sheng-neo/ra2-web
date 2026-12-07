import 'fake-indexeddb/auto';
import type { LocalNotificationSchema, LocalNotificationsPlugin, ScheduleOptions } from '@capacitor/local-notifications';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drugById } from '../core/catalog';
import { langOrDefault } from '../core/i18n';
import { newProfile } from '../core/profile';
import { reminderHorizon, reminderText, reminderTimes } from '../core/reminders';
import type { Schedule } from '../core/schedule';
import { fmtWhen, HOUR } from '../core/tz';
import type { Profile, Regimen } from '../core/types';
import { addDose, deleteRecord, setCourseStatus, updateProfile } from './actions';
import * as database from './db';
import { base, db, deviceTz } from './db';
import { derive } from './derive';
import { buildBackup, importBackup } from './exportData';
import { I18nProvider, translate } from './i18n';
import { cancelAllReminders, isValidReminderSchedule, startReminders, sync, turnOff, turnOn, usePhoneReminderSwitch } from './reminders';
import { Me } from './screens/Me';
import { medicationStepReady, saveOnboardingSetup, setupSchedule, timeForMedication } from './screens/Onboarding';
import { setupStart } from './setupChoice';
import { useUi } from './store';
import { wipeAllData } from './wipe';

const tz = 'America/New_York';
const now = Date.parse('2026-12-02T20:59:00-05:00');
const regimen: Regimen = {
  drugId: 'tirzepatide', doseAmount: 2.5, doseUnit: 'mg', status: 'maintenance',
  schedule: { kind: 'daily', time: '21:00' }, weeksOnDoseAtStart: null,
};
function profile(reg = regimen): Profile {
  return { ...newProfile(tz), onboardedAt: now - 24 * HOUR, phoneReminders: true, regimen: { ...reg } };
}

class Phone implements Pick<LocalNotificationsPlugin, 'checkPermissions' | 'requestPermissions' | 'cancelAll' | 'schedule'> {
  display: 'granted' | 'denied' | 'prompt' = 'granted';
  calls: string[] = [];
  pending: LocalNotificationSchema[] = [];
  checkPermissions = vi.fn(async () => {
    this.calls.push('check');
    return { display: this.display };
  });
  requestPermissions = vi.fn(async () => {
    this.calls.push('request');
    return { display: this.display };
  });
  cancelAll = vi.fn(async () => {
    this.calls.push('cancel');
    this.pending = [];
  });
  schedule = vi.fn(async ({ notifications }: ScheduleOptions) => {
    this.calls.push('schedule');
    this.pending.push(...notifications);
    return { notifications: notifications.map(({ id }) => ({ id })) };
  });
}

let phone: Phone;
beforeEach(async () => {
  phone = new Phone();
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: { LocalNotifications: phone } } });
  vi.spyOn(database, 'deviceTz').mockReturnValue(tz);
  vi.spyOn(Date, 'now').mockReturnValue(now);
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function batch(p: Profile, lastDose: number | null = null, at = now) {
  const { schedule, drugId } = p.regimen!;
  const text = reminderText(drugById(drugId).route, langOrDefault(p));
  return reminderTimes(schedule, lastDose, at, deviceTz(), reminderHorizon(schedule)).map((ms, i) => ({
    id: i + 1, ...text, sound: 'default', schedule: { at: new Date(ms) },
  }));
}

async function me() {
  const p = (await db.profile.get('me'))!;
  const rec = { doses: await db.doses.toArray(), foods: [], weights: [], workouts: [], symptoms: [] };
  const d = derive(p, rec, Date.now(), deviceTz());
  return renderToStaticMarkup(createElement(I18nProvider, {
    lang: langOrDefault(p), children: createElement(Me, { profile: p, d, onRedoSetup: () => {} }),
  }));
}

function gate() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  return { waiting, release };
}

it('performs no reads, writes or plugin calls in a browser and hides the phone section', async () => {
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => false, Plugins: { LocalNotifications: phone } } });
  await db.profile.put(profile());
  const read = vi.spyOn(db.profile, 'get');
  const doses = vi.spyOn(db.doses, 'toArray');
  const save = vi.spyOn(db.profile, 'update');
  startReminders();
  await sync();
  await turnOn();
  await turnOff();
  await cancelAllReminders();
  expect(read).not.toHaveBeenCalled();
  expect(doses).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(phone.calls).toEqual([]);
  expect(await me()).not.toContain(translate('en', 'me.reminder.phone.title'));
});

it.each(['off', 'missing', 'legacy'] as const)('cancels stale notifications for a %s profile', async (state) => {
  const p = profile();
  if (state === 'off') p.phoneReminders = false;
  if (state === 'legacy') delete p.phoneReminders;
  if (state !== 'missing') await db.profile.put(p);
  phone.pending = batch(p);
  await sync();
  expect(phone.calls).toEqual(['cancel']);
  expect(phone.pending).toEqual([]);
});

it('turns on and submits exactly the future slots, ids and text for the last live dose of this medication', async () => {
  const p = profile({ ...regimen, drugId: 'semaglutide-oral-t2d', schedule: { kind: 'interval', hours: 18 } });
  p.lang = 'hans';
  p.phoneReminders = false;
  await db.profile.put(p);
  const dose = { ...base('quick', now - HOUR), drugId: p.regimen!.drugId, amount: 3, unit: 'mg' as const, site: null };
  await db.doses.bulkAdd([dose, { ...dose, id: 'deleted', occurredAt: now, deletedAt: now }, { ...dose, id: 'other', occurredAt: now, drugId: regimen.drugId }]);
  expect(await turnOn()).toBe('on');
  expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
  expect(phone.calls).toEqual(['request', 'check', 'cancel', 'schedule']);
  expect(phone.pending).toEqual(batch(p, dose.occurredAt));
});

it('waits for the previous batch and reads the latest committed data for the second sync', async () => {
  const p = profile();
  await db.profile.put(p);
  const started = gate();
  const resume = gate();
  const schedule = phone.schedule.getMockImplementation()!;
  phone.schedule.mockImplementationOnce(async (opts) => {
    started.release();
    await resume.waiting;
    return schedule(opts);
  });
  const first = sync();
  await started.waiting;
  const second = sync();
  const fresh = profile({ ...regimen, schedule: { kind: 'weekly', weekday: 1, time: '07:30' } });
  await db.profile.put(fresh);
  expect(phone.calls).toEqual(['check', 'cancel']);
  resume.release();
  await Promise.all([first, second]);
  expect(phone.calls).toEqual(['check', 'cancel', 'schedule', 'check', 'cancel', 'schedule']);
  expect(phone.pending).toEqual(batch(fresh));
});

it.each(['profile', 'doses'])('retains all 30 pending notifications when reading %s throws', async (which) => {
  const p = profile();
  await db.profile.put(p);
  phone.pending = batch(p);
  if (which === 'profile') vi.spyOn(db.profile, 'get').mockRejectedValueOnce(new Error('read'));
  else vi.spyOn(db.doses, 'toArray').mockRejectedValueOnce(new Error('read'));
  await sync();
  expect(phone.calls).toEqual([]);
  expect(phone.pending).toHaveLength(30);
  expect(phone.pending).toEqual(batch(p));
});

it.each(['cancel', 'schedule'])('stops at the first %s error and reconciles on a later sync', async (method) => {
  const p = profile();
  await db.profile.put(p);
  const old = batch(profile({ ...regimen, schedule: { kind: 'daily', time: '07:15' } }));
  phone.pending = [...old];
  if (method === 'cancel') {
    phone.cancelAll.mockRejectedValueOnce(new Error('cancel'));
  } else {
    phone.schedule.mockImplementationOnce(async ({ notifications }) => {
      phone.pending.push(notifications[0]);
      throw new Error('partial schedule');
    });
  }
  await sync();
  expect(phone.cancelAll).toHaveBeenCalledTimes(1);
  expect(phone.schedule).toHaveBeenCalledTimes(method === 'cancel' ? 0 : 1);
  expect(phone.pending).toEqual(method === 'cancel' ? old : batch(p).slice(0, 1));
  const next = batch(p)[0].schedule.at.getTime();
  expect(await me()).toContain(translate('en', 'me.reminder.phone.next', { when: fmtWhen(next, tz, now, 'en') }));
  expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
  await sync();
  expect(phone.pending).toEqual(batch(p));
});

it('uses the clock after the permission prompt closes across 21:00', async () => {
  const p = { ...profile(), phoneReminders: false };
  await db.profile.put(p);
  const allow = gate();
  phone.requestPermissions.mockImplementationOnce(async () => {
    await allow.waiting;
    return { display: 'granted' };
  });
  const turningOn = turnOn();
  expect(phone.requestPermissions).toHaveBeenCalledOnce();
  const later = now + 2 * 60_000;
  vi.mocked(Date.now).mockReturnValue(later);
  allow.release();
  expect(await turningOn).toBe('on');
  expect(phone.pending).toEqual(batch(p, null, later));
  const next = phone.pending[0].schedule!.at!.getTime();
  expect(next).toBe(Date.parse('2026-12-03T21:00:00-05:00'));
  expect(await me()).toContain(translate('en', 'me.reminder.phone.next', { when: fmtWhen(next, tz, later, 'en') }));
});

it('keeps a course stopped in Me off when an earlier permission request finishes', async () => {
  await db.profile.put({ ...profile(), phoneReminders: false });
  const allow = gate();
  phone.requestPermissions.mockImplementationOnce(async () => {
    await allow.waiting;
    return { display: 'granted' };
  });
  const enabling = turnOn();
  await setCourseStatus(regimen, 'stopped');
  allow.release();
  await enabling;
  expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
  expect(phone.schedule).not.toHaveBeenCalled();
});

it('saves an enabled switch as off and removes pending reminders after a refusal', async () => {
  await db.profile.put(profile());
  await sync();
  expect(phone.pending).toHaveLength(30);
  phone.display = 'denied';
  expect(await turnOn()).toBe('denied');
  expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
  expect(phone.pending).toEqual([]);
  expect(await me()).not.toContain(translate('en', 'me.reminder.phone.denied'));
});

it('shows the saved-on denial only while the phone reports denied', async () => {
  await db.profile.put(profile());
  phone.display = 'denied';
  await sync();
  const warning = translate('en', 'me.reminder.phone.denied');
  expect(await me()).toContain(warning);
  phone.display = 'prompt';
  await sync();
  expect(await me()).not.toContain(warning);
  expect(phone.pending).toEqual([]);
  expect(phone.requestPermissions).not.toHaveBeenCalled();
});

it('clears the refusal when restoring an off backup, even when the saved switch was already off', async () => {
  await db.profile.put({ ...profile(), phoneReminders: false });
  const backup = JSON.stringify(await buildBackup());
  phone.display = 'denied';
  // Mount the same switch hook as Me. It renders no DOM nodes and stays mounted through restore.
  const ownerDocument = Object.assign(new EventTarget(), { defaultView: { HTMLIFrameElement: class {} } });
  const host = Object.assign(new EventTarget(), { nodeType: 11, ownerDocument });
  const root = createRoot(host as unknown as DocumentFragment);
  let phoneSwitch!: ReturnType<typeof usePhoneReminderSwitch>;
  function ReadSwitch({ saved }: { saved?: boolean }) {
    phoneSwitch = usePhoneReminderSwitch(saved);
    return null;
  }
  try {
    flushSync(() => root.render(createElement(ReadSwitch, { saved: false })));
    await phoneSwitch.toggle();
    await vi.waitFor(() => expect(phoneSwitch.denied).toBe(true));
    await importBackup(backup);
    const restored = await db.profile.get('me');
    flushSync(() => root.render(createElement(ReadSwitch, { saved: restored?.phoneReminders })));
    expect(phoneSwitch.denied).toBe(false);
    expect(phone.pending).toEqual([]);
  } finally {
    root.unmount();
  }
});

it.each(['stopped', 'not_started', 'paused', 'no medication', 'empty daily time'] as const)(
  'disables the switch, explains why, and cancels for %s', async (reason) => {
    const p = profile();
    if (reason === 'no medication') p.regimen = null;
    else if (reason === 'empty daily time') p.regimen!.schedule = { kind: 'daily', time: '' };
    else p.regimen!.status = reason;
    await db.profile.put(p);
    await db.doses.add({ ...base('quick', now - HOUR), drugId: regimen.drugId, amount: 2.5, unit: 'mg', site: null });
    phone.pending = batch(profile());
    await sync();
    expect(phone.calls).toEqual(['cancel']);
    expect(phone.pending).toEqual([]);
    const html = await me();
    const missingSetup = reason === 'no medication' || reason === 'empty daily time';
    expect(html).toContain(translate('en', missingSetup ? 'me.reminder.phone.setupFirst' : 'me.reminder.phone.notActive'));
    expect(html).not.toContain(translate('en', missingSetup ? 'me.reminder.phone.notActive' : 'me.reminder.phone.setupFirst'));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Turn on reminders<\/button>/);
  },
);

it.each([undefined, 'invalid'])('renders an interval with no logged dose and first time %s', async (time) => {
  await db.profile.put(profile({ ...regimen, schedule: { kind: 'interval', hours: 12, time } }));
  await sync();
  // The frozen planner throws for a nonempty, malformed first-time anchor.
  expect(phone.calls).toEqual(time ? ['check'] : ['check', 'cancel']);
  expect(await me()).toContain(translate('en', 'me.reminder.phone.none'));
});

it('saves off before cancellation even if the plugin fails, and cancels on the next sync', async () => {
  const p = profile();
  await db.profile.put(p);
  phone.pending = batch(p);
  let savedAtCancel: boolean | undefined;
  phone.cancelAll.mockImplementationOnce(async () => {
    savedAtCancel = (await db.profile.get('me'))?.phoneReminders;
    throw new Error('cancel');
  });
  expect(await turnOff()).toBe('off');
  expect(savedAtCancel).toBe(false);
  expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
  expect(phone.pending).toEqual(batch(p));
  await sync();
  expect(phone.cancelAll).toHaveBeenCalledTimes(2);
  expect(phone.pending).toEqual([]);
});

it('deletes data before cancelling, reloads on failure, and the next start clears leftovers', async () => {
  await db.profile.put(profile());
  phone.pending = batch(profile());
  let openAtCancel: boolean | undefined;
  phone.cancelAll.mockImplementationOnce(async () => {
    openAtCancel = db.isOpen();
    throw new Error('cancel');
  });
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  await wipeAllData();
  expect(openAtCancel).toBe(false);
  expect(reload).toHaveBeenCalledOnce();
  expect(phone.pending).toHaveLength(30);
  await db.open();
  expect(await db.profile.count()).toBe(0);
  vi.stubGlobal('document', new EventTarget());
  startReminders();
  await vi.waitFor(() => expect(phone.pending).toEqual([]));
  expect(phone.schedule).not.toHaveBeenCalled();
});

it('restores an enabled backup on another phone without requesting permission', async () => {
  const p = profile();
  await db.profile.put(p);
  const backup = JSON.stringify(await buildBackup());
  await db.profile.clear();
  phone.display = 'prompt';
  phone.pending = batch(p);
  await importBackup(backup);
  expect(phone.calls).toEqual(['check', 'cancel']);
  expect(phone.pending).toEqual([]);
  expect((await db.profile.get('me'))?.phoneReminders).toBe(true);
  const html = await me();
  expect(html).not.toContain(translate('en', 'me.reminder.phone.denied'));
  expect(html).toContain(translate('en', 'me.reminder.phone.on'));
  expect(html).not.toContain(translate('en', 'me.reminder.phone.off'));
  phone.display = 'granted';
  expect(await turnOn()).toBe('on');
  expect(phone.requestPermissions).toHaveBeenCalledOnce();
  expect(phone.pending).toEqual(batch(p));
});

it('schedules a restored daily time in the device zone and shows the first pending time on Me', async () => {
  vi.mocked(deviceTz).mockReturnValue('America/Los_Angeles');
  const p = profile(); // New York backup with a 21:00 daily schedule
  await db.profile.put(p);
  const backup = JSON.stringify(await buildBackup());
  await db.profile.clear();
  await importBackup(backup);

  const first = phone.pending[0].schedule!.at!.getTime();
  expect(first).toBe(Date.parse('2026-12-02T21:00:00-08:00'));
  const today = derive(p, { doses: [], foods: [], weights: [], workouts: [], symptoms: [] }, now, deviceTz());
  expect(today.nextDue).toBe(first);
  expect(await me()).toContain(translate('en', 'me.reminder.phone.next', { when: fmtWhen(first, deviceTz(), now, 'en') }));
});

it.each(['', '25:00'])('round-trips a legacy dose time "%s" with its records', async (time) => {
  const p = profile({ ...regimen, schedule: { kind: 'daily', time } });
  delete p.phoneReminders;
  await db.profile.put(p);
  const dose = { ...base('import', now - HOUR), drugId: regimen.drugId, amount: 2.5, unit: 'mg' as const, site: null };
  await db.doses.add(dose);
  const json = JSON.stringify(await buildBackup());
  await db.profile.clear();
  await db.doses.clear();
  expect(await importBackup(json)).toBe(1);
  expect(await db.profile.get('me')).toEqual(p);
  expect(await db.doses.toArray()).toEqual([dose]);
});

function undoToast() {
  let undo: (() => void) | undefined;
  function ReadToast() {
    undo = useUi().toast?.undo;
    return null;
  }
  renderToStaticMarkup(createElement(ReadToast));
  expect(undo).toBeTypeOf('function');
  undo!();
}

it('keeps reminders off when a first dose starts a course from an older enabled backup', async () => {
  const p = profile({ ...regimen, status: 'not_started' });
  await db.profile.put(p);
  await addDose(p, { drugId: regimen.drugId, amount: 2.5, unit: 'mg', site: null, occurredAt: now, source: 'quick' });
  await vi.waitFor(() => expect(phone.cancelAll).toHaveBeenCalledOnce());
  expect(await db.profile.get('me')).toMatchObject({ regimen: { status: 'escalating' }, phoneReminders: false });
  expect(phone.schedule).not.toHaveBeenCalled();
});

it('syncs the dose log, its undo, deletion and restoration through the action functions', async () => {
  const p = profile({ ...regimen, schedule: { kind: 'interval', hours: 48 } });
  await db.profile.put(p);
  const dose = { drugId: regimen.drugId, amount: 2.5, unit: 'mg' as const, site: null, occurredAt: now - HOUR, source: 'quick' as const };
  await addDose(p, dose);
  await vi.waitFor(() => expect(phone.pending).toEqual(batch(p, dose.occurredAt)));
  undoToast();
  await vi.waitFor(() => expect(phone.pending).toEqual([]));
  const active = (await db.profile.get('me'))!;
  await addDose(active, dose);
  await vi.waitFor(() => expect(phone.pending).toEqual(batch(p, dose.occurredAt)));
  const row = await db.doses.filter((d) => d.deletedAt === null).first();
  await deleteRecord('doses', row!.id);
  await vi.waitFor(() => expect(phone.pending).toEqual([]));
  undoToast();
  await vi.waitFor(() => expect(phone.pending).toEqual(batch(p, dose.occurredAt)));
  expect(phone.cancelAll).toHaveBeenCalledTimes(5);
});

it('syncs after changes to the medication, time and language', async () => {
  const p = profile();
  await db.profile.put(p);
  await sync();
  for (const patch of [
    { regimen: { ...regimen, drugId: 'semaglutide-oral-t2d' } },
    { regimen: { ...regimen, drugId: 'semaglutide-oral-t2d', schedule: { kind: 'daily', time: '08:15' } } },
    { lang: 'hans' },
  ] satisfies Partial<Profile>[]) {
    Object.assign(p, patch);
    await updateProfile(patch);
    await vi.waitFor(() => expect(phone.pending).toEqual(batch(p)));
  }
  expect(phone.cancelAll).toHaveBeenCalledTimes(4);
});

it('redo setup puts the saved switch and the new regimen together and syncs the committed dose', async () => {
  const old = profile();
  await db.profile.put(old);
  const next = profile({ ...regimen, drugId: 'semaglutide-oral-t2d', schedule: { kind: 'interval', hours: 48 } });
  delete next.phoneReminders;
  const put = vi.spyOn(db.profile, 'put');
  // The component's earlier snapshot can predate the most recent saved switch.
  await saveOnboardingSetup(next, '2026-12-01T09:30', { ...old, phoneReminders: false });
  expect(put).toHaveBeenCalledOnce();
  expect(put.mock.calls[0][0]).toEqual({ ...next, phoneReminders: true });
  expect(phone.calls).toEqual(['check', 'cancel', 'schedule']);
  const [dose] = await db.doses.toArray();
  expect(phone.pending).toEqual(batch(next, dose.occurredAt));
});

it('preserves the baseline interval field floor and caps oversized input before deriving the next dose', async () => {
  expect(setupSchedule('interval', 0, '', '0.5', 'maintenance')).toEqual({ kind: 'interval', hours: 24 });
  for (const days of ['1000000000', '1e309']) {
    const schedule = setupSchedule('interval', 0, '', days, 'maintenance');
    expect(schedule).toEqual({ kind: 'interval', hours: 24 * 366 });
    expect(isValidReminderSchedule(schedule)).toBe(true);
  }
  const p = profile({ ...regimen, schedule: setupSchedule('interval', 0, '', '1e309', 'maintenance') });
  await db.profile.put(p);
  await saveOnboardingSetup(p, '2026-12-02T08:00', p);
  const [dose] = await db.doses.toArray();
  const d = derive(p, { doses: [dose], foods: [], weights: [], workouts: [], symptoms: [] }, now, tz);
  expect(d.nextDue).toBe(dose.occurredAt + 366 * 24 * HOUR);
});

it('saves a default time in stopped setup and can turn on reminders after resuming in Me', async () => {
  const start = setupStart(null);
  const schedule = setupSchedule('weekly', 3, timeForMedication('weekly', start.time), start.intervalDays, 'stopped');
  await saveOnboardingSetup(profile({ ...regimen, status: 'stopped', schedule }), '', null);
  const stopped = (await db.profile.get('me'))!;
  expect(stopped.regimen?.schedule).toEqual({ kind: 'weekly', weekday: 3, time: '21:00' });
  expect(stopped.phoneReminders).toBe(false);
  expect(phone.pending).toEqual([]);

  await setCourseStatus(stopped.regimen!, 'maintenance');
  expect(await turnOn()).toBe('on');
  expect(phone.pending).toEqual(batch(stopped));
  expect(phone.pending).toHaveLength(12);
});

it('restores a default when picking a weekly medication in redo setup and blocks Next if the time is cleared', () => {
  const start = setupStart({ ...regimen, schedule: { kind: 'daily', time: '' } });
  const ready = (time: string) => medicationStepReady('maintenance', setupSchedule('weekly', 1, time, '7', 'maintenance'), '0.25', '7', false);
  const time = timeForMedication('weekly', start.time);
  expect(time).toBe('21:00');
  expect(ready(time)).toBe(true);
  expect(ready('')).toBe(false);
  expect(timeForMedication('weekly', '7:15')).toBe('07:15');
  expect(timeForMedication('daily', '')).toBe('08:00');
});

it.each(['stopped', 'paused', 'not_started'] as const)('redo setup saves %s with a default clock and reminders off in one write', async (status) => {
  const old = profile();
  await db.profile.put(old);
  await sync();
  const put = vi.spyOn(db.profile, 'put');
  const schedule = setupSchedule('daily', 0, '', '7', status);
  await saveOnboardingSetup(profile({ ...regimen, status, schedule }), '', old);
  expect(put).toHaveBeenCalledOnce();
  expect(put.mock.calls[0][0]).toMatchObject({ phoneReminders: false, regimen: { status, schedule: { kind: 'daily', time: '08:00' } } });
  expect(phone.pending).toEqual([]);
});

it.each(['stopped', 'paused'] as const)('saves the switch off with %s in Me and resumes only on an explicit tap', async (status) => {
  await db.profile.put(profile());
  await sync();
  expect(phone.pending).toHaveLength(30);
  const update = vi.spyOn(db.profile, 'update');
  await setCourseStatus(regimen, status);
  expect(update).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledWith('me', expect.objectContaining({ regimen: expect.objectContaining({ status }), phoneReminders: false }));
  await vi.waitFor(() => expect(phone.pending).toEqual([]));
  const stopped = (await db.profile.get('me'))!;
  expect(stopped.phoneReminders).toBe(false);
  await setCourseStatus(stopped.regimen!, 'maintenance');
  await vi.waitFor(() => expect(phone.cancelAll).toHaveBeenCalledTimes(3));
  expect((await db.profile.get('me'))?.phoneReminders).toBe(false);
  expect(phone.pending).toEqual([]);
  expect(phone.schedule).toHaveBeenCalledOnce();
  expect(await turnOn()).toBe('on');
  expect(phone.pending).toHaveLength(30);
});

it('syncs at boot and on foreground events, never prompting', async () => {
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'hidden', documentElement: {}, querySelector: () => null, getElementById: () => ({}),
  });
  vi.doMock('react-dom/client', () => ({ createRoot: () => ({ render: () => {} }) }));
  vi.stubGlobal('document', doc);
  await db.profile.put(profile());
  await import('./main');
  await vi.waitFor(() => expect(phone.schedule).toHaveBeenCalledTimes(1));
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(phone.schedule).toHaveBeenCalledTimes(2));
  doc.dispatchEvent(new Event('resume'));
  await vi.waitFor(() => expect(phone.schedule).toHaveBeenCalledTimes(3));
  expect(phone.requestPermissions).not.toHaveBeenCalled();
});

it('validates clock times and bounds interval hours without changing the backup format', () => {
  for (const hours of [0.5, 24 * 366]) expect(isValidReminderSchedule({ kind: 'interval', hours })).toBe(true);
  for (const hours of [0, -1, NaN, Infinity, 24 * 366 + 1]) expect(isValidReminderSchedule({ kind: 'interval', hours })).toBe(false);
  const schedules: Schedule[] = [{ kind: 'daily', time: '7:03' }, { kind: 'weekly', weekday: 2, time: '23:59' }];
  for (const s of schedules) expect(isValidReminderSchedule(s)).toBe(true);
  for (const time of ['', '24:00', '09:60', '7:3']) expect(isValidReminderSchedule({ kind: 'daily', time })).toBe(false);
});
