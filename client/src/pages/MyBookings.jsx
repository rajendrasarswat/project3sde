import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { Button, ErrorText, rupees, showTime } from '../components/ui.jsx';

export default function MyBookings() {
  const [bookings, setBookings] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/bookings')
      .then((d) => setBookings(d.bookings))
      .catch((e) => setError(e.message));
  }, []);

  async function cancel(b) {
    if (!window.confirm(`Cancel ${b.seats.join(', ')} for ${b.show.title}? The seats go back on sale.`)) return;
    setError('');
    try {
      const { booking } = await api(`/bookings/${b.id}/cancel`, { method: 'POST' });
      setBookings((list) => list.map((x) => (x.id === b.id ? booking : x)));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-6 text-2xl font-bold">My bookings</h1>
      <ErrorText>{error}</ErrorText>
      {bookings?.length === 0 && (
        <p className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-zinc-500">
          No bookings yet. <Link to="/" className="text-rose-400 underline">Find a show</Link>
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {bookings?.map((b) => {
          const upcoming = new Date(b.show.startsAt) > new Date();
          return (
            <li key={b.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
              <span className="h-12 w-1.5 rounded-full" style={{ background: b.show.accent }} />
              <Link to={`/bookings/${b.id}`} className="min-w-0 flex-1">
                <p className="truncate font-semibold">{b.show.title}</p>
                <p className="text-sm text-zinc-400">{showTime(b.show.startsAt)} · {b.show.venue}</p>
                <p className="text-sm text-zinc-500">Seats {b.seats.join(', ')} · {rupees(b.amount)}</p>
              </Link>
              {b.status === 'cancelled' ? (
                <span className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-400">Cancelled</span>
              ) : upcoming ? (
                <Button variant="secondary" onClick={() => cancel(b)}>Cancel</Button>
              ) : (
                <span className="text-xs text-zinc-500">Past</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
