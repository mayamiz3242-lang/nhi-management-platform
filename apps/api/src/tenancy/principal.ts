export type Principal = UserPrincipal | ServiceAccountPrincipal;

export interface UserPrincipal {
  kind: 'user';
  tenantId: string;
  userId: string;
  email: string;
  sessionId: string;
}

export interface ServiceAccountPrincipal {
  kind: 'service_account';
  tenantId: string;
  serviceAccountId: string;
  serviceAccountName: string;
  apiKeyId: string;
  scopes: string[];
}
