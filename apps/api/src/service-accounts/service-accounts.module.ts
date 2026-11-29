import { Module } from '@nestjs/common';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';
import { ServiceAccountRepository } from './service-account.repository.js';
import { ServiceAccountsController } from './service-accounts.controller.js';
import { ServiceAccountsService } from './service-accounts.service.js';

@Module({
  controllers: [ServiceAccountsController],
  providers: [ApiKeyAuthenticator, ServiceAccountRepository, ServiceAccountsService],
  exports: [ApiKeyAuthenticator],
})
export class ServiceAccountsModule {}
