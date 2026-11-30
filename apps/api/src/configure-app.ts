import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { SESSION_COOKIE } from './auth/session.service.js';
import type { AppConfig } from './config/app-config.js';

const API_PREFIX = 'api/v1';
const DOCS_PATH = 'api/docs';

export const NEST_APP_OPTIONS: NestApplicationOptions = {
  bodyParser: false, // JSON only (re-enabled below): HTML forms can't post, which blocks login CSRF
};

/** HTTP setup shared by main.ts and the HTTP-level tests, so both exercise the same app. */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.use(securityHeaders(config.isProduction));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '100kb' });
  app.setGlobalPrefix(API_PREFIX);

  const openApi = new DocumentBuilder()
    .setTitle('IdentityHub API')
    .setDescription(
      'Report Non-Human Identity findings to Jira. Every status code and error type is listed in docs/TECH_SPEC.md §6.',
    )
    .setVersion('1')
    .addCookieAuth(SESSION_COOKIE)
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      description: 'Service-account API key (ihk_…)',
    })
    .build();
  SwaggerModule.setup(DOCS_PATH, app, () => SwaggerModule.createDocument(app, openApi));
}

/**
 * helmet headers (decisions S6, S6b). The CSP allows inline styles only, because Angular
 * and Material inject them. Swagger UI needs an inline script, so its page has no CSP.
 * HSTS and upgrade-insecure-requests need HTTPS, so they are production-only.
 */
function securityHeaders(isProduction: boolean) {
  const strict = helmet({
    strictTransportSecurity: isProduction,
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: isProduction ? [] : null,
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  });
  const docs = helmet({ contentSecurityPolicy: false, strictTransportSecurity: isProduction });
  return (req: Request, res: Response, next: NextFunction) =>
    req.path.startsWith(`/${DOCS_PATH}`) ? docs(req, res, next) : strict(req, res, next);
}
