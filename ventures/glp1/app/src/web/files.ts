import type { Directory, Encoding, FilesystemPlugin } from '@capacitor/filesystem';
import type { SharePlugin } from '@capacitor/share';
import { saveViaClaude } from './cloud';
import { features } from './features';

interface NativeWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: { Filesystem?: Pick<FilesystemPlugin, 'rmdir' | 'writeFile'>; Share?: Pick<SharePlugin, 'share'> };
  };
}

function capacitor() {
  return (globalThis.window as NativeWindow | undefined)?.Capacitor;
}

export function isNativeApp(): boolean {
  return capacitor()?.isNativePlatform?.() === true;
}

export function isNativeIos(): boolean {
  const cap = capacitor();
  return cap?.isNativePlatform?.() === true && (cap.getPlatform?.() ?? 'ios') === 'ios';
}

const exportCache = { directory: 'CACHE' as Directory.Cache, path: 'exports', recursive: true };

export async function clearExportCache(): Promise<void> {
  try {
    if (isNativeApp()) await capacitor()?.Plugins?.Filesystem?.rmdir(exportCache);
  } catch {
    // Best effort: the folder may already be gone.
  }
}

async function shareFile(name: string, content: string) {
  const { Filesystem, Share } = capacitor()?.Plugins ?? {};
  if (!Filesystem || !Share) throw new Error('Missing native export plugin');
  try {
    await Filesystem.rmdir(exportCache);
  } catch (error) {
    // First export, or the OS already evicted the cache.
    if ((error as { code?: string } | null)?.code !== 'OS-PLUG-FILE-0008') throw error;
  }
  const { uri } = await Filesystem.writeFile({
    ...exportCache, path: `${exportCache.path}/${name}`, data: content, encoding: 'utf8' as Encoding.UTF8,
  });
  try {
    await Share.share({ files: [uri] });
  } catch (error) {
    if ((error as { message?: string } | null)?.message !== 'Share canceled') throw error;
  } finally {
    await clearExportCache();
  }
}

// Keep the current file available until its share sheet closes, even on a double tap.
let lastShare = Promise.resolve();

export async function saveFile(name: string, content: string, type: string): Promise<void> {
  if (isNativeApp()) {
    const share = lastShare.then(() => shareFile(name, content));
    lastShare = share.catch(() => undefined);
    return share;
  }

  if (features.hostServices && (await saveViaClaude(name, content, type).catch(() => false))) return;
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
