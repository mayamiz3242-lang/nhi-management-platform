import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 60 * 60 * 1000;
// lastSeenAt is refreshed at most once a minute, to avoid a DB write on every request.
const TOUCH_INTERVAL_MS = 60 * 1000;

export const SESSION_COOKIE = 'ih_session';
export const CSRF_COOKIE = 'XSRF-TOKEN';
export const CSRF_HEADER = 'x-xsrf-token';

export interface ActiveSession {
  id: string;
  csrfToken: string;
  user: { id: string; email: string };
}

export interface NewSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * The cookie gets the random token; the DB stores only its hash (decision S1). Also deletes
   * every user's expired or idle sessions, so abandoned rows don't pile up.
   */
  async create(userId: string): Promise<NewSession> {
    const token = this.crypto.randomToken();
    const csrfToken = this.crypto.randomToken();
    const now = Date.now();
    const expiresAt = new Date(now + SESSION_ABSOLUTE_MS);
    await this.prisma.client.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date(now) } },
          { lastSeenAt: { lt: new Date(now - SESSION_IDLE_MS) } },
        ],
      },
    });
    await this.prisma.client.session.create({
      data: { id: this.crypto.sha256(token), userId, csrfToken, expiresAt },
    });
    return { token, csrfToken, expiresAt };
  }

  /** Returns the session for a cookie token, or null if it is unknown, expired or idle too long. */
  async resolve(token: string): Promise<ActiveSession | null> {
    const id = this.crypto.sha256(token);
    const session = await this.prisma.client.session.findUnique({
      where: { id },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!session) {
      return null;
    }
    const now = Date.now();
    if (
      session.expiresAt.getTime() <= now ||
      now - session.lastSeenAt.getTime() > SESSION_IDLE_MS
    ) {
      await this.prisma.client.session.deleteMany({ where: { id } });
      return null;
    }
    if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.client.session.update({
        where: { id },
        data: { lastSeenAt: new Date(now) },
      });
    }
    return { id, csrfToken: session.csrfToken, user: session.user };
  }

  /** The CSRF token of an active session, used to re-issue a lost XSRF cookie (decision S1c). */
  async csrfToken(sessionId: string): Promise<{ csrfToken: string; expiresAt: Date } | null> {
    return this.prisma.client.session.findUnique({
      where: { id: sessionId },
      select: { csrfToken: true, expiresAt: true },
    });
  }

  async destroy(token: string): Promise<void> {
    await this.prisma.client.session.deleteMany({ where: { id: this.crypto.sha256(token) } });
  }

  cookieOptions(expiresAt: Date) {
    return {
      httpOnly: true,
      secure: this.config.isProduction,
      sameSite: 'lax' as const,
      path: '/',
      expires: expiresAt,
    };
  }

  csrfCookieOptions(expiresAt: Date) {
    return {
      ...this.cookieOptions(expiresAt),
      httpOnly: false, // Angular reads it and sends it back as X-XSRF-TOKEN (decision S1)
    };
  }
}
