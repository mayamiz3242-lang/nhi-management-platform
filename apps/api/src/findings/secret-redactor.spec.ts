import { redactSecrets } from './secret-redactor.js';

describe('redactSecrets (TECH_SPEC §4.6)', () => {
  it.each([
    ['an AWS access key id', 'key AKIAIOSFODNN7EXAMPLE leaked', 'key AKIA…MPLE leaked'],
    ['an AWS session key id', 'ASIAY34FZKBOKMUTVV7A', 'ASIA…VV7A'],
    [
      'an AWS secret key assignment',
      'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      'aws_secret_access_key = [REDACTED]',
    ],
    ['a GitHub token', `ghp_${'a1B2'.repeat(9)}`, 'ghp_…a1B2'],
    ['a fine-grained GitHub token', `github_pat_${'x'.repeat(30)}`, 'gith…xxxx'],
    ['a Slack token', 'xoxb-1234567890-abcdef', 'xoxb…cdef'],
    ['a Google API key', `AIza${'S'.repeat(35)}`, 'AIza…SSSS'],
    ['an Atlassian API token', `ATATT3x${'F'.repeat(30)}`, 'ATAT…FFFF'],
    ['an IdentityHub API key', `ihk_${'k'.repeat(43)}`, 'ihk_…kkkk'],
    ['a JWT', 'eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl', 'eyJh…dXJl'],
    [
      'a PEM private key',
      'before -----BEGIN RSA PRIVATE KEY-----\nMIIEow\nAKIAIOSFODNN7EXAMPLE\n-----END RSA PRIVATE KEY----- after',
      'before [REDACTED PRIVATE KEY] after',
    ],
  ])('masks %s', (_case, input, expected) => {
    expect(redactSecrets(input)).toEqual({ text: expected, count: 1 });
  });

  it.each([
    [
      'an AWS secret key as a JSON field',
      '{"aws_secret_access_key": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"}',
      '{"aws_secret_access_key": "[REDACTED]"}',
    ],
    [
      'AWS CLI create-access-key output',
      '"SecretAccessKey": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",',
      '"SecretAccessKey": "[REDACTED]",',
    ],
    [
      'an environment variable',
      'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      'AWS_SECRET_ACCESS_KEY=[REDACTED]',
    ],
    [
      'a private key pasted without its END line',
      'key:\n-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA',
      'key:\n[REDACTED PRIVATE KEY]',
    ],
    [
      'a PGP private key block',
      'a -----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBF\n-----END PGP PRIVATE KEY BLOCK----- b',
      'a [REDACTED PRIVATE KEY] b',
    ],
  ])('masks %s (S5c), and leaves the result alone the second time', (_case, input, expected) => {
    expect(redactSecrets(input)).toEqual({ text: expected, count: 1 });
    expect(redactSecrets(expected)).toEqual({ text: expected, count: 0 });
  });

  it('stays fast on a 100 kB adversarial input', () => {
    const inputs = [
      `-----BEGIN RSA PRIVATE KEY-----${'A'.repeat(100_000)}`,
      '-----BEGIN PRIVATE KEY-----'.repeat(3_700),
      `secret_access_key=${'a'.repeat(100_000)}`,
      'AKIA'.repeat(25_000),
    ];
    for (const input of inputs) {
      const started = performance.now();
      redactSecrets(input);
      expect(performance.now() - started).toBeLessThan(100);
    }
  });

  it('counts every secret it masks', () => {
    const text = 'AKIAIOSFODNN7EXAMPLE and AKIAI44QH8DHBEXAMPLE';
    expect(redactSecrets(text)).toEqual({ text: 'AKIA…MPLE and AKIA…MPLE', count: 2 });
  });

  it('leaves ordinary text alone, including identifiers that only look technical', () => {
    for (const text of [
      'Stale service account: svc-deploy-prod',
      'sp-billing-sync',
      'AKIA is a prefix',
      'ihk_short',
    ]) {
      expect(redactSecrets(text)).toEqual({ text, count: 0 });
    }
  });

  it('is idempotent: masked output is not masked again', () => {
    const once = redactSecrets('AKIAIOSFODNN7EXAMPLE').text;
    expect(redactSecrets(once)).toEqual({ text: once, count: 0 });
  });
});
