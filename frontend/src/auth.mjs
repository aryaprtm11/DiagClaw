const cachedSessionKey = 'diagram-ic-offline-session';
const pendingLogoutKey = 'diagram-ic-pending-logout';

export class AuthError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(route, details, signal) {
  const response = await fetch('/api/auth/' + route, {
    method: details === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    ...(details !== undefined && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(details)
    })
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new AuthError(body?.error || 'The authentication service is unavailable.', response.status);
  return body;
}

function offlineError(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError';
}

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function remove(key) {
  try { localStorage.removeItem(key); } catch { /* Browser storage is optional for online sessions. */ }
}

function remember(session) {
  try { localStorage.setItem(cachedSessionKey, JSON.stringify(session)); } catch { /* Session cookie still works online. */ }
}

function offlineSession() {
  try {
    const session = JSON.parse(read(cachedSessionKey));
    if (/^[A-Z2-7]{24,128}$/.test(session?.user?.id) && Date.parse(session.expiresAt) > Date.now()) return session;
  } catch { /* A malformed or expired local entry is discarded. */ }
  remove(cachedSessionKey);
  return null;
}

async function finishLogout() {
  await request('logout', {}, AbortSignal.timeout(6000));
  remove(pendingLogoutKey);
}

export async function getSession() {
  if (read(pendingLogoutKey)) {
    try { await finishLogout(); } catch (error) {
      if (offlineError(error)) return null;
      throw error;
    }
  }
  try {
    const session = await request('session', undefined, AbortSignal.timeout(6000));
    remember(session);
    return session;
  } catch (error) {
    if (offlineError(error)) return offlineSession();
    if (error.status === 401) {
      remove(cachedSessionKey);
      return null;
    }
    throw error;
  }
}

export async function authenticate(mode, details) {
  try {
    if (read(pendingLogoutKey)) await finishLogout();
    const session = await request(mode, details);
    remember(session);
    return session;
  } catch (error) {
    if (offlineError(error)) throw new AuthError('Connect to DiagClaw to sign in or create an account.');
    throw error;
  }
}

export async function recoverPassword(mode, details) {
  try {
    await request(mode, details, AbortSignal.timeout(15000));
    if (mode === 'reset-password') remove(cachedSessionKey);
  } catch (error) {
    if (offlineError(error)) throw new AuthError('Check your connection and try again.');
    throw error;
  }
}

export async function signOut() {
  try {
    await finishLogout();
  } catch (error) {
    if (!offlineError(error)) throw error;
    try { localStorage.setItem(pendingLogoutKey, '1'); }
    catch { throw new AuthError('Connect to DiagClaw to sign out.'); }
  }
  remove(cachedSessionKey);
}

export function sessionChanged(event, activeID) {
  if (event.key !== cachedSessionKey) return false;
  try { return JSON.parse(event.newValue)?.user?.id !== activeID; } catch { return true; }
}

export function safeDestination(value) {
  if (!value) return '/';
  try {
    const url = new URL(value, location.origin);
    if (url.origin === location.origin && ['/', '/editor', '/editor/'].includes(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  } catch { /* Fall back to the dashboard for invalid destinations. */ }
  return '/';
}

export function authLink(mode, destination) {
  return '/' + mode + (destination === '/' ? '' : '?next=' + encodeURIComponent(destination));
}
