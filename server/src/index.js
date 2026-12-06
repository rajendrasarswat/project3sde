import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import { config } from './config.js';
import { createApp } from './app.js';
import { attachRealtime } from './realtime/socket.js';
import { createSeatHolds } from './services/seatHolds.js';
import { bookedSeatsFor, fakePayments } from './services/booking.js';
import { seedIfEmpty } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await mongoose.connect(config.mongoUrl, { dbName: config.mongoDbName });
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
  redis.on('error', (err) => console.error('Redis error:', err.message));
  await redis.ping();
  console.log('MongoDB and Redis connected');
  if (config.seedDemo) await seedIfEmpty();

  const holds = createSeatHolds({
    redis,
    prefix: config.redisPrefix,
    ttlMs: config.holds.ttlMs,
    maxPerUser: config.holds.maxSeatsPerUser,
    loadBooked: bookedSeatsFor,
  });

  // The app needs `notify` and Socket.io needs the HTTP server, so bind notify late.
  let realtime = null;
  const notify = (...args) => realtime?.notify(...args);
  const app = createApp({ redis, holds, payments: fakePayments, notify, clientDist: path.resolve(__dirname, '../../client/dist') });
  const server = http.createServer(app);
  realtime = attachRealtime(server, {
    adapter: createAdapter(redis.duplicate(), redis.duplicate(), { key: `${config.redisPrefix}:socket.io` }),
    corsOrigin: config.isProd ? undefined : config.clientOrigin,
  });
  server.listen(config.port, () => console.log(`SeatLock listening on :${config.port}`));

  // Expired holds: free them and tell every viewer, so seats turn green again without a refresh.
  const sweeper = setInterval(async () => {
    try {
      const freed = await holds.sweep();
      for (const [showId, seats] of Object.entries(freed)) notify(showId, 'seats:released', { seats, reason: 'expired' });
    } catch (err) {
      console.error('Hold sweep failed', err.message);
    }
  }, config.holds.sweepIntervalMs);

  const shutdown = async (signal) => {
    console.log(`${signal}: shutting down`);
    clearInterval(sweeper);
    realtime.io.close();
    server.close();
    await mongoose.disconnect();
    redis.disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Failed to start', err);
  process.exit(1);
});
