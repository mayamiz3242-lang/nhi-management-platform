import { Injectable } from '@nestjs/common';
import type { FindingSource } from '@identityhub/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export type FindingStatus = 'PENDING' | 'CREATED' | 'FAILED';

export interface NewFindingRecord {
  source: FindingSource;
  actorId: string;
  siteUrl: string;
  projectKey: string;
  idempotencyKey?: string;
  requestHash: string;
}

@Injectable()
export class FindingRecordRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
  ) {}

  findByIdempotencyKey(idempotencyKey: string) {
    return this.prisma.client.findingRecord.findUnique({
      where: { tenantId_idempotencyKey: { tenantId: this.tenant.tenantId(), idempotencyKey } },
    });
  }

  /** Inserts a PENDING record; null if a concurrent request just reserved the same key. */
  async reserve(record: NewFindingRecord): Promise<{ id: string } | null> {
    try {
      return await this.prisma.client.findingRecord.create({
        data: { ...record, tenantId: this.tenant.tenantId(), status: 'PENDING' },
        select: { id: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  /** Moves a FAILED record back to PENDING; false if a concurrent retry got there first. */
  async retryFailed(id: string, siteUrl: string): Promise<boolean> {
    const result = await this.prisma.client.findingRecord.updateMany({
      where: { id, tenantId: this.tenant.tenantId(), status: 'FAILED' },
      data: { status: 'PENDING', siteUrl },
    });
    return result.count === 1;
  }

  async markCreated(id: string, issueKey: string): Promise<void> {
    await this.prisma.client.findingRecord.updateMany({
      where: { id, tenantId: this.tenant.tenantId() },
      data: { status: 'CREATED', issueKey },
    });
  }

  async markFailed(id: string): Promise<void> {
    await this.prisma.client.findingRecord.updateMany({
      where: { id, tenantId: this.tenant.tenantId() },
      data: { status: 'FAILED' },
    });
  }
}
