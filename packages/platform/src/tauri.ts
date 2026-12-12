import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { BaseDirectory, mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';
import type { OpenedFile, PlatformAdapter, SaveResult } from './index';

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function createTauriPlatform(): PlatformAdapter {
  return {
    kind: 'tauri',
    shareFile: /Android/i.test(navigator.userAgent) ? shareOnAndroid : undefined,

    async openFile(filters): Promise<OpenedFile | null> {
      const path = await open({
        multiple: false,
        directory: false,
        filters: filters.map((f) => ({ name: f.description, extensions: f.extensions })),
      });
      if (!path) return null;
      return { name: baseName(path), bytes: await readFile(path) };
    },

    async saveFile(bytes, suggestedName, filter): Promise<SaveResult> {
      const path = await save({
        defaultPath: suggestedName,
        filters: [{ name: filter.description, extensions: filter.extensions }],
      });
      if (!path) return { saved: false };
      await writeFile(path, bytes);
      return { saved: true, path };
    },
  };
}

async function shareOnAndroid(bytes: Uint8Array, suggestedName: string): Promise<void> {
  const match = /^([a-z0-9_.-]+)\.(3mf|stl|zip)$/i.exec(suggestedName);
  if (!match || !match[1] || !match[2]) throw new Error('Unsupported Android share filename');
  const name = `${match[1].slice(0, 180)}.${match[2]}`;
  const id = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const dir = `ll-share/${id}`;
  const baseDir = BaseDirectory.AppCache;
  await mkdir(dir, { baseDir, recursive: true });
  // Android IPC can encode bytes as JSON, so keep each message small.
  const chunk = 256 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    await writeFile(`${dir}/${name}`, bytes.subarray(offset, offset + chunk), {
      baseDir,
      append: offset > 0,
    });
  }
  await invoke('share_export', { id, name });
}
