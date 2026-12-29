import { useEffect, useState } from 'react';
import { normalize } from './core.mjs';
import { roomTool } from './collaboration.mjs';
import { sceneOf } from './scene.mjs';
import { artwork, boardFont, bounds } from './graphics.mjs';
import { boardBounds, isWhiteboard } from './whiteboard-model.mjs';
import { whiteboardArt } from './whiteboard-art.mjs';

export function Preview({ model, parent = '' }) {
  if (isWhiteboard(model)) {
    const box = boardBounds(model.objects);
    return <svg className="snapshot whiteboard-paper" aria-label={model.name}
      viewBox={[box.x - 36, box.y - 48, box.width + 72, box.height + 84].join(' ')}
      dangerouslySetInnerHTML={{ __html: whiteboardArt(model.objects) }} />;
  }
  const scene = sceneOf(model, parent);
  const box = bounds(scene);
  return <svg className="snapshot" aria-label={model.name} fontFamily={boardFont(model).family}
    viewBox={[box.x-24,box.y-24,box.width+48,box.height+48].join(' ')}
    dangerouslySetInnerHTML={{ __html: artwork(scene) }} />;
}

export default function Guest({ id }) {
  const [model, setModel] = useState(null);
  const [parent, setParent] = useState('');
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const controller = new AbortController();
    let timer, revision;
    const token = new URLSearchParams(location.hash.slice(1)).get('token');
    async function refresh() {
      try {
        const result = await roomTool(id,'guest',{token},controller.signal);
        if (result.revision !== revision) setModel(normalize(result.board));
        revision = result.revision;
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        revision = undefined;
        setModel(null);
        setError(e.message);
        if (e.status === 403) return;
      }
      timer = setTimeout(refresh,10000);
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  },[id]);
  if (!model) return <main className="app-status">{error || 'Opening guest view…'}</main>;
  const parents = new Set([...model.nodes,...model.edges,...model.groups,...model.notes].map(item=>item.parentId));
  return <main className="guest">
    <header><strong>{model.name}</strong><span>View only</span>
      {!isWhiteboard(model) && <select aria-label="Diagram" value={parent} onChange={event=>setParent(event.target.value)}>
        <option value="">Overview</option>
        {model.nodes.filter(n=>parents.has(n.id)).map(n=><option key={n.id} value={n.id}>{n.label}</option>)}
      </select>}
      <button onClick={()=>setZoom(Math.max(1,zoom-.5))}>−</button>
      <button onClick={()=>setZoom(1)}>Fit</button><button onClick={()=>setZoom(Math.min(8,zoom+.5))}>+</button>
    </header>
    <div><section style={{width:zoom*100+'%', height:zoom*100+'%'}}><Preview model={model} parent={parents.has(parent) ? parent : ''}/></section></div>
  </main>;
}
