import type { ApiErrorBody } from '@ikaris/shared';

type ErrorCode = ApiErrorBody['error']['code'];

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 422,
  last_admin: 409,
  rate_limited: 429,
  internal: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, string[]>;

  constructor(code: ErrorCode, message: string, details?: Record<string, string[]>) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
}

/**
 * Traduce errores de Postgres/PostgREST a errores de la API.
 * Las funciones RPC lanzan P0001 con el código de negocio en "hint".
 */
export function fromDbError(error: PostgrestLikeError): AppError {
  const hint = error.hint ?? '';
  if (error.code === 'P0001' && hint in STATUS) {
    return new AppError(hint as ErrorCode, error.message ?? 'Operación no permitida');
  }
  switch (error.code) {
    case '42501':
      return new AppError('forbidden', 'No tienes permiso para realizar esta acción');
    case '23505':
      return new AppError('conflict', 'Ya existe un registro con esos datos');
    case '23503':
      return new AppError('invalid', 'La información relacionada no existe o pertenece a otra empresa');
    case '23514':
    case '22P02':
      return new AppError('invalid', 'Algún dato no tiene el formato correcto');
    case 'PGRST116':
      return new AppError('not_found', 'No se encontró el registro');
    default:
      return new AppError('internal', 'Ocurrió un error inesperado');
  }
}
