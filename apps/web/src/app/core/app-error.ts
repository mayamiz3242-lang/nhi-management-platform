import { HttpErrorResponse } from '@angular/common/http';
import type { FieldError, ProblemDetails } from '@identityhub/shared';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    readonly title: string,
    readonly detail?: string,
    readonly errors: FieldError[] = [],
  ) {
    super(title);
  }

  static from(error: unknown): AppError {
    if (error instanceof AppError) {
      return error;
    }
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return new AppError(
          0,
          'network',
          "Can't reach IdentityHub",
          'Check your connection and try again.',
        );
      }
      const body = error.error as Partial<ProblemDetails> | null;
      if (body && typeof body.type === 'string' && typeof body.title === 'string') {
        return new AppError(error.status, body.type, body.title, body.detail, body.errors ?? []);
      }
      return new AppError(
        error.status,
        'http-error',
        'Something went wrong',
        'Try again in a moment.',
      );
    }
    return new AppError(0, 'unexpected', 'Something went wrong', 'Try again in a moment.');
  }
}
