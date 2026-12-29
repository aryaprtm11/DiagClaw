import { makeId, normalize } from './core.mjs';
import { applyBoardChanges } from './board-changes.mjs';

const route = '/api/collab/rooms';
const roomPath = (id) => route + '/' + encodeURIComponent(id);
const inviteKey = (id) => 'diagram-ic-invite-' + id;

async function request(path, body, signal) {
  const response = await fetch(path, {
    signal, cache: 'no-store',
    ...(body !== undefined && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  if (response.status === 204) return;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error || 'Could not reach the shared board.'), { status: response.status });
  }
  return result;
}

export const roomTool = (id, tool, body, signal) => request(roomPath(id) + '/' + tool, body, signal);
export const monitorDevices = (instances, signal) => request('/api/monitor', { instances }, signal);
export const listSharedBoards = () => request(route);
export const sharedEditor = (id) => '/editor?room=' + encodeURIComponent(id);
export const changeAccess = (id, userId, role) => request(roomPath(id) + '/access', { userId, role });

function storeInvite({ id, invite }) {
  const url = new URL(sharedEditor(id), location.origin);
  url.hash = 'invite=' + encodeURIComponent(invite);
  try { sessionStorage.setItem(inviteKey(id), url.href); } catch { /* The owner can generate a new invitation. */ }
  return url.href;
}

export async function createSharedBoard(diagram) {
  const room = await request(route, { diagram: normalize(diagram) });
  storeInvite(room);
  return room.id;
}

export async function refreshInvite(id) {
  return storeInvite(await request(roomPath(id) + '/invite', {}));
}

export function ownInvite(id) {
  try { return sessionStorage.getItem(inviteKey(id)) || ''; } catch { return ''; }
}

export async function openSharedBoard(id, invite, signal) {
  return invite ? request(roomPath(id) + '/join', { invite }, signal) : request(roomPath(id), undefined, signal);
}

