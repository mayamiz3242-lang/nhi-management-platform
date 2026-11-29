import { LIMITS, type ApiKeySummary } from '@identityhub/shared';
import { DEFAULT_EXPIRY_DAYS, EXPIRY_PRESETS_DAYS, activeKeyCount, keyStatus } from './key-status';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const key = (overrides: Partial<ApiKeySummary> = {}): ApiKeySummary => ({
  id: 'k',
  prefix: 'ihk_abcd1234',
  createdAt: new Date(NOW - DAY).toISOString(),
  expiresAt: new Date(NOW + 90 * DAY).toISOString(),
  ...overrides,
});

describe('keyStatus', () => {
  it.each([
    ['active far from expiry', key(), 'active'],
    [
      'expiring within 14 days (U12)',
      key({ expiresAt: new Date(NOW + 14 * DAY).toISOString() }),
      'expiring',
    ],
    ['active at 15 days', key({ expiresAt: new Date(NOW + 15 * DAY).toISOString() }), 'active'],
    ['expired', key({ expiresAt: new Date(NOW - 1).toISOString() }), 'expired'],
    [
      'revoked, even if not expired',
      key({ revokedAt: new Date(NOW - DAY).toISOString() }),
      'revoked',
    ],
  ])('%s', (_case, value, expected) => {
    expect(keyStatus(value, NOW)).toBe(expected);
  });
});

describe('activeKeyCount (S4d)', () => {
  it('counts active and expiring keys, not expired or revoked ones', () => {
    const keys = [
      key(),
      key({ expiresAt: new Date(NOW + DAY).toISOString() }),
      key({ expiresAt: new Date(NOW - DAY).toISOString() }),
      key({ revokedAt: new Date(NOW).toISOString() }),
    ];
    expect(activeKeyCount(keys, NOW)).toBe(2);
  });
});

describe('expiry presets (U11)', () => {
  it('stay within the shared limit, and include the default', () => {
    for (const days of EXPIRY_PRESETS_DAYS) {
      expect(days).toBeGreaterThanOrEqual(1);
      expect(days).toBeLessThanOrEqual(LIMITS.keyExpiryMaxDays);
    }
    expect(EXPIRY_PRESETS_DAYS).toContain(DEFAULT_EXPIRY_DAYS);
  });
});
