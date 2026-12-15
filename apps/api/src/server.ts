import { env } from './config/env.ts';
import { createApp } from './app.ts';
import { logger } from './lib/logger.ts';
import { startWorkers, stopWorkers } from './workers/index.ts';

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(`API de IKARIS-SAAS escuchando en el puerto ${env.PORT} (${env.NODE_ENV})`);
  startWorkers();
});

// Cierre ordenado cuando Render reinicia o despliega.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    logger.info(`Recibido ${signal}, cerrando…`);
    stopWorkers();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
