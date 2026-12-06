import { randomBytes } from 'node:crypto';
import { Booking, BookedSeat } from '../models/Booking.js';

export class BookingError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/**
 * Stand-in payment gateway. A real one (Razorpay/Stripe) would be called the same way: after the
 * seats are reserved in the database, before the booking is confirmed.
 */
export const fakePayments = {
  async charge({ amount, simulateFailure = false }) {
    await new Promise((r) => setTimeout(r, 300));
    if (simulateFailure) return { ok: false, reason: 'Payment declined by bank (simulated)' };
    return { ok: true, ref: `pay_${randomBytes(8).toString('hex')}`, amount };
  },
};

const isDuplicateKey = (err) => err?.code === 11000 || err?.writeErrors?.some?.((w) => w.code === 11000);

export function validateSeats(show, seats, maxSeats) {
  const unique = [...new Set(seats)];
  if (unique.length !== seats.length) throw new BookingError(400, 'Duplicate seats in request');
  if (!unique.length || unique.length > maxSeats) throw new BookingError(400, `Choose between 1 and ${maxSeats} seats`);
  const valid = new Set(show.allSeats());
  const invalid = unique.filter((s) => !valid.has(s));
  if (invalid.length) throw new BookingError(400, `Unknown seats: ${invalid.join(', ')}`);
  if (show.startsAt <= new Date()) throw new BookingError(400, 'This show has already started');
  return unique;
}

/**
 * Checkout. Three layers stop double booking:
 *   1. Redis hold     — only the user holding the seats may check out (fast, live UI)
 *   2. MongoDB index  — unique (show, seat): a second row for a sold seat is impossible
 *   3. Idempotency    — unique (user, key): retries return the first result instead of re-charging
 *
 * Seats are written *before* payment, so a seat can't be sold to someone else while this user is
 * paying; if the payment fails they are deleted again (compensating action).
 */
export async function bookSeats({ show, userId, seats, idempotencyKey, simulateFailure, holds, payments, maxSeats }) {
  if (!idempotencyKey || idempotencyKey.length > 100) throw new BookingError(400, 'Idempotency-Key header is required');
  const requested = validateSeats(show, seats, maxSeats);
  const showId = show._id.toString();

  const previous = await Booking.findOne({ user: userId, idempotencyKey });
  if (previous) return replay(previous, requested);

  const notHeld = await holds.verify(showId, userId, requested);
  if (notHeld.length) {
    throw new BookingError(409, 'Your hold on these seats expired or belongs to someone else', { seats: notHeld });
  }

  const amount = requested.reduce((sum, s) => sum + show.priceOf(s), 0);
  let booking;
  try {
    booking = await Booking.create({ show: show._id, user: userId, seats: requested, amount, idempotencyKey });
  } catch (err) {
    // Two requests with the same key raced; the other one won. Return its result.
    if (isDuplicateKey(err)) return replay(await Booking.findOne({ user: userId, idempotencyKey }), requested);
    throw err;
  }

  try {
    await BookedSeat.insertMany(
      requested.map((seat) => ({ show: show._id, seat, booking: booking._id })),
      { ordered: true },
    );
  } catch (err) {
    await BookedSeat.deleteMany({ booking: booking._id });
    booking.status = 'failed';
    booking.failureReason = isDuplicateKey(err) ? 'seat_taken' : 'error';
    await booking.save();
    if (isDuplicateKey(err)) throw new BookingError(409, 'One of these seats was just sold', { seats: requested });
    throw err;
  }

  const payment = await payments.charge({ amount, bookingId: booking._id.toString(), simulateFailure });
  if (!payment.ok) {
    await BookedSeat.deleteMany({ booking: booking._id });
    booking.status = 'failed';
    booking.failureReason = payment.reason;
    await booking.save();
    // Seats stay held by this user, so they can retry until the hold runs out.
    throw new BookingError(402, payment.reason, { bookingId: booking._id.toString() });
  }

  booking.status = 'confirmed';
  booking.paymentRef = payment.ref;
  await booking.save();
  await holds.commit(showId, requested);
  return { booking, replayed: false };
}

function replay(booking, requested) {
  const same = booking.seats.length === requested.length && booking.seats.every((s) => requested.includes(s));
  if (!same) throw new BookingError(422, 'This Idempotency-Key was already used for different seats');
  if (booking.status === 'pending') throw new BookingError(409, 'This checkout is still in progress');
  return { booking, replayed: true };
}

export async function cancelBooking({ booking, show, holds }) {
  if (booking.status !== 'confirmed') throw new BookingError(400, `Booking is ${booking.status}`);
  if (show.startsAt.getTime() - Date.now() < 60 * 60 * 1000) {
    throw new BookingError(400, 'Bookings can be cancelled until 1 hour before the show');
  }
  await BookedSeat.deleteMany({ booking: booking._id });
  booking.status = 'cancelled';
  await booking.save();
  await holds.unbook(show._id.toString(), booking.seats);
  return booking;
}

export async function bookedSeatsFor(showId) {
  const rows = await BookedSeat.find({ show: showId }, { seat: 1, _id: 0 }).lean();
  return rows.map((r) => r.seat);
}

export function bookingToPublic(booking, show) {
  const s = show ?? (booking.show?.title ? booking.show : null);
  return {
    id: booking._id.toString(),
    status: booking.status,
    seats: booking.seats,
    amount: booking.amount,
    paymentRef: booking.paymentRef ?? null,
    failureReason: booking.failureReason ?? null,
    createdAt: booking.createdAt,
    show: s ? { id: s._id.toString(), title: s.title, venue: s.venue, city: s.city, startsAt: s.startsAt, accent: s.accent } : { id: booking.show.toString() },
  };
}
