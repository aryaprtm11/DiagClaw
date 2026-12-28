import { useEffect, useMemo, useRef, useState } from 'react';
import { blank, createNode, DEFAULT_EDGE_COLOR, importDocuments, makeId, MAX_BYTES, normalize, sample } from './core.mjs';
import { artwork, bounds } from './graphics.mjs';
import { Icon } from './Icon.jsx';
import { dashboardPreferencesKey, local } from './storage.mjs';
import { listSharedBoards, sharedEditor } from './collaboration.mjs';
import { NotebookPen } from 'lucide-react';
import { boardBounds, isWhiteboard } from './whiteboard-model.mjs';
import { whiteboardArt } from './whiteboard-art.mjs';
import { whiteboardTemplates } from './whiteboard-templates.mjs';
import './home.css';

const views = [
  ['home', 'Home', 'home'], ['diagrams', 'Diagrams', 'folder'],
  ['starred', 'Starred', 'star'], ['templates', 'Templates', 'layers']
];
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const editorUrl = (id) => '/editor?id=' + encodeURIComponent(id);

function createLayout(name, description, positions, links, group) {
  const diagram = blank(name);
  diagram.description = description;
  diagram.nodes = positions.map(([type, x, y, label]) => ({ ...createNode(type, x, y), label }));
  diagram.edges = links.map(([from, to]) => ({
    id: makeId(), from: diagram.nodes[from].id, to: diagram.nodes[to].id,
    color: DEFAULT_EDGE_COLOR, label: '', arrow: true
  }));
  if (group) diagram.groups.push({ id: makeId(), ...group });
  return diagram;
}

const templates = [
  { id: 'blank', name: 'Blank diagram', description: 'An empty isometric grid', make: blank },
  { id: 'cloud', name: 'Cloud architecture', description: 'A multi-tier application', make: sample },
  { id: 'network', name: 'Network topology', description: 'A gateway and private network', make: () => createLayout(
    'Network topology', 'A gateway connecting a private network and its devices.',
    [['cloud', -4, 0, 'Internet'], ['gateway', -1, 0, 'Gateway'], ['container', 2, 1, 'Service'], ['server', 2, -2, 'Host']],
    [[0, 1], [1, 2], [1, 3]],
    { x: .2, y: -3.7, width: 3.5, height: 6, label: 'PRIVATE NETWORK', color: '#6a9f88' }
  ) },
  { id: 'flow', name: 'Event pipeline', description: 'A queue, processor, and storage', make: () => createLayout(
    'Event pipeline', 'An event-driven flow from the queue to processing and storage.',
    [['gateway', -4, 1, 'Ingress'], ['queue', -1, 1, 'Event queue'], ['function', 1, 0, 'Processor'], ['storage', 4, -1, 'Object store']],
    [[0, 1], [1, 2], [2, 3]]
  ) },
  ...whiteboardTemplates
];

function readPreferences(prefsKey) {
  try {
    const stored = JSON.parse(localStorage.getItem(prefsKey) || '{}');
    return {
      layout: stored?.layout === 'list' ? 'list' : 'grid',
      starred: new Set(Array.isArray(stored?.starred) ? stored.starred : [])
    };
  } catch {
    return { layout: 'grid', starred: new Set() };
  }
}

function currentView() {
  const requested = location.hash.slice(1);
  return views.some(([id]) => id === requested) ? requested : 'home';
}

function modifiedLabel(value) {
  const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (!Number.isFinite(elapsed) || elapsed < 1) return 'Edited just now';
  if (elapsed < 60) return 'Edited ' + relativeTime.format(-elapsed, 'minute');
  if (elapsed < 1440) return 'Edited ' + relativeTime.format(-Math.floor(elapsed / 60), 'hour');
  if (elapsed < 43_200) return 'Edited ' + relativeTime.format(-Math.floor(elapsed / 1440), 'day');
  return 'Edited ' + new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(value));
}

