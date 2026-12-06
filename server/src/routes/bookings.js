import { Router } from 'express';
import mongoose from 'mongoose';
import { Booking } from '../models/Booking.js';
import { HttpError, requireAuth } from '../middleware/index.js';
import { bookingToPublic, cancelBooking } from '../services/booking.js';

export function bookingsRouter({ holds, notify }) {
  const router = Router();
  router.use(requireAuth);

  async function loadMine(req) {
    if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Booking not found');
    const booking = await Booking.findOne({ _id: req.params.id, user: req.user.id }).populate('show');
    if (!booking) throw new HttpError(404, 'Booking not found');
    return booking;
  }

  router.get('/', async (req, res) => {
    const bookings = await Booking.find({ user: req.user.id, status: { $in: ['confirmed', 'cancelled'] } })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('show');
    res.json({ bookings: bookings.filter((b) => b.show).map((b) => bookingToPublic(b)) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ booking: bookingToPublic(await loadMine(req)) });
  });

  router.post('/:id/cancel', async (req, res) => {
    const booking = await loadMine(req);
    const show = booking.show;
    await cancelBooking({ booking, show, holds });
    notify(show._id.toString(), 'seats:released', { seats: booking.seats });
    res.json({ booking: bookingToPublic(booking, show) });
  });

  return router;
}
