export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
}

export interface SaveResult {
  /** False when the user dismissed the dialog. */
  saved: boolean;
  /** Native path where known (desktop/Android); browsers do not expose it. */
  path?: string;
}

export interface FileTypeFilter {
  description: string;
  mime: string;
  extensions: string[];
}

/**
 * Everything the UI needs from the host. The React app only talks to this
 * interface, never to Tauri or browser file APIs directly.
 */
export interface PlatformAdapter {
  readonly kind: 'web' | 'tauri';
  openFile(filters: FileTypeFilter[]): Promise<OpenedFile | null>;
  saveFile(bytes: Uint8Array, suggestedName: string, filter: FileTypeFilter): Promise<SaveResult>;
  shareFile?(bytes: Uint8Array, suggestedName: string): Promise<void>;
  projectStorage?: {
    read(): Promise<OpenedFile | null>;
    write(bytes: Uint8Array): Promise<void>;
  };
  listenForProjectLaunch?(
    open: (file: OpenedFile) => Promise<void>,
    onError: (error: unknown) => void,
  ): () => void;
}

export const IMAGE_FILTER: FileTypeFilter = {
  description: 'Images',
  mime: 'image/*',
  extensions: ['png', 'jpg', 'jpeg', 'webp'],
};
