import { Module } from '@nestjs/common';
import { JiraModule } from '../jira/jira.module.js';
import { FindingRecordRepository } from './finding-record.repository.js';
import { FindingsRateLimitGuard } from './findings-rate-limit.guard.js';
import { FindingsController } from './findings.controller.js';
import { FindingsService } from './findings.service.js';

@Module({
  imports: [JiraModule],
  controllers: [FindingsController],
  providers: [FindingRecordRepository, FindingsService, FindingsRateLimitGuard],
})
export class FindingsModule {}
