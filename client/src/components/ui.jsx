import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';

export const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

export function showTime(date) {
  return new Date(date).toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export function Button({ variant = 'primary', className = '', ...props }) {
  const styles = {
    primary: 'bg-rose-600 text-white hover:bg-rose-500',
    secondary: 'border border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800',
    ghost: 'text-zinc-300 hover:bg-zinc-800',
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ label, className = '', ...props }) {
  return (
    <label className="block text-sm">
      {label && <span className="mb-1 block text-zinc-400">{label}</span>}
      <input
        className={`w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none focus:border-rose-500 ${className}`}
        {...props}
      />
    </label>
  );
}

export function ErrorText({ children }) {
  if (!children) return null;
  return <p className="rounded-lg bg-rose-950/70 px-3 py-2 text-sm text-rose-200">{children}</p>;
}

export function Poster({ show, className = '' }) {
  return (
    <div
      className={`relative overflow-hidden rounded-xl ${className}`}
      style={{ background: `linear-gradient(140deg, ${show.accent}, #18181b 85%)` }}
    >
      <span className="absolute left-3 top-3 rounded bg-black/40 px-2 py-0.5 text-xs font-medium">{show.genre}</span>
      <p className="absolute bottom-3 left-3 right-3 text-lg font-bold leading-tight drop-shadow">{show.title}</p>
    </div>
  );
}

export function Header() {
  const { user, logout } = useAuth();
  return (
    <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> SeatLock
        </Link>
        <nav className="flex items-center gap-2 text-sm">
          {user ? (
            <>
              <Link to="/bookings" className="rounded-lg px-3 py-2 text-zinc-300 hover:bg-zinc-800">My bookings</Link>
              <Button variant="ghost" onClick={logout}>Log out</Button>
            </>
          ) : (
            <Link to="/login" className="rounded-lg bg-zinc-100 px-4 py-2 font-semibold text-zinc-900 hover:bg-white">Log in</Link>
          )}
        </nav>
      </div>
    </header>
  );
}
