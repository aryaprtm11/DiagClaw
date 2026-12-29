import { useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, Copy, Group, Lock, LockOpen, MessageCircle, Trash2, Ungroup } from 'lucide-react';
import { changeAccess, ownInvite, refreshInvite } from './collaboration.mjs';
import { GuestLink } from './BoardTools.jsx';
import { noteColors } from './whiteboard-model.mjs';

export function IconButton({ icon: Icon, label, active, ...props }) {
  return <button type="button" className="wb-icon" aria-label={label} title={label} aria-pressed={active} {...props}>
    <Icon size={18} strokeWidth={1.8} />
  </button>;
}

export function WhiteboardShare({ room, ready, peers, self, create, follow }) {
  const [invite, setInvite] = useState(() => room ? ownInvite(room.id) : '');
  const [status, setStatus] = useState('');
  async function issue() {
    try { setInvite(await refreshInvite(room.id)); setStatus(''); } catch (error) { setStatus(error.message); }
  }
  async function update(user, role) {
    try { await changeAccess(room.id, user.userId, role); setStatus(''); }
    catch (error) { setStatus(error.message); }
  }
  if (!room) return <div className="wb-dialog-form">
    <p>Create a shared copy to draw with other people and use comments.</p>
    <button className="button button-primary" disabled={!ready} onClick={create}>Create shared board</button>
  </div>;
  return <div className="wb-dialog-form">
    {room.owner && <>
      {invite && <label className="field">Invite link<input aria-label="Invite link" readOnly value={invite} onFocus={e => e.target.select()} /></label>}
      <div className="tool-row">
        <button onClick={issue}>{invite ? 'Replace invite' : 'Create invite'}</button>
        {invite && <button onClick={() => navigator.clipboard.writeText(invite).then(() => setStatus('Link copied.'),
          () => setStatus('Select the invite link to copy it.'))}>Copy invite</button>}
      </div>
    </>}
    <div className="wb-participants">
      {self && <div><strong>{self.name}</strong><span>You · {self.role}</span></div>}
      {[...new Map(peers.map(peer => [peer.userId, peer])).values()].map(peer => <div key={peer.userId}>
        <strong>{peer.name}</strong><button className="button button-secondary" onClick={() => follow(peer)}>Follow</button>
        {room.owner && peer.role !== 'owner'
          ? <select aria-label={'Access for ' + peer.name} value={peer.role} onChange={e => update(peer, e.target.value)}>
            <option value="view">View</option><option value="edit">Edit</option>
          </select> : <span>{peer.role}</span>}
      </div>)}
    </div>
    {status && <p role="status">{status}</p>}
    {room.owner && <GuestLink id={room.id} whiteboard />}
  </div>;
}

const colors = ['#2c333a', '#a23442', '#2860a4', '#1f795f', '#8a5635', '#e9ae32'];
const fills = ['none', '#ffffff', '#f9e7a5', '#cce7e5', '#d5e5fb', '#f4d3dc', '#e8dff6'];

function Swatches({ name, choices, value, change }) {
  return <div className="wb-swatches" role="group" aria-label={name}>
    {choices.map(tone => <button key={tone} type="button" className={'wb-swatch' + (tone === 'none' ? ' no-fill' : '')}
      title={name + ' ' + tone} aria-label={name + ' ' + tone} aria-pressed={value === tone}
      style={tone === 'none' ? undefined : { '--swatch': tone }} onClick={() => change(tone)} />)}
  </div>;
}

