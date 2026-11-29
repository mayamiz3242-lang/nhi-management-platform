import { setTimeout as sleep } from 'node:timers/promises';
import { ClsServiceManager } from 'nestjs-cls';
import type { UserPrincipal } from './principal.js';
import { TenantContext } from './tenant-context.js';

const cls = ClsServiceManager.getClsService();
const tenant = new TenantContext(cls);

const user = (id: string): UserPrincipal => ({
  kind: 'user',
  tenantId: id,
  userId: id,
  email: `${id}@identityhub.test`,
  sessionId: `session-${id}`,
});

describe('TenantContext', () => {
  it('keeps concurrent requests isolated (no principal leaks across requests)', async () => {
    const request = (id: string, delayMs: number) =>
      cls.run(async () => {
        tenant.set(user(id));
        await sleep(delayMs); // the other request runs in between
        return tenant.tenantId();
      });

    const [alice, bob] = await Promise.all([request('alice', 20), request('bob', 5)]);
    expect(alice).toBe('alice');
    expect(bob).toBe('bob');
  });

  it('fails loudly when tenant-scoped code runs without a principal', async () => {
    await cls.run(async () => {
      expect(() => tenant.tenantId()).toThrow('No principal');
    });
  });

  it('refuses to treat a service account as a user', async () => {
    await cls.run(async () => {
      tenant.set({
        kind: 'service_account',
        tenantId: 't',
        serviceAccountId: 's',
        serviceAccountName: 'ci',
        apiKeyId: 'k',
        scopes: [],
      });
      expect(() => tenant.user()).toThrow('Expected a user principal');
    });
  });
});
