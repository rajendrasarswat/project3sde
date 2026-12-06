import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { config } from '../config.js';
import { Show } from '../models/Show.js';
import { HttpError, optionalAuth, requireAdmin, requireAuth, validateBody } from '../middleware/index.js';
import { bookSeats, bookingToPublic, validateSeats } from '../services/booking.js';

const seatsSchema = z.object({ seats: z.array(z.string().regex(/^[A-Z]{1,2}\d{1,2}$/)).min(1).max(20) });
const bookSchema = seatsSchema.extend({ simulatePaymentFailure: z.boolean().optional() });

const showSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  venue: z.string().trim().min(1),
  city: z.string().trim().min(1),
  startsAt: z.coerce.date().refine((d) => d > new Date(), 'Must be in the future'),
  durationMin: z.number().int().min(10).max(600).optional(),
  seatsPerRow: z.number().int().min(1).max(40),
  aisles: z.array(z.number().int().min(2)).optional(),
  sections: z.array(z.object({ name: z.string().min(1), rows: z.array(z.string().regex(/^[A-Z]{1,2}$/)).min(1), price: z.number().min(0) })).min(1),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  genre: z.string().max(30).optional(),
});

/** Seat map as the client sees it: who holds a seat is private, only "mine" or "held". */
function publicSeatMap(snapshot, userId) {
  const held = {};
  let myExpiresAt = null;
  for (const [seat, h] of Object.entries(snapshot.held)) {
    const mine = userId && h.userId === userId;
    held[seat] = mine ? 'mine' : 'held';
    if (mine) myExpiresAt = myExpiresAt ? Math.min(myExpiresAt, h.expiresAt) : h.expiresAt;
  }
  return { booked: snapshot.booked, held, myExpiresAt };
}

export function showsRouter({ holds, payments, notify }) {
  const router = Router();

  async function loadShow(id) {
    if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Show not found');
    const show = await Show.findById(id);
    if (!show) throw new HttpError(404, 'Show not found');
    return show;
  }

  router.get('/', async (_req, res) => {
    const shows = await Show.find({ startsAt: { $gt: new Date() } }).sort({ startsAt: 1 }).limit(50);
    res.json({ shows: shows.map((s) => s.toPublic()) });
  });

  router.post('/', requireAuth, requireAdmin, validateBody(showSchema), async (req, res) => {
    const show = await Show.create(req.body);
    res.status(201).json({ show: show.toPublic() });
  });

  router.get('/:id', async (req, res) => {
    res.json({ show: (await loadShow(req.params.id)).toPublic() });
  });

  router.get('/:id/seats', optionalAuth, async (req, res) => {
    const show = await loadShow(req.params.id);
    res.json(publicSeatMap(await holds.snapshot(show._id.toString()), req.user?.id));
  });

  // Select seats: a temporary, exclusive hold (5 min) while the user checks out.
  router.post('/:id/holds', requireAuth, validateBody(seatsSchema), async (req, res) => {
    const show = await loadShow(req.params.id);
    const seats = validateSeats(show, req.body.seats, config.holds.maxSeatsPerUser);
    const showId = show._id.toString();
    const result = await holds.hold(showId, req.user.id, seats);
    notify(showId, 'seats:held', { seats });
    res.json(result);
  });

  router.delete('/:id/holds', requireAuth, validateBody(seatsSchema), async (req, res) => {
    const show = await loadShow(req.params.id);
    const showId = show._id.toString();
    const released = await holds.release(showId, req.user.id, req.body.seats);
    if (released.length) notify(showId, 'seats:released', { seats: released });
    res.json({ released });
  });

  // Checkout. Send a fresh Idempotency-Key per attempt; resend the same one when retrying it.
  router.post('/:id/bookings', requireAuth, validateBody(bookSchema), async (req, res) => {
    const show = await loadShow(req.params.id);
    const { booking, replayed } = await bookSeats({
      show,
      userId: req.user.id,
      seats: req.body.seats,
      idempotencyKey: req.get('Idempotency-Key'),
      simulateFailure: req.body.simulatePaymentFailure,
      holds,
      payments,
      maxSeats: config.holds.maxSeatsPerUser,
    });
    if (!replayed) notify(show._id.toString(), 'seats:booked', { seats: booking.seats });
    res.status(replayed ? 200 : 201).set('Idempotent-Replayed', String(replayed)).json({ booking: bookingToPublic(booking, show) });
  });

  return router;
}
