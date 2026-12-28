import { useState, useEffect } from 'react';
import { normalize, deviceFields } from './core.mjs';
import { roomTool } from './collaboration.mjs';
import { Preview } from './Guest.jsx';
import { local } from './storage.mjs';
import { isWhiteboard } from './whiteboard-model.mjs';

const time = value => new Date(value).toLocaleString();

export function GuestLink({ id, whiteboard }) {
  const [link,setLink] = useState('');
  const [message,setMessage] = useState('');
  async function change(revoke) {
    if (!confirm(revoke ? 'Revoke guest access?' : 'Replace any previous guest link? Anyone with this link can see the board.')) return;
    try {
      const {token} = await roomTool(id,'guest-link',{revoke});
      setLink(token ? location.origin+'/editor?guest='+encodeURIComponent(id)+'#token='+token : '');
      setMessage(revoke ? 'Guest link revoked.' : '');
    } catch(e) { setMessage(e.message); }
  }
  return <section className="tool-section"><strong>Guests · view only</strong>
    <p>{whiteboard ? 'No account required. Includes all whiteboard content.' : 'No account required. Includes nested diagrams and device details.'}</p>
    {link && <input className="tool-input" readOnly aria-label="Guest link" value={link} onFocus={e=>e.target.select()}/>}
    <div className="tool-row"><button onClick={()=>change(false)}>Create guest link</button>
      {link && <button onClick={()=>navigator.clipboard.writeText(link).then(()=>setMessage('Copied.'),()=>setMessage('Select the link to copy it manually.'))}>Copy</button>}
      <button onClick={()=>change(true)}>Revoke</button></div>
    <p role="status">{message}</p></section>;
}

export function Comments({ id, node, peers, readOnly }) {
  const [items,setItems] = useState([]);
  const [text,setText] = useState('');
  const [error,setError] = useState('');
  function merge(list) {
    setItems(old=>Array.from(new Map([...old,...list].filter(m=>m.node===node).map(m=>[m.id,m])).values()).sort((a,b)=>b.at.localeCompare(a.at)));
  }
  useEffect(()=>{
    const onComment = event => merge([event.detail]);
    window.addEventListener('room-comment',onComment);
    roomTool(id,'comments').then(merge).catch(e=>setError(e.message));
    return ()=>window.removeEventListener('room-comment',onComment);
  },[id,node]);
  async function submit(event) {
    event.preventDefault();
    try {
      merge([await roomTool(id,'comments',{node,text})]);
      setText(''); setError('');
    } catch(e) {setError(e.message);}
  }
  return <section className="tool-section">
    {!readOnly && <form onSubmit={submit}>
      <textarea className="tool-input" rows={3} value={text} maxLength={1000} placeholder="Write a comment or @mention someone" onChange={e=>setText(e.target.value)}/>
      <div className="tool-row">{[...new Set(peers.map(p=>p.name))].map(name=>
        <button type="button" key={name} onClick={()=>setText(text+'@'+name+' ')}>@{name}</button>)}
        <button className="button button-primary" disabled={!text.trim()}>Post</button></div>
    </form>}
    {error && <p role="alert">{error}</p>}
    {!items.length && <p>No comments here yet.</p>}
    {items.map(item=><article key={item.id}><strong>{item.author}</strong> · {time(item.at)}<p>{item.text}</p></article>)}
  </section>;
}

export function Timeline({ boardId, room, restore, readOnly, recovery }) {
  const [items,setItems] = useState(null);
  const [preview,setPreview] = useState(null);
  const [parent,setParent] = useState('');
  const [error,setError] = useState('');
  useEffect(()=>{
    (room ? roomTool(room,'history') : local.setting('history-'+boardId)).then(list=>setItems(list || [])).catch(e=>setError(e.message));
  },[boardId,room]);
  async function inspect(item) {
    try {
      const model = normalize(item.board || await roomTool(room,'history?revision='+item.revision));
      setParent('');
      setPreview({model,item});
    } catch(e) {setError(e.message);}
  }
  return <section className="tool-section">
    {error && <p role="alert">{error}</p>}
    {preview ? <>
      <strong>{preview.item.revision!=='draft' && 'Before '}{preview.item.summary}</strong><p>{time(preview.item.at)} · {preview.item.author}</p>
      {!isWhiteboard(preview.model) && <select className="tool-input" aria-label="Preview diagram" value={parent} onChange={e=>setParent(e.target.value)}>
        <option value="">Overview</option>
        {preview.model.nodes.filter(n=>['nodes','notes','edges','groups'].some(k=>preview.model[k].some(child=>child.parentId===n.id))).map(n=>
          <option key={n.id} value={n.id}>{n.label}</option>)}
      </select>}
      <Preview model={preview.model} parent={parent} />
      <p>{isWhiteboard(preview.model) ? preview.model.objects.length + ' objects' :
        preview.model.nodes.length + ' components · ' + preview.model.edges.length + ' connections'}</p>
      <div className="tool-row"><button onClick={()=>setPreview(null)}>Back</button>
        {!readOnly && <button onClick={()=>restore(preview.model)}>Restore this version</button>}</div>
    </> : <>
      <p>Open an autosave to see the board just before that change. Up to 30 recent snapshots are retained.</p>
      {recovery && <article><strong>Local draft · {time(recovery.at)}</strong>
        <p>These changes may not have reached the shared board.</p>
        <button className="button button-secondary" onClick={()=>inspect({...recovery,summary:'Local draft',author:'You',revision:'draft'})}>Review draft</button></article>}
      {items?.length===0 && <p>Changes will appear here as you edit.</p>}
      {items?.map(item=><article key={item.revision}><strong>{item.author}</strong> · {time(item.at)}
        <p>{item.summary}</p>{item.available && <button className="button button-secondary" onClick={()=>inspect(item)}>Preview</button>}</article>)}
    </>}
  </section>;
}

export function Inventory({ rows:initialRows, locate, monitoring:initialStatus }) {
  const [{rows,monitoring},setInventory] = useState({rows:initialRows,monitoring:initialStatus});
  useEffect(()=>{
    const refresh = event => setInventory(event.detail);
    window.addEventListener('device-status',refresh);
    return ()=>window.removeEventListener('device-status',refresh);
  },[]);
  const [query,setQuery] = useState('');
  const matches = rows.filter(row=>[row.label,row.type,...(row.services || []),...Object.keys(deviceFields).map(k=>row[k])].join(' ').toLowerCase().includes(query.toLowerCase()));
  return <section className="tool-section inventory">
    <div className="tool-row"><input className="tool-input" type="search" placeholder="Search name, service, address…" value={query} onChange={e=>setQuery(e.target.value)} />
      <button data-action="xlsx">Excel</button><button data-action="pdf">PDF</button></div>
    <p>{matches.length} of {rows.length} devices · {monitoring}</p>
    <div className="inventory-scroll"><table><thead><tr><th>Component</th><th>Services</th>{Object.values(deviceFields).map(label=><th key={label}>{label}</th>)}</tr></thead>
      <tbody>{matches.map(row=><tr key={row.id}>
        <td><button onClick={()=>locate(row)}>{row.label}</button></td>
        <td>{row.services?.join(', ') || '—'}</td>
        {Object.keys(deviceFields).map(k=><td key={k}>{row[k] || '—'}{k==='ip' && row.conflict && <strong className="warning"> Duplicate</strong>}{k==='status' && row.monitored && ' · Live'}</td>)}
      </tr>)}</tbody></table></div>
  </section>;
}
