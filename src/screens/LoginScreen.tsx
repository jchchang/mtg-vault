import { type FormEvent, useState } from 'react';
import { back, navigate } from '../lib/router';
import { resetPassword, signIn, signUp, useStore } from '../lib/store';

function friendly(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const map: Record<string, string> = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/invalid-login-credentials': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'No account with that email — create one instead.',
    'auth/email-already-in-use': 'That email already has an account — sign in instead.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/invalid-email': 'That doesn’t look like a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/missing-password': 'Enter your password.',
  };
  return map[code] ?? (e instanceof Error ? e.message.replace(/^Firebase: /, '') : String(e));
}

export default function LoginScreen() {
  const user = useStore((s) => s.user);
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) {
    return (
      <div className="login-wrap">
        <img className="logo" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" />
        <h2 className="center" style={{ margin: '0 0 6px' }}>You’re signed in</h2>
        <p className="center muted">{user.email}</p>
        <button className="btn primary block" onClick={() => navigate('collection', { replace: true })}>Go to my collection</button>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'in') await signIn(email, password);
      else await signUp(email, password, name);
      navigate('collection', { replace: true });
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    setError(null);
    if (!email.trim()) {
      setError('Enter your email above first.');
      return;
    }
    try {
      await resetPassword(email);
      setInfo('Password reset email sent — check your inbox (and spam folder).');
    } catch (err) {
      setError(friendly(err));
    }
  };

  return (
    <div className="login-wrap">
      <img className="logo" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="MTG Vault" />
      <h1 className="center" style={{ margin: '0 0 4px', fontSize: 26 }}>MTG Vault</h1>
      <p className="center muted" style={{ marginTop: 0 }}>Decks &amp; collection, synced to every device.</p>
      <div className="pills" style={{ margin: '14px 0' }}>
        <button className={`pill ${mode === 'in' ? 'active' : ''}`} onClick={() => setMode('in')} type="button">Sign in</button>
        <button className={`pill ${mode === 'up' ? 'active' : ''}`} onClick={() => setMode('up')} type="button">Create account</button>
      </div>
      <form className="stack" onSubmit={submit}>
        {mode === 'up' ? (
          <label className="field">
            <span>Name (optional)</span>
            <input className="input" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        ) : null}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error ? <div className="err" role="alert">{error}</div> : null}
        {info ? <div className="ok-text" role="status">{info}</div> : null}
        <button className="btn primary block" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
        {mode === 'in' ? (
          <button type="button" className="btn ghost" onClick={forgot}>Forgot password?</button>
        ) : (
          <p className="tiny dim center" style={{ margin: 0 }}>Your password is handled by Google Firebase Authentication; your lists are private to your account.</p>
        )}
      </form>
      <button className="btn ghost" style={{ marginTop: 10 }} onClick={() => back('search')}>Continue without signing in</button>
    </div>
  );
}
