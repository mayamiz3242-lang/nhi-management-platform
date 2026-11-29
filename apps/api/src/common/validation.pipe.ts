import { ValidationPipe, type ValidationError } from '@nestjs/common';
import type { FieldError } from '@identityhub/shared';
import { Problems } from './problem.exception.js';

/** `whitelist` + `forbidNonWhitelisted` reject unknown fields, so `tenantId` can't be smuggled in (decision S6). */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => Problems.validation(flatten(errors)),
  });
}

function flatten(errors: ValidationError[], parent = ''): FieldError[] {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const own = Object.entries(error.constraints ?? {}).map(([constraint, message]) => ({
      field,
      // class-validator's own text here is "property tenantId should not exist".
      message: constraint === 'whitelistValidation' ? 'Unknown field' : message,
    }));
    return [...own, ...flatten(error.children ?? [], field)];
  });
}
