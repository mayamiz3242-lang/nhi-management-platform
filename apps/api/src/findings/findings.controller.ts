import { Body, Controller, Get, Headers, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiHeader, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { LIMITS, type CreatedFinding, type FindingTicketPage } from '@identityhub/shared';
import { AllowApiKey } from '../auth/public.decorator.js';
import { ApiProblemResponse } from '../common/problem-details.schema.js';
import { Problems } from '../common/problem.exception.js';
import { FINDINGS_CREATE_SCOPE } from '../service-accounts/scopes.js';
import { CreatedFindingSchema } from './created-finding.schema.js';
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
  @ApiResponse({ status: 201, description: 'Ticket created', type: CreatedFindingSchema })
  @ApiResponse({
    status: 200,
    description: 'Replay of an earlier request with the same Idempotency-Key and body',
    type: CreatedFindingSchema,
  })
  @ApiProblemResponse(
    400,
    ['validation-failed'],
    'invalid or unknown fields, or a bad Idempotency-Key',
  )
  @ApiProblemResponse(
    401,
    ['invalid-api-key', 'unauthenticated'],
    'key missing, unknown, revoked or expired; or no session',
  )
  @ApiProblemResponse(
    403,
    ['forbidden', 'csrf-check-failed', 'jira-forbidden'],
    'key lacks the scope, CSRF mismatch, or no Jira permission in the project',
  )
  @ApiProblemResponse(404, ['jira-project-not-found'])
  @ApiProblemResponse(409, [
    'jira-not-connected',
    'idempotency-key-reused',
    'idempotency-in-progress',
  ])
  @ApiProblemResponse(
    422,
    ['jira-required-fields', 'jira-labels-not-allowed', 'jira-no-issue-type'],
    'the project needs something this app does not fill; errors[] has details',
  )
  @ApiProblemResponse(
    424,
    ['jira-auth-failed'],
    'the stored Jira token was rejected; reconnect Jira',
  )
  @ApiProblemResponse(429, ['rate-limited', 'jira-rate-limited'], 'see Retry-After')
  @ApiProblemResponse(502, ['jira-unavailable'], 'Jira returned 5xx or could not be reached')
  @ApiProblemResponse(504, ['jira-timeout'], 'Jira did not answer in time')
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
  @ApiResponse({
    status: 200,
    description: 'One page (10) of app findings, newest first by default',
  })
  @ApiProblemResponse(
    400,
    ['validation-failed', 'jira-rejected'],
    'jira-rejected for a bad pageToken or reconcile id',
  )
  @ApiProblemResponse(401, ['unauthenticated'])
  @ApiProblemResponse(404, ['jira-project-not-found'])
  @ApiProblemResponse(409, ['jira-not-connected'])
  @ApiProblemResponse(
    424,
    ['jira-auth-failed'],
    'the stored Jira token was rejected; reconnect Jira',
  )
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