import ThemeButton from './ThemeButton.jsx';
import { sceneOf } from './scene.mjs';

function Preview({ diagram }) {
  if (isWhiteboard(diagram)) {
    const box = boardBounds(diagram.objects);
    return <svg viewBox={[box.x - 18, box.y - 36, box.width + 36, box.height + 54].join(' ')} aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: whiteboardArt(diagram.objects) }} />;
  }
  diagram = sceneOf(diagram);
  const { x, y, width, height } = bounds(diagram);
  return <svg viewBox={`${x} ${y} ${width} ${height}`} aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: artwork(diagram, { labels: false }) }} />;
}

function BoardCard({ diagram, starred, onStar, onMenu }) {
  const isWhite = isWhiteboard(diagram);
  const art = Boolean(diagram.objects?.length || diagram.nodes.length || diagram.edges.length || diagram.groups.length || diagram.notes.length);
  return <article className="board-card" data-board={diagram.id}>
    <a className="board-link" href={editorUrl(diagram.id)}>
      <span className={'board-preview' + (art ? '' : ' blank-preview')}>
        {art ? <Preview diagram={diagram} /> : isWhite ? <NotebookPen size={24} /> : <Icon name="diagram" />}
      </span>
      <span className="board-meta"><strong>{diagram.name}</strong><small>{isWhite ? 'Whiteboard · ' : ''}{modifiedLabel(diagram.updatedAt)}</small></span>
    </a>
    <div className="board-tools">
      <button className="icon-button" data-star={diagram.id} aria-label={`${starred ? 'Unstar' : 'Star'} ${diagram.name}`}
        aria-pressed={starred} onClick={() => onStar(diagram.id)}><Icon name="star" /></button>
      <button className="icon-button" data-menu={diagram.id} aria-label={'Actions for ' + diagram.name} title="Diagram actions"
        onClick={() => onMenu(diagram)}><Icon name="dots" /></button>
    </div>
  </article>;
}

function EmptyBoards({ title, children }) {
  return <div className="board-empty"><strong>{title}</strong>{children}</div>;
}

