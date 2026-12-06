import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import { createAdapter } from '@socket.io/redis-adapter';
import { attachRealtime } from '../src/realtime/socket.js';
import { redisOrNull } from './helpers.js';

const SHOW = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const once = (s, e) => new Promise((r) => s.once(e, r));
const cleanups = [];

async function startServer(adapter) {
  const server = http.createServer();
  const rt = attachRealtime(server, { adapter });
  await new Promise((r) => server.listen(0, r));
  cleanups.push(() => new Promise((r) => rt.io.close(r)));
  return { ...rt, url: `http://127.0.0.1:${server.address().port}` };
}
function client(url) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  cleanups.push(() => s.disconnect());
  return s;
}

let redis;
beforeAll(async () => {
  redis = await redisOrNull();
});
afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
  redis?.disconnect();
});

describe('live seat map', () => {
  it('pushes seat changes only to viewers of that show', async () => {
    const { url, notify } = await startServer();
    const viewer = client(url);
    const elsewhere = client(url);
    await once(viewer, 'connect');
    await once(elsewhere, 'connect');
    viewer.emit('show:watch', SHOW);
    elsewhere.emit('show:watch', OTHER);
    await new Promise((r) => setTimeout(r, 50));

    let leaked = false;
    elsewhere.on('seats:booked', () => (leaked = true));
    const got = once(viewer, 'seats:booked');
    notify(SHOW, 'seats:booked', { seats: ['A1'] });
    expect(await got).toEqual({ showId: SHOW, seats: ['A1'] });
    await new Promise((r) => setTimeout(r, 50));
    expect(leaked).toBe(false);
  });

  it('reaches viewers on another server instance through Redis', async (ctx) => {
    if (!redis) return ctx.skip();
    const key = `test-seatlock-${Date.now()}`;
    const a = await startServer(createAdapter(redis.duplicate(), redis.duplicate(), { key }));
    const b = await startServer(createAdapter(redis.duplicate(), redis.duplicate(), { key }));
    const viewerOnB = client(b.url);
    await once(viewerOnB, 'connect');
    viewerOnB.emit('show:watch', SHOW);
    await new Promise((r) => setTimeout(r, 150));

    const got = once(viewerOnB, 'seats:held');
    a.notify(SHOW, 'seats:held', { seats: ['C3', 'C4'] }); // raised on instance A
    expect(await got).toEqual({ showId: SHOW, seats: ['C3', 'C4'] });
  });
});
