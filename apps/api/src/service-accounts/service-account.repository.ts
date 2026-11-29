import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface NewApiKey {
  prefix: string;
  keyHash: string;
  expiresAt: Date;
}

@Injectable()
export class ServiceAccountRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
  ) {}

  listActive() {
    return this.prisma.client.serviceAccount.findMany({
      where: { tenantId: this.tenant.tenantId(), revokedAt: null },
      include: { keys: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  findActive(id: string) {
    return this.prisma.client.serviceAccount.findFirst({
      where: { id, tenantId: this.tenant.tenantId(), revokedAt: null },
    });
  }

  findByName(name: string) {
    return this.prisma.client.serviceAccount.findUnique({
      where: { tenantId_name: { tenantId: this.tenant.tenantId(), name } },
    });
  }

  /** The account and its first key in one transaction, so a failure never leaves an account without a key. */
  createWithKey(name: string, scopes: string[], key: NewApiKey) {
    const tenantId = this.tenant.tenantId();
    return this.prisma.client.$transaction(async (tx) => {
      const account = await tx.serviceAccount.create({
        data: { tenantId, name, scopes: scopes.join(' ') },
      });
      const created = await tx.apiKey.create({
        data: { tenantId, serviceAccountId: account.id, ...key },
      });
      return { account, key: created };
    });
  }

  /** Adds a key unless the account already has `limit` active ones; null when the limit is reached. */
  addKey(serviceAccountId: string, key: NewApiKey, limit: number) {
    const tenantId = this.tenant.tenantId();
    return this.prisma.client.$transaction(async (tx) => {
      const active = await tx.apiKey.count({
        where: { serviceAccountId, tenantId, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      if (active >= limit) {
        return null;
      }
      return tx.apiKey.create({ data: { tenantId, serviceAccountId, ...key } });
    });
  }

  async revokeKey(serviceAccountId: string, keyId: string): Promise<boolean> {
    const result = await this.prisma.client.apiKey.updateMany({
      where: { id: keyId, serviceAccountId, tenantId: this.tenant.tenantId(), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count > 0;
  }

  /** Revokes the account and all its keys in one transaction. */
  async revoke(id: string): Promise<boolean> {
    const tenantId = this.tenant.tenantId();
    const now = new Date();
    const [account] = await this.prisma.client.$transaction([
      this.prisma.client.serviceAccount.updateMany({
        where: { id, tenantId, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.client.apiKey.updateMany({
        where: { serviceAccountId: id, tenantId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    return account.count > 0;
  }
}
