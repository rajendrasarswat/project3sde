/**
 * Stress test for seat holds: many users grab random seats at the same time.
 * Verifies that no seat is ever given to two users, and measures throughput and latency.
 *
 *   REDIS_URL=redis://127.0.0.1:6379 node scripts/bench-holds.js [users=2000] [concurrency=200]
 */
import Redis from 'ioredis';
import { createSeatHolds } from '../src/services/seatHolds.js';

const USERS = Number(process.argv[2] || 2000);
const CONCURRENCY = Number(process.argv[3] || 200);
const ROWS = 'ABCDEFGHIJ'.split('');
const SEATS = ROWS.flatMap((r) => Array.from({ length: 20 }, (_, i) => `${r}${i + 1}`)); // 200 seats

const redis = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');
const prefix = `bench-holds-${Date.now()}`;
const holds = createSeatHolds({ redis, prefix, ttlMs: 60_000, maxPerUser: 6, loadBooked: async () => [] });
const pick = () => {
  const n = 1 + Math.floor(Math.random() * 4); // 1–4 adjacent seats, like real groups
  const start = Math.floor(Math.random() * (SEATS.length - n));
  return SEATS.slice(start, start + n);
};

const granted = new Map(); // seat -> user
const latencies = [];
let ok = 0;
let conflicts = 0;
let doubleAllocations = 0;
let next = 0;

async function worker() {
  while (next < USERS) {
    const user = `user${next++}`;
    const seats = pick();
    const t = performance.now();
    try {
      await holds.hold('show', user, seats);
      ok += 1;
      for (const s of seats) {
        if (granted.has(s)) doubleAllocations += 1;
        granted.set(s, user);
      }
    } catch (err) {
      if (err.status !== 409) throw err;
      conflicts += 1;
    }
    latencies.push(performance.now() - t);
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
const secs = (performance.now() - started) / 1000;
latencies.sort((a, b) => a - b);
const p = (q) => latencies[Math.floor(q * (latencies.length - 1))].toFixed(2);

// Cross-check what Redis holds against what we handed out.
const snapshot = await holds.snapshot('show');
const mismatches = Object.entries(snapshot.held).filter(([seat, h]) => granted.get(seat) !== h.userId).length;

console.log(`${USERS} users, ${CONCURRENCY} in flight, 200-seat hall`);
console.log(`Holds granted: ${ok}   rejected (seat taken): ${conflicts}   seats held: ${Object.keys(snapshot.held).length}/200`);
console.log(`Throughput: ${Math.round(USERS / secs)} hold attempts/s   latency p50 ${p(0.5)} ms   p99 ${p(0.99)} ms`);
console.log(`Double allocations: ${doubleAllocations}   Redis/client mismatches: ${mismatches}`);

const keys = await redis.keys(`${prefix}*`);
if (keys.length) await redis.del(...keys);
redis.disconnect();
process.exit(doubleAllocations || mismatches ? 1 : 0);
