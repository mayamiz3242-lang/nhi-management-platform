import { Body, Controller, Delete, Get, HttpCode, Param, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JiraConnectionStatus, JiraProject } from '@identityhub/shared';
import { CREDENTIAL_THROTTLE } from '../auth/throttle.js';
import { JiraConnectionService } from './jira-connection.service.js';
import { ConnectJiraDto, ProjectSearchDto } from './jira.dto.js';

@ApiTags('jira')
@ApiCookieAuth()
@Controller('jira')
export class JiraController {
  constructor(private readonly jira: JiraConnectionService) {}

  @Get('connection')
  status(): Promise<JiraConnectionStatus> {
    return this.jira.status();
  }

  // Each attempt calls Jira with the typed credentials; repeated failures can lock the Atlassian account.
  @Throttle(CREDENTIAL_THROTTLE)
  @Put('connection')
  connect(@Body() body: ConnectJiraDto): Promise<JiraConnectionStatus> {
    return this.jira.connect(body);
  }

  @Delete('connection')
  @HttpCode(204)
  disconnect(): Promise<void> {
    return this.jira.disconnect();
  }

  @Get('projects')
  searchProjects(@Query() params: ProjectSearchDto): Promise<JiraProject[]> {
    return this.jira.searchProjects(params.query);
  }

  @Get('projects/:key')
  getProject(@Param('key') key: string): Promise<JiraProject> {
    return this.jira.getProject(key);
  }
}
