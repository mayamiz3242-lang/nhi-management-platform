import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const API_KEY_SCOPE = 'apiKeyScope';
/** Also accepts a service-account API key with this scope; other routes are session-only (decision A8). */
export const AllowApiKey = (scope: string) => SetMetadata(API_KEY_SCOPE, scope);
