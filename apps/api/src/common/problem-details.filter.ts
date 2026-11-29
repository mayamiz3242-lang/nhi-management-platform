import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import type { ProblemDetails } from '@identityhub/shared';
import { ProblemException } from './problem.exception.js';

const FRAMEWORK_ERRORS: Record<number, { type: string; title: string; detail?: string }> = {
  400: {
    type: 'bad-request',
    title: 'The request could not be read',
    detail: 'Check that the body is valid JSON.',
  },
  404: { type: 'not-found', title: 'Not found' },
  405: { type: 'method-not-allowed', title: 'Method not allowed' },
  413: {
    type: 'payload-too-large',
    title: 'The request is too large',
    detail: 'Request bodies are limited to 100 kB.',
  },
  415: { type: 'unsupported-media-type', title: 'Send the body as application/json' },
};

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const problem = this.toProblem(exception);
    if (problem.status >= 500) {
      this.logger.error(
        [
          exception instanceof Error ? exception.stack : String(exception),
          ...causes(exception),
        ].join('\n  caused by '),
      );
    }
    if (exception instanceof ProblemException && exception.retryAfterSeconds) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    }
    response.status(problem.status).type('application/problem+json').json(problem);
  }

  private toProblem(exception: unknown): ProblemDetails {
    if (exception instanceof ProblemException) {
      return exception.problem;
    }
    if (exception instanceof ThrottlerException) {
      return {
        type: 'rate-limited',
        title: 'Too many requests',
        status: 429,
        detail: 'Slow down and try again in a minute.',
      };
    }
    if (exception instanceof HttpException) {
      // Framework errors (unknown route, bad JSON, oversized body) carry raw messages; replace them.
      const status = exception.getStatus();
      const known = FRAMEWORK_ERRORS[status];
      return known
        ? { ...known, status }
        : { type: 'http-error', title: 'The request could not be processed', status };
    }
    return {
      type: 'internal-error',
      title: 'Something went wrong on our side',
      status: 500,
      detail: 'The error was logged. Try again, and contact support if it keeps happening.',
    };
  }
}

/**
 * Name and message of each underlying cause, so a 502/504 keeps its root cause in the log.
 * Never includes headers or response bodies; a SyntaxError's message can quote the body, so
 * only its name is kept.
 */
function causes(exception: unknown): string[] {
  const chain: string[] = [];
  let current = exception instanceof Error ? exception.cause : undefined;
  while (current instanceof Error && chain.length < 5) {
    chain.push(
      current.name === 'SyntaxError' ? current.name : `${current.name}: ${current.message}`,
    );
    current = current.cause;
  }
  return chain;
}
