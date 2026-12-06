import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorText, rupees, showTime } from '../components/ui.jsx';

export default function BookingPage() {
  const { id } = useParams();
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/bookings/${id}`)
      .then((d) => setBooking(d.booking))
      .catch((e) => setError(e.message));
  }, [id]);

  if (error) return <div className="mx-auto max-w-md p-6"><ErrorText>{error}</ErrorText></div>;
  if (!booking) return <p className="p-10 text-center text-zinc-500">Loading…</p>;
  const { show } = booking;

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-500/15 text-2xl text-emerald-400">✓</div>
        <h1 className="mt-4 text-2xl font-bold">
          {booking.status === 'confirmed' ? 'You’re booked!' : `Booking ${booking.status}`}
        </h1>
      </div>
      <div className="mt-8 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
        <div className="p-5" style={{ background: `linear-gradient(120deg, ${show.accent}, transparent)` }}>
          <p className="text-lg font-bold">{show.title}</p>
          <p className="text-sm text-zinc-200">{showTime(show.startsAt)}</p>
          <p className="text-sm text-zinc-300">{show.venue}, {show.city}</p>
        </div>
        <dl className="grid grid-cols-2 gap-4 border-t border-dashed border-zinc-700 p-5 text-sm">
          <div>
            <dt className="text-zinc-500">Seats</dt>
            <dd className="font-semibold">{booking.seats.join(', ')}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">Amount</dt>
            <dd className="font-semibold">{rupees(booking.amount)}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-zinc-500">Booking ID</dt>
            <dd className="font-mono text-xs">{booking.id}</dd>
          </div>
          {booking.paymentRef && (
            <div className="col-span-2">
              <dt className="text-zinc-500">Payment ref (simulated)</dt>
              <dd className="font-mono text-xs">{booking.paymentRef}</dd>
            </div>
          )}
        </dl>
      </div>
      <div className="mt-6 flex justify-center gap-3 text-sm">
        <Link to="/bookings" className="rounded-lg border border-zinc-700 px-4 py-2 hover:bg-zinc-800">My bookings</Link>
        <Link to="/" className="rounded-lg bg-rose-600 px-4 py-2 font-semibold hover:bg-rose-500">Book another</Link>
      </div>
    </div>
  );
}
