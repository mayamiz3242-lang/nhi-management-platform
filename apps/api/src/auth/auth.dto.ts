import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { LIMITS, type CredentialsRequest } from '@identityhub/shared';

export class CredentialsDto implements CredentialsRequest {
  @ApiProperty({ example: 'alice@identityhub.test' })
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(LIMITS.emailMax, { message: `Email must be at most ${LIMITS.emailMax} characters` })
  email!: string;

  @ApiProperty({ minLength: LIMITS.passwordMin, maxLength: LIMITS.passwordMax })
  @IsString()
  @Length(LIMITS.passwordMin, LIMITS.passwordMax, {
    message: `Password must be ${LIMITS.passwordMin}–${LIMITS.passwordMax} characters`,
  })
  password!: string;
}

export class LoginDto implements CredentialsRequest {
  @ApiProperty({ example: 'alice@identityhub.test' })
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(LIMITS.emailMax, { message: `Email must be at most ${LIMITS.emailMax} characters` })
  email!: string;

  @ApiProperty()
  @IsString()
  // No minimum length at login, so the error never hints at the password policy.
  @Length(1, LIMITS.passwordMax, { message: 'Enter your password' })
  password!: string;
}
