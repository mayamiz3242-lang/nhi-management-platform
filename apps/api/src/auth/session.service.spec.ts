import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from '../crypto/crypto.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, SessionService } from './session.service.js';

interface Row {
  id: string;
  userId: string;
  csrfToken: string;
  lastSeenAt: Date;
  expiresAt: Date;
}

type DeleteWhere = {
  id?: string;
  OR?: [{ expiresAt: { lte: Date } }, { lastSeenAt: { lt: Date } }];
};

/** In-memory stand-in for the Session table: just the calls SessionService makes. */
function fakePrisma(rows: Map<string, Row>) {
  return {
    client: {
      session: {
        create: async ({ data }: { data: Omit<Row, 'lastSeenAt'> }) => {
          rows.set(data.id, { ...data, lastSeenAt: new Date() });
        },
        findUnique: async ({ where }: { where: { id: string } }) => {
          const row = rows.get(where.id);
          return row && { ...row, user: { id: row.userId, email: 'alice@identityhub.test' } };
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
          Object.assign(rows.get(where.id)!, data);
        },
        deleteMany: async ({ where }: { where: DeleteWhere }) => {
          for (const [id, row] of rows) {
            const stale =
              where.OR &&
              (row.expiresAt <= where.OR[0].expiresAt.lte ||
                row.lastSeenAt < where.OR[1].lastSeenAt.lt);
            if (id === where.id || stale) rows.delete(id);
          }
        },
      },
    },
  } as unknown as PrismaService;
}

describe('SessionService', () => {
  const config = { encryptionKey: randomBytes(32), isProduction: false } as AppConfig;
  const crypto = new CryptoService(config);
  let rows: Map<string, Row>;
  let sessions: SessionService;

  beforeEach(() => {
    rows = new Map();
    sessions = new SessionService(fakePrisma(rows), crypto, config);
  });

  it('stores only the hash of the session token', async () => {
    const { token } = await sessions.create('user-1');
    expect(rows.has(token)).toBe(false);
    expect(rows.has(crypto.sha256(token))).toBe(true);
  });

  it('resolves a fresh session to its user and CSRF token', async () => {
    const { token, csrfToken } = await sessions.create('user-1');
    const session = await sessions.resolve(token);
    expect(session?.user.id).toBe('user-1');
    expect(session?.csrfToken).toBe(csrfToken);
  });

  it('rejects unknown tokens', async () => {
    expect(await sessions.resolve('not-a-session')).toBeNull();
  });

  it('expires a session idle for longer than the idle timeout', async () => {
    const { token } = await sessions.create('user-1');
    rows.get(crypto.sha256(token))!.lastSeenAt = new Date(Date.now() - SESSION_IDLE_MS - 1000);
    expect(await sessions.resolve(token)).toBeNull();
    expect(rows.size).toBe(0);
  });

  it('expires a session past its absolute lifetime even if active', async () => {
    const { token, expiresAt } = await sessions.create('user-1');
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + SESSION_ABSOLUTE_MS);
    rows.get(crypto.sha256(token))!.expiresAt = new Date(Date.now() - 1);
    expect(await sessions.resolve(token)).toBeNull();
  });

  it('ends the session immediately on destroy (logout)', async () => {
    const { token } = await sessions.create('user-1');
    await sessions.destroy(token);
    expect(await sessions.resolve(token)).toBeNull();
  });

  it('deletes expired and idle sessions of all users when a new session starts', async () => {
    const expired = await sessions.create('user-1');
    const idle = await sessions.create('user-2');
    const active = await sessions.create('user-3');
    rows.get(crypto.sha256(expired.token))!.expiresAt = new Date(Date.now() - 1);
    rows.get(crypto.sha256(idle.token))!.lastSeenAt = new Date(Date.now() - SESSION_IDLE_MS - 1000);

    await sessions.create('user-4');

    expect(rows.has(crypto.sha256(expired.token))).toBe(false);
    expect(rows.has(crypto.sha256(idle.token))).toBe(false);
    expect(rows.has(crypto.sha256(active.token))).toBe(true);
    expect(rows.size).toBe(2);
  });

  it('marks the session cookie HttpOnly and the CSRF cookie readable', () => {
    const expires = new Date();
    expect(sessions.cookieOptions(expires)).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
    });
    expect(sessions.csrfCookieOptions(expires).httpOnly).toBe(false);
  });
});
