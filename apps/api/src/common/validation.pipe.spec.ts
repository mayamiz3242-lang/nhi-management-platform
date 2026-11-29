import type { ArgumentMetadata } from '@nestjs/common';
import { CredentialsDto } from '../auth/auth.dto.js';
import { ProblemException } from './problem.exception.js';
import { createValidationPipe } from './validation.pipe.js';

const pipe = createValidationPipe();
const meta: ArgumentMetadata = { type: 'body', metatype: CredentialsDto };

async function validationErrors(body: unknown): Promise<{ field: string; message: string }[]> {
  try {
    await pipe.transform(body, meta);
    return [];
  } catch (error) {
    if (!(error instanceof ProblemException)) throw error;
    expect(error.problem).toMatchObject({ status: 400, type: 'validation-failed' });
    return error.problem.errors ?? [];
  }
}

const fieldErrors = async (body: unknown) => (await validationErrors(body)).map((e) => e.field);

describe('global validation pipe', () => {
  it('accepts a valid body', async () => {
    expect(
      await fieldErrors({ email: 'a@identityhub.test', password: 'long-enough-password' }),
    ).toEqual([]);
  });

  it('rejects unknown fields, so tenantId cannot be smuggled in (mass assignment)', async () => {
    const body = {
      email: 'a@identityhub.test',
      password: 'long-enough-password',
      tenantId: 'someone-else',
    };
    expect(await validationErrors(body)).toEqual([{ field: 'tenantId', message: 'Unknown field' }]);
  });

  it('uses readable messages', async () => {
    const tooLong = `${'a'.repeat(250)}@identityhub.test`;
    const errors = await validationErrors({ email: tooLong, password: 'long-enough-password' });
    expect(errors).toContainEqual({
      field: 'email',
      message: 'Email must be at most 254 characters',
    });
  });

  it('reports every invalid field', async () => {
    expect(await fieldErrors({ email: 'not-an-email', password: 'short' })).toEqual([
      'email',
      'password',
    ]);
  });
});
