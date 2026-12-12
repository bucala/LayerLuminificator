import type { FileTypeFilter, OpenedFile, PlatformAdapter, SaveResult } from './index';

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}

type WindowWithPicker = Window & {
  showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
  launchQueue?: {
    setConsumer(consume: (launch: { files: readonly FileSystemHandle[] }) => void): void;
  };
};

const LOCAL_PROJECT = 'browser-copy.llproj';

async function openBytes(file: File): Promise<OpenedFile> {
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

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
  const queue = (window as WindowWithPicker).launchQueue;
  const storage = navigator.storage;
  return {
    kind: 'web',
    projectStorage:
      typeof storage?.getDirectory === 'function'
        ? {
            async read() {
              const root = await storage.getDirectory();
              try {
                return await openBytes(await (await root.getFileHandle(LOCAL_PROJECT)).getFile());
              } catch (error) {
                if (error instanceof DOMException && error.name === 'NotFoundError') return null;
                throw error;
              }
            },
            async write(bytes) {
              const root = await storage.getDirectory();
              const handle = await root.getFileHandle(LOCAL_PROJECT, { create: true });
              const stream = await handle.createWritable();
              await stream.write(bytes as Uint8Array<ArrayBuffer>);
              await stream.close();
            },
          }
        : undefined,
    listenForProjectLaunch: queue
      ? (open, onError) => {
          let active = true;
          let pending = Promise.resolve();
          queue.setConsumer(({ files }) => {
            const project = files.find(
              (file): file is FileSystemFileHandle =>
                file.kind === 'file' && /\.llproj$/i.test(file.name),
            );
            if (!project) return;
            pending = pending
              .then(async () => {
                if (!active) return;
                const file = await openBytes(await project.getFile());
                if (active) await open(file);
              })
              .catch((error: unknown) => {
                if (active) onError(error);
              });
          });
          return () => {
            active = false;
          };
        }
      : undefined,

    async openFile(filters): Promise<OpenedFile | null> {
      const file = await pickFile(filters);
      return file ? openBytes(file) : null;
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
