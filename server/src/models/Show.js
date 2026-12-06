import mongoose from 'mongoose';

const sectionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true }, // e.g. "Premium"
    rows: [{ type: String, required: true }], // e.g. ["A", "B", "C"]
    price: { type: Number, required: true, min: 0 }, // in rupees
  },
  { _id: false },
);

const showSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1000 },
    venue: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    startsAt: { type: Date, required: true },
    durationMin: { type: Number, default: 150 },
    seatsPerRow: { type: Number, required: true, min: 1, max: 40 },
    // Seat numbers left empty for an aisle, e.g. [5, 16] -> gaps after seat 4 and seat 15.
    aisles: [{ type: Number }],
    sections: { type: [sectionSchema], validate: (v) => v.length > 0 },
    accent: { type: String, default: '#7c3aed' }, // poster colour for the UI
    genre: { type: String, default: 'Drama' },
  },
  { timestamps: true },
);

showSchema.index({ startsAt: 1 });

/** All valid seat ids for the show, e.g. A1..A20, B1..B20. */
showSchema.methods.allSeats = function allSeats() {
  return this.sections.flatMap((s) => s.rows.flatMap((r) => Array.from({ length: this.seatsPerRow }, (_, i) => `${r}${i + 1}`)));
};

showSchema.methods.priceOf = function priceOf(seat) {
  const row = seat.match(/^[A-Z]+/)?.[0];
  return this.sections.find((s) => s.rows.includes(row))?.price;
};

showSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    title: this.title,
    description: this.description,
    venue: this.venue,
    city: this.city,
    startsAt: this.startsAt,
    durationMin: this.durationMin,
    seatsPerRow: this.seatsPerRow,
    aisles: this.aisles,
    sections: this.sections.map((s) => ({ name: s.name, rows: s.rows, price: s.price })),
    accent: this.accent,
    genre: this.genre,
    totalSeats: this.sections.reduce((n, s) => n + s.rows.length, 0) * this.seatsPerRow,
  };
};

export const Show = mongoose.models.Show || mongoose.model('Show', showSchema);
