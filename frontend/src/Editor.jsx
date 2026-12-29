import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { arrowSize, BOARD_FONTS, componentAsset, componentScale, MAX_ARROW_SIZE, MIN_ARROW_SIZE, MAX_COMPONENT_SCALE, MIN_COMPONENT_SCALE, MAX_SUBTITLE,
  deviceFields, statuses, ports, MAX_SERVICES, MAX_SERVICE_NAME, serviceNames } from './core.mjs';
import { Icon } from './Icon.jsx';
import BoardMenu from './BoardMenu.jsx';
import { mountEditor } from './editor-controller.jsx';
import { changeAccess } from './collaboration.mjs';
import { RichField } from './RichField.jsx';
import ThemeButton from './ThemeButton.jsx';
import { Ellipsis, Presentation, History, TableProperties, Lock, LockOpen, MessageCircle, FolderOpen,
  ArrowLeft, ScanEye, Check, LoaderCircle, CircleAlert, ChevronDown, Server, Move, Play, Boxes } from 'lucide-react';
import { noteColors } from './whiteboard-model.mjs';
import './isometric.css';

const emptyView = {
  title: 'Untitled diagram', filters: [], components: [], groups: [], zoom: '100%',
  libraryOpen: false, inspectorOpen: false, tab: 'components', saving: 'Saved locally',
  workspace: 'Local workspace', tools: { name: 'select', grid: true }
};

const cursorColors = ['#ab3035', '#1467be', '#108151', '#883fb0', '#b9550a', '#087e8e', '#c32b78', '#627311'];
const peerColor = (index) => cursorColors[index] ?? `hsl(${(index * 137.508) % 360} 72% 36%)`;

function initials(name) {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  return (Array.from(words[0])[0] + Array.from(words.at(-1))[0]).toUpperCase();
}

function people({ self, peers = [] }) {
  if (!self) return [];
  return [self, ...new Map(peers.map((peer) => [peer.userId, peer])).values()];
}

