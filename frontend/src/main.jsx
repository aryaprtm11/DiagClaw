import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { authLink, getSession, safeDestination, sessionChanged, signOut } from './auth.mjs';
import { openAccountWorkspace } from './storage.mjs';
import './style.css';

import './workspace.css';
try { document.documentElement.dataset.theme = localStorage.getItem('diagclaw-theme') === 'dark' ? 'dark' : 'light'; } catch { /* Default theme. */ }
const guest = new URLSearchParams(location.search).get('guest');
const Guest = lazy(() => import('./Guest.jsx'));
const Home = lazy(() => import('./Home.jsx'));
const Editor = lazy(() => import('./BoardEditor.jsx'));
const Auth = lazy(() => import('./Auth.jsx'));
const mode = /^\/(login|register|forgot-password|reset-password)\/?$/.exec(location.pathname)?.[1];
const recovery = mode === 'forgot-password' || mode === 'reset-password';
const resetToken = mode === 'reset-password' && new URLSearchParams(location.hash.slice(1)).get('token');
if (resetToken) history.replaceState(null, '', location.pathname + location.search);
const isEditor = /^\/editor\/?$/.test(location.pathname);
const destination = safeDestination(mode ? new URL(location.href).searchParams.get('next') : location.href);

function Loading() {
  return <main className="app-status" role="status">Opening DiagClaw…</main>;
}

function App() {
  const [access, setAccess] = useState({ ready: false });
  const [retry, setRetry] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    getSession().then(async (session) => {
      if (session && !mode) {
        try { await openAccountWorkspace(session.user.id); } catch { /* The workspace reports unavailable browser storage. */ }
      }
      if (active) setAccess({ ready: true, session });
    }).catch((error) => {
      if (active) setAccess({ ready: true, error: error.message });
    });
    return () => { active = false; };
  }, [retry]);

  const account = access.session?.user;
  useEffect(() => {
    if (!access.ready || access.error) return;
    if (mode && account && !recovery) location.replace(destination);
    else if (!mode && !account) location.replace(authLink('login', destination));
    else document.title = (mode === 'register' ? 'Create account' : mode === 'login' ? 'Sign in'
      : recovery ? 'Reset password' : isEditor ? 'Board' : 'Workspace') + ' — DiagClaw';
  }, [access, account]);

  useEffect(() => {
    if (!account) return;
    const synchronize = (event) => {
      if (sessionChanged(event, account.id)) setAccess({ ready: true, session: null });
    };
    window.addEventListener('storage', synchronize);
    return () => window.removeEventListener('storage', synchronize);
  }, [account]);

  async function logout() {
    if (leaving) return;
    setMessage('');
    setLeaving(true);
    try {
      await signOut();
      setAccess({ ready: true, session: null });
    } catch (error) {
      setMessage(error.message);
      setLeaving(false);
    }
  }

  if (access.error) return <main className="app-status" role="alert">
    <p>{access.error}</p>
    <button className="button button-secondary" onClick={() => { setAccess({ ready: false }); setRetry(retry + 1); }}>Try again</button>
  </main>;
  const redirecting = mode ? Boolean(account) && !recovery : !account;
  if (!access.ready || redirecting) return <Loading />;
  const Page = isEditor ? Editor : Home;
  return <Suspense fallback={<Loading />}>
    {mode ? <Auth mode={mode} resetToken={resetToken} destination={destination} onSuccess={(session) => setAccess({ ready: true, session })} />
      : <Page account={account} onSignOut={logout} signingOut={leaving} />}
    {message && <div className="toast" role="alert">{message}</div>}
  </Suspense>;
}

createRoot(document.getElementById('root')).render(isEditor && guest ? <Suspense fallback={<Loading />}><Guest id={guest} /></Suspense> : <App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
