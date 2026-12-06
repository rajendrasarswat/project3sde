import 'dotenv/config';

const isTest = process.env.NODE_ENV === 'test';
const isProd = process.env.NODE_ENV === 'production';

function required(name, devFallback) {
  const value = process.env[name] || (isProd ? undefined : devFallback);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd,
  isTest,
  port: Number(process.env.PORT) || 4000,
  mongoUrl: required('MONGO_URL', isTest ? 'mongodb://127.0.0.1:27017/seatlock_test' : 'mongodb://127.0.0.1:27017/seatlock'),
  // Database name, so one Atlas cluster (one connection string) can serve several apps.
  mongoDbName: process.env.MONGO_DB_NAME || undefined,
  redisUrl: required('REDIS_URL', 'redis://127.0.0.1:6379'),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  // Every Redis key and the Socket.io channel are namespaced, so several apps can share one Redis.
  redisPrefix: process.env.REDIS_PREFIX || 'seatlock',
  adminEmails: (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET', 'dev-access-secret'),
    refreshSecret: required('JWT_REFRESH_SECRET', 'dev-refresh-secret'),
    accessTtl: '15m',
    refreshTtlDays: 7,
  },
  holds: {
    ttlMs: Number(process.env.HOLD_TTL_MS) || 5 * 60 * 1000, // a seat stays reserved for 5 minutes
    maxSeatsPerUser: 6,
    sweepIntervalMs: Number(process.env.HOLD_SWEEP_MS) || 2000,
  },
  seedDemo: process.env.SEED_DEMO !== 'false',
};
