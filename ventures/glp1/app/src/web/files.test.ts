import 'fake-indexeddb/auto';
import type { FilesystemPlugin } from '@capacitor/filesystem';
import type { SharePlugin } from '@capacitor/share';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { newProfile } from '../core/profile';
import { base, db } from './db';
import { derive } from './derive';
import { buildBackup, download, importBackup } from './exportData';
import { isNativeApp, saveFile } from './files';
import { translator } from './i18n/translate';
import { Me } from './screens/Me';
import { toast } from './store';
import { wipeAllData } from './wipe';

vi.mock('./store', () => ({ toast: vi.fn() }));
vi.hoisted(() => vi.stubEnv('VITE_BUILD_PROFILE', 'launch'));

function nativePlugins(native = true) {
  const files = new Set<string>();
  const rmdir = vi.fn<FilesystemPlugin['rmdir']>().mockImplementation(async () => { files.clear(); });
  const writeFile = vi.fn<FilesystemPlugin['writeFile']>().mockImplementation(async ({ path }) => {
    files.add(path);
    return { uri: 'file:///container/Library/Caches/' + encodeURI(path) };
  });
  const share = vi.fn<SharePlugin['share']>().mockResolvedValue({});
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => native, Plugins: { Filesystem: { rmdir, writeFile }, Share: { share } } } });
  return { rmdir, writeFile, share, files };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('writes the original backup on first export and the shared content restores the record', async () => {
  const { rmdir, writeFile, share } = nativePlugins();
  rmdir.mockRejectedValueOnce({ code: 'OS-PLUG-FILE-0008' });
  const record = { ...base('manual'), text: 'A question, 含中文', asked: false };
  await db.questions.put(record);
  const content = JSON.stringify(await buildBackup());
  expect(await download('备份.json', content, 'application/json')).toBe(true);
  expect(rmdir).toHaveBeenCalledWith({ path: 'exports', directory: 'CACHE', recursive: true });
  expect(writeFile).toHaveBeenCalledWith({
    path: 'exports/备份.json', directory: 'CACHE', recursive: true, encoding: 'utf8', data: content,
  });
  expect(share).toHaveBeenCalledWith({ files: ['file:///container/Library/Caches/exports/%E5%A4%87%E4%BB%BD.json'] });
  await db.questions.clear();
  expect(await importBackup(String(writeFile.mock.calls[0][0].data))).toBe(1);
  expect(await db.questions.get(record.id)).toEqual(record);
});

it('keeps each file until its sheet closes and preserves the CSV BOM and ICS line endings', async () => {
  const { rmdir, writeFile, share, files } = nativePlugins();
  let closeSheet!: () => void;
  share.mockImplementation(() => new Promise((resolve) => { closeSheet = () => resolve({}); }));
  const csv = '\uFEFFDate,Note\nToday,"a,b"';
  const ics = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
  const first = download('records.csv', csv, 'text/csv');
  const second = download('reminder.ics', ics, 'text/calendar');
  await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  expect(rmdir).toHaveBeenCalledTimes(1);
  expect([...files]).toEqual(['exports/records.csv']);
  let finishCleanup!: () => void;
  rmdir.mockImplementationOnce(() => new Promise((resolve) => {
    finishCleanup = () => { files.clear(); resolve(); };
  }));
  closeSheet();
  await vi.waitFor(() => expect(rmdir).toHaveBeenCalledTimes(2));
  expect(writeFile).toHaveBeenCalledTimes(1);
  finishCleanup();
  await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  expect([...files]).toEqual(['exports/reminder.ics']);
  closeSheet();
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(files.size).toBe(0);
  expect(writeFile.mock.calls.map(([{ path, data }]) => [path, data])).toEqual([
    ['exports/records.csv', csv], ['exports/reminder.ics', ics],
  ]);
  expect(rmdir).toHaveBeenCalledTimes(4);
  expect(share).toHaveBeenLastCalledWith({ files: ['file:///container/Library/Caches/exports/reminder.ics'] });
});

it('quietly dismisses a canceled share sheet', async () => {
  const { share, files } = nativePlugins();
  share.mockRejectedValueOnce(new Error('Share canceled'));
  await download('reminder.ics', '', 'text/calendar');
  expect(share).toHaveBeenCalledTimes(1);
  expect(files.size).toBe(0);
  expect(toast).not.toHaveBeenCalled();
});

