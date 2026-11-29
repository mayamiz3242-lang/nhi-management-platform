import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';

interface KeyRow {
  id: string;
  tenantId: string;
  serviceAccountId: string;
  keyHash: string;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  serviceAccount: { tenantId: string; name: string; scopes: string; revokedAt: Date | null };
}

/** In-memory stand-in for the ApiKey table: just the calls ApiKeyAuthenticator makes. */
function fakePrisma(rows: KeyRow[]) {
  return {
    client: {
      apiKey: {
        findUnique: async ({ where }: { where: { keyHash: string } }) =>
          rows.find((row) => row.keyHash === where.keyHash) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Partial<KeyRow> }) => {
          Object.assign(
            rows.find((row) => row.id === where.id)!,
            data,
          );
        },
      },
    },
  } as unknown as PrismaService;
}

describe('ApiKeyAuthenticator', () => {
  const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
  let rows: KeyRow[];
  let authenticator: ApiKeyAuthenticator;
  let plaintext: string;

  beforeEach(() => {
    rows = [];
    authenticator = new ApiKeyAuthenticator(fakePrisma(rows), crypto);
    const generated = authenticator.generate();
    plaintext = generated.plaintext;
    rows.push({
      id: 'key-1',
      tenantId: 'user-1',
      serviceAccountId: 'sa-1',
      keyHash: generated.keyHash,
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
      serviceAccount: {
        tenantId: 'user-1',
        name: 'ci-pipeline',
        scopes: 'findings:create',
        revokedAt: null,
      },
    });
  });

  const key = () => rows[0]!;

  it('generates prefixed keys and stores only their hash and a short display prefix', () => {
    expect(plaintext).toMatch(/^ihk_[\w-]{43}$/);
    expect(key().keyHash).toBe(crypto.sha256(plaintext));
    expect(authenticator.generate().prefix).toMatch(/^ihk_[\w-]{8}$/);
  });

  it('returns the service-account principal for a valid key and records its use', async () => {
    expect(await authenticator.authenticate(plaintext)).toEqual({
      kind: 'service_account',
      tenantId: 'user-1',
      serviceAccountId: 'sa-1',
      serviceAccountName: 'ci-pipeline',
      apiKeyId: 'key-1',
      scopes: ['findings:create'],
    });
    expect(key().lastUsedAt).toBeInstanceOf(Date);
  });

  it('refreshes lastUsedAt at most once a minute', async () => {
    const recent = new Date(Date.now() - 10_000);
    key().lastUsedAt = recent;
    await authenticator.authenticate(plaintext);
    expect(key().lastUsedAt).toBe(recent);

    key().lastUsedAt = new Date(Date.now() - 120_000);
    await authenticator.authenticate(plaintext);
    expect(key().lastUsedAt!.getTime()).toBeGreaterThan(Date.now() - 1000);
  });

  it('rejects a value without the ihk_ prefix', async () => {
    expect(await authenticator.authenticate(plaintext.replace('ihk_', 'xyz_'))).toBeNull();
  });

  it('rejects an unknown key', async () => {
    expect(await authenticator.authenticate(authenticator.generate().plaintext)).toBeNull();
  });

  it('rejects a revoked key', async () => {
    key().revokedAt = new Date();
    expect(await authenticator.authenticate(plaintext)).toBeNull();
  });

  it('rejects a key whose service account was revoked', async () => {
    key().serviceAccount.revokedAt = new Date();
    expect(await authenticator.authenticate(plaintext)).toBeNull();
  });

  it('rejects an expired key', async () => {
    key().expiresAt = new Date(Date.now() - 1);
    expect(await authenticator.authenticate(plaintext)).toBeNull();
  });

  it('takes the tenant from the service account, not the key row', async () => {
    key().tenantId = 'tampered';
    expect((await authenticator.authenticate(plaintext))?.tenantId).toBe('user-1');
  });
});
