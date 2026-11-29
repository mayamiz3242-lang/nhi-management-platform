import { Injectable } from '@nestjs/common';
import {
  LIMITS,
  type ApiKeySummary,
  type CreatedApiKey,
  type ServiceAccount,
} from '@identityhub/shared';
import { Prisma } from '../generated/prisma/client.js';
import { Problems } from '../common/problem.exception.js';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';
import { ServiceAccountRepository, type NewApiKey } from './service-account.repository.js';
import { FINDINGS_CREATE_SCOPE, parseScopes } from './scopes.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface KeyRow {
  id: string;
  prefix: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

@Injectable()
export class ServiceAccountsService {
  constructor(
    private readonly repository: ServiceAccountRepository,
    private readonly keys: ApiKeyAuthenticator,
  ) {}

  /** Active accounts, each with all its keys, revoked and expired ones included as history. */
  async list(): Promise<ServiceAccount[]> {
    const accounts = await this.repository.listActive();
    return accounts.map((account) => ({
      id: account.id,
      name: account.name,
      scopes: parseScopes(account.scopes),
      createdAt: account.createdAt.toISOString(),
      keys: account.keys.map(toKeySummary),
    }));
  }

  /** The account and its first key, so it can be used straight away; the plaintext is returned once. */
  async create(name: string, expiresInDays?: number): Promise<CreatedApiKey> {
    const { plaintext, key } = this.newKey(expiresInDays);
    try {
      const created = await this.repository.createWithKey(name, [FINDINGS_CREATE_SCOPE], key);
      return {
        serviceAccountId: created.account.id,
        key: toKeySummary(created.key),
        plaintextKey: plaintext,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw await this.nameTaken(name);
      }
      throw error;
    }
  }

  /** A further key, for rotation: create the new key, switch the pipeline, revoke the old one. */
  async createKey(serviceAccountId: string, expiresInDays?: number): Promise<CreatedApiKey> {
    if (!(await this.repository.findActive(serviceAccountId))) {
      throw Problems.notFound('Service account');
    }
    const { plaintext, key } = this.newKey(expiresInDays);
    const created = await this.repository.addKey(
      serviceAccountId,
      key,
      LIMITS.activeKeysPerAccount,
    );
    if (!created) {
      throw Problems.conflict(
        'key-limit-reached',
        `This service account already has ${LIMITS.activeKeysPerAccount} active keys`,
        'Revoke the key you no longer use, then create a new one.',
      );
    }
    return { serviceAccountId, key: toKeySummary(created), plaintextKey: plaintext };
  }

  async revokeKey(serviceAccountId: string, keyId: string): Promise<void> {
    if (!(await this.repository.revokeKey(serviceAccountId, keyId))) {
      throw Problems.notFound('Active API key');
    }
  }

  async revoke(serviceAccountId: string): Promise<void> {
    if (!(await this.repository.revoke(serviceAccountId))) {
      throw Problems.notFound('Service account');
    }
  }

  /** Every key expires: the default or the chosen number of days (decision S4e). */
  private newKey(expiresInDays: number = LIMITS.keyExpiryDefaultDays): {
    plaintext: string;
    key: NewApiKey;
  } {
    const generated = this.keys.generate();
    return {
      plaintext: generated.plaintext,
      key: {
        prefix: generated.prefix,
        keyHash: generated.keyHash,
        expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
      },
    };
  }

  /** Names stay unique even after revocation, so the audit trail stays unambiguous (S4f, S4h). */
  private async nameTaken(name: string) {
    const existing = await this.repository.findByName(name);
    return existing?.revokedAt
      ? Problems.conflict(
          'name-taken',
          'You revoked a service account with this name earlier',
          "Names can't be reused, so the audit trail stays clear. Pick another name.",
        )
      : Problems.conflict(
          'name-taken',
          'A service account with this name already exists',
          'Pick another name.',
        );
  }
}

function toKeySummary(key: KeyRow): ApiKeySummary {
  return {
    id: key.id,
    prefix: key.prefix,
    createdAt: key.createdAt.toISOString(),
    expiresAt: key.expiresAt?.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString(),
    revokedAt: key.revokedAt?.toISOString(),
  };
}
