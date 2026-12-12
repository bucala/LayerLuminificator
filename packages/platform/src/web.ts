import type { FileTypeFilter, OpenedFile, PlatformAdapter, SaveResult } from './index';

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}

type WindowWithPicker = Window & {
  showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
};

function pickFile(filters: FileTypeFilter[]): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filters.flatMap((f) => [f.mime, ...f.extensions.map((e) => `.${e}`)]).join(',');
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

export function createWebPlatform(): PlatformAdapter {
  return {
    kind: 'web',

    async openFile(filters): Promise<OpenedFile | null> {
      const file = await pickFile(filters);
      if (!file) return null;
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    },

    async saveFile(bytes, suggestedName, filter): Promise<SaveResult> {
      const w = window as WindowWithPicker;
      if (w.showSaveFilePicker && navigator.userActivation?.isActive !== false) {
        let handle: FileSystemFileHandle | undefined;
        try {
          // Called as a Window method: unbound calls throw "Illegal invocation".
          handle = await w.showSaveFilePicker({
            suggestedName,
            types: [
              {
                description: filter.description,
                accept: { [filter.mime]: filter.extensions.map((e) => `.${e}`) },
              },
            ],
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return { saved: false };
          if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
        }
        if (handle) {
          const stream = await handle.createWritable();
          await stream.write(bytes as Uint8Array<ArrayBuffer>);
          await stream.close();
          return { saved: true };
        }
      }
      const url = URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: filter.mime }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return { saved: true };
    },
  };
}
