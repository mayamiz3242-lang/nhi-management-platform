import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CreatedFinding } from '@identityhub/shared';

export class CreatedFindingSchema implements CreatedFinding {
  @ApiProperty({ example: 'NHI-42' })
  issueKey!: string;

  @ApiPropertyOptional({
    example: '10042',
    description:
      'Pass it as `reconcile` when reloading the list right after a create (R7a). Absent on replays.',
  })
  issueId?: string;

  @ApiProperty({ example: 'https://acme.atlassian.net/browse/NHI-42' })
  issueUrl!: string;

  @ApiProperty({ example: 'NHI' })
  projectKey!: string;

  @ApiProperty({
    description: 'True when an earlier request with the same Idempotency-Key is replayed',
  })
  replayed!: boolean;

  @ApiProperty({ example: 0, description: 'How many secrets were masked before sending to Jira' })
  redactedSecrets!: number;
}
