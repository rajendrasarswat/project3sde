import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorText, Poster, rupees, showTime } from '../components/ui.jsx';

export default function Home() {
  const [shows, setShows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/shows')
      .then((d) => setShows(d.shows))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Pick a show. Grab your seats.</h1>
      <p className="mt-2 max-w-2xl text-zinc-400">
        Seats update live for everyone. When you select a seat it is locked for you for 5 minutes, so nobody else can buy it
        while you pay.
      </p>
      <div className="mt-6">
        <ErrorText>{error}</ErrorText>
      </div>
      {shows === null && !error && <p className="mt-10 text-zinc-500">Loading shows…</p>}
      {shows?.length === 0 && <p className="mt-10 text-zinc-500">No upcoming shows right now.</p>}
      <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {shows?.map((s) => {
          const from = Math.min(...s.sections.map((x) => x.price));
          return (
            <li key={s.id}>
              <Link to={`/shows/${s.id}`} className="group block">
                <Poster show={s} className="aspect-[3/4] transition group-hover:scale-[1.02]" />
                <p className="mt-3 text-sm text-zinc-300">{showTime(s.startsAt)}</p>
                <p className="text-sm text-zinc-500">{s.venue}, {s.city}</p>
                <p className="mt-1 text-sm font-medium">from {rupees(from)}</p>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
