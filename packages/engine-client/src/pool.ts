export interface PoolWorker<T> {
  api: T;
  terminate(): void;
}

export type PoolWorkerFactory<T> = () => PoolWorker<T>;

export class AbortError extends Error {
  override name = 'AbortError';
  constructor(message = 'The job was cancelled') {
    super(message);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

interface Slot<T> {
  worker: PoolWorker<T>;
  busy: boolean;
}

interface Job<T> {
  task: (api: T) => Promise<unknown>;
  signal: AbortSignal | undefined;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  removeQueuedAbort?: () => void;
}

/**
 * Fixed-size pool of engine workers with a FIFO queue.
 *
 * Aborting a running job terminates its worker and spawns a fresh one: WASM
 * code cannot be interrupted cooperatively, and a superseded multi-second mesh
 * build should not keep a core busy.
 */
export class WorkerPool<T> {
  readonly #factory: PoolWorkerFactory<T>;
  readonly #slots: Slot<T>[];
  readonly #queue: Job<T>[] = [];
  #closed = false;

  constructor(factory: PoolWorkerFactory<T>, size: number) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('pool size must be >= 1');
    this.#factory = factory;
    this.#slots = Array.from({ length: size }, () => ({ worker: factory(), busy: false }));
  }

  get size(): number {
    return this.#slots.length;
  }

  get pending(): number {
    return this.#queue.length;
  }

  get busy(): number {
    return this.#slots.filter((s) => s.busy).length;
  }

  /** Runs `task` on the first idle worker. Every worker shares the same API, so any one will do. */
  run<R>(task: (api: T) => Promise<R>, signal?: AbortSignal): Promise<R> {
    if (this.#closed) return Promise.reject(new Error('worker pool is terminated'));
    if (signal?.aborted) return Promise.reject(new AbortError());
    return new Promise<R>((resolve, reject) => {
      const job: Job<T> = {
        task,
        signal,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      if (signal) {
        const onQueuedAbort = () => {
          const at = this.#queue.indexOf(job);
          if (at >= 0) {
            this.#queue.splice(at, 1);
            reject(new AbortError());
          }
        };
        signal.addEventListener('abort', onQueuedAbort, { once: true });
        job.removeQueuedAbort = () => signal.removeEventListener('abort', onQueuedAbort);
      }
      this.#queue.push(job);
      this.#dispatch();
    });
  }

  /** Bypasses the queue to call every worker, e.g. for warm-up or diagnostics. */
  broadcast<R>(task: (api: T) => Promise<R>): Promise<R[]> {
    return Promise.all(this.#slots.map((s) => task(s.worker.api)));
  }

  terminate(): void {
    this.#closed = true;
    for (const job of this.#queue.splice(0)) {
      job.removeQueuedAbort?.();
      job.reject(new Error('worker pool is terminated'));
    }
    for (const slot of this.#slots) slot.worker.terminate();
  }

  #dispatch(): void {
    while (this.#queue.length > 0) {
      const slot = this.#slots.find((s) => !s.busy);
      if (!slot) return;
      const job = this.#queue.shift()!;
      job.removeQueuedAbort?.();
      this.#execute(slot, job);
    }
  }

  #execute(slot: Slot<T>, job: Job<T>): void {
    slot.busy = true;
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      job.signal?.removeEventListener('abort', onAbort);
      slot.busy = false;
      outcome();
      if (!this.#closed) this.#dispatch();
    };
    const onAbort = () =>
      finish(() => {
        slot.worker.terminate();
        if (!this.#closed) slot.worker = this.#factory();
        job.reject(new AbortError());
      });
    job.signal?.addEventListener('abort', onAbort, { once: true });

    let running: Promise<unknown>;
    try {
      running = job.task(slot.worker.api);
    } catch (error) {
      running = Promise.reject(error);
    }
    running.then(
      (value) => finish(() => job.resolve(value)),
      (error) => finish(() => job.reject(error)),
    );
  }
}
