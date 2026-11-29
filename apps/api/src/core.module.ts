import { type DynamicModule, Global, Module } from '@nestjs/common';
import { ClsModule } from 'nestjs-cls';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { CryptoService } from './crypto/crypto.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { TenantContext } from './tenancy/tenant-context.js';

@Global()
@Module({})
export class CoreModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: CoreModule,
      imports: [
        // Opens an AsyncLocalStorage context per request, which TenantContext relies on (decision T1).
        ClsModule.forRoot({ global: true, middleware: { mount: true } }),
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        CryptoService,
        PrismaService,
        TenantContext,
      ],
      exports: [APP_CONFIG, CryptoService, PrismaService, TenantContext],
    };
  }
}
