import { useMemo, useState } from 'react';
import { ArrowLeft, CircleCheck, MailCheck } from 'lucide-react';
import { authenticate, authLink, recoverPassword } from './auth.mjs';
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

const forms = {
  login: ['Sign in', 'Open your workspace and pick up where you left off.', 'Sign in', 'Signing in…'],
  register: ['Create your account', 'Create a personal workspace for your diagrams.', 'Create account', 'Creating account…'],
  'forgot-password': ['Forgot password?', 'Enter your account email to receive a password reset link.', 'Send reset link', 'Sending…'],
  'reset-password': ['New password', 'Choose a new password for your DiagClaw account.', 'Reset password', 'Saving…']
};

export default function Auth({ mode, destination, resetToken, onSuccess }) {
  const register = mode === 'register';
  const forgot = mode === 'forgot-password';
  const reset = mode === 'reset-password';
  const [title, intro, action, pending] = forms[mode];
  const [done, setDone] = useState(false);
  const [invalid, setInvalid] = useState(reset && !/^[A-Za-z0-9_-]{43}$/.test(resetToken || ''));
  const loginLink = authLink('login', destination);
  const forgotLink = authLink('forgot-password', destination);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const details = Object.fromEntries(new FormData(event.currentTarget));
    if (reset && details.password !== details.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (forgot || reset) {
        await recoverPassword(mode, forgot ? { email: details.email } : { token: resetToken, password: details.password });
        setDone(true);
      } else {
        onSuccess(await authenticate(mode, details));
      }
    } catch (failure) {
      if (reset && failure.status === 400) setInvalid(true);
      else setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="account-entry">
    <section className="account-panel" aria-labelledby="account-title">
      <a className="account-brand" href="/" aria-label="DiagClaw home"><img src="/logo.jpeg" alt="" /><span className="brand-wordmark">DiagClaw</span></a>
      <div className="account-inner">
        {done || invalid ? <div className="account-result" role="status">
          {done && (forgot ? <MailCheck aria-hidden="true" /> : <CircleCheck aria-hidden="true" />)}
          <h1 id="account-title">{invalid ? 'Link unavailable' : forgot ? 'Check your email' : 'Password updated'}</h1>
          <p className="account-intro">{invalid ? 'This link is invalid or has expired. Request a new link and open the latest email.'
            : forgot ? 'If this email is registered, you’ll receive a link that expires in 15 minutes. Check your spam folder too.'
            : 'Sign in again with your new password.'}</p>
          <a className="button button-primary account-submit" href={invalid ? forgotLink : loginLink}>
            {invalid ? 'Request a new link' : 'Back to sign in'}
          </a>
          {forgot && <p className="account-switch"><a href={forgotLink}>Try another email</a></p>}
        </div> : <>
        <h1 id="account-title">{title}</h1>
        <p className="account-intro">{intro}</p>
        <form className="account-form" onSubmit={submit} aria-busy={busy} aria-describedby={error ? 'account-error' : undefined}>
          {register && <label htmlFor="account-name">Name
            <input id="account-name" name="name" type="text" autoComplete="name" maxLength={80} required />
          </label>}
          {!reset && <label htmlFor="account-email">Email
            <input id="account-email" name="email" type="email" autoComplete="username" maxLength={254} required />
          </label>}
          {!forgot && <div className="account-field">
            <div className="account-password-label">
              <label htmlFor="account-password">{reset ? 'New password' : 'Password'}</label>
              {mode === 'login' && <a href={forgotLink}>Forgot password?</a>}
            </div>
            <div className="account-password">
              <input id="account-password" name="password" type={visible ? 'text' : 'password'}
                autoComplete={register || reset ? 'new-password' : 'current-password'} required />
              <button type="button" className="icon-button" aria-label={visible ? 'Hide password' : 'Show password'}
                title={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(!visible)}>
                <Icon name={visible ? 'eye-off' : 'eye'} size={17} />
              </button>
            </div>
          </div>}
          {reset && <label htmlFor="account-confirm">Confirm new password
            <input id="account-confirm" name="confirm" type={visible ? 'text' : 'password'} autoComplete="new-password" required />
          </label>}
          {error && <p className="account-error" id="account-error" role="alert">{error}</p>}
          <button className="button button-primary account-submit" type="submit" disabled={busy}>
            {busy ? pending : action}
          </button>
        </form>
        <p className="account-switch">
          {forgot || reset ? <a href={loginLink}><ArrowLeft size={15} /> Back to sign in</a> : <>
            {register ? 'Already have an account?' : 'New to DiagClaw?'}{' '}
            <a href={authLink(register ? 'login' : 'register', destination)}>{register ? 'Sign in' : 'Create an account'}</a>
          </>}
        </p>
        </>}
      </div>
    </section>
    <aside className="account-illustration" aria-hidden="true"><AuthPreview /></aside>
  </main>;
}
