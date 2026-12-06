import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSeatHolds } from '../src/services/seatHolds.js';
import { clearPrefix, redisOrNull, uniquePrefix } from './helpers.js';

let redis;
const prefixes = [];

function make({ ttlMs = 60_000, maxPerUser = 6, booked = [], clock } = {}) {
  const prefix = uniquePrefix('holds');
  prefixes.push(prefix);
  return createSeatHolds({
    redis,
    prefix,
    ttlMs,
    maxPerUser,
    loadBooked: async () => booked,
    ...(clock ? { now: clock } : {}),
  });
}

beforeAll(async () => {
  redis = await redisOrNull();
});
afterAll(async () => {
  if (redis) for (const p of prefixes) await clearPrefix(redis, p);
  redis?.disconnect();
});

describe('seat holds (Redis + Lua)', () => {
  it('lets exactly one of 50 concurrent users hold the same seat', async (ctx) => {
    if (!redis) return ctx.skip();
    const holds = make();
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => holds.hold('show1', `user${i}`, ['E7'])),
    );
    const winners = results.filter((r) => r.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').every((r) => r.reason.status === 409)).toBe(true);
  });

  it('is all-or-nothing for multi-seat holds', async (ctx) => {
    if (!redis) return ctx.skip();
    const holds = make();
    await holds.hold('s', 'alice', ['A3']);
    await expect(holds.hold('s', 'bob', ['A1', 'A2', 'A3'])).rejects.toMatchObject({ status: 409, seats: ['A3'] });
    const snap = await holds.snapshot('s');
    expect(Object.keys(snap.held)).toEqual(['A3']); // bob got neither A1 nor A2
  });

  it('never hands out a booked seat', async (ctx) => {
    if (!redis) return ctx.skip();
    const holds = make({ booked: ['B5'] });
    await expect(holds.hold('s', 'alice', ['B5'])).rejects.toMatchObject({ seats: ['B5'] });
    await holds.hold('s', 'alice', ['B6']);
    await holds.commit('s', ['B6']);
    await expect(holds.hold('s', 'bob', ['B6'])).rejects.toMatchObject({ seats: ['B6'] });
    expect((await holds.snapshot('s')).booked.sort()).toEqual(['B5', 'B6']);
  });

  it('caps seats per user and does not let new seats extend the deadline', async (ctx) => {
    if (!redis) return ctx.skip();
    let t = 1_000_000;
    const holds = make({ maxPerUser: 3, ttlMs: 10_000, clock: () => t });
    const first = await holds.hold('s', 'alice', ['C1', 'C2']);
    t += 4000;
    const second = await holds.hold('s', 'alice', ['C3']);
    expect(second.expiresAt).toBe(first.expiresAt);
    await expect(holds.hold('s', 'alice', ['C4'])).rejects.toMatchObject({ status: 400 });
  });

  it('frees expired holds for others and reports them to the sweeper', async (ctx) => {
    if (!redis) return ctx.skip();
    let t = 5_000_000;
    const holds = make({ ttlMs: 1000, clock: () => t });
    await holds.hold('s9', 'alice', ['D1', 'D2']);
    expect(await holds.verify('s9', 'alice', ['D1', 'D2'])).toEqual([]);
    t += 1500;
    expect(await holds.verify('s9', 'alice', ['D1'])).toEqual(['D1']);
    expect(await holds.sweep()).toEqual({ s9: ['D1', 'D2'] });
    await holds.hold('s9', 'bob', ['D1']);
    expect((await holds.snapshot('s9')).held.D1.userId).toBe('bob');
  });

  it('only releases seats the caller actually holds', async (ctx) => {
    if (!redis) return ctx.skip();
    const holds = make();
    await holds.hold('s', 'alice', ['F1']);
    await holds.hold('s', 'bob', ['F2']);
    expect(await holds.release('s', 'alice', ['F1', 'F2'])).toEqual(['F1']);
    expect(Object.keys((await holds.snapshot('s')).held)).toEqual(['F2']);
  });

  it('verify rejects seats held by someone else', async (ctx) => {
    if (!redis) return ctx.skip();
    const holds = make();
    await holds.hold('s', 'bob', ['G1']);
    expect(await holds.verify('s', 'alice', ['G1', 'G2'])).toEqual(['G1', 'G2']);
  });
});
