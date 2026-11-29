import { TestBed } from '@angular/core/testing';
import type { CreatedApiKey, ServiceAccount } from '@identityhub/shared';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { AuthStore } from '../../core/auth.store';
import { Clock } from '../../shared/clock';
import { ServiceAccountsStore } from './service-accounts.store';

const account: ServiceAccount = {
  id: 'sa-1',
  name: 'ci-pipeline',
  scopes: ['findings:create'],
  createdAt: '2026-11-29T12:00:00Z',
  keys: [
    {
      id: 'k1',
      prefix: 'ihk_abcd1234',
      createdAt: '2026-11-29T12:00:00Z',
      expiresAt: '2027-02-27T12:00:00Z',
    },
  ],
};
const created: CreatedApiKey = {
  serviceAccountId: 'sa-1',
  key: account.keys[0]!,
  plaintextKey: `ihk_${'s'.repeat(43)}`,
};

describe('ServiceAccountsStore', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let store: ServiceAccountsStore;
  const flush = () => new Promise((resolve) => setTimeout(resolve));

  beforeEach(() => {
    api = {
      login: vi.fn(),
      listServiceAccounts: vi.fn().mockResolvedValue([account]),
      createServiceAccount: vi.fn().mockResolvedValue(created),
      addApiKey: vi.fn().mockResolvedValue(created),
      revokeApiKey: vi.fn().mockResolvedValue(undefined),
      revokeServiceAccount: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiClient, useValue: api },
        { provide: Clock, useValue: { advance: vi.fn(), now: () => Date.now() } },
      ],
    });
    store = TestBed.inject(ServiceAccountsStore);
  });

  it('loads accounts, or reports empty and error states', async () => {
    await store.load();
    expect(store.status()).toBe('ready');
    expect(store.accounts()).toEqual([account]);

    api['listServiceAccounts']!.mockResolvedValue([]);
    await store.load();
    expect(store.status()).toBe('empty');

    api['listServiceAccounts']!.mockRejectedValue(
      new AppError(502, 'http-error', 'Something went wrong'),
    );
    await store.load();
    expect(store.status()).toBe('error');
  });

  it('keeps the accounts on screen when a reload fails, and errors only when there is nothing to show', async () => {
    await store.load();
    api['listServiceAccounts']!.mockRejectedValue(
      new AppError(0, 'network', "Can't reach IdentityHub"),
    );
    await store.load();
    expect(store.status()).toBe('ready');
    expect(store.accounts()).toEqual([account]);
    expect(store.error()?.type).toBe('network');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
    const fresh = TestBed.inject(ServiceAccountsStore);
    await fresh.load();
    expect(fresh.status()).toBe('error');
  });

  it('hands the plaintext key to the caller only, never into its own state', async () => {
    const result = await store.create('ci-pipeline', 30);
    await flush();
    expect(result.plaintextKey).toBe(created.plaintextKey);
    expect(api['createServiceAccount']).toHaveBeenCalledWith({
      name: 'ci-pipeline',
      expiresInDays: 30,
    });
    expect(JSON.stringify([store.accounts(), store.error(), store.status()])).not.toContain(
      created.plaintextKey,
    );
  });

  it('reloads the list after adding or revoking keys and accounts', async () => {
    await store.addKey('sa-1', 90);
    await store.revokeKey('sa-1', 'k1');
    await store.revoke('sa-1');
    await flush();
    expect(api['addApiKey']).toHaveBeenCalledWith('sa-1', 90);
    expect(api['listServiceAccounts']).toHaveBeenCalledTimes(3);
  });

  it('resets when the user changes (T1a)', async () => {
    api['login']!.mockResolvedValue({ id: 'alice', email: 'alice@identityhub.test' });
    await TestBed.inject(AuthStore).login({ email: 'alice@identityhub.test', password: 'x' });
    TestBed.tick();
    await store.load();
    expect(store.accounts()).toHaveLength(1);

    TestBed.inject(AuthStore).sessionEnded();
    TestBed.tick();
    expect(store.status()).toBe('idle');
    expect(store.accounts()).toEqual([]);
  });
});
