# SeatLock — Real-time Ticket Booking Without Double-Booking

A BookMyShow-style booking app built around one hard problem: **when hundreds of people click the same seat at the same moment, exactly one of them gets it**, and everyone else sees the seat map change live.

**Stack:** MongoDB · Express 5 · React 19 · Node.js · Redis (Lua scripts) · Socket.io · Tailwind CSS · Vitest · Docker · GitHub Actions

**Live demo:** https://seatlock-0kwd.onrender.com (free tier: the first request after ~15 idle minutes takes about 50 s while the server wakes up) (open the same show in two browsers to watch seats lock in real time)

## Features

- **Live seat map.** Seats turn amber for everyone the moment someone selects them, and grey once sold. Updates go over Socket.io.
- **5-minute seat holds.** Selecting a seat reserves it in Redis. A countdown shows how long you have, and expired holds are released automatically and pushed to every viewer.
- **No double booking, even under load.** There are three independent safeguards (see below).
- **Idempotent checkout.** A double-clicked or retried "Pay" button never creates two bookings or charges twice.
- **Simulated payment step**, including a failure mode. A failed payment releases the seats in the database, but you keep your hold so you can retry.
- **My bookings** with cancellation (up to 1 hour before the show), which puts the seats back on sale live.
- **Section pricing** (Recliner/Gold/Silver), aisles, a per-user seat limit (6), and admin-only show creation.

## How double booking is prevented

```mermaid
sequenceDiagram
    participant A as User A
    participant B as User B
    participant API as Express (any instance)
    participant R as Redis
    participant M as MongoDB
    A->>API: POST /holds [F10]
    B->>API: POST /holds [F10]
    API->>R: Lua HOLD (atomic check-and-set)
    R-->>API: A: granted, expires in 5 min
    API->>R: Lua HOLD
    R-->>API: B: 409, F10 taken
    API-->>B: 409 and live "seats:held" event
    A->>API: POST /bookings, Idempotency-Key: k1
    API->>R: Lua VERIFY: does A still hold F10?
    API->>M: insert Booking (unique user + key)
    API->>M: insert BookedSeat (unique show + seat)
    API->>API: charge payment (simulated)
    API->>R: COMMIT: drop hold, mark sold
    API-->>A: 201 booking confirmed
```

| Layer | Mechanism | What it guarantees |
| --- | --- | --- |
| 1. **Redis hold** | One Lua script reads the show's hold hash, checks every requested seat (sold? held by someone else?) and writes all of them, or none. Redis runs scripts one at a time, so this is atomic across every API instance. | Only one user can select a seat. Multi-seat selections are all-or-nothing |
| 2. **MongoDB unique index** | One `BookedSeat` document per sold seat, with a unique index on `(show, seat)`. Seats are written *before* payment and deleted again if payment fails (a compensating action). | Even if Redis were flushed mid-checkout, the database rejects a second sale of the same seat |
| 3. **Idempotency key** | The client sends `Idempotency-Key` per checkout attempt. A unique index on `(user, key)` makes a retry return the original booking (`Idempotent-Replayed: true`). Reusing a key for different seats gives 422. | Retries and double clicks never create a second booking |

If Redis restarts, its copy of sold seats is rebuilt from MongoDB on first use. A test flushes Redis and checks that a sold seat still can't be held.

## Design decisions

- **One hash per show, not one key per seat.** Holds live in `seatlock:holds:<showId>`, so the "check all seats, then take them" step touches a single key. One small Lua script handles any number of seats, and it would still work on Redis Cluster because all keys for a show can share a hash tag.
- **Expiry timestamps inside the values.** Hash fields can't have their own TTL on Redis 7, so each value is `userId|expiresAt`. Expired entries are skipped by every script (lazy expiry) and also removed by a 2 s sweeper (active expiry), which broadcasts `seats:released` so seats free up on screen without a refresh.
- **One deadline per user per show.** Adding a seat doesn't restart the 5-minute timer, so nobody can hold seats forever by clicking.
- **Sockets only push, REST does the writes.** Every state change goes through validated, authenticated HTTP endpoints. Sockets just broadcast results, so watching a show needs no login, and the Socket.io Redis adapter delivers events across instances.
- **Who holds a seat is never sent to clients.** Viewers only see "held" or "mine".

