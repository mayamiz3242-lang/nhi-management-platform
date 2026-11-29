import { randomBytes } from 'node:crypto';
import { ProblemException } from '../common/problem.exception.js';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';
import type { NewApiKey, ServiceAccountRepository } from './service-account.repository.js';
import { ServiceAccountsService } from './service-accounts.service.js';

interface Account {
  id: string;
  name: string;
  scopes: string;
  createdAt: Date;
  revokedAt: Date | null;
}
interface Key extends NewApiKey {
  id: string;
  serviceAccountId: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/** In-memory ServiceAccount + ApiKey tables for one tenant, with the (tenant, name) uniqueness. */
function fakeRepository(accounts: Account[], keys: Key[]) {
  const addKeyRow = (serviceAccountId: string, key: NewApiKey): Key => {
    const row = {
      ...key,
      id: `key-${keys.length + 1}`,
      serviceAccountId,
      createdAt: new Date(),
      lastUsedAt: null,
      revokedAt: null,
    };
    keys.push(row);
    return row;
  };
  return {
    listActive: async () =>
      accounts
        .filter((a) => !a.revokedAt)
        .map((a) => ({ ...a, keys: keys.filter((k) => k.serviceAccountId === a.id) })),
    findActive: async (id: string) => accounts.find((a) => a.id === id && !a.revokedAt) ?? null,
    findByName: async (name: string) => accounts.find((a) => a.name === name) ?? null,
    createWithKey: async (name: string, scopes: string[], key: NewApiKey) => {
      if (accounts.some((a) => a.name === name)) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        });
      }
      const account = {
        id: `sa-${accounts.length + 1}`,
        name,
        scopes: scopes.join(' '),
        createdAt: new Date(),
        revokedAt: null,
      };
      accounts.push(account);
      return { account, key: addKeyRow(account.id, key) };
    },
    addKey: async (serviceAccountId: string, key: NewApiKey, limit: number) => {
      const active = keys.filter(
        (k) => k.serviceAccountId === serviceAccountId && !k.revokedAt && k.expiresAt > new Date(),
      );
      return active.length >= limit ? null : addKeyRow(serviceAccountId, key);
    },
    revokeKey: async (serviceAccountId: string, keyId: string) => {
      const key = keys.find(
        (k) => k.id === keyId && k.serviceAccountId === serviceAccountId && !k.revokedAt,
      );
      if (key) key.revokedAt = new Date();
      return Boolean(key);
    },
    revoke: async (id: string) => {
      const account = accounts.find((a) => a.id === id && !a.revokedAt);
      if (!account) return false;
      account.revokedAt = new Date();
      keys.filter((k) => k.serviceAccountId === id).forEach((k) => (k.revokedAt ??= new Date()));
      return true;
    },
  } as unknown as ServiceAccountRepository;
}

async function problem(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemException) return error.problem;
    throw error;
  }
  throw new Error('expected a ProblemException');
}

const DAY_MS = 24 * 60 * 60 * 1000;

describe('ServiceAccountsService', () => {
  const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
  let accounts: Account[];
  let keys: Key[];
  let service: ServiceAccountsService;

  beforeEach(() => {
    accounts = [];
    keys = [];
    service = new ServiceAccountsService(
      fakeRepository(accounts, keys),
      new ApiKeyAuthenticator({} as never, crypto),
    );
  });

  it('creates an account with a first key; the plaintext is returned once and only its hash is stored', async () => {
    const created = await service.create('ci-pipeline');

    expect(created.plaintextKey).toMatch(/^ihk_/);
    expect(keys[0]!.keyHash).toBe(crypto.sha256(created.plaintextKey));
    expect(JSON.stringify(keys)).not.toContain(created.plaintextKey);
    expect(created.key.prefix).toBe(created.plaintextKey.slice(0, 12));
    expect(accounts[0]!.scopes).toBe('findings:create');
  });

  it('makes every key expire: 90 days by default, or the chosen number of days (S4e)', async () => {
    const byDefault = await service.create('default');
    const chosen = await service.create('short', 7);
    const days = (iso?: string) => Math.round((new Date(iso!).getTime() - Date.now()) / DAY_MS);
    expect(days(byDefault.key.expiresAt)).toBe(90);
    expect(days(chosen.key.expiresAt)).toBe(7);
  });

  it('lists accounts with key summaries, never the plaintext or the hash', async () => {
    const created = await service.create('ci-pipeline');
    const listed = JSON.stringify(await service.list());
    expect(listed).toContain(created.key.prefix);
    expect(listed).not.toContain(created.plaintextKey);
    expect(listed).not.toContain(keys[0]!.keyHash);
  });

  it('maps a duplicate name to name-taken, with the S4h wording when the earlier account was revoked', async () => {
    await service.create('ci');
    expect(await problem(service.create('ci'))).toMatchObject({
      status: 409,
      type: 'name-taken',
      title: 'A service account with this name already exists',
    });
    await service.revoke(accounts[0]!.id);
    expect(await problem(service.create('ci'))).toEqual({
      status: 409,
      type: 'name-taken',
      title: 'You revoked a service account with this name earlier',
      detail: "Names can't be reused, so the audit trail stays clear. Pick another name.",
    });
  });

  // The queries behind the next two (active-key count, revoke cascade) are tested against the real
  // database in app.http.spec.ts; here only the service's reaction to the repository result.
  it('answers 409 key-limit-reached with an actionable message when the repository refuses the key', async () => {
    const { serviceAccountId } = await service.create('ci');
    await service.createKey(serviceAccountId);
    expect(await problem(service.createKey(serviceAccountId))).toEqual({
      status: 409,
      type: 'key-limit-reached',
      title: 'This service account already has 2 active keys',
      detail: 'Revoke the key you no longer use, then create a new one.',
    });
  });

  it('answers 404 for a new key once the repository no longer finds the account active', async () => {
    const { serviceAccountId } = await service.create('ci');
    await service.revoke(serviceAccountId);
    expect(await problem(service.createKey(serviceAccountId))).toMatchObject({ status: 404 });
  });

  it('answers 404 for unknown accounts and keys', async () => {
    expect(await problem(service.createKey('nope'))).toMatchObject({ status: 404 });
    expect(await problem(service.revoke('nope'))).toMatchObject({ status: 404 });
    const { serviceAccountId } = await service.create('ci');
    expect(await problem(service.revokeKey(serviceAccountId, 'nope'))).toMatchObject({
      status: 404,
    });
  });
});
