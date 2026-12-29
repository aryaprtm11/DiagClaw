import { useEffect, useRef, useState } from 'react';
import { Download, Mic, Play, Plus, Square, Trash2 } from 'lucide-react';
import { emptyRow, FORMAT_COLUMNS, FORMAT_ROWS, formats, KANBAN_STAGES, normalizeFormat, timelineRows } from './format-data.mjs';
import { formatArt } from './format-art.mjs';
import { IconButton } from './WhiteboardPanels.jsx';

const editableColumns = new Set(['table', 'matrix', 'journey']);
const previewable = new Set(['prototype', 'slides', 'talktrack']);
const operations = {
  outline: 'Notes to outline',
  table: 'Notes to table',
  slides: 'Notes to slides'
};

function updateRow(rows, id, index, value) {
  return rows.map(row => row.id === id ? { ...row, cells: row.cells.map((cell, i) => index === i ? value : cell) } : row);
}

function csvFile(title, data) {
  const cell = value => {
    const safe = /^[\s]*[=+@-]|^[\t\r]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const csv = [data.columns, ...data.rows.map(row => row.cells)].map(line => line.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (title.replace(/[<>:"/\\|?*]+/g, '-').trim() || 'table') + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function GridEditor({ value, setValue, readOnly }) {
  const { rows, columns, kind } = value;
  function setCell(id, column, text) {
    setValue({ ...value, rows: updateRow(rows, id, column, text) });
  }
  function paste(event, rowIndex, columnIndex) {
    const content = event.clipboardData.getData('text/plain');
    if (readOnly || kind !== 'table' || !/[\t\n]/.test(content.trimEnd())) return;
    event.preventDefault();
    const block = content.trimEnd().split(/\r?\n/).map(line => line.split('\t'));
    const next = structuredClone(rows);
    for (const [dy, cells] of block.entries()) {
      const y = rowIndex + dy;
      if (y >= FORMAT_ROWS) break;
      next[y] ||= emptyRow(columns);
      for (const [dx, cell] of cells.entries()) {
        const x = columnIndex + dx;
        if (x >= columns.length) break;
        next[y].cells[x] = cell.slice(0, 400);
      }
    }
    setValue({ ...value, rows: next });
  }
  function addColumn() {
    setValue({ ...value, columns: [...columns, 'Column ' + (columns.length + 1)],
      rows: rows.map(row => ({ ...row, cells: [...row.cells, ''] })) });
  }
  function deleteColumn(index) {
    setValue({ ...value, columns: columns.filter((_, i) => i !== index),
      rows: rows.map(row => ({ ...row, cells: row.cells.filter((_, i) => i !== index) })) });
  }
  return <>
    <div className="wb-format-grid">
      <table>
        <thead><tr>
          {columns.map((label, i) => <th key={i}>
            {editableColumns.has(kind) && !readOnly
              ? <div className="wb-format-column"><input aria-label={'Column ' + (i + 1) + ' heading'} value={label} maxLength={60}
                onChange={event => setValue({ ...value, columns: columns.map((column, j) => i === j ? event.target.value : column) })} />
                {kind !== 'matrix' && columns.length > 1 && <IconButton icon={Trash2} label={'Remove column ' + (i + 1)} onClick={() => deleteColumn(i)} />}
              </div> : label}
          </th>)}
          {!readOnly && kind !== 'matrix' && <th scope="col"><span className="visually-hidden">Row actions</span></th>}
        </tr></thead>
        <tbody>
          {rows.map(({ id, cells }, i) => <tr key={id}>
            {columns.map((label, col) => {
              const field = 'Row ' + (i + 1) + ', ' + (label || 'Column ' + (col + 1));
              return <td key={col}>
                {kind === 'kanban' && col === 1 ? <select aria-label={field} disabled={readOnly} value={cells[col] || KANBAN_STAGES[0]}
                  onChange={event => setCell(id, col, event.target.value)}>
                  {KANBAN_STAGES.map(stage => <option key={stage}>{stage}</option>)}
                </select> : <input aria-label={field} readOnly={readOnly} value={cells[col] || ''}
                  type={kind === 'timeline' && [1, 2].includes(col) ? 'date' : 'text'}
                  maxLength={400} onPaste={event => paste(event, i, col)} onChange={event => setCell(id, col, event.target.value)} />}
              </td>;
            })}
            {!readOnly && kind !== 'matrix' && <td>
              <IconButton icon={Trash2} label={'Remove row ' + (i + 1)} onClick={() => setValue({ ...value, rows: rows.filter(row => row.id !== id) })}/>
            </td>}
          </tr>)}
        </tbody>
      </table>
    </div>
    {!readOnly && kind !== 'matrix' && <div className="wb-format-controls">
      <button type="button" className="button button-secondary" disabled={rows.length >= FORMAT_ROWS}
        onClick={() => setValue({ ...value, rows: [...rows, emptyRow(columns, kind === 'kanban' ? ['', KANBAN_STAGES[0]] : [])] })}>
        <Plus size={15} />{kind === 'slides' ? 'Add slide' : kind === 'prototype' ? 'Add screen' : kind === 'kanban' ? 'Add card' : 'Add row'}
      </button>
      {editableColumns.has(kind) && <button type="button" className="button button-secondary"
        disabled={columns.length >= FORMAT_COLUMNS} onClick={addColumn}><Plus size={15} />Add column</button>}
    </div>}
  </>;
}

function FormatPlayer({ value, title, frames, goTo }) {
  const stage = useRef(null);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState('');
  const last = Math.max(0, value.rows.length - 1);
  const active = value.rows[Math.min(index, last)];
  if (value.kind === 'talktrack') {
    const target = frames.find(frame => frame.id === value.target);
    return <div className="wb-format-player">
      <div className="wb-format-player-copy">
        <strong>{title}</strong><p>{value.body || 'No narration notes.'}</p>
        {value.audio && <audio aria-label="Recorded narration" controls src={value.audio} preload="metadata" />}
        {target && <button type="button" className="button button-secondary" onClick={() => goTo(target)}>Go to {target.text || 'frame'}</button>}
      </div>
    </div>;
  }
  const [heading, body, action, target] = active?.cells || [];
  function follow() {
    const next = value.rows.findIndex(row => row.cells[0].trim().toLowerCase() === (target || '').trim().toLowerCase());
    if (next < 0) { setStatus('Choose a matching screen name in the Next screen column.'); return; }
    setStatus('');
    setIndex(next);
  }
  return <div ref={stage} className={'wb-format-player wb-player-' + value.kind} onKeyDown={event => {
    if (value.kind !== 'slides' || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    setIndex(index => Math.max(0, Math.min(last, index + (event.key === 'ArrowLeft' ? -1 : 1))));
  }}>
    <div className="wb-format-player-copy">
      <small>{value.kind === 'prototype' ? 'Prototype' : 'Slide ' + (Math.min(index, last) + 1) + ' of ' + value.rows.length}</small>
      <strong>{heading || 'Nothing to preview yet'}</strong>
      <p>{body}</p>
      {value.kind === 'prototype' && action && <button type="button" className="button button-primary" onClick={follow}>{action}</button>}
      {status && <p role="alert">{status}</p>}
    </div>
    <div className="wb-format-controls">
      <button type="button" className="button button-secondary" disabled={index === 0} onClick={() => { setIndex(0); setStatus(''); }}>
        {value.kind === 'slides' ? 'First slide' : 'Restart'}
      </button>
      {value.kind === 'slides' && <>
        <button type="button" className="button button-secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>
        <button type="button" className="button button-secondary" disabled={index >= last} onClick={() => setIndex(index + 1)}>Next</button>
        <button type="button" className="button button-secondary" onClick={() => {
          if (document.fullscreenElement === stage.current) document.exitFullscreen().catch(() => {});
          else stage.current.requestFullscreen?.().catch(() => {});
        }}>Toggle fullscreen</button>
      </>}
    </div>
  </div>;
}

function KanbanPreview({ value, setValue, readOnly }) {
  const activeDrag = useRef('');
  function stageOf(row) {
    return KANBAN_STAGES.includes(row.cells[1]) ? row.cells[1] : KANBAN_STAGES[0];
  }
  function move(id, stage) {
    if (!readOnly && id) setValue({ ...value, rows: updateRow(value.rows, id, 1, stage) });
  }
  return <div className="wb-format-kanban">
    {KANBAN_STAGES.map(stage => <section key={stage} aria-label={stage}
      onDragOver={event => { if (activeDrag.current) event.preventDefault(); }}
      onDrop={event => { if (activeDrag.current) { event.preventDefault(); move(activeDrag.current, stage); activeDrag.current = ''; } }}>
      <h3>{stage}</h3>
      {value.rows.filter(row => row.cells[0]?.trim() && stageOf(row) === stage).map(row =>
        <article key={row.id} draggable={!readOnly}
          onDragStart={event => {
            activeDrag.current = row.id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-diagclaw-card', row.id);
          }}
          onDragEnd={() => { activeDrag.current = ''; }}>
          <strong>{row.cells[0]}</strong>
          {row.cells[2] && <small>{row.cells[2]}</small>}
          {!readOnly && <select aria-label={'Move ' + row.cells[0]} value={stage} onChange={event => move(row.id, event.target.value)}>
            {KANBAN_STAGES.map(lane => <option key={lane}>{lane}</option>)}
          </select>}
        </article>)}
    </section>)}
  </div>;
}

function Narration({ value, setValue, frames, readOnly, onRecording }) {
  const recorder = useRef(null);
  const stream = useRef(null);
  const stopAt = useRef(null);
  const alive = useRef(true);
  const starting = useRef(false);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      onRecording(false);
      clearTimeout(stopAt.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach(track => track.stop());
    };
  }, []);
  async function record() {
    if (starting.current || recording) return;
    starting.current = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Microphone recording needs HTTPS or localhost and a supported browser.');
      const source = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) { source.getTracks().forEach(track => track.stop()); return; }
      stream.current = source;
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
      const audio = new MediaRecorder(source, { audioBitsPerSecond: 48_000, ...(mimeType && { mimeType }) });
      recorder.current = audio;
      const chunks = [];
      audio.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
      audio.addEventListener('stop', () => {
        clearTimeout(stopAt.current);
        source.getTracks().forEach(track => track.stop());
        if (!alive.current) return;
        const file = new Blob(chunks, { type: audio.mimeType || chunks[0]?.type });
        function finished() { setRecording(false); onRecording(false); }
        if (!file.size || file.size > 680_000) { setMessage('Record a shorter narration.'); finished(); return; }
        const reader = new FileReader();
        reader.onload = () => {
          if (!alive.current) return;
          setValue(previous => ({ ...previous, audio: reader.result }));
          finished();
        };
        reader.onerror = () => { if (alive.current) { setMessage('Could not save the recording.'); finished(); } };
        reader.readAsDataURL(file);
      }, { once: true });
      audio.start();
      setRecording(true);
      onRecording(true);
      setMessage('');
      stopAt.current = setTimeout(() => { if (audio.state === 'recording') audio.stop(); }, 70_000);
    } catch (error) {
      stream.current?.getTracks().forEach(track => track.stop());
      if (alive.current) setMessage(error.message);
    } finally {
      starting.current = false;
    }
  }
  return <div className="wb-format-narration">
    {value.audio && <audio aria-label="Recorded narration" controls src={value.audio} preload="metadata" />}
    {!readOnly && <div className="wb-format-controls">
      {recording ? <button type="button" className="button button-secondary" onClick={() => recorder.current?.stop()}><Square size={15} />Stop recording</button>
        : <button type="button" className="button button-secondary" onClick={record}><Mic size={15} />{value.audio ? 'Record again' : 'Record narration'}</button>}
      {value.audio && !recording && <button type="button" className="button button-secondary"
        onClick={() => setValue(previous => ({ ...previous, audio: undefined }))}>Remove recording</button>}
    </div>}
    {message && <p role="alert">{message}</p>}
    <label className="field">Linked frame<select value={value.target || ''} disabled={readOnly}
      onChange={event => setValue({ ...value, target: event.target.value })}>
      <option value="">Choose a frame</option>
      {frames.map(frame => <option key={frame.id} value={frame.id}>{frame.text || 'Untitled frame'}</option>)}
    </select></label>
  </div>;
}

export default function WhiteboardFormatEditor({ item, readOnly, save, run, startInPreview, frames, goTo }) {
  const [title, setTitle] = useState(item.text);
  const [value, setValue] = useState(() => structuredClone(item.format));
  const [tab, setTab] = useState(startInPreview || readOnly ? 'preview' : 'edit');
  const [status, setStatus] = useState('');
  const [recording, setRecording] = useState(false);
  const { kind } = value;
  function runFlow() {
    try {
      const count = run(title, normalizeFormat(value));
      setStatus('Updated ' + count + (count === 1 ? ' format.' : ' formats.'));
    } catch (error) {
      setStatus(error.message);
    }
  }
  const invalidDates = kind === 'timeline' && timelineRows(value).length !== value.rows.filter(row => row.cells.some(cell => cell.trim())).length;
  const draft = { ...item, x: 0, y: 0, width: formats[kind].width, height: formats[kind].height, text: title, format: value };
  return <div className="wb-format-editor">
    <div className="wb-format-controls">
      {!readOnly && <button type="button" className="button button-secondary" aria-pressed={tab === 'edit'} onClick={() => setTab('edit')}>Edit</button>}
      <button type="button" className="button button-secondary" aria-pressed={tab === 'preview'} disabled={recording} onClick={() => setTab('preview')}>Preview</button>
      {kind === 'table' && <button type="button" className="button button-secondary" onClick={() => csvFile(title, value)}><Download size={15}/>CSV</button>}
    </div>
    {tab === 'preview' ? (previewable.has(kind)
      ? <FormatPlayer value={value} title={title} frames={frames} goTo={goTo}/>
      : kind === 'doc' ? <article className="wb-format-document"><strong>{title}</strong><p>{value.body || 'This document is empty.'}</p></article>
      : kind === 'kanban' ? <KanbanPreview value={value} setValue={setValue} readOnly={readOnly}/>
      : <svg className="wb-format-preview" viewBox={'0 0 ' + draft.width + ' ' + draft.height}
          aria-label={title} dangerouslySetInnerHTML={{ __html: formatArt(draft) }}/>) : <fieldset>
      <label className="field">Title<input name="format-title" value={title} maxLength={80} onChange={event => setTitle(event.target.value)} /></label>
      {value.columns.length > 0 && <GridEditor value={value} setValue={setValue} readOnly={readOnly} />}
      {invalidDates && <p className="wb-format-warning">Add valid dates and make sure the end date follows the start.</p>}
      {kind === 'flow' && <label className="field">Operation<select value={value.operation}
        onChange={event => setValue({ ...value, operation: event.target.value })}>
        {Object.entries(operations).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label>}
      {kind === 'flow' && <p>Use arrows to connect input → step → output. Running updates the connected output.</p>}
      {['doc', 'talktrack'].includes(kind)
        ? <label className="field">{kind === 'talktrack' ? 'Narration notes' : 'Document'}
          <textarea rows={kind === 'doc' ? 12 : 5} maxLength={12000} value={value.body}
            onChange={event => setValue({ ...value, body: event.target.value })} />
        </label> : null}
      {kind === 'talktrack' && <Narration value={value} setValue={setValue} frames={frames} readOnly={readOnly} onRecording={setRecording} />}
    </fieldset>}
    {!readOnly && <div className="wb-format-controls wb-format-actions">
      {kind === 'flow' && <button type="button" className="button button-secondary" onClick={runFlow}><Play size={15}/>Run flow</button>}
      <button type="button" className="button button-primary" disabled={recording} onClick={() => save(title, normalizeFormat(value))}>Save format</button>
    </div>}
    {status && <p role="status">{status}</p>}
  </div>;
}
