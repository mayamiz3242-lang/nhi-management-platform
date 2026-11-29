export const FINDINGS_CREATE_SCOPE = 'findings:create';

/** Scopes are stored space-separated; an empty string means no scopes. */
export function parseScopes(value: string): string[] {
  return value.split(' ').filter(Boolean);
}
