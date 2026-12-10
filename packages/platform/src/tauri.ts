import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import type { OpenedFile, PlatformAdapter, SaveResult } from './index';

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function createTauriPlatform(): PlatformAdapter {
  return {
    kind: 'tauri',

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