it('removes the export and propagates the original share error', async () => {
  const { share, files } = nativePlugins();
  const failure = new Error('share failed');
  share.mockRejectedValueOnce(failure);
  await expect(saveFile('a.json', '{}', 'application/json')).rejects.toBe(failure);
  expect(files.size).toBe(0);
});

it.each(['rmdir', 'writeFile', 'share'] as const)('reports a %s failure once and allows the next export', async (method) => {
  const plugins = nativePlugins();
  plugins[method].mockRejectedValueOnce(new Error('failed'));
  expect(await download('a.json', '{}', 'application/json')).toBe(false);
  expect(toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'toast.exportFailed' }));
  expect(plugins.rmdir).toHaveBeenCalledTimes(method === 'share' ? 2 : 1);
  expect(plugins.writeFile).toHaveBeenCalledTimes(method === 'rmdir' ? 0 : 1);
  expect(plugins.share).toHaveBeenCalledTimes(method === 'share' ? 1 : 0);
  expect(await download('b.json', '{}', 'application/json')).toBe(true);
});

it('reports a missing native plugin', async () => {
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: {} } });
  expect(await download('a.json', '{}', 'application/json')).toBe(false);
  expect(toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'toast.exportFailed' }));
});

it.each([false, true])('cleans the cache before the wipe reload even when removal fails=%s', async (fails) => {
  const { rmdir, files } = nativePlugins();
  files.add('exports/old.json');
  if (fails) rmdir.mockRejectedValueOnce(new Error('removal failed'));
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  await wipeAllData();
  expect(rmdir).toHaveBeenCalledExactlyOnceWith({ path: 'exports', directory: 'CACHE', recursive: true });
  expect(reload).toHaveBeenCalledOnce();
  expect(rmdir.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]);
  expect(files.size).toBe(fails ? 1 : 0);
});

it.each([true, false])('cleans stale exports on app start only on native platforms (native=%s)', async (native) => {
  vi.resetModules();
  const { rmdir, writeFile, share, files } = nativePlugins(native);
  files.add('exports/old.json');
  const render = vi.fn();
  vi.doMock('react-dom/client', () => ({ createRoot: () => ({ render }) }));
  vi.stubGlobal('document', { documentElement: {}, getElementById: () => ({}), querySelector: () => null });
  await import('./main');
  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
  expect(rmdir).toHaveBeenCalledTimes(native ? 1 : 0);
  expect(files.size).toBe(native ? 0 : 1);
  expect(writeFile).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
});

it.each([
  ['备份.json', '{"text":"中文"}', 'application/json'],
  ['records.csv', '\uFEFFDate,Note\nToday,"a,b"', 'text/csv'],
  ['reminder.ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'text/calendar'],
])('downloads %s with its original bytes and MIME type in a browser', async (name, content, type) => {
  vi.useFakeTimers();
  const plugins = nativePlugins(false);
  const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
  const document = { createElement: vi.fn(() => anchor), body: { appendChild: vi.fn() } };
  vi.stubGlobal('document', document);
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

  expect(isNativeApp()).toBe(false);
  expect(await download(name, content, type)).toBe(true);
  const blob = createUrl.mock.calls[0][0];
  if (!(blob instanceof Blob)) throw new Error('Expected a download Blob');
  expect(blob.type).toBe(type);
  expect(Buffer.from(await blob.arrayBuffer())).toEqual(Buffer.from(content, 'utf8'));
  expect(document.createElement).toHaveBeenCalledWith('a');
  expect(document.body.appendChild).toHaveBeenCalledWith(anchor);
  expect(anchor).toMatchObject({ href: 'blob:export', download: name });
  expect(anchor.click).toHaveBeenCalledOnce();
  expect(anchor.remove).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1000);
  expect(revokeUrl).toHaveBeenCalledWith('blob:export');
  expect(plugins.writeFile).not.toHaveBeenCalled();
  expect(plugins.share).not.toHaveBeenCalled();
});

it.each([
  [true, 'me.backup.localApp'], [false, 'me.backup.local'],
] as const)('shows the platform-specific backup note with native=%s', (native, key) => {
  nativePlugins(native);
  const profile = newProfile('UTC', 'en');
  const d = derive(profile, { doses: [], weights: [], workouts: [], foods: [], symptoms: [] }, Date.now(), 'UTC');
  const screen = renderToStaticMarkup(createElement(Me, { profile, d, onRedoSetup: () => {} }));
  const note = renderToStaticMarkup(createElement('p', { className: 'warn' }, translator('en')(key)));
  expect(screen).toContain(note);
});
