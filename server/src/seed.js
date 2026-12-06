import { Show } from './models/Show.js';

const at = (daysFromNow, hour, minute = 0) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  // Times are given in IST (UTC+5:30).
  d.setUTCHours(hour - 5, minute - 30, 0, 0);
  return d;
};

export const demoShows = () => [
  {
    title: 'Interstellar — 70mm Re-release',
    description: 'Christopher Nolan’s space epic, back on the big screen.',
    venue: 'PVR Ambience Mall',
    city: 'Gurugram',
    startsAt: at(1, 19, 30),
    durationMin: 169,
    seatsPerRow: 20,
    aisles: [5, 17],
    genre: 'Sci-fi',
    accent: '#1d4ed8',
    sections: [
      { name: 'Recliner', rows: ['A', 'B'], price: 650 },
      { name: 'Gold', rows: ['C', 'D', 'E', 'F', 'G'], price: 380 },
      { name: 'Silver', rows: ['H', 'I', 'J'], price: 250 },
    ],
  },
  {
    title: 'Zakir Khan — Live Stand-up',
    description: 'An evening of new material from the Sakht Launda himself.',
    venue: 'Kingdom of Dreams',
    city: 'Gurugram',
    startsAt: at(3, 20),
    durationMin: 100,
    seatsPerRow: 16,
    aisles: [9],
    genre: 'Comedy',
    accent: '#c2410c',
    sections: [
      { name: 'VIP', rows: ['A', 'B'], price: 2500 },
      { name: 'Premium', rows: ['C', 'D', 'E'], price: 1500 },
      { name: 'Standard', rows: ['F', 'G', 'H'], price: 899 },
    ],
  },
  {
    title: 'Arijit Singh — Unplugged',
    description: 'An intimate acoustic set.',
    venue: 'Jawaharlal Nehru Stadium',
    city: 'New Delhi',
    startsAt: at(6, 18, 30),
    durationMin: 150,
    seatsPerRow: 24,
    aisles: [7, 19],
    genre: 'Music',
    accent: '#be123c',
    sections: [
      { name: 'Platinum', rows: ['A', 'B', 'C'], price: 4999 },
      { name: 'Gold', rows: ['D', 'E', 'F', 'G'], price: 2499 },
      { name: 'Silver', rows: ['H', 'I', 'J', 'K'], price: 1299 },
    ],
  },
  {
    title: 'Dune: Part Two',
    description: 'Paul Atreides unites with the Fremen.',
    venue: 'INOX Nehru Place',
    city: 'New Delhi',
    startsAt: at(2, 21, 15),
    durationMin: 166,
    seatsPerRow: 18,
    aisles: [10],
    genre: 'Sci-fi',
    accent: '#a16207',
    sections: [
      { name: 'Prime', rows: ['A', 'B', 'C', 'D'], price: 420 },
      { name: 'Classic', rows: ['E', 'F', 'G', 'H', 'I'], price: 280 },
    ],
  },
];

/** Inserts the demo line-up when there are no upcoming shows (fresh deploys stay browsable). */
export async function seedIfEmpty() {
  const upcoming = await Show.countDocuments({ startsAt: { $gt: new Date() } });
  if (upcoming > 0) return 0;
  const created = await Show.insertMany(demoShows());
  console.log(`Seeded ${created.length} demo shows`);
  return created.length;
}
