import pino from 'pino';
import { env } from '../config/env.ts';

export const logger = pino({
  level: env.LOG_LEVEL,
  // Nunca registrar tokens ni contraseñas.
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', '*.access_token'],
    censor: '[oculto]',
  },
});
