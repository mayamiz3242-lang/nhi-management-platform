import { RelativeTimePipe } from './relative-time.pipe';

describe('RelativeTimePipe (U3, U3a)', () => {
  const pipe = new RelativeTimePipe();
  const now = Date.parse('2026-11-29T12:00:00Z');
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  it.each([
    [at(-20_000), 'just now'],
    [at(-3 * 60_000), '3 minutes ago'],
    [at(-2 * 3_600_000), '2 hours ago'],
    [at(-24 * 3_600_000), 'yesterday'],
    [at(-5 * 24 * 3_600_000), '5 days ago'],
    [at(5 * 24 * 3_600_000), 'in 5 days'],
  ])('%s → %s', (value, expected) => {
    expect(pipe.transform(value, now)).toBe(expected);
  });

  it('gives a new answer when now moves, for the same timestamp', () => {
    const created = at(-20_000);
    expect(pipe.transform(created, now)).toBe('just now');
    expect(pipe.transform(created, now + 10 * 60_000)).toBe('10 minutes ago');
  });

  it('passes through values it cannot read', () => {
    expect(pipe.transform('not a date', now)).toBe('not a date');
    expect(pipe.transform(undefined, now)).toBe('');
  });
});