## Performance

`npm run bench` fires thousands of concurrent hold attempts for random groups of 1–4 adjacent seats in a 200-seat hall, against a real Redis. It then checks every grant against Redis.

| Users | In flight | Throughput | p50 | p99 | Double allocations |
| --- | --- | --- | --- | --- | --- |
| 2,000 | 200 | 4,569 holds/s | 43 ms | 65 ms | **0** |
| 10,000 | 500 | 5,701 holds/s | 78 ms | 129 ms | **0** |

This was measured on a 2-vCPU machine through a single Redis connection, with the load generator in the same process. Latency is mostly queueing behind 200–500 in-flight requests.

## Running locally

Requires Node 20+, MongoDB and Redis.

```bash
npm run install:all
cp server/.env.example server/.env
npm run dev:server     # API + WebSockets on :4000, seeds 4 demo shows
npm run dev:client     # React on :5173
```

Or run two API instances sharing Redis with `docker compose up --build`, then open `:4000` and `:4001` side by side.

## Tests

```bash
npm test
```

- **`seatHolds.test.js` (Redis):** 50 concurrent users on one seat give exactly 1 winner. Holds are all-or-nothing, sold seats can't be held, there is a per-user cap, the deadline is not extended, expiry and the sweeper work, and users can only release their own seats.
- **`realtime.test.js`:** events only reach viewers of that show, and an event raised on instance A reaches a viewer connected to instance B through Redis.
- **`api.test.js` (MongoDB + Redis):**
  - The full hold → book → sold flow, with section pricing.
  - Checkout is refused without a hold.
  - Concurrent duplicate checkouts create a single booking.
  - A failed payment rolls back, and a retry succeeds.
  - **25 users race for one seat and exactly one booking exists.**
  - **With Redis bypassed entirely, the unique index still stops a double booking.**
  - The cache is rebuilt after a Redis flush, plus cancellation, validation and admin checks.

CI runs everything against MongoDB and Redis containers.

## API

| Method | Route | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/shows` · `/api/shows/:id` | – | Upcoming shows and details |
| GET | `/api/shows/:id/seats` | optional | `{ booked, held: { seat: "mine" \| "held" }, myExpiresAt }` |
| POST / DELETE | `/api/shows/:id/holds` | ✓ | Hold or release `{ seats }` (409 lists the seats that were taken) |
| POST | `/api/shows/:id/bookings` | ✓ | Checkout `{ seats }` with an `Idempotency-Key` header |
| GET | `/api/bookings` · `/api/bookings/:id` | ✓ | My bookings |
| POST | `/api/bookings/:id/cancel` | ✓ | Cancel (until 1 h before the show) |
| POST | `/api/shows` | admin | Create a show (admins come from `ADMIN_EMAILS`) |

Socket.io: emit `show:watch <showId>`, then receive `seats:held`, `seats:released` and `seats:booked`.

## Deploying (Render + MongoDB Atlas)

1. Create a free MongoDB Atlas cluster and a Redis (Render Key Value or Upstash).
2. On Render choose **New → Blueprint**, pick this repo, and paste `MONGO_URL` and `REDIS_URL`. Demo shows are seeded on first start.

## Project structure

```
server/src/
  services/seatHolds.js   Lua scripts: HOLD, RELEASE, VERIFY, COMMIT, SWEEP
  services/booking.js     Checkout (idempotency, unique-index guard, payment, rollback), cancel
  routes/shows.js         Shows, seat map, holds, checkout
  realtime/socket.js      Per-show rooms + Redis adapter
  models/                 Show, Booking, BookedSeat (unique show+seat), User
server/scripts/bench-holds.js
client/src/components/SeatMap.jsx
client/src/pages/ShowPage.jsx   Live map, countdown, idempotent checkout
```
