import { Module } from '@nestjs/common';
import { JiraConnectionRepository } from './jira-connection.repository.js';
import { JiraConnectionService } from './jira-connection.service.js';
import { JiraController } from './jira.controller.js';

@Module({
  controllers: [JiraController],
  providers: [JiraConnectionRepository, JiraConnectionService],
  exports: [JiraConnectionService],
})
export class JiraModule {}
