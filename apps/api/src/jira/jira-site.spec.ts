import { normalizeJiraSite } from './jira-site.js';

describe('normalizeJiraSite', () => {
  it.each([
    ['acme', 'https://acme.atlassian.net'],
    ['acme.atlassian.net', 'https://acme.atlassian.net'],
    ['  ACME.Atlassian.net ', 'https://acme.atlassian.net'],
    ['https://acme.atlassian.net', 'https://acme.atlassian.net'],
    ['https://acme.atlassian.net/', 'https://acme.atlassian.net'],
    [
      'https://acme.atlassian.net/jira/software/projects/NHI/boards/1',
      'https://acme.atlassian.net',
    ],
    ['my-team-2.atlassian.net', 'https://my-team-2.atlassian.net'],
  ])('accepts %j as %s', (input, expected) => {
    expect(normalizeJiraSite(input)).toBe(expected);
  });

  it.each([
    ['plain http', 'http://acme.atlassian.net'],
    ['another domain', 'evil.com'],
    ['look-alike suffix', 'acme.atlassian.net.evil.com'],
    ['look-alike prefix', 'evil-atlassian.net'],
    ['nested subdomain', 'a.b.atlassian.net'],
    ['the bare domain', 'atlassian.net'],
    ['internal IP', '10.0.0.1'],
    ['localhost', 'http://localhost:3000'],
    ['explicit port', 'https://acme.atlassian.net:8443'],
    ['credentials in the URL', 'https://user:pass@acme.atlassian.net'],
    ['another scheme', 'ftp://acme.atlassian.net'],
    ['empty', '   '],
    ['credentials before another host', 'acme.atlassian.net@evil.com'],
    ['a backslash trick', 'https://evil.com\\.atlassian.net'],
    ['a backslash before credentials', 'evil.com\\@acme.atlassian.net'],
    ['an encoded slash before credentials', 'https://acme.atlassian.net%2f@evil.com'],
    ['a decimal IP', '2130706433'],
    ['a trailing dot', 'acme.atlassian.net.'],
    ['a non-ASCII look-alike', 'acme.atlassİan.net'],
    ['a protocol-relative URL', '//evil.com'],
    ['a scheme typo with one slash', 'https:/acme.atlassian.net'],
    ['another Atlassian host', 'api.atlassian.com'],
  ])('rejects %s (%j)', (_case, input) => {
    expect(normalizeJiraSite(input)).toBeNull();
  });
});
