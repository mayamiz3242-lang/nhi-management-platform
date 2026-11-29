import { TestBed } from '@angular/core/testing';
import { Clock } from './clock';

describe('Clock (U3a)', () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-11-29T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('ticks once a minute', () => {
    const clock = TestBed.inject(Clock);
    const start = clock.now();
    vi.advanceTimersByTime(59_000);
    expect(clock.now()).toBe(start);
    vi.advanceTimersByTime(1_000);
    expect(clock.now()).toBe(start + 60_000);
  });

  it('moves forward immediately on advance()', () => {
    const clock = TestBed.inject(Clock);
    vi.setSystemTime(Date.parse('2026-11-29T12:00:30Z'));
    clock.advance();
    expect(clock.now()).toBe(Date.parse('2026-11-29T12:00:30Z'));
  });
});