function Participants({ view }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const participants = people(view);
  async function update(userId, role) {
    setBusy(userId);
    setError('');
    try { await changeAccess(view.roomID, userId, role); }
    catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }
  return <section className="participants">
    <h3>{view.self ? `On this board (${participants.length})` : 'Reconnecting…'}</h3>
    <ul>{participants.map(({ userId, name, colorIndex, role }) => <li key={userId}>
      <span className="collaboration-person" aria-hidden="true" style={{ backgroundColor: peerColor(colorIndex) }}>{initials(name)}</span>
      <span className="participant-name">{name}{userId === view.self.userId && ' (you)'}</span>
      {userId !== view.self.userId && <button className="icon-button" data-follow={userId} title={'Follow '+name} aria-label={'Follow '+name}><ScanEye size={16}/></button>}
      {view.self.role === 'owner' && role !== 'owner'
        ? <select aria-label={`Access for ${name}`} value={role} disabled={Boolean(busy)} onChange={(event) => update(userId, event.target.value)}>
          <option value="view">View</option><option value="edit">Edit</option>
        </select>
        : <span className="participant-role">{{ owner: 'Owner', edit: 'Edit', view: 'View' }[role]}</span>}
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function BoardPresence({ view }) {
  const participants = people(view);
  const extra = participants.slice(3);
  const extraNames = extra.map(({ name }) => name).join(', ');

  return <div className="collaboration-people" role="group" aria-label="People on this board">
    {participants.slice(0, 3).map(({ userId: id, name, colorIndex }) => {
      const label = id === view.self.userId ? `${name} (you)` : name;
      return <span key={id} className="collaboration-person" role="img" aria-label={label} title={label}
        style={{ backgroundColor: peerColor(colorIndex) }}>{initials(name)}</span>;
    })}
    {extra.length > 0 && <span className="collaboration-person collaboration-overflow" role="img"
      aria-label={extraNames} title={extraNames}>+{extra.length}</span>}
  </div>;
}

function PeerCursors({ peers = [], scale = 1 }) {
  return <g id="collaborator-cursors" pointerEvents="none" aria-hidden="true">
    {peers.filter(({ visible }) => visible).map((peer) => {
      const text = peer.name.length > 22 ? peer.name.slice(0, 21) + '…' : peer.name;
      const color = peerColor(peer.colorIndex);
      return <g key={peer.clientId} data-peer-cursor={peer.name} transform={`translate(${peer.x} ${peer.y}) scale(${scale})`}>
        <path d="M1 1L4 19L8 13L15 12Z" fill={color} stroke="white" strokeWidth="1.4" strokeLinejoin="round" />
        <rect x="12" y="16" width={Math.max(32, text.length * 8 + 14)} height="21" rx="5" fill={color} />
        <text x="19" y="30" fill="white" fontSize="11" fontWeight="650">{text}</text>
      </g>;
    })}
  </g>;
}

function ToolButton({ icon, label, title = label, tool, action, pressed, disabled, className = '', children, ...props }) {
  return <button className={'tool-button ' + className} data-tool={tool} data-action={action}
    aria-label={label} data-tooltip={title} aria-pressed={pressed} disabled={disabled} {...props}>
    <Icon name={icon} />{children}</button>;
}

function FileControls({ view, onSignOut, signingOut }) {
  const collaborationLabel = view.shared ? (view.self?.role === 'owner' ? 'Invite' : 'Shared board') : 'Share';
  return <>
    <header className="topbar" aria-label="Diagram">
      <div className="document-control board-dock">
        <a className="brand-mark" href="/" aria-label="DiagClaw home" data-tooltip="Back to workspace"><img src="/logo.jpeg" alt="" /></a>
        <button className="document-title" id="diagram-title" data-action="rename" data-tooltip="Rename diagram">{view.title}</button>
        <span className={'save-status' + (view.failed ? ' error' : '')} id="save-status" role="status" data-tooltip={view.shared ? view.saving : [view.saving, view.workspace].filter(Boolean).join(' · ')}>
          {view.failed ? <CircleAlert/> : view.pending ? <LoaderCircle/> : <Check/>}
          <span className="visually-hidden">{view.saving}</span>
        </span>
        <button className="icon-button" id="board-menu-toggle" popoverTarget="board-menu" data-tooltip="Diagram actions" aria-label="Diagram actions"><Ellipsis /></button>
      </div>
      <div className="header-actions board-dock">
        {view.shared && !view.roomLoading && !view.roomError && <BoardPresence view={view} />}
        <button className="icon-button board-inventory" data-action="inventory" data-tooltip="Device inventory" aria-label="Open device inventory"><TableProperties/></button>
        <button className="icon-button board-export" data-action="export" data-tooltip="Export diagram" aria-label="Export diagram">
          <Icon name="download" /></button>
        <button className="icon-button panel-button" data-action="toggle-inspector" data-tooltip="Toggle properties"
          aria-label="Toggle properties" aria-controls="inspector" aria-expanded={view.inspectorOpen}><Icon name="sliders" /></button>
        <button className="icon-button board-present" data-action="present" data-tooltip="Present" aria-label="Start presentation"><Play fill="currentColor"/></button>
        <button className="button button-primary board-collaborate" data-action="collaborate" aria-label={collaborationLabel} data-tooltip={view.shared ? 'People and access' : 'Collaborate on this board'}
          disabled={view.roomLoading || Boolean(view.roomError)}><Icon name="users" /><span className="action-text">{collaborationLabel}</span></button>
      </div>
    </header>
    <BoardMenu id="board-menu" label="Diagram actions" boardActions={<>
      <button className="board-menu-item" data-action="new" aria-haspopup="dialog"><Icon name="plus"/>New diagram</button>
      <button className="board-menu-item" data-action="import"><Icon name="upload"/>Import JSON</button>
      <button className="board-menu-item" data-action="export"><Icon name="download"/>Export</button>
      <hr/>
      {!view.shared && <button className="board-menu-item" data-action="cloud"><Icon name="cloud"/>Server storage</button>}
      <button className="board-menu-item" data-action="timeline"><History/>History &amp; activity</button>
    </>}>
      <button className="board-menu-item" data-action="browse-layers"><Icon name="layers"/>Layers</button>
      <button className="board-menu-item" data-action="inventory"><TableProperties/>Device inventory</button>
      <button className="board-menu-item" data-action="present"><Presentation/>Present</button>
      <hr/>
      <button className="board-menu-item" data-action="help"><Icon name="help"/>Keyboard shortcuts</button>
      <ThemeButton menu />
      <button className="board-menu-item" disabled={signingOut} onClick={onSignOut}><Icon name="sign-out" /> Sign out</button>
    </BoardMenu>
  </>;
}

function Library({ view }) {
  return <aside className={'library' + (view.libraryOpen ? ' show' : '')} id="library" aria-label="Workspace sidebar">
    <header className="drawer-header">
      <div className="library-tabs" role="tablist" aria-label="Diagram navigation">
        {[['layers', 'layers', 'Layers'], ['components', 'container', 'Components']].map(([tab, icon, label]) => <button key={tab}
          id={tab + '-tab'} disabled={view.readOnly && tab === 'components'} data-library-tab={tab} role="tab" aria-selected={view.tab === tab}
          aria-controls={tab + '-panel'} tabIndex={view.tab === tab ? 0 : -1}><Icon name={icon} />{label}</button>)}
      </div>
      <button className="icon-button" data-action="close-library" aria-label="Close library" data-tooltip="Close library"><Icon name="close" /></button>
    </header>
    <div className="library-content" id="components-panel" role="tabpanel" aria-labelledby="components-tab" hidden={view.tab !== 'components'}>
      <div className="components-search">
        <label className="search"><span data-icon="search"><Icon name="search" /></span>
          <input id="search" placeholder="Find a component…" aria-label="Find a component" /><kbd>/</kbd></label>
      </div>
      <div className="filters" id="filters" aria-label="Component categories">
        {view.filters.map((name) => <button key={name} className={'filter' + (name === view.category ? ' active' : '')}
          data-category={name} aria-pressed={name === view.category}>{name}</button>)}
      </div>
      <div className="palette" id="palette">
        {view.components.length ? view.components.map((entry) => <button key={entry.id}
          className={'component' + (view.placement === entry.id ? ' active' : '')} data-component={entry.id}
          draggable aria-label={'Place ' + entry.label} data-tooltip={'Click or drag to place ' + entry.label}>
          <span className="asset-art"><img className="preview" src={entry.custom?.image || componentAsset(entry.id)} alt="" draggable={false} /></span>
          <span className="asset-name">{entry.label}</span>
        </button>) : <p className="palette-empty">No matching components.</p>}
      </div>
      <button className="button button-secondary import-component" data-action="add-icon" data-tooltip="Import custom icon" aria-label="Import custom icon">
        <Icon name="upload" />Import icon
      </button>
    </div>
    <div className="layer-panel" id="layers-panel" role="tabpanel" aria-labelledby="layers-tab" hidden={view.tab !== 'layers'}>
      <div id="layer-list">{view.groups.length ? view.groups.map(({ kind, name, open, rows }) => (
        <details className="layer-group" data-layer-section={kind} key={kind} open={open}>
          <summary><Icon name="chevron-right" size={12} /><span>{name}</span><small>{rows.length}</small></summary>
          {rows.map(({ id, label, icon, locked }) => {
            const active = view.selectedIds?.has(id);
            return <button key={id} className={'layer-row' + (active ? ' active' : '')} data-layer-id={id}
              data-layer-kind={kind} aria-pressed={active} title={label}><Icon name={icon} size={15} /><span>{label}</span>{locked && <Lock size={12} aria-label="Locked"/>}</button>;
          })}
        </details>
      )) : <p className="palette-empty">Layers appear as you add items.</p>}</div>
    </div>
  </aside>;
}

function Field({ label, name, value, type = 'text', min = -250, max = type === 'number' ? 250 : 80, step = .5, area }) {
  return <label className="field">{label}
    {area ? <textarea data-field={name} maxLength={max} defaultValue={value} />
        : <input data-field={name} type={type} min={type === 'number' ? min : undefined} max={type === 'number' ? max : undefined}
          step={type === 'number' ? step : undefined} maxLength={type === 'text' ? max : undefined} defaultValue={value} />}
  </label>;
}

function ColorField({ color, note }) {
  const [current, setCurrent] = useState(color);
  const tones = note ? noteColors : ['#ab3035', '#e18b39', '#209783', '#447bd2', '#8366c5', '#454856'];
  return <div className="field" role="group" aria-label="Color">
    Color
    <div className="color-control">
      {tones.map(tone => <button key={tone} type="button" aria-label={'Color ' + tone} data-tooltip={tone.toUpperCase()}
        style={{ backgroundColor: tone }} aria-pressed={current === tone} data-tone={tone} onClick={() => setCurrent(tone)} />)}
      <input data-field="color" type="color" aria-label="Custom color" data-tooltip={'Custom color · ' + current.toUpperCase()}
        value={current} onInput={event => setCurrent(event.target.value)} />
    </div>
  </div>;
}

function Toggle({ label, name, value, icon }) {
  return <label className="toggle-row"><span className="toggle-label"><Icon name={icon} size={14} />{label}</span>
    <input className="toggle" type="checkbox" data-field={name} defaultChecked={value} /></label>;
}

function ServiceFields({ item, readOnly }) {
  const [rows, setRows] = useState(() => item.services?.length ? item.services : ['']);
  function save(element, names) {
    element.dispatchEvent(new CustomEvent('services-change', {
      bubbles: true, detail: { id: item.id, services: serviceNames(names) }
    }));
  }
  function remove(button, index) {
    const next = rows.filter((_, i) => i !== index);
    setRows(next.length ? next : ['']);
    save(button, next);
  }
  return <details className="panel-section device-fields service-fields" open>
    <summary><Boxes/>Service<ChevronDown/></summary>
    {rows.map((name, index) => <div className="service-row" key={index}>
      <label className="field">{rows.length === 1 ? 'Service name' : 'Service name ' + (index + 1)}
        <input type="text" data-service-name="" value={name} maxLength={MAX_SERVICE_NAME}
          placeholder="e.g. Nginx" autoFocus={index > 0 && index === rows.length - 1 && !item.services?.[index]}
          onChange={event => setRows(rows.map((value, i) => i === index ? event.target.value : value))}
          onBlur={event => {
            setRows(rows.map(value => value.trim()));
            save(event.target, rows);
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }} />
      </label>
      {!readOnly && (rows.length > 1 || name) && <button type="button" className="icon-button"
        aria-label={'Remove service ' + (index + 1)} data-tooltip="Remove service"
        onClick={event => remove(event.currentTarget, index)}><Icon name="trash" /></button>}
    </div>)}
    {!readOnly && <button type="button" className="button button-secondary add-service"
      disabled={rows.length >= MAX_SERVICES} onClick={() => setRows([...rows, ''])}>
      <Icon name="plus" />Add service
    </button>}
  </details>;
}

function Properties({ panel, open }) {
  const { kind, item, diagram, revision, shared } = panel || {};
  const title = { nodes: 'Component', edges: 'Connector', notes: 'Note', groups: 'Group' }[kind];
  const symbol = item?.type || { edges: 'connection', notes: 'note', groups: 'group' }[kind];
  const image = kind === 'nodes' && (diagram.icons.find(icon => icon.id === item.type)?.image || componentAsset(item.type));
  return <aside className={'inspector' + (open ? ' show' : '')} id="inspector" aria-label="Properties">
    <header className="inspector-header">
      {image ? <img src={image} alt="" /> : <Icon name={symbol || 'sliders'} />}
      <h2>{title || 'Properties'}</h2>
      {item && !panel.readOnly && <button className="icon-button" data-action="lock" aria-label={item.locked ? 'Unlock' : 'Lock'}
        data-tooltip={item.locked ? 'Unlock selected layers' : 'Lock selected layers'}>
        {item.locked ? <Lock/> : <LockOpen/>}</button>}
      {kind === 'nodes' && <button className="icon-button" data-action="comments" aria-label="Comments" data-tooltip="Component comments"><MessageCircle/></button>}
      <button className="icon-button" data-action="close-inspector" data-tooltip="Close properties" aria-label="Close properties"><Icon name="close" /></button>
    </header>
    {panel?.count>1 && <p className="selection-count">{panel.count} selected</p>}
    {panel?.conflict && <p className="selection-count warning">Duplicate IP on this network</p>}
    {diagram && <div className="inspector-body" key={item?.id || diagram.id}>
      <fieldset className="property-fields" disabled={panel.readOnly || item?.locked}>
        <PropertiesFields key={revision} {...{ kind, item, diagram, shared }} readOnly={panel.readOnly || item?.locked} />
      </fieldset>
    </div>}
    {item && (kind === 'nodes' || (!panel.readOnly && !item.locked)) && <footer className="layer-tools">
      {kind === 'nodes' && <button className="button button-secondary" data-action="inside" data-tooltip="Open nested diagram"><FolderOpen/>Inside</button>}
      {!panel.readOnly && !item.locked && <>
        {kind !== 'edges' && <ToolButton icon="copy" action="duplicate-selection" label="Duplicate" title="Duplicate (Ctrl+D)" />}
        <ToolButton className="text-danger" icon="trash" action="delete-selection" label={'Delete ' + title.toLowerCase()} />
      </>}
    </footer>}
  </aside>;
}

function PropertiesFields({ kind, item, diagram, shared, readOnly }) {
  if (!item) return <>
    <section className="panel-section"><Field label="Name" name="name" value={diagram.name} />
      <RichField label="Description" name="description" value={diagram.description} readOnly={readOnly} /></section>
    <section className="panel-section"><h3>Canvas</h3>
      <label className="field">Board font<select data-field="font" defaultValue={diagram.font}>
        {BOARD_FONTS.map((font) => <option key={font} value={font} style={{ fontFamily: font }}>{font}</option>)}
      </select></label>
      <Toggle label="Show isometric grid" name="grid" value={diagram.grid} icon="grid" />
      <Toggle label="Connector arrows" name="arrows" value={diagram.arrows} icon="arrow" /></section>
    <section className="panel-section"><div className="stats">
      <div className="stat"><span>Components</span><strong>{diagram.nodes.length}</strong></div>
      <div className="stat"><span>Connections</span><strong>{diagram.edges.length}</strong></div>
    </div></section>
    <section className="panel-section"><div className="panel-actions">
      <button className="button button-secondary" data-action="duplicate"><Icon name="copy" />{shared ? 'Save a local copy' : 'Duplicate'}</button>
      {!shared && <button className="button button-secondary text-danger" data-action="delete-document" aria-label="Delete diagram" data-tooltip="Delete diagram"><Icon name="trash" /></button>}
    </div></section>
  </>;
  return <>
    <section className="panel-section">
      <Field label={kind === 'notes' ? 'Text' : 'Label'} name="label" value={item.label} area={kind === 'notes'} max={kind === 'notes' ? 110 : 60} />
      {kind === 'nodes' && <>
        <RichField label="Subtitle" name="subtitle" value={item.subtitle} max={MAX_SUBTITLE} readOnly={readOnly} />
        <RichField label="Description" name="description" value={item.description} readOnly={readOnly} />
        {diagram.icons.some(({ id }) => id === item.type) && <Toggle label="Lay icon on the grid" name="iconPlane" value={item.iconPlane} icon="grid" />}
      </>}
      <ColorField color={item.color} note={kind === 'notes'} />
      {kind === 'edges' && <>
        <label className="field">Line style<select data-field="style" defaultValue={item.style || 'SOLID'}>
          <option value="SOLID">Solid</option><option value="DOTTED">Dotted</option><option value="DASHED">Dashed</option>
        </select></label><Toggle label="Show arrow" name="arrow" value={item.arrow} icon="arrow" />
        {item.arrow && <Toggle label="Arrow at both ends" name="both" value={item.both} icon="arrow" />}
        <Toggle label="Animate traffic" name="traffic" value={item.traffic} icon="connection" />
        <label className="arrow-size">
          <span>Arrow size</span><output>{arrowSize(item.arrowSize)}%</output>
          <input type="range" aria-label="Arrow size" data-field="arrowSize" min={MIN_ARROW_SIZE} max={MAX_ARROW_SIZE}
            step="5" defaultValue={arrowSize(item.arrowSize)} disabled={!item.arrow || !diagram.arrows} />
        </label>
        <label className="arrow-size"><span>Line thickness</span><output>{item.thickness || 2.3} px</output>
          <input aria-label="Line thickness" type="range" min="1" max="10" step=".1" defaultValue={item.thickness || 2.3} data-field="thickness"/></label>
        <div className="field-row">{['from','to'].map((end,i)=><label key={end} className="field">{i?'End':'Start'} port
          <select data-field={end+'Port'} disabled={typeof item[end]!=='string'} defaultValue={item[end+'Port'] || 'auto'}>
            {ports.map(p=><option key={p} value={p}>{p}</option>)}</select></label>)}</div>
        <div className="field-row">
          <Field label="Start label" name="startLabel" value={item.startLabel || ''} max={60}/>
          <Field label="End label" name="endLabel" value={item.endLabel || ''} max={60}/>
        </div>
        {!diagram.arrows && <p className="route-help">Enable Connector arrows in Canvas settings to show arrows.</p>}
        {!readOnly && <div className="route-controls">
          <p className="route-help">Drag endpoints to reconnect, or dots to bend.</p>
          {item.waypoints?.length > 0 && <button className="button button-secondary" data-action="reset-route">
            <Icon name="connection" />Reset route</button>}
        </div>}
      </>}
    </section>
    {kind === 'nodes' && <details className="panel-section device-fields" open>
      <summary><Server/>Infrastructure<ChevronDown/></summary>
      <div className="device-grid">
      {Object.entries(deviceFields).map(([key,label])=>key==='status' ?
        <label className="field" key={key}>Manual status<select data-field={key} defaultValue={item.status || 'Unknown'}>
          {statuses.map(s=><option key={s}>{s}</option>)}</select></label> :
        <Field key={key} name={key} label={label} value={item[key] || ''} max={100}/>)}
      </div>
      <small>Include the port in the instance label.</small>
    </details>}
    {kind === 'nodes' && <ServiceFields item={item} readOnly={readOnly} />}
    {kind !== 'edges' && <details className="panel-section device-fields" open><summary><Move/>Position &amp; size<ChevronDown/></summary><div className="field-row">
      <Field label="Grid X" name="x" value={item.x} type="number" /><Field label="Grid Y" name="y" value={item.y} type="number" />
      {kind === 'nodes' && <Field label="Image size (%)" name="scale" value={Math.round(componentScale(item.scale) * 100)}
        type="number" min={MIN_COMPONENT_SCALE * 100} max={MAX_COMPONENT_SCALE * 100} step={1} />}
      {kind === 'groups' && <><Field label="Width" name="width" value={item.width} type="number" min={1} />
        <Field label="Height" name="height" value={item.height} type="number" min={1} /></>}
    </div></details>}
  </>;
}

function DrawingTools({ view }) {
  const tool = (name, icon, label, title) => <ToolButton tool={name} icon={icon} label={label} title={title} pressed={view.tools.name === name} />;
  return <div className="iso-rail">
    {!view.readOnly && <div className="insert-dock board-dock">
      <ToolButton action="library" className="component-tool" icon="plus" title="Find a component (/)"
        label="Find a component" aria-controls="library" aria-expanded={view.libraryOpen && view.tab === 'components'} />
    </div>}
    <div className="workspace-toolbar board-dock" role="group" aria-label="Diagram tools">
      {tool('select', 'cursor', 'Select', 'Select (V)')}
      {tool('hand', 'hand', 'Pan', 'Pan (H, Space or right-drag)')}
      {!view.readOnly && <>
        <i />
        {tool('connect', 'connection', 'Connect', 'Connect (C)')}
        {tool('note', 'note', 'Add note', 'Add note (T)')}
        {tool('group', 'group', 'Add group', 'Add group (G)')}
      </>}
      {tool('laser', 'laser', 'Laser pointer', 'Laser pointer (K)')}
      <i />
      <ToolButton action="toggle-layers" icon="layers" label="Layers" aria-controls="library" aria-expanded={view.libraryOpen && view.tab === 'layers'} />
    </div>
    <div className="history-controls board-dock" role="group" aria-label="History" hidden={view.readOnly}>
      <ToolButton action="undo" icon="undo" label="Undo" title="Undo (Ctrl+Z)" disabled={!view.tools.undo} />
      <ToolButton action="redo" icon="redo" label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!view.tools.redo} />
    </div>
  </div>;
}

function EmptyDiagram() {
  return <button className="empty-start" data-action="open-components">
    <svg className="empty-example" viewBox="0 0 224 118" aria-hidden="true">
      <path d="M43 82 112 46 181 82" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="4 5" strokeLinecap="round" />
      {['gateway', 'server', 'database'].map((type, index) =>
        <g key={type} transform={`translate(${43 + index * 69} ${index === 1 ? 52 : 88})`}>
          <path d="M-37 0 0-19 37 0V5L0 24-37 5Z" fill="var(--line)" />
          <path d="M-37 0 0-19 37 0 0 19Z" fill="var(--panel)" stroke="var(--line)" />
          <image href={componentAsset(type)} x="-31" y="-53" width="62" height="62" />
        </g>)}
    </svg>
    <span><Icon name="plus" />Add a component</span>
  </button>;
}

function Board({ view }) {
  return <main className="canvas-area" id="canvas-area" aria-label="Diagram canvas">
    <svg id="canvas" role="group" aria-label="Isometric diagram editor" tabIndex={0}>
      <g id="grid-layer" pointerEvents="none"><rect id="grid-viewport" fill="url(#iso-grid)" /></g>
      <g id="scene" />
      <g id="resize-handles" aria-hidden="true" />
      <g id="connection-preview" pointerEvents="none" className="connection-guide">
        <path fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />
        <circle r="4" fill="var(--accent)" stroke="#fff" strokeWidth="1.5" />
      </g>
      <g id="laser-trails" aria-hidden="true" pointerEvents="none" />
      <g id="selection-guides" pointerEvents="none"/>
      <PeerCursors peers={view.peers?.filter(p=>(p.view?.parent || '')===(view.parentId || ''))} scale={view.cursorScale} />
    </svg>
    {(view.parentId || view.following) && <div className="scene-nav board-dock">
      {view.parentId && <button data-action="outside"><ArrowLeft size={15}/>{view.parentName}</button>}
      {view.following && <button data-action="unfollow">Following {view.following} · Stop</button>}
    </div>}
    <button className="end-show" data-action="end-present">Exit presentation</button>
    <DrawingTools view={view} />
    <div className="canvas-empty" id="canvas-empty" hidden={!view.empty || view.libraryOpen || view.inspectorOpen}>
      {view.readOnly ? <strong>This board is empty</strong> : <EmptyDiagram />}
    </div>
    {(view.roomLoading || view.roomError) && <div className="canvas-empty shared-board-message">
      <strong>{view.roomError ? 'Unable to open this shared board' : 'Connecting to shared board…'}</strong>
      {view.roomError && <><span role="alert">{view.roomError}</span><a className="button button-secondary" href="/">Back to workspace</a></>}
    </div>}
    <div className="tool-hint" id="tool-hint" hidden={!view.tools.hint}>{view.tools.hint}</div>
    <div className="canvas-footer" aria-label="Canvas controls">
      {view.readOnly && <span className="view-only board-dock"><Lock size={14}/>View only</span>}
      <div className="canvas-options board-dock" role="group" aria-label="Canvas display">
        <ToolButton action="toggle-grid" icon="grid" label="Show isometric grid" title="Toggle isometric grid" disabled={view.readOnly} pressed={view.tools.grid} />
        <ToolButton action="toggle-minimap" icon="map" label="Show overview" title="Toggle overview" aria-controls="minimap" pressed={Boolean(view.map)} />
      </div>
      <div className="view-controls board-dock" role="group" aria-label="View controls">
        <ToolButton action="fit" icon="fit" label="Fit diagram" title="Fit diagram (F)" /><i />
        <ToolButton action="zoom-out" icon="minus" label="Zoom out" />
        <button className="zoom-value" id="zoom-value" data-action="zoom-reset" aria-label="Reset zoom" data-tooltip="Reset zoom">{view.zoom}</button>
        <ToolButton action="zoom-in" icon="plus" label="Zoom in" /><i />
        <ToolButton action="help" icon="help" label="Keyboard shortcuts" />
      </div>
    </div>
    <button className="minimap board-dock" id="minimap" data-action="fit" data-tooltip="Fit diagram (F)" aria-label="Minimap. Fit diagram." hidden={!view.map}>
      <svg viewBox="0 0 148 84" aria-hidden="true" /><span><Icon name="map" /> Overview</span>
    </button>
  </main>;
}

export default function Editor({ account, onSignOut, signingOut }) {
  const [view, setView] = useState(emptyView);
  useEffect(() => {
    let dispose;
    let stopped = false;
    queueMicrotask(() => {
      if (!stopped) dispose = mountEditor((patch) => flushSync(() => setView((state) => ({ ...state, ...patch }))), account);
    });
    return () => { stopped = true; dispose?.(); };
  }, []);

  return <div className="studio">
    <FileControls view={view} onSignOut={onSignOut} signingOut={signingOut} /><Library view={view} /><Board view={view} />
    <Properties panel={view.panel} open={view.inspectorOpen} />
    <div className="board-tooltip" id="board-tooltip" role="tooltip" hidden />
    <input type="file" id="diagram-file" accept=".json,.excalidraw,application/json" hidden />
    <input type="file" id="icon-file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden />
    <dialog className="dialog" id="dialog" aria-labelledby="dialog-title"><div id="dialog-content">
      {view.dialog && <div className="dialog-body"><header className="dialog-title"><h2 id="dialog-title">{view.dialog.title}</h2>
        <button className="icon-button" data-action="close-dialog" aria-label="Close dialog"><Icon name="close" /></button></header>
        {view.dialog.participants && <Participants view={view} />}{view.dialog.body}</div>}
    </div></dialog>
    <div className="toast" id="toast" role="status" hidden={!view.toast}>{view.toast}</div>
  </div>;
}
