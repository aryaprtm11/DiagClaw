import { lazy, useEffect, useState } from 'react';
import { openSharedBoard, sharedEditor } from './collaboration.mjs';
import { local } from './storage.mjs';
import { isWhiteboard } from './whiteboard-model.mjs';

const Editor = lazy(() => import('./Editor.jsx'));
const Whiteboard = lazy(() => import('./Whiteboard.jsx'));

export default function BoardEditor(props) {
  const [state, setState] = useState(null);
  useEffect(() => {
    const url = new URL(location.href);
    const roomId = url.searchParams.get('room');
    const controller = new AbortController();
    async function load() {
      try {
        if (roomId) {
          const invite = new URLSearchParams(url.hash.slice(1)).get('invite');
          const room = await openSharedBoard(roomId, invite, controller.signal);
          if (controller.signal.aborted) return;
          if (invite) history.replaceState(null, '', sharedEditor(roomId));
          setState({ whiteboard: isWhiteboard(room), room });
        } else {
          const requested = url.searchParams.get('id');
          const active = await local.active();
          const selected = requested || active;
          const board = (selected && await local.get(selected)) || (active && await local.get(active));
          if (!controller.signal.aborted) setState({ whiteboard: isWhiteboard(board), board });
        }
      } catch (error) {
        if (!controller.signal.aborted) setState(roomId ? { error: error.message } : {});
      }
    }
    load();
    return () => controller.abort();
  }, []);
  if (!state) return <main className="app-status">Opening board…</main>;
  if (state.error) return <main className="app-status" role="alert">
    <p>{state.error}</p><a href="/">Back to workspace</a>
  </main>;
  return state.whiteboard ? <Whiteboard {...props} initial={state.board} room={state.room} /> : <Editor {...props} />;
}
