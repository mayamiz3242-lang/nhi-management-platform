import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { LIMITS, type ConnectJiraRequest } from '@identityhub/shared';

export class ConnectJiraDto implements ConnectJiraRequest {
  @ApiProperty({ example: 'acme.atlassian.net' })
  @IsString()
  @Length(1, LIMITS.siteUrlMax, { message: 'Enter your Jira site, e.g. acme.atlassian.net' })
  siteUrl!: string;

  @ApiProperty({ example: 'alice@example.com', description: 'Email of the Atlassian account' })
  @IsEmail({}, { message: 'Enter the email of your Atlassian account' })
  @MaxLength(LIMITS.emailMax, { message: `Email must be at most ${LIMITS.emailMax} characters` })
  email!: string;

  @ApiProperty({ description: 'Atlassian API token. Stored encrypted, never returned.' })
  @IsString()
  @Length(1, LIMITS.jiraTokenMax, { message: 'Paste your Atlassian API token' })
  apiToken!: string;
}

export class ProjectSearchDto {
  @ApiPropertyOptional({ description: 'Filters projects by name or key' })
  @IsOptional()
  @IsString()
  @MaxLength(LIMITS.projectQueryMax, {
    message: `Search text must be at most ${LIMITS.projectQueryMax} characters`,
  })
  query?: string;
}
