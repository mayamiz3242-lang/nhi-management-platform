import { DestroyRef, Injectable, inject, signal } from '@angular/core';

const TICK_MS = 60_000;

@Injectable({ providedIn: 'root' })
export class Clock {
  private readonly current = signal(Date.now());
  readonly now = this.current.asReadonly();

  constructor() {
    // One interval for the whole app, so relative times ("3 minutes ago") keep up (decision U3a).
    const timer = setInterval(() => this.current.set(Date.now()), TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** Moves "now" forward immediately, e.g. after fresh data arrived. */
  advance(): void {
    this.current.set(Date.now());
  }
}
