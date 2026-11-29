/**
 * Finding vocabularies (decision P1b). Each one is a readonly tuple, so the
 * same source gives us a TypeScript union, the server-side `@IsIn` list and
 * the options of the UI dropdowns.
 */

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const IDENTITY_TYPES = [
  'service_account',
  'access_key',
  'service_principal',
  'token',
  'other',
] as const;
export type IdentityType = (typeof IDENTITY_TYPES)[number];

export const FINDING_TYPES = [
  'stale',
  'overprivileged',
  'expiring',
  'unrotated',
  'leaked',
  'orphaned',
  'other',
] as const;
export type FindingType = (typeof FINDING_TYPES)[number];

export const PLATFORMS = ['aws', 'gcp', 'azure', 'github', 'other'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const ENVIRONMENTS = ['prod', 'staging', 'dev'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** Who created a finding; recorded in our audit log (decision A4). */
export const FINDING_SOURCES = ['user', 'service_account', 'automation'] as const;
export type FindingSource = (typeof FINDING_SOURCES)[number];

export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export const IDENTITY_TYPE_LABELS: Record<IdentityType, string> = {
  service_account: 'Service account',
  access_key: 'Access key / API key',
  service_principal: 'Service principal',
  token: 'Token',
  other: 'Other',
};

export const FINDING_TYPE_LABELS: Record<FindingType, string> = {
  stale: 'Stale / unused',
  overprivileged: 'Overprivileged',
  expiring: 'Expiring / expired credential',
  unrotated: 'Not rotated',
  leaked: 'Leaked / exposed secret',
  orphaned: 'Orphaned (no owner)',
  other: 'Other',
};

export const PLATFORM_LABELS: Record<Platform, string> = {
  aws: 'AWS',
  gcp: 'Google Cloud',
  azure: 'Azure',
  github: 'GitHub',
  other: 'Other',
};

export const ENVIRONMENT_LABELS: Record<Environment, string> = {
  prod: 'Production',
  staging: 'Staging',
  dev: 'Development',
};
