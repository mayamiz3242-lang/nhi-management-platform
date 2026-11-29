import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import type { CurrentUser } from '@identityhub/shared';
import { Prisma } from '../generated/prisma/client.js';
import { ProblemException, Problems } from '../common/problem.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AuthService {
  // Checked when the email is unknown, so both failures take the same time (no user enumeration).
  private readonly dummyHash = argon2.hash('not-a-real-password');

  constructor(private readonly prisma: PrismaService) {}

  async signUp(email: string, password: string): Promise<CurrentUser> {
    try {
      const user = await this.prisma.client.user.create({
        data: { email: normalise(email), passwordHash: await argon2.hash(password) },
      });
      return { id: user.id, email: user.email };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Reveals that the email is registered; accepted trade-off, slowed by rate limiting (decision P7a).
        throw Problems.conflict(
          'email-taken',
          'An account with this email already exists',
          'Log in instead.',
        );
      }
      throw error;
    }
  }

  async verifyCredentials(email: string, password: string): Promise<CurrentUser> {
    const user = await this.prisma.client.user.findUnique({ where: { email: normalise(email) } });
    const valid = await argon2.verify(user?.passwordHash ?? (await this.dummyHash), password);
    if (!user || !valid) {
      throw ProblemException.of(401, 'invalid-credentials', 'Wrong email or password');
    }
    return { id: user.id, email: user.email };
  }
}

function normalise(email: string): string {
  return email.trim().toLowerCase();
}
