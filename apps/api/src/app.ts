import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import './types.ts';
import { env } from './config/env.ts';
import { logger } from './lib/logger.ts';
import { requireAuth } from './middleware/auth.ts';
import { requireCompany } from './middleware/company.ts';
import { errorHandler, notFoundHandler } from './middleware/error.ts';
import { loginRouter, accountRouter, requirePermanentPassword } from './modules/auth/login.routes.ts';
import { auditRouter } from './modules/admin/audit.routes.ts';
import { membersRouter } from './modules/admin/members.routes.ts';
import { rolesRouter } from './modules/admin/roles.routes.ts';
import { exportsRouter } from './modules/exports/routes.ts';
import { formsRouter } from './modules/forms/routes.ts';
import { inboxRouter } from './modules/inbox/routes.ts';
import { meRouter } from './modules/me/routes.ts';
import { departmentsRouter } from './modules/org/departments.routes.ts';
import { positionsRouter } from './modules/org/positions.routes.ts';
import { teamsRouter } from './modules/org/teams.routes.ts';
import { platformRouter } from './modules/platform/companies.routes.ts';
import { recordsRouter } from './modules/records/routes.ts';
import { maintenanceRouter } from './modules/maintenance/routes.ts';
import { kickPush } from './workers/push.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render coloca un proxy delante

  app.use((req, res, next) => {
    req.requestId = req.get('x-request-id') ?? randomUUID();
    res.setHeader('x-request-id', req.requestId);
    next();
  });
  app.use(pinoHttp({ logger, genReqId: (req) => (req as express.Request).requestId ?? randomUUID(), autoLogging: env.NODE_ENV !== 'test' }));
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Company-Id', 'X-Request-Id'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      exposedHeaders: ['Content-Disposition', 'X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Salud: Render la usa para saber si el servicio está listo.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  const api = Router();
  api.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: { code: 'rate_limited', message: 'Demasiadas solicitudes. Espera un momento' } }) }));
  api.use('/auth', loginRouter);
  api.use(requireAuth);
  api.use('/auth', accountRouter);
  api.use(requirePermanentPassword);

  api.use('/me', meRouter);
  api.use('/platform', platformRouter);

  // Todo lo que cuelga de aquí opera dentro de la empresa activa verificada.
  const company = Router();
  company.use(requireCompany);
  // Después de una escritura exitosa se adelanta el envío de push pendientes.
  company.use((req, res, next) => {
    if (req.method !== 'GET') res.on('finish', () => res.statusCode < 400 && kickPush());
    next();
  });
  company.use('/admin/members', membersRouter);
  company.use('/admin/roles', rolesRouter);
  company.use('/admin/audit', auditRouter);
  company.use('/org/departments', departmentsRouter);
  company.use('/org/positions', positionsRouter);
  company.use('/org/teams', teamsRouter);
  company.use('/forms', formsRouter);
  company.use(recordsRouter);
  company.use(maintenanceRouter);
  company.use(exportsRouter);
  company.use(inboxRouter);
  api.use(company);

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
