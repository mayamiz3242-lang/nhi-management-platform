import { JIRA_SITE_PATTERN } from '@identityhub/shared';

/**
 * Accepts `acme`, `acme.atlassian.net` or `https://acme.atlassian.net/any/path` and returns
 * `https://acme.atlassian.net`; anything that isn't a Jira Cloud site returns null (decision
 * S2a). Only atlassian.net hosts are ever called, which prevents SSRF.
 */
export function normalizeJiraSite(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:/.test(value) && !value.includes('://')) {
    return null; // a typo like `https:/acme…` would otherwise become the host `https`
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    value = `https://${value}`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return null;
  }
  const host = url.hostname.includes('.') ? url.hostname : `${url.hostname}.atlassian.net`;
  const site = `https://${host}`;
  return JIRA_SITE_PATTERN.test(site) ? site : null;
}
