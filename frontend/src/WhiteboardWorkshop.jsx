import { useCallback, useEffect, useRef, useState } from 'react';
import { roomTool } from './collaboration.mjs';
import { local } from './storage.mjs';

const empty = { timerEnds: 0, voting: false, mine: '', votes: {} };

export function useWorkshop(boardId, room, notify) {
  const [state, setState] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const latest = useRef(0);
  const key = boardId ? 'whiteboard-timer-' + boardId : '';
  const refresh = useCallback(async () => {
    if (!room) return;
    const version = ++latest.current;
    try {
      const updated = await roomTool(room.id, 'workshop');
      if (version === latest.current) setState(updated);
    } catch { /* An offline board keeps the last timer it received. */ }
  }, [room]);

  useEffect(() => {
    if (room) {
      window.addEventListener('whiteboard-workshop', refresh);
      refresh();
      return () => { latest.current++; window.removeEventListener('whiteboard-workshop', refresh); };
    }
    if (!key) return;
    let active = true;
    local.setting(key).then(timerEnds => {
      if (active && Number.isFinite(timerEnds)) setState({ ...empty, timerEnds });
    }).catch(() => {});
    return () => { active = false; };
  }, [room, key, refresh]);

  useEffect(() => {
    if (!state.timerEnds) { setRemaining(0); return; }
    function tick() { setRemaining(Math.max(0, Math.ceil((state.timerEnds - Date.now()) / 1000))); }
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [state.timerEnds]);

  async function act(action, data = {}) {
    if (busy) return;
    setBusy(true);
    try {
      if (room) {
        const updated = await roomTool(room.id, 'workshop', { action, ...data });
        latest.current++;
        setState(updated);
        // A second event may have arrived while this write was in flight.
        await refresh();
      } else {
        const timerEnds = action === 'timer' ? Date.now() + data.minutes * 60000 : 0;
        setState({ ...empty, timerEnds });
        await local.setSetting(key, timerEnds);
      }
    } catch (error) { notify(error.message); } finally { setBusy(false); }
  }
  const clock = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');
  return { state, busy, act, clock };
}

export function WhiteboardWorkshop({ room, workshop, objects, canEdit, locate }) {
  const [minutes, setMinutes] = useState(5);
  const { state, busy, act, clock } = workshop;
  const notes = objects.filter(item => item.type === 'sticky').sort((a, b) => (state.votes[b.id] || 0) - (state.votes[a.id] || 0));
  const moderator = !room || room.owner;
  return <div className="wb-dialog-form wb-workshop">
    <section>
      <div className="wb-workshop-heading"><strong>Timer</strong>{state.timerEnds > 0 && <output>{clock}</output>}</div>
      {moderator && <form className="tool-row" onSubmit={event => { event.preventDefault(); void act('timer', { minutes }); }}>
        <input className="tool-input" type="number" aria-label="Minutes" value={minutes} min={1} max={60} required
          onChange={e => setMinutes(e.target.value === '' ? '' : Number(e.target.value))}/>
        <button disabled={busy}>Start timer</button>
        {state.timerEnds > 0 && <button type="button" disabled={busy} onClick={() => act('stop-timer')}>Clear timer</button>}
      </form>}
      {!moderator && !state.timerEnds && <p>The owner can start a shared timer.</p>}
    </section>
    {room && <section>
      <div className="wb-workshop-heading"><strong>Sticky-note voting</strong><small>{state.voting ? 'Voting open' : 'Voting closed'}</small></div>
      <p>Each editor can vote for one note and switch their vote while voting is open.</p>
      {moderator && <div className="tool-row">
        {state.voting ? <button disabled={busy} onClick={() => act('close-vote')}>Close vote</button>
          : <button disabled={busy || !notes.length} onClick={() => {
            if (Object.keys(state.votes).length && !confirm('Clear the previous results and open a new vote?')) return;
            act('open-vote');
          }}>Open vote</button>}
      </div>}
      <ol className="wb-note-list">
        {notes.map(note => <li key={note.id}>
          <button className="wb-note-link" onClick={() => locate(note)}>{note.text.trim() || 'Untitled note'}</button>
          <span>{state.votes[note.id] || 0} votes</span>
          {state.voting && canEdit && <button className="button button-secondary" disabled={busy}
            onClick={() => act('vote', { note: note.id })}>{state.mine === note.id ? 'Remove vote' : 'Vote'}</button>}
        </li>)}
      </ol>
      {!notes.length && <p>Add a sticky note to start voting.</p>}
    </section>}
  </div>;
}
