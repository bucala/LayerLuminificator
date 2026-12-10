/**
 * Hands out an AbortSignal per request and aborts the previous one, so only the
 * most recent request (e.g. the latest slider value) is ever completed.
 */
export class LatestOnly {
  #controller: AbortController | undefined;

  next(): AbortSignal {
    this.#controller?.abort();
    this.#controller = new AbortController();
    return this.#controller.signal;
  }

  cancel(): void {
    this.#controller?.abort();
    this.#controller = undefined;
  }
}
