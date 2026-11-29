import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import {
  ENVIRONMENTS,
  FINDING_TYPES,
  IDENTITY_TYPES,
  LIMITS,
  PLATFORMS,
  ISSUE_ID_PATTERN,
  PROJECT_KEY_PATTERN,
  SEVERITIES,
  SINGLE_LINE_PATTERN,
  type CreateFindingRequest,
  type Environment,
  type FindingType,
  type IdentityType,
  type Platform,
  type Severity,
  type SortOrder,
} from '@identityhub/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Jira keys are case-insensitive (decision R5a).
const projectKey = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const PROJECT_KEY_MESSAGE = 'Project keys are letters and digits, e.g. NHI';
const oneOf = (values: readonly string[]) => `Choose one of: ${values.join(', ')}`;

export class CreateFindingDto implements CreateFindingRequest {
  @ApiProperty({ example: 'KAN' })
  @Transform(projectKey)
  @IsString()
  @Matches(PROJECT_KEY_PATTERN, { message: PROJECT_KEY_MESSAGE })
  projectKey!: string;

  @ApiProperty({ example: 'Stale service account: svc-deploy-prod', maxLength: LIMITS.titleMax })
  @Transform(trim)
  @IsString()
  @Length(1, LIMITS.titleMax, { message: `Title must be 1–${LIMITS.titleMax} characters` })
  @Matches(SINGLE_LINE_PATTERN, { message: 'Title must be a single line' })
  title!: string;

  @ApiProperty({ enum: SEVERITIES })
  @IsIn(SEVERITIES, { message: oneOf(SEVERITIES) })
  severity!: Severity;

  @ApiProperty({ enum: IDENTITY_TYPES })
  @IsIn(IDENTITY_TYPES, { message: oneOf(IDENTITY_TYPES) })
  identityType!: IdentityType;

  @ApiProperty({ example: 'svc-deploy-prod', maxLength: LIMITS.identifierMax })
  @Transform(trim)
  @IsString()
  @Length(1, LIMITS.identifierMax, {
    message: `Identity must be 1–${LIMITS.identifierMax} characters`,
  })
  identityIdentifier!: string;

  @ApiProperty({ enum: FINDING_TYPES })
  @IsIn(FINDING_TYPES, { message: oneOf(FINDING_TYPES) })
  findingType!: FindingType;

  @ApiPropertyOptional({ enum: PLATFORMS })
  @IsOptional()
  @IsIn(PLATFORMS, { message: oneOf(PLATFORMS) })
  platform?: Platform;

  @ApiPropertyOptional({ enum: ENVIRONMENTS })
  @IsOptional()
  @IsIn(ENVIRONMENTS, { message: oneOf(ENVIRONMENTS) })
  environment?: Environment;

  @ApiPropertyOptional({ maxLength: LIMITS.descriptionMax })
  @IsOptional()
  @IsString()
  @MaxLength(LIMITS.descriptionMax, {
    message: `Description must be at most ${LIMITS.descriptionMax} characters`,
  })
  description?: string;
}

export class ListFindingsDto {
  @ApiProperty({ example: 'KAN' })
  @Transform(projectKey)
  @IsString()
  @Matches(PROJECT_KEY_PATTERN, { message: PROJECT_KEY_MESSAGE })
  projectKey!: string;

  @ApiPropertyOptional({ description: 'nextPageToken from the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(LIMITS.pageTokenMax, { message: 'Invalid page token' })
  pageToken?: string;

  @ApiPropertyOptional({
    description: 'issueId of a finding created just now, so the list includes it (R7a)',
  })
  @IsOptional()
  @Matches(ISSUE_ID_PATTERN, { message: 'reconcile must be one numeric Jira issue id' })
  reconcile?: string;

  @ApiPropertyOptional({ enum: ['desc', 'asc'], default: 'desc' })
  @IsOptional()
  @IsIn(['desc', 'asc'], { message: 'Order must be desc or asc' })
  order?: SortOrder;
}
