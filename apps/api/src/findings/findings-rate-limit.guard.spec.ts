import { ThrottlerStorageService } from '@nestjs/throttler';
import { ProblemException } from '../common/problem.exception.js';
import type { Principal } from '../tenancy/principal.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import { FindingsRateLimitGuard } from './findings-rate-limit.guard.js';

const user = (id: string): Principal => ({
  kind: 'user',
  tenantId: id,
  userId: id,
  email: `${id}@identityhub.test`,
  sessionId: 's',
});
const serviceAccount: Principal = {
  kind: 'service_account',
  tenantId: 'alice',
  serviceAccountId: 'sa-1',
  serviceAccountName: 'ci',
  apiKeyId: 'k',
  scopes: ['findings:create'],
};

describe('FindingsRateLimitGuard', () => {
  let storage: ThrottlerStorageService;
  let principal: Principal;
  let guard: FindingsRateLimitGuard;

  beforeEach(() => {
    storage = new ThrottlerStorageService();
    principal = user('alice');
    guard = new FindingsRateLimitGuard(storage, { principal: () => principal } as TenantContext);
  });

  afterEach(() => storage.onApplicationShutdown());

  async function attempts(count: number): Promise<number> {
    let allowed = 0;
    for (let i = 0; i < count; i++) {
      try {
        if (await guard.canActivate()) allowed++;
      } catch (error) {
        if (!(error instanceof ProblemException)) throw error;
      }
    }
    return allowed;
  }

  it('allows 30 creates a minute per caller, then answers 429 with Retry-After', async () => {
    expect(await attempts(30)).toBe(30);
    const blocked = await guard.canActivate().catch((error: unknown) => error);
    expect(blocked).toBeInstanceOf(ProblemException);
    expect((blocked as ProblemException).problem).toMatchObject({
      status: 429,
      type: 'rate-limited',
    });
    expect((blocked as ProblemException).retryAfterSeconds).toBeGreaterThan(0);
  });

  it('counts each user and each service account separately', async () => {
    expect(await attempts(31)).toBe(30);
    principal = user('bob');
    expect(await attempts(1)).toBe(1);
    principal = serviceAccount;
    expect(await attempts(1)).toBe(1);
  });
});
