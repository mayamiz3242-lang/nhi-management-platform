import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { CreatedApiKey, ServiceAccount } from '@identityhub/shared';
import { CreateServiceAccountDto, ExpiryDto } from './service-accounts.dto.js';
import { ServiceAccountsService } from './service-accounts.service.js';

// Responses that carry a plaintext key must never be stored by a browser or proxy.
const NO_STORE: [string, string] = ['Cache-Control', 'no-store'];

@ApiTags('service-accounts')
@ApiCookieAuth()
@Controller('service-accounts')
export class ServiceAccountsController {
  constructor(private readonly service: ServiceAccountsService) {}

  @Get()
  list(): Promise<ServiceAccount[]> {
    return this.service.list();
  }

  @Post()
  @Header(...NO_STORE)
  create(@Body() body: CreateServiceAccountDto): Promise<CreatedApiKey> {
    return this.service.create(body.name, body.expiresInDays);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@Param('id') id: string): Promise<void> {
    return this.service.revoke(id);
  }

  @Post(':id/keys')
  @Header(...NO_STORE)
  createKey(@Param('id') id: string, @Body() body: ExpiryDto): Promise<CreatedApiKey> {
    return this.service.createKey(id, body.expiresInDays);
  }

  @Delete(':id/keys/:keyId')
  @HttpCode(204)
  revokeKey(@Param('id') id: string, @Param('keyId') keyId: string): Promise<void> {
    return this.service.revokeKey(id, keyId);
  }
}