export default function Home({ account, onSignOut, signingOut }) {
  const prefsKey = dashboardPreferencesKey(account.id);
  const [records, setRecords] = useState([]);
  const [shared, setShared] = useState([]);
  const [view, setView] = useState(currentView);
  const [prefs, setPrefs] = useState(() => readPreferences(prefsKey));
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('modified');
  const [limit, setLimit] = useState(24);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [modal, setModal] = useState(null);
  const searchRef = useRef(null);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  const renameRef = useRef(null);
  const working = useRef(false);
  const toastTimer = useRef(null);
  const previews = useMemo(() => new Map(templates.filter(({ id }) => id !== 'blank')
    .map((template) => [template.id, template.make()])), []);
  const query = search.trim().toLowerCase();
  const recent = view === 'home' && !query;
  const diagrams = records.filter(({ id, name }) => query ? name.toLowerCase().includes(query)
    : view !== 'starred' || prefs.starred.has(id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const visible = recent ? diagrams.slice(0, 8) : diagrams;
  const sharedMatches = shared.filter(({ name }) => name.toLowerCase().includes(query));
  if (sort === 'name') visible.sort((a, b) => a.name.localeCompare(b.name));

  function notify(text) {
    clearTimeout(toastTimer.current);
    setMessage(text);
    toastTimer.current = setTimeout(() => setMessage(''), 4300);
  }

  async function refresh() {
    const stored = await local.list();
    setRecords(stored.flatMap((entry) => {
      try { return [normalize(entry)]; } catch { return []; }
    }));
  }

  useEffect(() => {
    document.body.classList.add('home-page');
    local.seed(sample()).then(refresh).catch(() => setStorageError(true)).finally(() => setLoading(false));
    let active = true;
    const refreshShared = () => listSharedBoards().then(({ rooms }) => { if (active) setShared(rooms); }).catch(() => {});
    void refreshShared();
    const route = () => { setView(currentView()); setSearch(''); setLimit(24); window.scrollTo(0, 0); };
    const preferences = (event) => { if (event.key === prefsKey) setPrefs(readPreferences(prefsKey)); };
    const returning = (event) => {
      if (event.persisted) {
        refresh().catch((error) => notify(error.message));
        void refreshShared();
      }
    };
    const shortcut = (event) => {
      if (dialogRef.current.open || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === '/' && !event.target.closest('input, textarea, select')) {
        event.preventDefault();
        searchRef.current.focus();
      }
      if (event.key === 'Escape' && event.target === searchRef.current) setSearch('');
    };
    window.addEventListener('hashchange', route);
    window.addEventListener('storage', preferences);
    window.addEventListener('pageshow', returning);
    document.addEventListener('keydown', shortcut);
    return () => {
      active = false;
      document.body.classList.remove('home-page');
      window.removeEventListener('hashchange', route);
      window.removeEventListener('storage', preferences);
      window.removeEventListener('pageshow', returning);
      document.removeEventListener('keydown', shortcut);
      clearTimeout(toastTimer.current);
    };
  }, [prefsKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (modal && !dialog.open) dialog.showModal();
    if (!modal && dialog.open) dialog.close();
    if (modal?.kind === 'rename') renameRef.current.select();
  }, [modal]);

  function updatePreferences(next) {
    setPrefs(next);
    try { localStorage.setItem(prefsKey, JSON.stringify({ layout: next.layout, starred: [...next.starred] })); }
    catch { notify('This browser could not save workspace preferences.'); }
  }

  function toggleStar(id) {
    const starred = new Set(prefs.starred);
    if (starred.has(id)) starred.delete(id);
    else starred.add(id);
    updatePreferences({ ...prefs, starred });
  }

  async function write(operation) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await operation(); }
    catch (error) { notify(error.message || 'The diagram could not be saved.'); }
    finally { setBusy(false); working.current = false; }
  }

  async function openNew(diagrams) {
    const id = diagrams[0].id;
    await local.put(diagrams, id);
    location.assign(editorUrl(id));
  }

  function importFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    write(async () => {
      if (file.size > MAX_BYTES) throw new Error('The JSON file exceeds the 6 MB limit.');
      let payload;
      try { payload = JSON.parse(await file.text()); } catch { throw new Error('The file does not contain valid JSON.'); }
      await openNew(importDocuments(payload));
    });
  }

  function rename(event) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name').trim();
    if (!name) return notify('Enter a diagram name.');
    write(async () => {
      if (!await local.rename(modal.diagram.id, name)) throw new Error('Diagram no longer exists.');
      setModal(null);
      await refresh();
    });
  }

  function copyOrDownload(download) {
    write(async () => {
      const diagram = await local.get(modal.diagram.id);
      if (!diagram) throw new Error('Diagram no longer exists.');
      if (download) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(normalize(diagram), null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = (diagram.name.replace(/[<>:"/\\|?*]/g, '-').trim() || 'diagram') + '.json';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const [draft] = importDocuments(diagram);
        draft.name = draft.name.slice(0, 74) + ' copy';
        await local.put([draft]);
        await refresh();
        notify('Diagram duplicated.');
      }
      setModal(null);
    });
  }

  return <div className="home-shell">
    <aside className="workspace-sidebar" aria-label="Workspace">
      <a className="workspace-brand" href="/" aria-label="DiagClaw home"><img src="/logo.jpeg" alt="" />
        <span className="brand-wordmark">Diag<strong>Claw</strong></span></a>
      <nav className="workspace-nav" aria-label="Workspace navigation">
        {views.map(([id, label, icon]) => <a key={id} href={'#' + id} data-view={id}
          aria-current={view === id ? 'page' : undefined} onClick={() => setSearch('')}><Icon name={icon} /> {label}</a>)}
      </nav>
      <div className="workspace-local"><span className="local-mark"><Icon name="users" /></span>
        <div className="workspace-account"><strong title={account.name}>{account.name}</strong><small>Local workspace</small></div>
        <button className="icon-button" data-action="sign-out" title="Sign out" aria-label="Sign out"
          disabled={signingOut} onClick={onSignOut}><Icon name="sign-out" /></button></div>
    </aside>
    <header className="workspace-header">
      <label className="workspace-search"><Icon name="search" />
        <input id="workspace-search" ref={searchRef} type="search" placeholder="Search diagrams…" aria-label="Search diagrams"
          value={search} onChange={(event) => { setSearch(event.target.value); setLimit(24); }} /><kbd>/</kbd></label>
      <ThemeButton />
      <button className="home-button secondary-action" data-action="import" aria-label="Import JSON" title="Import JSON"
        onClick={() => inputRef.current.click()}><Icon name="upload" /><span>Import JSON</span></button>
      <button className="home-button secondary-action" aria-label="New whiteboard" title="New whiteboard" disabled={busy}
        data-create-whiteboard onClick={() => write(() => openNew([whiteboardTemplates[0].make()]))}>
        <NotebookPen size={16} /><span>Whiteboard</span></button>
      <button className="home-button primary-action" data-template="blank" disabled={busy}
        onClick={() => write(() => openNew([blank()]))}><Icon name="plus" /><span>New diagram</span></button>
      <button className="icon-button mobile-signout" title="Sign out" aria-label="Sign out"
        disabled={signingOut} onClick={onSignOut}><Icon name="sign-out" /></button>
    </header>
    <main className="workspace-main" id="workspace-main">
      {sharedMatches.length > 0 && (query || view === 'home' || view === 'diagrams') && <section className="board-section"
        aria-labelledby="shared-title"><header className="workspace-section-header"><h2 id="shared-title">Shared boards</h2></header>
        <div className="board-grid" data-layout={prefs.layout}>
          {sharedMatches.map((board) => <article className="board-card shared-card" key={board.id} data-shared-board={board.id}>
            <a className="board-link" href={sharedEditor(board.id)}>
              <span className="board-preview shared-preview"><Icon name="users" size={25} /></span>
              <span className="board-meta"><strong>{board.name}</strong>
                <small>{isWhiteboard(board) ? 'Whiteboard · ' : ''}{board.owner ? 'Owned by you' : board.canEdit ? 'Can edit' : 'View only'} · {modifiedLabel(board.updatedAt)}</small></span>
            </a>
          </article>)}
        </div>
      </section>}
      <section className="template-section" id="template-section" aria-labelledby="template-title"
        hidden={Boolean(query) || !['home', 'templates'].includes(view)}>
        <header className="workspace-section-header"><h2 id="template-title">{view === 'templates' ? 'Diagram templates' : 'Start with a template'}</h2></header>
        <div className="template-grid">{templates.map((template) => <button key={template.id} className="template-card"
          data-template={template.id} disabled={busy} onClick={() => write(() => openNew([template.make()]))}>
          <span className={'template-preview ' + (template.id === 'blank' ? 'blank-preview' : template.id)}>
            {template.id === 'blank' ? <Icon name="plus" /> : template.id === 'whiteboard' ? <NotebookPen size={28} /> : <Preview diagram={previews.get(template.id)} />}
          </span>
          <span className="template-text"><strong>{template.name}</strong><small>{template.description}</small></span>
        </button>)}</div>
      </section>
      <section className="board-section" id="board-section" aria-labelledby="board-title" hidden={!query && view === 'templates'}>
        <header className="workspace-section-header"><h2 id="board-title">{query ? 'Search results' : (
          { home: 'Recent diagrams', diagrams: 'All diagrams', starred: 'Starred diagrams' }[view] || 'Diagrams'
        )}</h2><div className="board-controls">
          <label className="board-sort"><span className="visually-hidden">Sort diagrams</span>
            <select id="board-sort" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="modified">Last modified</option><option value="name">Name</option>
            </select>
          </label>
          <div className="layout-switch" role="group" aria-label="Diagram display">
            {['grid', 'list'].map((layout) => <button key={layout} className="icon-button" data-layout={layout}
              aria-label={layout === 'grid' ? 'Grid view' : 'List view'} aria-pressed={prefs.layout === layout}
              onClick={() => updatePreferences({ ...prefs, layout })}><Icon name={layout} /></button>)}
          </div>
        </div></header>
        <div className="board-grid" id="board-grid" data-layout={prefs.layout} aria-live="polite" aria-busy={loading}>
          {loading && <p className="board-loading">Loading diagrams…</p>}
          {!loading && storageError && <EmptyBoards title="Local storage is unavailable"><span>DiagClaw could not load the diagrams on this device.</span></EmptyBoards>}
          {!loading && !storageError && (diagrams.length ? visible.slice(0, limit).map((diagram) => <BoardCard key={diagram.id}
            diagram={diagram} starred={prefs.starred.has(diagram.id)} onStar={toggleStar}
            onMenu={(entry) => setModal({ kind: 'menu', diagram: entry })} />) : (
            query ? <EmptyBoards title="No matching diagrams"><span>Try another diagram name.</span></EmptyBoards> :
            view === 'starred' ? <EmptyBoards title="No starred diagrams yet"><span>Use the star on a diagram card to keep it here.</span></EmptyBoards> :
            <EmptyBoards title="No diagrams yet"><span>Create a blank diagram or choose a template.</span>
              <button className="home-button secondary-action" disabled={busy} onClick={() => write(() => openNew([blank()]))}>New diagram</button>
            </EmptyBoards>
          ))}
        </div>
        <div className="board-more" hidden={diagrams.length <= (recent ? 8 : limit)}>
          {recent ? <a className="home-button secondary-action" href="#diagrams">View all diagrams</a>
            : <button className="home-button secondary-action" onClick={() => setLimit(limit + 24)}>Show more diagrams</button>}
        </div>
      </section>
    </main>
    <input type="file" id="home-import" ref={inputRef} accept=".json,.excalidraw,application/json" onChange={importFile} hidden />
    <dialog className="dialog" id="home-dialog" ref={dialogRef} onClose={() => setModal(null)} aria-labelledby="home-dialog-title">
      {modal && <div className="dialog-body"><header className="dialog-title">
        <h2 id="home-dialog-title">{modal.kind === 'menu' ? modal.diagram.name : 'Rename diagram'}</h2>
        <button className="icon-button" aria-label="Close" onClick={() => setModal(null)}><Icon name="close" /></button>
      </header>
      {modal.kind === 'menu' ? <>
        <a className="menu-choice board-menu-link" href={editorUrl(modal.diagram.id)}><Icon name="folder" />Open in editor</a>
        <button className="menu-choice" data-rename={modal.diagram.id} onClick={() => setModal({ ...modal, kind: 'rename' })}><Icon name="sliders" />Rename</button>
        <button className="menu-choice" data-copy={modal.diagram.id} disabled={busy} onClick={() => copyOrDownload(false)}><Icon name="copy" />Duplicate</button>
        <button className="menu-choice" data-download={modal.diagram.id} disabled={busy} onClick={() => copyOrDownload(true)}><Icon name="download" />Download JSON</button>
      </> : <form data-rename-form={modal.diagram.id} onSubmit={rename}>
        <label className="field">Name<input ref={renameRef} name="name" defaultValue={modal.diagram.name} maxLength={80} required /></label>
        <div className="dialog-buttons"><button className="button button-secondary" type="button" onClick={() => setModal(null)}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={busy}>Save name</button></div>
      </form>}
      </div>}
    </dialog>
    <div className="toast" id="home-toast" role="status" hidden={!message}>{message}</div>
  </div>;
}
