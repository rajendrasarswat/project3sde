import { rupees } from './ui.jsx';

const STYLE = {
  available: 'border-emerald-500/70 text-emerald-300 hover:bg-emerald-500 hover:text-zinc-950 cursor-pointer',
  mine: 'border-rose-500 bg-rose-500 text-white cursor-pointer',
  held: 'border-amber-500/60 bg-amber-500/20 text-amber-300/80 cursor-not-allowed',
  booked: 'border-zinc-800 bg-zinc-800 text-zinc-600 cursor-not-allowed',
  pending: 'border-rose-400 text-rose-300 animate-pulse',
};

export function seatState(seat, { booked, held, pending }) {
  if (booked.has(seat)) return 'booked';
  if (pending.has(seat)) return 'pending';
  return held[seat] ?? 'available';
}

/** Theatre layout: one block per price section, rows top to bottom, aisles as gaps. */
export default function SeatMap({ show, booked, held, pending, onSeatClick }) {
  const aisles = new Set(show.aisles);
  const stage = show.genre === 'Sci-fi' || show.genre === 'Drama' ? 'Screen this way' : 'Stage';

  return (
    <div className="overflow-x-auto pb-2">
      <div className="mx-auto w-max">
        {show.sections.map((section) => (
          <div key={section.name} className="mb-5">
            <p className="mb-2 border-b border-zinc-800 pb-1 text-xs uppercase tracking-wider text-zinc-500">
              {section.name} · {rupees(section.price)}
            </p>
            {section.rows.map((row) => (
              <div key={row} className="mb-1.5 flex items-center gap-1.5">
                <span className="w-5 text-xs text-zinc-500">{row}</span>
                {Array.from({ length: show.seatsPerRow }, (_, i) => {
                  const seat = `${row}${i + 1}`;
                  const state = seatState(seat, { booked, held, pending });
                  return (
                    <span key={seat} className={`flex ${aisles.has(i + 1) ? 'ml-4' : ''}`}>
                      <button
                        type="button"
                        aria-label={`Seat ${seat}, ${state}`}
                        data-seat={seat}
                        data-state={state}
                        disabled={state === 'booked' || state === 'held' || state === 'pending'}
                        onClick={() => onSeatClick(seat, state)}
                        className={`h-7 w-7 rounded-t-md border text-[10px] font-medium transition ${STYLE[state]}`}
                      >
                        {i + 1}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        ))}
        <div className="mx-auto mt-6 h-1.5 w-3/4 rounded-full bg-gradient-to-r from-transparent via-zinc-400 to-transparent" />
        <p className="mt-2 text-center text-xs uppercase tracking-[0.3em] text-zinc-500">{stage}</p>
      </div>
    </div>
  );
}

export function Legend() {
  const items = [
    ['available', 'Available'],
    ['mine', 'Your selection'],
    ['held', 'Being booked'],
    ['booked', 'Sold'],
  ];
  return (
    <div className="flex flex-wrap gap-4 text-xs text-zinc-400">
      {items.map(([k, label]) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className={`inline-block h-3.5 w-3.5 rounded-t-sm border ${STYLE[k]}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
