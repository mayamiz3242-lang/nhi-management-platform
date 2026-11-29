import { Injectable, type NestMiddleware, UnsupportedMediaTypeException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class JsonOnlyMiddleware implements NestMiddleware {
  /**
   * Rejects request bodies that aren't JSON with a 415 (decision S6c). Without it, a form or
   * text body is simply not parsed and fails validation with misleading "missing field" errors.
   */
  use(req: Request, _res: Response, next: NextFunction): void {
    const hasBody =
      req.headers['transfer-encoding'] !== undefined ||
      Number(req.headers['content-length'] ?? 0) > 0;
    if (BODY_METHODS.has(req.method) && hasBody && !req.is('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    next();
  }
}
