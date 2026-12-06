import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { Button, ErrorText, Input } from '../components/ui.jsx';

export default function AuthPage() {
  const { user, login, register } = useAuth();
  const [params] = useSearchParams();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={params.get('next') || '/'} replace />;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await register(form.name, form.email, form.password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-6 text-center text-2xl font-bold">{mode === 'login' ? 'Log in to book' : 'Create an account'}</h1>
      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        {mode === 'register' && <Input label="Name" value={form.name} onChange={set('name')} required minLength={2} />}
        <Input label="Email" type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
        <Input
          label="Password"
          type="password"
          value={form.password}
          onChange={set('password')}
          required
          minLength={mode === 'register' ? 8 : 1}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
        />
        <ErrorText>{error}</ErrorText>
        <Button className="w-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</Button>
        <p className="text-center text-sm text-zinc-500">
          {mode === 'login' ? 'New here?' : 'Have an account?'}{' '}
          <button type="button" className="font-medium text-rose-400 hover:underline" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'Sign up' : 'Log in'}
          </button>
        </p>
      </form>
    </div>
  );
}
