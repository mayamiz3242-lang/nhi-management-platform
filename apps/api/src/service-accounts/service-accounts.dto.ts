import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import {
  LIMITS,
  SERVICE_ACCOUNT_NAME_PATTERN,
  type CreateServiceAccountRequest,
} from '@identityhub/shared';

const EXPIRY_MESSAGE = `Expiry must be a whole number of days from 1 to ${LIMITS.keyExpiryMaxDays}`;

export class ExpiryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: LIMITS.keyExpiryMaxDays,
    default: LIMITS.keyExpiryDefaultDays,
    description: 'Days until the key expires',
  })
  @IsOptional()
  @IsInt({ message: EXPIRY_MESSAGE })
  @Min(1, { message: EXPIRY_MESSAGE })
  @Max(LIMITS.keyExpiryMaxDays, { message: EXPIRY_MESSAGE })
  expiresInDays?: number;
}

export class CreateServiceAccountDto extends ExpiryDto implements CreateServiceAccountRequest {
  @ApiProperty({ example: 'ci-pipeline', maxLength: LIMITS.serviceAccountNameMax })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, LIMITS.serviceAccountNameMax, {
    message: `Name must be 1–${LIMITS.serviceAccountNameMax} characters`,
  })
  @Matches(SERVICE_ACCOUNT_NAME_PATTERN, {
    message:
      'Start with a letter or digit; then use letters, digits, spaces, dots, dashes or underscores',
  })
  name!: string;
}