export function connectSharedBoard(id, { onDiagram, onPeers, onLaser, onStatus, onError, onAccess, onComment, onWorkshop }) {
  const path = roomPath(id);
  const clientId = makeId();
  const peers = new Map();
  const pending = [];
  const laserSamples = [];
  const lifecycle = new AbortController();
  let source;
  let confirmed;
  let revision = -1;
  let sequence = 0;
  let ack = 0;
  let ready = false;
  let canEdit = false;
  let paused = false;
  let sending = false;
  let sent = 0;
  let failureTimer;
  let cursorTimer;
  let desiredCursor;
  let sendingCursor = false;
  let retryTimer;

  function report() { onStatus({ ready, pending: pending.length }); }
  function reportPeers() {
    const self = peers.get(clientId);
    onPeers([...peers.values()].filter((peer) => peer.userId !== self?.userId), self);
  }

  function syncAccess() {
    const role = peers.get(clientId)?.role;
    canEdit = role === 'owner' || role === 'edit';
    if (!canEdit) {
      pending.length = 0;
      sequence = ack;
      sent = 0;
      clearTimeout(failureTimer);
    }
    onAccess(canEdit);
  }

  function render() {
    if (!confirmed) return;
    onDiagram(pending.reduce((state, batch) => applyBoardChanges(state, batch.changes), confirmed));
  }

  function acknowledge(value) {
    ack = Math.max(ack, value);
    while (pending[0]?.sequence <= ack) pending.shift();
    clearTimeout(failureTimer);
  }

  function disconnect() {
    ready = false;
    source?.close();
    source = undefined;
    sent = 0;
    peers.clear();
    laserSamples.length = 0;
    clearTimeout(failureTimer);
    clearTimeout(retryTimer);
  }

  function retryConnection() {
    if (paused || lifecycle.signal.aborted) return;
    disconnect();
    reportPeers();
    report();
    if (navigator.onLine) retryTimer = setTimeout(listen, 1200);
  }

  async function sendChanges() {
    const batch = pending[0];
    if (!ready || !batch || sending || sent === batch.sequence || lifecycle.signal.aborted) return;
    sending = true;
    sent = batch.sequence;
    try {
      const response = await request(path + '/changes', batch, lifecycle.signal);
      if (response.revision <= revision) {
        acknowledge(response.sequence);
        render();
      } else if (ready && batch.sequence > ack) {
        failureTimer = setTimeout(retryConnection, 4000);
      }
    } catch (error) {
      if (lifecycle.signal.aborted) return;
      if (error.status === 422 || error.status === 413) {
        const index = pending.indexOf(batch);
        if (index !== -1) {
          pending.splice(index, 1);
          for (const entry of pending.slice(index)) entry.sequence--;
          sequence--;
        }
        sent = 0;
        onError(error.message);
        render();
      } else if (error.status === 403) {
        if (canEdit) retryConnection();
      } else if (error.status === 401) {
        ready = false;
        source?.close();
        onError(error.message);
      } else retryConnection();
    } finally {
      sending = false;
      report();
      void sendChanges();
    }
  }

  function listen() {
    if (source || paused || !navigator.onLine || lifecycle.signal.aborted) return;
    source = new EventSource(path + '/events?client=' + encodeURIComponent(clientId));
    source.addEventListener('snapshot', (event) => {
      const snapshot = JSON.parse(event.data);
      confirmed = normalize(snapshot.board);
      revision = snapshot.revision;
      acknowledge(snapshot.ack);
      sent = 0;
      ready = true;
      peers.clear();
      for (const peer of snapshot.peers) peers.set(peer.clientId, peer);
      syncAccess();
      reportPeers();
      render();
      report();
      onWorkshop?.();
      if (desiredCursor) sendCursor();
      void sendChanges();
    });
    source.addEventListener('access', (event) => {
      const { userId, role } = JSON.parse(event.data);
      for (const peer of peers.values()) {
        if (peer.userId === userId) peer.role = role;
      }
      if (peers.get(clientId)?.userId === userId) {
        syncAccess();
        render();
        report();
      }
      reportPeers();
    });
    source.addEventListener('edit', (event) => {
      const edit = JSON.parse(event.data);
      if (edit.revision <= revision) return;
      if (edit.revision !== revision + 1 || !confirmed) { retryConnection(); return; }
      confirmed = applyBoardChanges(confirmed, edit.changes);
      revision = edit.revision;
      if (edit.clientId === clientId) acknowledge(edit.sequence);
      render();
      report();
      void sendChanges();
    });
    source.addEventListener('comment', event => onComment?.(JSON.parse(event.data)));
    source.addEventListener('workshop', () => onWorkshop?.());
    source.addEventListener('peer', (event) => {
      const { laser, ...peer } = JSON.parse(event.data);
      if (peer.clientId !== clientId) {
        if (laser?.length) onLaser?.(peer.clientId, laser);
        peers.set(peer.clientId, peer);
        reportPeers();
      }
    });
    source.addEventListener('gone', (event) => {
      peers.delete(JSON.parse(event.data).clientId);
      reportPeers();
    });
    source.onerror = retryConnection;
  }

  function sendCursor() {
    if (cursorTimer || sendingCursor || !ready || !desiredCursor || lifecycle.signal.aborted) return;
    cursorTimer = setTimeout(async () => {
      cursorTimer = null;
      if (!ready || !desiredCursor) return;
      const position = desiredCursor;
      const cutoff = performance.now() - 500;
      const laser = laserSamples.splice(0).filter(({ time }) => time >= cutoff).map(({ time, ...point }) => point);
      sendingCursor = true;
      try {
        await request(path + '/cursor', { clientId, ...position, ...(laser.length && { laser }) }, lifecycle.signal);
      } catch { /* A new sample will be sent after reconnect. */ }
      finally {
        sendingCursor = false;
        if (desiredCursor !== position || laserSamples.length) sendCursor();
      }
    }, 44);
  }

  window.addEventListener('offline', retryConnection, { signal: lifecycle.signal });
  window.addEventListener('online', listen, { signal: lifecycle.signal });
  listen();
  return {
    enqueue(changes) {
      if (!canEdit) return;
      pending.push({ clientId, sequence: ++sequence, changes });
      report();
      void sendChanges();
    },
    cursor({ laser, ...position }) {
      desiredCursor = position;
      if (laser && ready) {
        if (laserSamples.length === 12) laserSamples.shift();
        laserSamples.push({ id: laser, x: position.x, y: position.y, time: performance.now() });
      }
      sendCursor();
    },
    pause() {
      paused = true;
      disconnect();
      desiredCursor = null;
    },
    resume() {
      if (!paused) return;
      paused = false;
      report();
      listen();
    },
    get pending() { return pending.length; },
    get current() { return confirmed && pending.reduce((state, batch) => applyBoardChanges(state, batch.changes), confirmed); },
    close() {
      lifecycle.abort();
      disconnect();
      clearTimeout(cursorTimer);
    }
  };
}
