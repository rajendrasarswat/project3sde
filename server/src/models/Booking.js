import mongoose from 'mongoose';

const bookingSchema = new mongoose.Schema(
  {
    show: { type: mongoose.Schema.Types.ObjectId, ref: 'Show', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    seats: [{ type: String, required: true }],
    amount: { type: Number, required: true },
    status: { type: String, enum: ['pending', 'confirmed', 'failed', 'cancelled'], default: 'pending' },
    // Client-generated key: retrying the same checkout (double click, network retry) returns the
    // same booking instead of charging twice.
    idempotencyKey: { type: String, required: true },
    paymentRef: { type: String },
    failureReason: { type: String },
  },
  { timestamps: true },
);

bookingSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
bookingSchema.index({ user: 1, createdAt: -1 });

/**
 * One document per sold seat. The unique (show, seat) index is the final guarantee against
 * double booking: even if Redis lost every hold, MongoDB refuses a second row for the same seat.
 */
const bookedSeatSchema = new mongoose.Schema(
  {
    show: { type: mongoose.Schema.Types.ObjectId, ref: 'Show', required: true },
    seat: { type: String, required: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
  },
  { versionKey: false },
);
bookedSeatSchema.index({ show: 1, seat: 1 }, { unique: true });
bookedSeatSchema.index({ booking: 1 });

export const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
export const BookedSeat = mongoose.models.BookedSeat || mongoose.model('BookedSeat', bookedSeatSchema);
