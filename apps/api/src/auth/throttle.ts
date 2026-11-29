import type { ThrottlerOptions } from '@nestjs/throttler';

export const CREDENTIAL_THROTTLE: Record<string, ThrottlerOptions> = {
  default: { limit: 10, ttl: 60_000 },
};
