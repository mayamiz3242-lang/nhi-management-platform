import { Pipe, type PipeTransform } from '@angular/core';

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];
const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

@Pipe({ name: 'relativeTime' })
export class RelativeTimePipe implements PipeTransform {
  /**
   * "3 minutes ago", "yesterday", "in 5 days" (decision U3). Callers pass `now` from the Clock, so
   * the pure pipe recomputes whenever the clock moves (decision U3a).
   */
  transform(value: string | undefined | null, now: number): string {
    const time = value ? new Date(value).getTime() : NaN;
    if (Number.isNaN(time)) {
      return value ?? '';
    }
    const seconds = Math.round((time - now) / 1000);
    for (const [unit, size] of UNITS) {
      if (Math.abs(seconds) >= size) {
        return format.format(Math.round(seconds / size), unit);
      }
    }
    return 'just now';
  }
}
