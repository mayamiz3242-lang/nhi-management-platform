import { type CanActivate, Injectable } from '@nestjs/common';
import { InjectThrottlerStorage, type ThrottlerStorage } from '@nestjs/throttler';
import { ProblemException } from '../common/problem.exception.js';
import { TenantContext } from '../tenancy/tenant-context.js';

const LIMIT = 30;
const WINDOW_MS = 60_000;

@Injectable()
export class FindingsRateLimitGuard implements CanActivate {
  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    private readonly tenant: TenantContext,
  ) {}

  /**
   * 30 creates per minute per caller, user or service account (decision S6e). The global
   * throttler runs before authentication and can only count per IP, so this runs after it.
   */
  async canActivate(): Promise<boolean> {
    const principal = this.tenant.principal();
    const caller =
      principal.kind === 'user'
        ? `user:${principal.userId}`
        : `service-account:${principal.serviceAccountId}`;
    const { isBlocked, timeToBlockExpire } = await this.storage.increment(
      `findings-create:${caller}`,
      WINDOW_MS,
      LIMIT,
      WINDOW_MS,
      'findings-create',
    );
    if (isBlocked) {
      throw new ProblemException(
        {
          type: 'rate-limited',
          title: 'Too many findings in a short time',
          status: 429,
          detail: `At most ${LIMIT} findings per minute can be created by one user or API key.`,
        },
        { retryAfterSeconds: Math.max(1, Math.ceil(timeToBlockExpire)) },
      );
    }
    return true;
  }
}
