import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import { Header } from './components/ui.jsx';
import Home from './pages/Home.jsx';
import AuthPage from './pages/AuthPage.jsx';
import ShowPage from './pages/ShowPage.jsx';
import BookingPage from './pages/BookingPage.jsx';
import MyBookings from './pages/MyBookings.jsx';

function Protected({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="p-10 text-center text-zinc-500">Loading…</p>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  return children;
}

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<AuthPage />} />
          <Route path="/shows/:id" element={<ShowPage />} />
          <Route path="/bookings" element={<Protected><MyBookings /></Protected>} />
          <Route path="/bookings/:id" element={<Protected><BookingPage /></Protected>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <footer className="py-6 text-center text-xs text-zinc-600">
        SeatLock · demo project · payments are simulated, no real money is charged
      </footer>
    </div>
  );
}
