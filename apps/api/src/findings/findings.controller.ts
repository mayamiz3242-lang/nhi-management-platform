import { Body, Controller, Get, Headers, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { LIMITS, type CreatedFinding, type FindingTicketPage } from '@identityhub/shared';
import { AllowApiKey } from '../auth/public.decorator.js';
import { Problems } from '../common/problem.exception.js';
import { FINDINGS_CREATE_SCOPE } from '../service-accounts/scopes.js';
import { FindingsRateLimitGuard } from './findings-rate-limit.guard.js';
import { CreateFindingDto, ListFindingsDto } from './findings.dto.js';
import { FindingsService } from './findings.service.js';

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]+$/;

@ApiTags('findings')
@ApiCookieAuth()
@Controller('findings')
export class FindingsController {
  constructor(private readonly findings: FindingsService) {}

  /** 201 for a new ticket, 200 when an Idempotency-Key replays an earlier one (A4a). */
  @Post()
  @AllowApiKey(FINDINGS_CREATE_SCOPE)
  @UseGuards(FindingsRateLimitGuard)
  @ApiBearerAuth()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Retries with the same key and body never create a second ticket',
  })
  async create(
    @Body() body: CreateFindingDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CreatedFinding> {
    const created = await this.findings.create(body, parseIdempotencyKey(idempotencyKey));
    res.status(created.replayed ? 200 : 201);
    return created;
  }

  @Get()
  list(@Query() query: ListFindingsDto): Promise<FindingTicketPage> {
    return this.findings.list(query);
  }
}

function parseIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value.length > LIMITS.idempotencyKeyMax || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw Problems.validation([
      {
        field: 'Idempotency-Key',
        message: `Use 1–${LIMITS.idempotencyKeyMax} printable characters without spaces`,
      },
    ]);
  }
  return value;
}
