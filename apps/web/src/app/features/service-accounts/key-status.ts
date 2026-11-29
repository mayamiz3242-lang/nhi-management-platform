import { LIMITS, type ApiKeySummary } from '@identityhub/shared';

// Key expiry choices on create (decision U11); all within LIMITS.keyExpiryMaxDays.
export const EXPIRY_PRESETS_DAYS = [30, 90, 180, 365] as const;
export const DEFAULT_EXPIRY_DAYS = LIMITS.keyExpiryDefaultDays;
// A key that expires within this window is flagged "expires soon" (decision U12).
const EXPIRES_SOON_MS = 14 * 24 * 60 * 60 * 1000;

export type KeyStatus = 'active' | 'expiring' | 'expired' | 'revoked';

/** Mirrors the server's rule: revoked or past expiry means the key no longer works (S4c). */
export function keyStatus(key: ApiKeySummary, now: number): KeyStatus {
  if (key.revokedAt) return 'revoked';
  const expiresAt = key.expiresAt ? Date.parse(key.expiresAt) : Infinity;
  if (expiresAt <= now) return 'expired';
  return expiresAt - now <= EXPIRES_SOON_MS ? 'expiring' : 'active';
}

/** Keys that count against the per-account limit of active keys (decision S4d). */
export function activeKeyCount(keys: ApiKeySummary[], now: number): number {
  return keys.filter((key) => {
    const status = keyStatus(key, now);
    return status === 'active' || status === 'expiring';
  }).length;
}
