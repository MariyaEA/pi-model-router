import { setTimeout as sleep } from "node:timers/promises";

export class TurnDeadline {
  private readonly startedAt: number;
  private readonly cancellation = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private signal: AbortSignal | undefined;
  private readonly onAbort = () => this.stop();

  constructor(
    readonly limitMs: number,
    private readonly now: () => number,
    private readonly onTimeout: (stage: string, elapsedMs: number) => void,
  ) {
    this.startedAt = now();
    this.armWatchdog();
  }

  get deadlineAtMs(): number {
    return this.startedAt + this.limitMs;
  }

  get elapsedMs(): number {
    return this.now() - this.startedAt;
  }

  get active(): boolean {
    return !this.cancellation.signal.aborted;
  }

  bind(signal: AbortSignal | undefined): void {
    this.signal?.removeEventListener("abort", this.onAbort);
    this.signal = signal;
    if (signal?.aborted) this.stop();
    else if (this.active) signal?.addEventListener("abort", this.onAbort, { once: true });
  }

  check(stage: string): boolean {
    if (this.elapsedMs >= this.limitMs) this.expire(stage);
    return this.active;
  }

  async wait(ms: number): Promise<boolean> {
    if (!this.check("pacing")) return false;
    try {
      await sleep(ms, undefined, { signal: this.cancellation.signal });
    } catch (error) {
      if (!this.cancellation.signal.aborted) throw error;
    }
    return this.check("pacing");
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.signal?.removeEventListener("abort", this.onAbort);
    this.signal = undefined;
    this.cancellation.abort();
  }

  private armWatchdog(): void {
    this.timer = setTimeout(() => {
      if (this.check("watchdog")) this.armWatchdog();
    }, Math.max(1, Math.ceil(this.limitMs - this.elapsedMs)));
    this.timer.unref();
  }

  private expire(stage: string): void {
    if (!this.active) return;
    this.stop();
    this.onTimeout(stage, this.elapsedMs);
  }
}
