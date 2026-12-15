import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '@ikaris/shared';
import { AppError } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError('not_found', 'Ruta no encontrada'));
}

/** Formato único de error para toda la API. No filtra detalles internos. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const appError =
    err instanceof AppError
      ? err
      : err instanceof SyntaxError && 'body' in err
        ? new AppError('invalid', 'El cuerpo de la solicitud no es JSON válido')
        : new AppError('internal', 'Ocurrió un error inesperado. Intenta de nuevo');

  if (appError.status >= 500) {
    logger.error({ err, requestId: req.requestId, path: req.path }, 'Error no controlado');
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      details: appError.details,
      requestId: req.requestId,
    },
  };
  res.status(appError.status).json(body);
}
