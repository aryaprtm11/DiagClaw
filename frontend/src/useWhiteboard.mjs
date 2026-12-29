import { useEffect, useRef, useState } from 'react';
import { applyBoardChanges, boardChanges, boardUndo } from './board-changes.mjs';
import { connectSharedBoard } from './collaboration.mjs';
import { MAX_BYTES, normalize } from './core.mjs';
import { local } from './storage.mjs';

export function useWhiteboard(initial, room, account, notify, laser) {
  const [board, setBoard] = useState(() => initial ? normalize(initial) : null);
  const [self, setSelf] = useState();
  const [peers, setPeers] = useState([]);
  const [canEdit, setCanEdit] = useState(!room);
  const [status, setStatus] = useState(room ? 'Connecting…' : 'Saved locally');
  const [recovery, setRecovery] = useState(null);
  const current = useRef(board);
  const live = useRef(null);
  const history = useRef({ undo: [], redo: [] });
  const editable = useRef(!room);
  const saved = useRef(Promise.resolve());
  const recoveryKey = room ? 'pending-room-' + room.id : '';

  function show(next) {
    current.current = next;
    setBoard(next);
  }

  useEffect(() => {
    if (!room) {
      if (initial) local.select(initial.id).catch(() => {});
      return;
    }
    let pendingCopy = false;
    let active = true;
    local.setting(recoveryKey).then(copy => { if (active) setRecovery(copy || null); }).catch(() => {});
    const stream = connectSharedBoard(room.id, {
      onDiagram: show,
      onAccess(allowed) {
        if (!allowed && editable.current) history.current = { undo: [], redo: [] };
        editable.current = allowed;
        setCanEdit(allowed);
      },
      onPeers(next, mine) { setPeers(next); setSelf(mine); },
      onLaser(id, samples) {
        for (const { id: stroke, ...position } of samples) laser.current?.sample(id + '/' + stroke, position);
      },
      onComment(comment) {
        window.dispatchEvent(new CustomEvent('room-comment', { detail: comment }));
        if (comment.text.toLowerCase().includes('@' + account.name.toLowerCase())) {
          notify(comment.author + ' mentioned you.');
        }
      },
      onError: notify,
      onWorkshop: () => window.dispatchEvent(new Event('whiteboard-workshop')),
      onStatus({ ready, pending }) {
        setStatus(pending ? (ready ? 'Syncing…' : 'Offline · saved as draft') : (ready ? 'Synced' : 'Connecting…'));
        if (pending && current.current) {
          pendingCopy = true;
          const snapshot = { board: current.current, at: new Date().toISOString() };
          local.setSetting(recoveryKey, snapshot).catch(() => notify('Could not save the offline draft.'));
        } else if (ready && pendingCopy && editable.current) {
          pendingCopy = false;
          local.setSetting(recoveryKey, null).catch(() => {});
          setRecovery(null);
        }
      }
    });
    live.current = stream;
    const pause = () => stream.pause();
    const resume = event => { if (event.persisted) stream.resume(); };
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    return () => {
      active = false;
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
      stream.close();
      live.current = null;
    };
  }, [room, initial, account.name, recoveryKey, notify, laser]);

  function persist(previous, next, changes, summary) {
    next.updatedAt = new Date().toISOString();
    show(next);
    if (room) live.current?.enqueue(changes);
    else {
      setStatus('Saving…');
      const job = saved.current.catch(() => {}).then(async () => {
        await local.put([next], next.id);
        await local.checkpoint(previous, account.name, summary).catch(() => notify('Could not save the previous version.'));
      });
      saved.current = job;
      job.then(() => {
        if (saved.current === job) setStatus('Saved locally');
      }, () => {
        setStatus('Save failed');
        notify('Local storage could not save your changes. Export JSON to keep a copy.');
      });
    }
  }

  function commit(change, summary) {
    const previous = current.current;
    if (!previous || !editable.current) return false;
    const draft = structuredClone(previous);
    change(draft);
    const next = normalize(draft);
    const changes = boardChanges(previous, next);
    if (!changes.length) return false;
    const size = new Blob([JSON.stringify(next)]).size;
    const batchSize = new Blob([JSON.stringify(changes)]).size;
    if (size > MAX_BYTES - 4096 || batchSize > MAX_BYTES - 4096) {
      notify('This edit exceeds the board size limit.');
      return false;
    }
    const track = history.current;
    track.undo.push(boardChanges(next, previous, true));
    if (track.undo.length > 40) track.undo.shift();
    track.redo = [];
    persist(previous, next, changes, summary);
    return true;
  }

  function step(redo = false) {
    if (!current.current || !editable.current) return;
    const [from, to] = redo ? [history.current.redo, history.current.undo] : [history.current.undo, history.current.redo];
    while (from.length) {
      const previous = current.current;
      const changes = boardUndo(previous, from.pop());
      if (!changes.length) continue;
      const next = applyBoardChanges(previous, changes);
      to.push(boardChanges(next, previous, true));
      persist(previous, next, changes, redo ? 'Redo' : 'Undo');
      break;
    }
  }
  return { board, current, canEdit, status, peers, self, live, commit, step, history, recovery };
}
