import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { showsRouter } from './routes/shows.js';
import { bookingsRouter } from './routes/bookings.js';
import { errorHandler, notFound } from './middleware/index.js';

/** deps = { redis, holds, payments, notify, clientDist? } — injected so tests can control them. */
export function createApp({ redis, holds, payments, notify = () => {}, clientDist }) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: true, directives: { 'connect-src': ["'self'", 'ws:', 'wss:'] } },
    }),
  );
  if (!config.isProd) app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '20kb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    const redisOk = await redis.ping().then(() => true, () => false);
    const dbOk = mongoose.connection.readyState === 1;
    res.status(redisOk && dbOk ? 200 : 503).json({ status: redisOk && dbOk ? 'ok' : 'degraded', redis: redisOk, db: dbOk });
  });

  app.use('/api/auth', authRouter());
  app.use('/api/shows', showsRouter({ holds, payments, notify }));
  app.use('/api/bookings', bookingsRouter({ holds, notify }));
  app.use('/api', notFound);

  if (clientDist && fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