export function WhiteboardProperties({ selection, style, tool, change, editText, remove, duplicate, group, ungroup, toggleLock,
  arrange, align, comment, canEdit }) {
  const [expanded, setExpanded] = useState(true);
  const selected = selection[0];
  const value = selected || style;
  const locked = selection.length > 0 && selection.every(item => item.locked);
  const types = selection.length ? selection.map(item => item.type) : [tool];
  const note = types.every(type => type === 'sticky');
  const ink = types.some(type => type !== 'image');
  const fill = types.some(type => ['select', 'frame', 'rectangle', 'ellipse', 'diamond', 'sticky', 'stencil'].includes(type));
  const labels = types.some(type => !['image', 'pen', 'highlight', 'format'].includes(type));
  return <aside className="wb-properties" aria-label="Whiteboard properties">
    <button type="button" className="wb-props-title" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {selection.length > 1 ? selection.length + ' selected' : note ? 'Sticky note' : selected ? selected.symbol?.name || selected.type : 'Tool style'} <span>{expanded ? '−' : '+'}</span>
    </button>
    {expanded && <>
      {canEdit && !locked && <>
        {note && <div className="wb-property"><span>Paper</span><Swatches name="Paper" choices={[...new Set([...noteColors, '#ffffff', 'none', value.fill])]} value={value.fill} change={fill => change({ fill })} /></div>}
        {ink && <div className="wb-property"><span>{note ? 'Text' : 'Stroke'}</span><Swatches name={note ? 'Text' : 'Stroke'} choices={colors} value={value.stroke} change={stroke => change({ stroke })} /></div>}
        {fill && !note && <div className="wb-property"><span>Fill</span><Swatches name="Fill" choices={fills} value={value.fill} change={fill => change({ fill })} /></div>}
        {ink && (!note || value.dashed || value.fill === 'none') && <label className="wb-property wb-property-row">Width
          <select value={value.strokeWidth} onChange={e => change({ strokeWidth: Number(e.target.value) })}>
            {[...new Set([1, 2, 3, 5, 8, 12, 19, value.strokeWidth])].sort((a,b) => a-b).map(width => <option key={width} value={width}>{width} px</option>)}
          </select>
        </label>}
        {labels && <label className="wb-property wb-property-row">Text size
          <select value={value.fontSize} onChange={e => change({ fontSize: Number(e.target.value) })}>
            {[...new Set([14, 18, 24, 32, 44, 56, value.fontSize])].sort((a,b) => a-b).map(size => <option key={size} value={size}>{size} px</option>)}
          </select>
        </label>}
        {ink && <div className="wb-style-options">
          {labels && <button type="button" aria-pressed={value.bold} onClick={() => change({ bold: !value.bold })}>Bold</button>}
          {types.some(type => type !== 'text' && type !== 'image') &&
            <button type="button" aria-pressed={value.dashed} onClick={() => change({ dashed: !value.dashed })}>Dashed</button>}
          {types.some(type => ['select', 'rectangle', 'ellipse'].includes(type)) &&
            <button type="button" aria-pressed={value.sketch} onClick={() => change({ sketch: !value.sketch })}>Sketch</button>}
        </div>}
        <label className="wb-property wb-property-row">Opacity
          <select value={value.opacity} onChange={e => change({ opacity: Number(e.target.value) })}>
            {[...new Set([.25, .5, .75, 1, value.opacity])].sort((a,b) => a-b).map(opacity => <option key={opacity} value={opacity}>{Math.round(opacity * 100)}%</option>)}
          </select>
        </label>
      </>}
      {selected && <div className="wb-selection-actions">
        {canEdit && <>
          <IconButton icon={locked ? LockOpen : Lock} label={locked ? 'Unlock selection' : 'Lock selection'} onClick={toggleLock} />
          <IconButton icon={Copy} label="Duplicate selection" onClick={duplicate} />
          {!locked && <>
            <IconButton icon={ArrowUpToLine} label="Bring to front" onClick={() => arrange(true)} />
            <IconButton icon={ArrowDownToLine} label="Send to back" onClick={() => arrange(false)} />
            {selection.length > 1 && <IconButton icon={Group} label="Group selection" onClick={group} />}
            {selection.some(item => item.group) && <IconButton icon={Ungroup} label="Ungroup selection" onClick={ungroup} />}
            <IconButton icon={Trash2} label="Delete selection" onClick={remove} />
            {selection.length === 1 && labels && !selected.format &&
              <button className="wb-text-action" onClick={() => editText(selected)}>Edit text</button>}
          </>}
        </>}
        {selection.length === 1 && selected.format &&
          <button className="wb-text-action" onClick={() => editText(selected)}>
            {canEdit && !locked ? 'Edit format' : 'Preview format'}
          </button>}
        {selection.length === 1 && <IconButton icon={MessageCircle} label="Object comments" onClick={() => comment(selected)} />}
      </div>}
      {canEdit && !locked && selection.length > 1 && <label className="wb-property wb-property-row">Arrange
        <select value="" onChange={event => align(event.target.value)}>
          <option value="" disabled>Align</option>
          <option value="left">Left edges</option>
          <option value="center">Horizontal centers</option>
          <option value="top">Top edges</option>
          <option value="middle">Vertical centers</option>
          {selection.length >= 3 && <>
            <option value="columns">Space horizontally</option>
            <option value="rows">Space vertically</option>
          </>}
        </select>
      </label>}
    </>}
  </aside>;
}
