import { afterEach, expect, it, vi } from 'vitest';
import { createWebPlatform } from './web';

afterEach(() => vi.unstubAllGlobals());

function launchHarness() {
  type Consumer = (launch: { files: readonly FileSystemHandle[] }) => void;
  let consume: Consumer | undefined;
  vi.stubGlobal('window', {
    launchQueue: {
      setConsumer(callback: Consumer) {
        consume = callback;
      },
    },
  });
  vi.stubGlobal('navigator', {});
  return {
    platform: createWebPlatform(),
    launch(...files: FileSystemHandle[]) {
      consume?.({ files });
    },
  };
}

function handle(name: string, getFile = async () => new File(['abc'], name)): FileSystemFileHandle {
  return { kind: 'file', name, getFile } as FileSystemFileHandle;
}

it('serializes project launches and ignores unrelated files', async () => {
  const { platform, launch } = launchHarness();
  let finishFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  const open = vi.fn(async ({ name }: { name: string }) => {
    if (name === 'first.llproj') await first;
  });
  const onError = vi.fn();
  platform.listenForProjectLaunch!(open, onError);
  launch(handle('ignored.png'), handle('first.llproj'));
  launch(handle('second.LLPROJ'));
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  finishFirst();
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  expect(open.mock.calls.map(([file]) => file)).toEqual([
    { name: 'first.llproj', bytes: new Uint8Array([97, 98, 99]) },
    { name: 'second.LLPROJ', bytes: new Uint8Array([97, 98, 99]) },
  ]);
  expect(onError).not.toHaveBeenCalled();
});

it('reports unreadable files and stops delivery after cleanup', async () => {
  const { platform, launch } = launchHarness();
  const open = vi.fn(async () => {});
  const onError = vi.fn();
  const stop = platform.listenForProjectLaunch!(open, onError);
  const denied = new DOMException('Permission denied', 'NotAllowedError');
  launch(handle('unreadable.llproj', () => Promise.reject(denied)));
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(denied));

  const getFile = vi.fn(async () => new File([], 'late.llproj'));
  stop();
  launch(handle('late.llproj', getFile));
  await Promise.resolve();
  expect(getFile).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
