/**
 * Monotonic request epoch used to fence asynchronous session work.
 * A newer operation or explicit invalidation makes every earlier token stale.
 */
export class SessionEpochGuard {
  private epoch = 0;

  begin(): number {
    this.epoch += 1;
    return this.epoch;
  }

  invalidate(): number {
    return this.begin();
  }

  isCurrent(epoch: number): boolean {
    return Number.isSafeInteger(epoch) && epoch === this.epoch;
  }

  current(): number {
    return this.epoch;
  }
}
