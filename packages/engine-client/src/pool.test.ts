import { describe, expect, it } from 'vitest';
import { AbortError, LatestOnly, WorkerPool, isAbortError, type PoolWorker } from './index';

interface FakeApi {
  id: number;
  work(value: number): Promise<number>;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeFactory() {
  const created: Array<
    PoolWorker<FakeApi> & { terminated: boolean; calls: Array<ReturnType<typeof deferred<number>>> }
  > = [];
  const factory = () => {
    const calls: Array<ReturnType<typeof deferred<number>>> = [];
    const worker = {
      terminated: false,
      calls,
      api: {
        id: created.length,
        work: (_value: number) => {
          const d = deferred<number>();
          calls.push(d);
          return d.promise;
        },
      },
      terminate() {
        worker.terminated = true;
      },
    };
    created.push(worker);
    return worker;
  };
  return { factory, created };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('WorkerPool', () => {
  it('runs up to `size` jobs at once and queues the rest', async () => {
    const { factory, created } = fakeFactory();
    const pool = new WorkerPool(factory, 2);
    const results = [1, 2, 3].map((v) => pool.run((api) => api.work(v)));
    expect(pool.busy).toBe(2);
    expect(pool.pending).toBe(1);

    created[0]!.calls[0]!.resolve(10);
    await tick();
    expect(pool.pending).toBe(0);
    expect(created[0]!.calls).toHaveLength(2);

    created[1]!.calls[0]!.resolve(20);
    created[0]!.calls[1]!.resolve(30);
    await expect(Promise.all(results)).resolves.toEqual([10, 20, 30]);
    expect(pool.busy).toBe(0);
  });

  it('propagates task errors and keeps the worker', async () => {
    const { factory, created } = fakeFactory();
    const pool = new WorkerPool(factory, 1);
    const p = pool.run((api) => api.work(1));
    created[0]!.calls[0]!.reject(new Error('boom'));
    await expect(p).rejects.toThrow('boom');
    expect(created[0]!.terminated).toBe(false);
    expect(created).toHaveLength(1);
  });

  it('aborting a running job terminates and replaces its worker', async () => {
    const { factory, created } = fakeFactory();
    const pool = new WorkerPool(factory, 1);
    const ctrl = new AbortController();
    const running = pool.run((api) => api.work(1), ctrl.signal);
    const queued = pool.run((api) => api.work(2));

    ctrl.abort();
    await expect(running).rejects.toBeInstanceOf(AbortError);
    expect(created[0]!.terminated).toBe(true);
    expect(created).toHaveLength(2);

    // The queued job moves to the replacement worker.
    await tick();
    created[1]!.calls[0]!.resolve(42);
    await expect(queued).resolves.toBe(42);

    // A late answer from the terminated worker is ignored.
    created[0]!.calls[0]!.resolve(99);
  });

  it('aborting a queued job removes it without touching workers', async () => {
    const { factory, created } = fakeFactory();
    const pool = new WorkerPool(factory, 1);
    const first = pool.run((api) => api.work(1));
    const ctrl = new AbortController();
    const queued = pool.run((api) => api.work(2), ctrl.signal);
    ctrl.abort();
    await expect(queued).rejects.toSatisfy(isAbortError);
    expect(pool.pending).toBe(0);
    created[0]!.calls[0]!.resolve(1);
    await expect(first).resolves.toBe(1);
    expect(created).toHaveLength(1);
  });

  it('rejects immediately for an already-aborted signal and after terminate', async () => {
    const { factory } = fakeFactory();
    const pool = new WorkerPool(factory, 1);
    await expect(pool.run((api) => api.work(1), AbortSignal.abort())).rejects.toSatisfy(
      isAbortError,
    );
    pool.terminate();
    await expect(pool.run((api) => api.work(1))).rejects.toThrow('terminated');
  });
});

describe('LatestOnly', () => {
  it('aborts the previous signal on each request', () => {
    const latest = new LatestOnly();
    const a = latest.next();
    const b = latest.next();
    expect(a.aborted).toBe(true);
    expect(b.aborted).toBe(false);
    latest.cancel();
    expect(b.aborted).toBe(true);
  });
});
