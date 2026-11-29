import type { ArgumentMetadata } from '@nestjs/common';
import { ProblemException } from '../common/problem.exception.js';
import { createValidationPipe } from '../common/validation.pipe.js';
import { CreateFindingDto, ListFindingsDto } from './findings.dto.js';

const pipe = createValidationPipe();
const meta: ArgumentMetadata = { type: 'body', metatype: CreateFindingDto };
const valid = {
  projectKey: 'kan',
  title: 'Stale service account: svc-deploy-prod',
  severity: 'high',
  identityType: 'service_account',
  identityIdentifier: 'svc-deploy-prod',
  findingType: 'stale',
};

async function errors(body: object) {
  try {
    await pipe.transform(body, meta);
    return [];
  } catch (error) {
    if (!(error instanceof ProblemException)) throw error;
    return error.problem.errors ?? [];
  }
}

describe('CreateFindingDto', () => {
  it('accepts a valid finding and upper-cases the project key', async () => {
    expect(((await pipe.transform(valid, meta)) as CreateFindingDto).projectKey).toBe('KAN');
  });

  it.each(['First line\nsecond line', 'First line\rsecond line'])(
    'rejects a title with a line break (U2a): %j',
    async (title) => {
      expect(await errors({ ...valid, title })).toEqual([
        { field: 'title', message: 'Title must be a single line' },
      ]);
    },
  );
});

describe('ListFindingsDto', () => {
  const listMeta: ArgumentMetadata = { type: 'query', metatype: ListFindingsDto };
  const listErrors = async (query: object) => {
    try {
      await pipe.transform(query, listMeta);
      return [];
    } catch (error) {
      if (!(error instanceof ProblemException)) throw error;
      return (error.problem.errors ?? []).map((e) => e.field);
    }
  };

  it('accepts one numeric issue id as reconcile (R7a)', async () => {
    expect(await listErrors({ projectKey: 'KAN', reconcile: '10042' })).toEqual([]);
  });

  it.each(['abc', '1,2', '-5', '1'.repeat(16)])('rejects reconcile=%j', async (reconcile) => {
    expect(await listErrors({ projectKey: 'KAN', reconcile })).toEqual(['reconcile']);
  });
});
