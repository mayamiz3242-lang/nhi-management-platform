import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { JsonOnlyMiddleware } from './common/json-only.middleware.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { createValidationPipe } from './common/validation.pipe.js';
import type { AppConfig } from './config/app-config.js';
import { CoreModule } from './core.module.js';
import { FindingsModule } from './findings/findings.module.js';
import { JiraModule } from './jira/jira.module.js';
import { ServiceAccountsModule } from './service-accounts/service-accounts.module.js';

@Module({})
export class AppModule implements NestModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.register(config),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
        // Same-origin SPA (decision A7); /api paths are left to Nest.
        ServeStaticModule.forRoot({ rootPath: config.webDistPath, exclude: ['/api/{*path}'] }),
        AuthModule,
        ServiceAccountsModule,
        JiraModule,
        FindingsModule,
      ],
      providers: [
        // Rate limiting runs first, so throttled requests never reach session or key lookups.
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_PIPE, useFactory: createValidationPipe },
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(JsonOnlyMiddleware).forRoutes('{*path}');
  }
}
