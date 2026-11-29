import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { CurrentUser } from '@identityhub/shared';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CredentialsDto, LoginDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { Public } from './public.decorator.js';
import { CSRF_COOKIE, SESSION_COOKIE, SessionService } from './session.service.js';

const CREDENTIAL_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly tenant: TenantContext,
  ) {}

  @Public()
  @Throttle(CREDENTIAL_THROTTLE)
  @Post('signup')
  async signUp(
    @Body() body: CredentialsDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    const user = await this.auth.signUp(body.email, body.password);
    await this.startSession(user.id, req, res);
    return user;
  }

  @Public()
  @Throttle(CREDENTIAL_THROTTLE)
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CurrentUser> {
    const user = await this.auth.verifyCredentials(body.email, body.password);
    await this.startSession(user.id, req, res);
    return user;
  }

  /** Public so that logging out with an already-expired session still clears the cookies. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = cookie(req, SESSION_COOKIE);
    if (token) {
      await this.sessions.destroy(token);
    }
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
  }

  /** Also re-issues the XSRF cookie, so a reload repairs a lost one (decision S1c). */
  @Get('me')
  async me(@Res({ passthrough: true }) res: Response): Promise<CurrentUser> {
    const user = this.tenant.user();
    const session = await this.sessions.csrfToken(user.sessionId);
    if (session) {
      res.cookie(
        CSRF_COOKIE,
        session.csrfToken,
        this.sessions.csrfCookieOptions(session.expiresAt),
      );
    }
    return { id: user.userId, email: user.email };
  }

  /** Always a new session on login, dropping any previous one (prevents session fixation). */
  private async startSession(userId: string, req: Request, res: Response): Promise<void> {
    const previous = cookie(req, SESSION_COOKIE);
    if (previous) {
      await this.sessions.destroy(previous);
    }
    const session = await this.sessions.create(userId);
    res.cookie(SESSION_COOKIE, session.token, this.sessions.cookieOptions(session.expiresAt));
    res.cookie(CSRF_COOKIE, session.csrfToken, this.sessions.csrfCookieOptions(session.expiresAt));
  }
}

function cookie(req: Request, name: string): string | undefined {
  return (req.cookies as Record<string, string | undefined>)[name];
}
