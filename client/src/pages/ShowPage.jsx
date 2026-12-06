import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import SeatMap, { Legend } from '../components/SeatMap.jsx';
import { Button, ErrorText, Poster, rupees, showTime } from '../components/ui.jsx';

function useCountdown(deadline) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadline) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  if (!deadline) return null;
  const left = Math.max(0, Math.round((deadline - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export default function ShowPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [show, setShow] = useState(null);
  const [booked, setBooked] = useState(new Set());
  const [held, setHeld] = useState({}); // seat -> 'mine' | 'held'
  const [pending, setPending] = useState(new Set());
  const [deadline, setDeadline] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [paying, setPaying] = useState(false);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const attemptKey = useRef(null);
  const countdown = useCountdown(deadline);

  const mySeats = useMemo(
    () => Object.entries(held).filter(([, v]) => v === 'mine').map(([s]) => s).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    [held],
  );
  const priceOf = useCallback(
    (seat) => show?.sections.find((s) => s.rows.includes(seat.match(/^[A-Z]+/)[0]))?.price ?? 0,
    [show],
  );
  const total = mySeats.reduce((n, s) => n + priceOf(s), 0);

  const loadSeats = useCallback(async () => {
    const map = await api(`/shows/${id}/seats`);
    setBooked(new Set(map.booked));
    setHeld(map.held);
    setDeadline(map.myExpiresAt);
  }, [id]);

  useEffect(() => {
    api(`/shows/${id}`)
      .then((d) => setShow(d.show))
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    loadSeats().catch((e) => setError(e.message));
  }, [loadSeats, user]);

  // Live updates from everyone else viewing this show.
  useEffect(() => {
    const socket = io({ transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('show:watch', id);
      loadSeats().catch(() => {}); // resync after a reconnect
    });
    socket.on('seats:held', ({ seats }) =>
      setHeld((h) => {
        const next = { ...h };
        for (const s of seats) if (next[s] !== 'mine') next[s] = 'held';
        return next;
      }),
    );
    socket.on('seats:released', ({ seats, reason }) =>
      setHeld((h) => {
        const next = { ...h };
        let lostMine = false;
        for (const s of seats) {
          if (next[s] === 'mine') lostMine = true;
          delete next[s];
        }
        if (lostMine && reason === 'expired') setNotice('Your hold expired, so those seats were released.');
        return next;
      }),
    );
    socket.on('seats:booked', ({ seats }) => {
      setBooked((b) => new Set([...b, ...seats]));
      setHeld((h) => {
        const next = { ...h };
        for (const s of seats) delete next[s];
        return next;
      });
    });
    return () => {
      socket.emit('show:unwatch', id);
      socket.disconnect();
    };
  }, [id, loadSeats]);

  useEffect(() => {
    if (!mySeats.length) setDeadline(null);
  }, [mySeats.length]);

  async function onSeatClick(seat, state) {
    setError('');
    setNotice('');
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/shows/${id}`)}`);
      return;
    }
    setPending((p) => new Set(p).add(seat));
    try {
      if (state === 'mine') {
        await api(`/shows/${id}/holds`, { method: 'DELETE', body: { seats: [seat] } });
        setHeld((h) => {
          const next = { ...h };
          delete next[seat];
          return next;
        });
      } else {
        const res = await api(`/shows/${id}/holds`, { method: 'POST', body: { seats: [seat] } });
        setHeld((h) => ({ ...h, [seat]: 'mine' }));
        setDeadline(res.expiresAt);
      }
      attemptKey.current = null; // selection changed -> next checkout is a new attempt
    } catch (err) {
      if (err.status === 409) {
        setHeld((h) => ({ ...h, ...Object.fromEntries(err.seats.map((s) => [s, 'held'])) }));
        setError(`Seat ${seat} was just taken by someone else.`);
      } else {
        setError(err.message);
      }
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(seat);
        return next;
      });
    }
  }

  async function pay() {
    setError('');
    setPaying(true);
    // Same key if this exact attempt is retried (double click, flaky network): the server
    // returns the first result instead of booking twice.
    attemptKey.current ??= crypto.randomUUID();
    try {
      const { booking } = await api(`/shows/${id}/bookings`, {
        method: 'POST',
        body: { seats: mySeats, simulatePaymentFailure: simulateFailure },
        headers: { 'Idempotency-Key': attemptKey.current },
      });
      navigate(`/bookings/${booking.id}`);
    } catch (err) {
      if (err.status !== undefined) attemptKey.current = null; // server answered: a retry is a new attempt
      setError(err.message);
      if (err.status === 409) loadSeats().catch(() => {});
    } finally {
      setPaying(false);
    }
  }

  if (error && !show) return <div className="mx-auto max-w-6xl p-6"><ErrorText>{error}</ErrorText></div>;
  if (!show) return <p className="p-10 text-center text-zinc-500">Loading…</p>;

  const sold = booked.size;
  return (
    <div className="mx-auto max-w-6xl px-4 pb-40 pt-8">
      <div className="flex flex-col gap-6 md:flex-row">
        <Poster show={show} className="aspect-[3/4] w-40 shrink-0" />
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">{show.title}</h1>
          <p className="mt-1 text-zinc-300">{showTime(show.startsAt)} · {Math.floor(show.durationMin / 60)}h {show.durationMin % 60}m</p>
          <p className="text-zinc-500">{show.venue}, {show.city}</p>
          {show.description && <p className="mt-3 max-w-xl text-sm text-zinc-400">{show.description}</p>}
          <p className="mt-3 text-sm text-zinc-500">{show.totalSeats - sold} of {show.totalSeats} seats available</p>
        </div>
      </div>

      <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Legend />
          <span className="text-xs text-zinc-500">Live · updates as others select seats</span>
        </div>
        <SeatMap show={show} booked={booked} held={held} pending={pending} onSeatClick={onSeatClick} />
      </div>

      {(error || notice) && (
        <div className="mt-4 space-y-2">
          <ErrorText>{error}</ErrorText>
          {notice && <p className="rounded-lg bg-amber-950/60 px-3 py-2 text-sm text-amber-200">{notice}</p>}
        </div>
      )}

      {mySeats.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {mySeats.length} seat{mySeats.length > 1 ? 's' : ''}: {mySeats.join(', ')}
              </p>
              <p className="text-sm text-zinc-400">
                Held for you for <span className="font-mono text-rose-300">{countdown}</span>
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <input type="checkbox" checked={simulateFailure} onChange={(e) => setSimulateFailure(e.target.checked)} />
              Simulate payment failure
            </label>
            <Button onClick={pay} disabled={paying} className="px-6 py-3 text-base">
              {paying ? 'Processing…' : `Pay ${rupees(total)}`}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
