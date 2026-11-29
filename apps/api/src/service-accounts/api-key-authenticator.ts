import { Injectable } from '@nestjs/common';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ServiceAccountPrincipal } from '../tenancy/principal.js';
import { parseScopes } from './scopes.js';

export const API_KEY_PREFIX = 'ihk_';
// lastUsedAt is refreshed at most once a minute, to avoid a DB write on every request.
const LAST_USED_INTERVAL_MS = 60 * 1000;
const DISPLAY_PREFIX_LENGTH = API_KEY_PREFIX.length + 8; // e.g. `ihk_3f9a1c2b`, safe to display

@Injectable()
export class ApiKeyAuthenticator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  /** Creates a new random key. Returns the plaintext (shown once) and what we store. */
  generate(): { plaintext: string; prefix: string; keyHash: string } {
    const plaintext = `${API_KEY_PREFIX}${this.crypto.randomToken(32)}`;
    return {
      plaintext,
      prefix: plaintext.slice(0, DISPLAY_PREFIX_LENGTH),
      keyHash: this.crypto.sha256(plaintext),
    };
  }

  /**
   * Returns the key's service-account principal, or null if the key is unknown, revoked or expired.
   * Looks the key up across all tenants, because no tenant is known until the key is identified;
   * the session and login lookups work the same way (decision S4).
   */
  async authenticate(plaintext: string): Promise<ServiceAccountPrincipal | null> {
    if (!plaintext.startsWith(API_KEY_PREFIX)) {
      return null;
    }
    const key = await this.prisma.client.apiKey.findUnique({
      where: { keyHash: this.crypto.sha256(plaintext) },
      include: { serviceAccount: true },
    });
    const now = new Date();
    if (
      !key ||
      key.revokedAt ||
      key.serviceAccount.revokedAt ||
      (key.expiresAt && key.expiresAt <= now)
    ) {
      return null;
    }
    if (!key.lastUsedAt || now.getTime() - key.lastUsedAt.getTime() > LAST_USED_INTERVAL_MS) {
      await this.prisma.client.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: now } });
    }
    return {
      kind: 'service_account',
      tenantId: key.serviceAccount.tenantId, // the owner's tenant, so the owner's Jira connection is used (decision S4)
      serviceAccountId: key.serviceAccountId,
      serviceAccountName: key.serviceAccount.name,
      apiKeyId: key.id,
      scopes: parseScopes(key.serviceAccount.scopes),
    };
  }
}
