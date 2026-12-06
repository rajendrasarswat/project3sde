import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { createSeatHolds } from '../src/services/seatHolds.js';
import { bookSeats, bookedSeatsFor, fakePayments } from '../src/services/booking.js';
import { Show } from '../src/models/Show.js';
import { BookedSeat, Booking } from '../src/models/Booking.js';
import { demoShows } from '../src/seed.js';
import { clearPrefix, mongoAvailable, redisOrNull } from './helpers.js';

// Full API against real MongoDB + Redis (CI provides both). Skipped when they are not available.
const hasMongo = await mongoAvailable();
const redis = hasMongo ? await redisOrNull() : null;
const ready = Boolean(hasMongo && redis);
const prefix = `test-seatlock-${Date.now()}`;

describe.skipIf(!ready)('SeatLock API (MongoDB + Redis)', () => {
  let app;
  let holds;
  let show;
  const events = [];
  const instantPayments = { charge: async ({ amount, simulateFailure }) => (simulateFailure ? { ok: false, reason: 'declined' } : { ok: true, ref: 'pay_test', amount }) };

  beforeAll(async () => {
    holds = createSeatHolds({ redis, prefix, ttlMs: 60_000, maxPerUser: 6, loadBooked: bookedSeatsFor });
    app = createApp({ redis, holds, payments: instantPayments, notify: (showId, event, p) => events.push({ showId, event, ...p }) });
  });

  beforeEach(async () => {
    await mongoose.connection.db.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    await clearPrefix(redis, prefix);
    events.length = 0;
    [show] = await Show.insertMany(demoShows().slice(0, 1)); // Interstellar: rows A–J, 20 seats per row
  });

  afterAll(async () => {
    await clearPrefix(redis, prefix);
    redis.disconnect();
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  let n = 0;
  async function user() {
    n += 1;
    const res = await request(app).post('/api/auth/register').send({ name: `User ${n}`, email: `u${n}@test.dev`, password: 'password123' });
    return { token: res.body.accessToken, id: res.body.user.id };
  }
  const base = () => `/api/shows/${show._id}`;
  const hold = (u, seats) => request(app).post(`${base()}/holds`).set('Authorization', `Bearer ${u.token}`).send({ seats });
  const book = (u, seats, key, extra = {}) =>
    request(app).post(`${base()}/bookings`).set('Authorization', `Bearer ${u.token}`).set('Idempotency-Key', key).send({ seats, ...extra });

  it('lists upcoming shows and an empty seat map', async () => {
    const list = await request(app).get('/api/shows');
    expect(list.body.shows).toHaveLength(1);
    expect(list.body.shows[0].totalSeats).toBe(200);
    const seats = await request(app).get(`${base()}/seats`);
    expect(seats.body).toEqual({ booked: [], held: {}, myExpiresAt: null });
  });

  it('holds, shows "mine" vs "held", and releases seats', async () => {
    const alice = await user();
    const bob = await user();
    const res = await hold(alice, ['C5', 'C6']);
    expect(res.status).toBe(200);
    expect(res.body.expiresAt).toBeGreaterThan(Date.now());
    expect(events.at(-1)).toMatchObject({ event: 'seats:held', seats: ['C5', 'C6'] });

    const asAlice = await request(app).get(`${base()}/seats`).set('Authorization', `Bearer ${alice.token}`);
    expect(asAlice.body.held).toEqual({ C5: 'mine', C6: 'mine' });
    const asBob = await request(app).get(`${base()}/seats`).set('Authorization', `Bearer ${bob.token}`);
    expect(asBob.body.held).toEqual({ C5: 'held', C6: 'held' });

    const taken = await hold(bob, ['C6', 'C7']);
    expect(taken.status).toBe(409);
    expect(taken.body.seats).toEqual(['C6']);

    await request(app).delete(`${base()}/holds`).set('Authorization', `Bearer ${alice.token}`).send({ seats: ['C6'] }).expect(200);
    expect((await hold(bob, ['C6', 'C7'])).status).toBe(200);
  });

  it('books held seats, prices them by section and marks them sold', async () => {
    const alice = await user();
    await hold(alice, ['A1', 'H1']);
    const res = await book(alice, ['A1', 'H1'], 'key-1');
    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({ status: 'confirmed', seats: ['A1', 'H1'], amount: 650 + 250 });
    expect(events.at(-1)).toMatchObject({ event: 'seats:booked', seats: ['A1', 'H1'] });

    const map = await request(app).get(`${base()}/seats`);
    expect(map.body.booked.sort()).toEqual(['A1', 'H1']);
    expect(map.body.held).toEqual({});
    const bob = await user();
    expect((await hold(bob, ['A1'])).status).toBe(409);
  });

  it('refuses checkout without a valid hold', async () => {
    const alice = await user();
    const bob = await user();
    expect((await book(alice, ['B2'], 'k')).status).toBe(409);
    await hold(bob, ['B2']);
    const res = await book(alice, ['B2'], 'k2');
    expect(res.status).toBe(409);
    expect(res.body.seats).toEqual(['B2']);
  });

  it('is idempotent: a retried checkout returns the same booking and charges once', async () => {
    const alice = await user();
    await hold(alice, ['D4']);
    const [a, b] = await Promise.all([book(alice, ['D4'], 'same-key'), book(alice, ['D4'], 'same-key')]);
    const statuses = [a.status, b.status].sort();
    // One request creates the booking; the other sees it (replay) or sees it still in progress.
    expect(statuses[0]).toBe(201);
    expect([200, 409]).toContain(statuses[1]);

    const retry = await book(alice, ['D4'], 'same-key');
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await Booking.countDocuments({ user: alice.id })).toBe(1);

    expect((await book(alice, ['D5'], 'same-key')).status).toBe(422);
  });

  it('rolls back seats when payment fails, and the user can retry while holding', async () => {
    const alice = await user();
    await hold(alice, ['E1', 'E2']);
    const failed = await book(alice, ['E1', 'E2'], 'attempt-1', { simulatePaymentFailure: true });
    expect(failed.status).toBe(402);
    expect(await BookedSeat.countDocuments({ show: show._id })).toBe(0);

    const ok = await book(alice, ['E1', 'E2'], 'attempt-2');
    expect(ok.status).toBe(201);
    expect(await BookedSeat.countDocuments({ show: show._id })).toBe(2);
  });

  it('race: 25 users click the same seat at once — exactly one can buy it', async () => {
    const users = await Promise.all(Array.from({ length: 25 }, () => user()));
    const holdResults = await Promise.all(users.map((u) => hold(u, ['F10'])));
    const winners = users.filter((_, i) => holdResults[i].status === 200);
    expect(winners).toHaveLength(1);

    const bookResults = await Promise.all(users.map((u, i) => book(u, ['F10'], `race-${i}`)));
    expect(bookResults.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await BookedSeat.countDocuments({ show: show._id, seat: 'F10' })).toBe(1);
  });

  it('the database alone still prevents double booking if Redis holds are lost', async () => {
    const alice = await user();
    const bob = await user();
    // Pretend Redis forgot everything: both users "pass" the hold check.
    const noHolds = { verify: async () => [], commit: async () => {} };
    const attempts = [alice, bob].map((u, i) =>
      bookSeats({ show, userId: u.id, seats: ['G7'], idempotencyKey: `k${i}`, holds: noHolds, payments: fakePayments, maxSeats: 6 }),
    );
    const results = await Promise.allSettled(attempts);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason.status).toBe(409);
    expect(await BookedSeat.countDocuments({ show: show._id, seat: 'G7' })).toBe(1);
  });

  it('rebuilds the booked-seat cache from MongoDB after a Redis flush', async () => {
    const alice = await user();
    await hold(alice, ['J20']);
    await book(alice, ['J20'], 'k').expect(201);
    await clearPrefix(redis, prefix);
    const bob = await user();
    expect((await hold(bob, ['J20'])).status).toBe(409);
  });

  it('cancels a booking and frees its seats', async () => {
    const alice = await user();
    await hold(alice, ['B10']);
    const { body } = await book(alice, ['B10'], 'k');
    const mine = await request(app).get('/api/bookings').set('Authorization', `Bearer ${alice.token}`);
    expect(mine.body.bookings.map((b) => b.id)).toEqual([body.booking.id]);
    expect(mine.body.bookings[0].show.title).toMatch(/Interstellar/);

    const bob = await user();
    expect((await request(app).post(`/api/bookings/${body.booking.id}/cancel`).set('Authorization', `Bearer ${bob.token}`)).status).toBe(404);
    const cancelled = await request(app).post(`/api/bookings/${body.booking.id}/cancel`).set('Authorization', `Bearer ${alice.token}`);
    expect(cancelled.body.booking.status).toBe('cancelled');
    expect(events.at(-1)).toMatchObject({ event: 'seats:released', seats: ['B10'] });
    expect((await hold(bob, ['B10'])).status).toBe(200);
  });

  it('validates seats and limits each user to 6', async () => {
    const alice = await user();
    expect((await hold(alice, ['Z1'])).status).toBe(400);
    expect((await hold(alice, ['A21'])).status).toBe(400);
    expect((await hold(alice, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'])).status).toBe(400);
  });

  it('only admins can create shows', async () => {
    const alice = await user();
    const body = { ...demoShows()[1], startsAt: new Date(Date.now() + 86_400_000).toISOString() };
    expect((await request(app).post('/api/shows').set('Authorization', `Bearer ${alice.token}`).send(body)).status).toBe(403);
    config.adminEmails.push('boss@test.dev');
    const res = await request(app).post('/api/auth/register').send({ name: 'Boss', email: 'boss@test.dev', password: 'password123' });
    const created = await request(app).post('/api/shows').set('Authorization', `Bearer ${res.body.accessToken}`).send(body);
    expect(created.status).toBe(201);
  });
});
