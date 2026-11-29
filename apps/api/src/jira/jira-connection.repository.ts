import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

export interface JiraConnectionData {
  siteUrl: string;
  email: string;
  tokenCiphertext: string;
  jiraAccountId: string;
  jiraDisplayName: string;
}

@Injectable()
export class JiraConnectionRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
  ) {}

  find() {
    return this.prisma.client.jiraConnection.findUnique({
      where: { tenantId: this.tenant.tenantId() },
    });
  }

  /** Connecting again replaces the previous connection: one Jira site per tenant (decision P12). */
  save(data: JiraConnectionData) {
    const tenantId = this.tenant.tenantId();
    const values = { ...data, lastVerifiedAt: new Date() };
    return this.prisma.client.jiraConnection.upsert({
      where: { tenantId },
      create: { tenantId, ...values },
      update: values,
    });
  }

  async delete(): Promise<void> {
    await this.prisma.client.jiraConnection.deleteMany({
      where: { tenantId: this.tenant.tenantId() },
    });
  }
}
