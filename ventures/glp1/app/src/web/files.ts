import type { Directory, Encoding, FilesystemPlugin } from '@capacitor/filesystem';
import type { SharePlugin } from '@capacitor/share';
import { saveViaClaude } from './cloud';
import { features } from './features';

interface NativeWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: { Filesystem?: Pick<FilesystemPlugin, 'rmdir' | 'writeFile'>; Share?: Pick<SharePlugin, 'share'> };
  };
}

function capacitor() {
  return (globalThis.window as NativeWindow | undefined)?.Capacitor;
}

export function isNativeApp(): boolean {
  return capacitor()?.isNativePlatform?.() === true;
}

async function shareFile(name: string, content: string) {
  const { Filesystem, Share } = capacitor()?.Plugins ?? {};
  if (!Filesystem || !Share) throw new Error('Missing native export plugin');
  const cache = { directory: 'CACHE' as Directory.Cache, path: 'exports', recursive: true };
  try {
    await Filesystem.rmdir(cache);
  } catch (error) {
    // First export, or the OS already evicted the cache.
    if ((error as { code?: string } | null)?.code !== 'OS-PLUG-FILE-0008') throw error;
  }
  const { uri } = await Filesystem.writeFile({
    ...cache, path: `${cache.path}/${name}`, data: content, encoding: 'utf8' as Encoding.UTF8,
  });
  try {
    await Share.share({ files: [uri] });
  } catch (error) {
    if ((error as { message?: string } | null)?.message !== 'Share canceled') throw error;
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
