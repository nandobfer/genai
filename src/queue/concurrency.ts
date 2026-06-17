type QueueItem<T> = {
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

export class ConcurrencyQueue {
  private active = 0;
  private readonly pending: QueueItem<unknown>[] = [];

  constructor(private readonly maxConcurrency: number) {}

  add<T>(run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.push({ run, resolve: resolve as (value: unknown) => void, reject });
      this.drain();
    });
  }

  size(): { active: number; pending: number; maxConcurrency: number } {
    return {
      active: this.active,
      pending: this.pending.length,
      maxConcurrency: this.maxConcurrency,
    };
  }

  private drain(): void {
    while (this.active < this.maxConcurrency && this.pending.length > 0) {
      const item = this.pending.shift();
      if (!item) {
        return;
      }

      this.active += 1;
      item
        .run()
        .then(item.resolve)
        .catch(item.reject)
        .finally(() => {
          this.active -= 1;
          this.drain();
        });
    }
  }
}
