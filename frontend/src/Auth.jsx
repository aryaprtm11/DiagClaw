import { useMemo, useState } from 'react';
import { authenticate, authLink } from './auth.mjs';
import { artwork, bounds } from './graphics.mjs';
import { sample } from './core.mjs';
import { Icon } from './Icon.jsx';
import './auth.css';

function AuthPreview() {
  const diagram = useMemo(sample, []);
  const { x, y, width, height } = bounds(diagram);
  return <svg viewBox={`${x} ${y} ${width} ${height}`} aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: artwork(diagram, { labels: false }) }} />;
}

export default function Auth({ mode, destination, onSuccess }) {
  const register = mode === 'register';
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const details = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      onSuccess(await authenticate(mode, details));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <main className="account-entry">
    <section className="account-panel" aria-labelledby="account-title">
      <a className="account-brand" href="/" aria-label="DiagClaw home"><img src="/logo.jpeg" alt="" /><span className="brand-wordmark">DiagClaw</span></a>
      <div className="account-inner">
        <h1 id="account-title">{register ? 'Create your account' : 'Sign in'}</h1>
        <p className="account-intro">{register ? 'Create a personal workspace for your diagrams.' : 'Open your workspace and pick up where you left off.'}</p>
        <form className="account-form" onSubmit={submit} aria-busy={busy} aria-describedby={error ? 'account-error' : undefined}>
          {register && <label htmlFor="account-name">Name
            <input id="account-name" name="name" type="text" autoComplete="name" maxLength={80} required />
          </label>}
          <label htmlFor="account-email">Email
            <input id="account-email" name="email" type="email" autoComplete="username" maxLength={254} required />
          </label>
          <div className="account-field">
            <label htmlFor="account-password">Password</label>
            <div className="account-password">
              <input id="account-password" name="password" type={visible ? 'text' : 'password'}
                autoComplete={register ? 'new-password' : 'current-password'} required />
              <button type="button" className="icon-button" aria-label={visible ? 'Hide password' : 'Show password'}
                title={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(!visible)}>
                <Icon name={visible ? 'eye-off' : 'eye'} size={17} />
              </button>
            </div>
          </div>
          {error && <p className="account-error" id="account-error" role="alert">{error}</p>}
          <button className="button button-primary account-submit" type="submit" disabled={busy}>
            {busy ? (register ? 'Creating account…' : 'Signing in…') : register ? 'Create account' : 'Sign in'}
          </button>
        </form>
        <p className="account-switch">
          {register ? 'Already have an account?' : 'New to DiagClaw?'}{' '}
          <a href={authLink(register ? 'login' : 'register', destination)}>{register ? 'Sign in' : 'Create an account'}</a>
        </p>
      </div>
    </section>
    <aside className="account-illustration" aria-hidden="true"><AuthPreview /></aside>
  </main>;
}
