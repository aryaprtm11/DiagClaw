import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Ellipsis, Expand, FileJson, FileText, History, Image, Keyboard, LogOut, Minus, Play, Plus, Scan, Search,
  SlidersHorizontal, Timer, Users, X } from 'lucide-react';
import ThemeButton from './ThemeButton.jsx';
import BoardTypeChoices from './BoardTypeChoices.jsx';
import BoardMenu from './BoardMenu.jsx';
import { local } from './storage.mjs';
import { Comments, Timeline } from './BoardTools.jsx';
import { MAX_BYTES } from './core.mjs';
import { createSharedBoard, sharedEditor } from './collaboration.mjs';
import { createLaserPointer } from './laser-pointer.mjs';
import { boardBounds, boxTypes, isWhiteboard, linePoints, makeObject, MAX_OBJECTS, normalizeObjects,
  noteColors, objectBounds, removeWhiteboardObjects, signed, sortedObjects } from './whiteboard-model.mjs';
import { noteLayout, whiteboardArt } from './whiteboard-art.mjs';
import { useWhiteboard } from './useWhiteboard.mjs';
import { selectedGroup, useWhiteboardInteractions } from './whiteboard-interactions.mjs';
import { IconButton, WhiteboardProperties, WhiteboardShare } from './WhiteboardPanels.jsx';
import { useWorkshop, WhiteboardWorkshop } from './WhiteboardWorkshop.jsx';
import WhiteboardToolbar from './WhiteboardToolbar.jsx';
import WhiteboardFormatEditor from './WhiteboardFormatEditor.jsx';
import WhiteboardShapeLibrary from './WhiteboardShapeLibrary.jsx';
import { formats } from './format-data.mjs';
import { insertWhiteboardFormat, runWhiteboardFlow } from './whiteboard-formats.mjs';
import { freehandTools, penTools } from './whiteboard-freehand.mjs';
import './whiteboard.css';

const shortcuts = { v: 'select', h: 'pan', p: 'pen', m: 'highlight', r: 'rectangle', o: 'ellipse',
  d: 'diamond', l: 'line', a: 'arrow', t: 'text', n: 'sticky', f: 'frame', e: 'eraser', k: 'laser',
  s: 'smart', q: 'lasso' };
const defaultCamera = { x: 0, y: 0, zoom: 1 };
const defaultStyle = { stroke: '#2c333a', fill: '#ffffff', strokeWidth: 2, fontSize: 18, opacity: 1, bold: false, dashed: false, sketch: false };
const colors = ['#b33445', '#3472a7', '#448162', '#8872ac', '#b56c36', '#36878a'];
const toolNames = { pen: 'Draw freely', frame: 'Drag a frame around your work', arrow: 'Drag between objects to connect them',
  text: 'Click to write', sticky: 'Click to add a note', eraser: 'Drag over objects to erase them',
  'partial-eraser': 'Erase part of a pen or highlighter stroke', lasso: 'Draw a loop around objects to select them',
  smart: 'Sketch an ellipse, rectangle, diamond or line' };

function editedHeight(item, text) {
  if (item.type === 'sticky') return noteLayout(item, text).height;
  const lines = text.split('\n').reduce((count, line) => count + Math.max(1,
    Math.ceil(line.length * item.fontSize * .64 / Math.max(16, item.width - 22))), 0);
  return Math.max(item.height, lines * item.fontSize * 1.28 + 21);
}

function NoteEditor({ item, camera, size, input }) {
  const zoom = Math.max(13 / item.fontSize, Math.min(64 / item.fontSize, camera.zoom));
  const width = Math.min(size.width - 16, Math.max(120, item.width * zoom));
  const layout = noteLayout({ ...item, width: width / zoom }, input.value);
  const height = Math.min(size.height - 32, layout.height * zoom);
  const left = (item.x - camera.x) * camera.zoom + size.width / 2;
  const top = (item.y - camera.y) * camera.zoom + size.height / 2;
  const markup = useMemo(() => whiteboardArt([{ ...item, text: '', x: 0, y: 0,
    width: width / zoom, height: height / zoom }]), [item, width, height, zoom]);
  return <div className="wb-note-editor" style={{ width, height,
    left: Math.max(8, Math.min(size.width - width - 8, left)), top: Math.max(8, Math.min(size.height - height - 16, top)) }}>
    <svg aria-hidden="true" className="wb-art" viewBox={`0 0 ${width / zoom} ${height / zoom}`} dangerouslySetInnerHTML={{ __html: markup }}/>
    <textarea {...input} style={{ fontSize: item.fontSize * zoom, fontWeight: item.bold ? 700 : 400,
      color: item.fill === 'none' && item.stroke === defaultStyle.stroke ? 'var(--wb-ink)' : item.stroke,
      paddingInline: layout.padding * zoom, paddingBlock: Math.max(0, Math.floor((height - layout.content * zoom) / 2)) }}/>
  </div>;
}

export default function Whiteboard({ initial, room, account, onSignOut, signingOut }) {
  const canvas = useRef(null);
  const studio = useRef(null);
  const laserLayer = useRef(null);
  const laser = useRef(null);
  const dialog = useRef(null);
  const fileInput = useRef(null);
  const editingElement = useRef(null);
  const copied = useRef([]);
  const toastTimer = useRef();
  const [toast, setToast] = useState('');
  const [size, setSize] = useState({ width: 960, height: 640 });
  const [camera, setCamera] = useState(defaultCamera);
  const [tool, setTool] = useState('select');
  const [shapeChoice, setShapeChoice] = useState(null);
  const armedShape = shapeChoice && (tool === 'stencil' || tool === 'stencil-image' || shapeChoice.native === tool || shapeChoice.line?.type === tool)
    ? shapeChoice : null;
  const [style, setStyle] = useState(defaultStyle);
  const [noteStyle, setNoteStyle] = useState({ ...defaultStyle, fill: noteColors[0] });
  const [penStyle, setPenStyle] = useState(defaultStyle);
  const [highlightStyle, setHighlightStyle] = useState({ ...defaultStyle, stroke: '#e9ae32', opacity: .42, strokeWidth: 19 });
  const [eraserSize, setEraserSize] = useState(22);
  const activeStyle = tool === 'sticky' ? noteStyle : tool === 'highlight' ? highlightStyle : penTools.includes(tool) ? penStyle : style;
  const [selection, setSelection] = useState(new Set());
  const [space, setSpace] = useState(false);
  const [snap, setSnap] = useState(false);
  const [propertyPanel, setPropertyPanel] = useState(null);
  const [layerPanel, setLayerPanel] = useState(false);
  const [map, setMap] = useState(false);
  const [search, setSearch] = useState('');
  const [following, setFollowing] = useState('');
  const [presenting, setPresenting] = useState(false);
  const [activeFrame, setActiveFrame] = useState(0);
  const [modal, setModal] = useState(null);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [selectionOnly, setSelectionOnly] = useState(false);
  const notify = useCallback(message => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  }, []);
  const session = useWhiteboard(initial, room, account, notify, laser);
  const { board, current, canEdit, live, peers, self, status, commit, step, history, recovery } = session;
  const workshop = useWorkshop(board?.id, room, notify);
  const objects = board?.objects || [];
  const chosen = objects.filter(item => selection.has(item.id));
  const showProperties = propertyPanel ?? (tool === 'select' && chosen.length > 0 && size.width > 720);
  const frames = sortedObjects(objects).filter(item => item.type === 'frame');
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  function updateTool(name) {
    if (name === 'shape-library') {
      if (canEdit && board && !presenting) setModal('shape-library');
      return;
    }
    if (name === 'image') return fileInput.current.click();
    setShapeChoice(null);
    setTool(name);
  }
  function armShape(entry) {
    if (!canEdit) return;
    setShapeChoice(entry);
    setTool(entry.native || entry.line?.type || (entry.image ? 'stencil-image' : 'stencil'));
    closeModal();
    canvas.current?.focus({ preventScroll: true });
  }
  function closeModal() {
    setModal(null);
    dialog.current?.close();
  }
  function nextOrder() {
    return Math.max(0, ...current.current.objects.map(item => item.order)) + 1;
  }
  function addObjects(items, select = true, summary = 'Add objects') {
    if (!canEdit || !items.length || !current.current) return false;
    if (current.current.objects.length + items.length > MAX_OBJECTS) {
      notify('This whiteboard holds up to ' + MAX_OBJECTS + ' objects.');
      return false;
    }
    const success = commit(draft => { draft.objects.push(...items); }, summary);
    if (success && select) setSelection(new Set(items.map(item => item.id)));
    return success;
  }
  function startText(item, isNew = false) {
    if (item.format) {
      setModal({ kind: 'format', item, name: formats[item.format.kind].label });
      return;
    }
    if (!canEdit || item.locked || item.type === 'image') return;
    setEditing({ item, isNew, value: item.text || '' });
    if (!isNew) setSelection(new Set([item.id]));
  }
  function finishText(value) {
    if (!editing) return;
    const { item, isNew } = editing;
    const text = value.trim();
    setEditing(null);
    if (!isNew) {
      commit(draft => {
        const target = draft.objects.find(object => object.id === item.id);
        if (!target || target.locked) return;
        target.text = text;
        if (['text', 'sticky'].includes(target.type) && text) target.height = editedHeight(target, text);
      }, 'Edit text');
    } else if (text || item.type === 'sticky') {
      const height = editedHeight(item, text);
      addObjects([{ ...item, text, height }], true, 'Add ' + item.type);
    }
  }

  const interactions = useWhiteboardInteractions({ canvas, camera, setCamera, size, objects, selection, setSelection,
    tool, setTool, shapeChoice: armedShape, space, canEdit: canEdit && !presenting && Boolean(board), snapEnabled: snap, style: activeStyle,
    eraserSize, notify, commit, addObjects, nextOrder, startText, laser, live, stopFollow: () => setFollowing('') });

  const editingNote = editing?.item.type === 'sticky' ? editing.item : null;
  const artwork = useMemo(() => {
    const preview = interactions.preview;
    const display = objects.flatMap(item => {
      if (preview?.hidden?.has(item.id)) return [];
      if (preview?.fragments?.has(item.id)) {
        return preview.fragments.get(item.id).map((points, i) => ({ ...item, id: i === 0 ? item.id : 'cut-' + item.id + '-' + i, points }));
      }
      return [preview?.patches?.has(item.id) ? { ...item, ...preview.patches.get(item.id) } : item];
    });
    if (preview?.add) display.push(preview.add);
    const visible = editingNote ? display.filter(item => item.id !== editingNote.id) : display;
    return { display, markup: whiteboardArt(visible, { interactive: true, all: display }) };
  }, [objects, interactions.preview, editingNote]);
  const dimensions = useMemo(() => new Map(artwork.display.map(item => [item.id, item])), [artwork]);
  const frame = activeFrame >= 0 ? frames[activeFrame] : null;

  function fit(items = objects) {
    const { x, y, width, height } = boardBounds(items, objects);
    const zoom = items.length ? Math.max(.12, Math.min(1.6, (size.width - 110) / (width + 70), (size.height - 100) / (height + 80))) : 1;
    const next = { x: x + width / 2, y: y + height / 2, zoom };
    setFollowing('');
    setCamera(next);
    interactions.fly(next);
  }
  const didFit = useRef(false);
  useEffect(() => {
    if (!board || didFit.current) return;
    didFit.current = true;
    fit();
  }, [board]);

  useEffect(() => {
    const surface = canvas.current;
    const observer = new ResizeObserver(() => setSize({ width: surface.clientWidth, height: surface.clientHeight }));
    observer.observe(surface);
    laser.current = createLaserPointer(laserLayer.current, () => cameraRef.current.zoom);
    return () => { observer.disconnect(); laser.current.clear(); };
  }, []);
  useEffect(() => {
    const surface = canvas.current;
    function wheel(event) {
      event.preventDefault();
      setFollowing('');
      const view = cameraRef.current;
      const box = surface.getBoundingClientRect();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height : 1;
      const local = { x: event.clientX - box.left, y: event.clientY - box.top };
      let next;
      if (event.ctrlKey || event.metaKey) {
        const zoom = Math.max(.12, Math.min(3, view.zoom * Math.exp(-event.deltaY * units * .0025)));
        const delta = 1 / view.zoom - 1 / zoom;
        next = { zoom, x: signed(view.x + (local.x - box.width / 2) * delta),
          y: signed(view.y + (local.y - box.height / 2) * delta) };
      } else {
        const horizontal = event.shiftKey && !event.deltaX;
        next = { ...view, x: signed(view.x + (horizontal ? event.deltaY : event.deltaX) * units / view.zoom),
          y: signed(view.y + (horizontal ? 0 : event.deltaY) * units / view.zoom) };
      }
      setCamera(next);
      live.current?.cursor({ x: next.x, y: next.y, visible: false, view: { ...next, parent: '' } });
    }
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => surface.removeEventListener('wheel', wheel);
  }, [live]);
  useEffect(() => {
    if (!following) return;
    const peer = peers.find(member => member.userId === following);
    if (!peer) setFollowing('');
    else if (peer.view) {
      const { x, y, zoom } = peer.view;
      setCamera({ x, y, zoom });
    }
  }, [peers, following]);
  useEffect(() => {
    if (room && self) interactions.fly(cameraRef.current);
  }, [self, room]);
  useEffect(() => {
    if (editing) editingElement.current?.focus({ preventScroll: true });
  }, [editing?.item.id]);
  useEffect(() => {
    if (!canEdit) { setEditing(null); interactions.cancel(); }
  }, [canEdit]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => {
    document.title = (board?.name || 'Whiteboard') + ' — DiagClaw';
  }, [board?.name]);
  useEffect(() => {
    if (modal && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [modal]);

  function changeSelection(patch, summary = 'Change style', includeLocked = false) {
    return commit(draft => {
      draft.objects = draft.objects.map(item => {
        if (!selection.has(item.id) || (!includeLocked && item.locked)) return item;
        const updated = { ...item, ...patch };
        if (updated.type === 'sticky' && updated.text && ('fontSize' in patch || 'bold' in patch)) {
          updated.height = noteLayout(updated).height;
        }
        return updated;
      });
    }, summary);
  }
  function changeStyle(patch) {
    if (chosen.length && tool === 'select') changeSelection(patch);
    else if (tool === 'sticky') setNoteStyle(prev => ({ ...prev, ...patch }));
    else if (tool === 'highlight') setHighlightStyle(prev => ({ ...prev, ...patch }));
    else if (penTools.includes(tool)) setPenStyle(prev => ({ ...prev, ...patch }));
    else setStyle(prev => ({ ...prev, ...patch }));
  }
  function alignSelection(mode) {
    const items = chosen.filter(item => boxTypes.includes(item.type) && !item.locked);
    if (items.length < 2) return;
    const horizontal = ['left', 'center', 'columns'].includes(mode);
    const axis = horizontal ? 'x' : 'y';
    const dimension = horizontal ? 'width' : 'height';
    const distribute = mode === 'columns' || mode === 'rows';
    const ordered = items.sort((a, b) => a[axis] - b[axis]);
    const positions = new Map();
    if (distribute) {
      if (items.length < 3) return;
      const left = ordered[0][axis], right = ordered.at(-1)[axis] + ordered.at(-1)[dimension];
      const span = ordered.reduce((sum, item) => sum + item[dimension], 0);
      const gap = (right - left - span) / (ordered.length - 1);
      let at = left;
      for (const item of ordered) {
        positions.set(item.id, at);
        at += item[dimension] + gap;
      }
    } else {
      const left = ordered[0][axis];
      const right = Math.max(...ordered.map(item => item[axis] + item[dimension]));
      const centered = mode === 'center' || mode === 'middle';
      for (const item of ordered) positions.set(item.id, centered ? (left + right - item[dimension]) / 2 : left);
    }
    commit(draft => {
      for (const item of draft.objects) {
        if (!item.locked && positions.has(item.id)) item[axis] = positions.get(item.id);
      }
    }, distribute ? 'Space objects' : 'Align objects');
  }
  function remove() {
    if (commit(draft => { draft.objects = removeWhiteboardObjects(draft.objects, selection); }, 'Delete objects')) {
      setSelection(new Set());
    }
  }
  function cloneItems(items, position) {
    if (!items.length) return;
    const ids = new Map(items.map(item => [item.id, crypto.randomUUID()]));
    const groupIds = new Map();
    const bounds = boardBounds(items, objects);
    const dx = position ? position.x - bounds.x : 24;
    const dy = position ? position.y - bounds.y : 24;
    const order = nextOrder();
    const byId = new Map(objects.map(item => [item.id, item]));
    const copies = items.map((item, index) => {
      if (item.group && !groupIds.has(item.group)) groupIds.set(item.group, crypto.randomUUID());
      const points = item.type === 'arrow' && (item.start || item.end)
        ? linePoints(item, byId).map(([x, y]) => [x - item.x, y - item.y]) : item.points;
      return { ...item, points, id: ids.get(item.id), x: item.x + dx, y: item.y + dy, order: order + index,
        ...(ids.has(item.format?.target) && { format: { ...item.format, target: ids.get(item.format.target) } }),
        group: groupIds.get(item.group) || '', start: ids.get(item.start) || '', end: ids.get(item.end) || '', locked: false };
    });
    addObjects(copies, true, 'Duplicate objects');
  }

  async function addImage(file, position) {
    if (!file || !canEdit) return;
    try {
      const { loadWhiteboardImage } = await import('./whiteboard-export.mjs');
      const image = await loadWhiteboardImage(file);
      const at = position || cameraRef.current;
      const item = makeObject('image', { x: at.x - image.width / 2, y: at.y - image.height / 2 }, { ...image, order: nextOrder() });
      if (!item) throw new Error('This image is too large to place on the board.');
      if (addObjects([item], true, 'Add image')) setTool('select');
    } catch (error) { notify(error.message); }
  }
  function centerObject(item) {
    const box = objectBounds(item, new Map(objects.map(target => [target.id, target])));
    setSelection(selectedGroup(objects, item.id));
    const view = { x: box.x + box.width / 2, y: box.y + box.height / 2, zoom: camera.zoom };
    setFollowing('');
    setCamera(view);
    interactions.fly(view);
  }
  function addFormat(kind, variant) {
    if (!canEdit) return;
    if (kind === 'workshop') { setModal('workshop'); return; }
    const width = formats[kind].width || 540;
    const height = formats[kind].height || 210;
    const center = { x: camera.x - width / 2, y: camera.y - height / 2 };
    const existing = objects.filter(item => boxTypes.includes(item.type) && item.type !== 'frame');
    const positions = [center];
    for (let n = 1; n <= 6; n++) {
      positions.push(
        { x: center.x + n * (width + 32), y: center.y },
        { x: center.x, y: center.y + n * (height + 32) },
        { x: center.x - n * (width + 32), y: center.y },
        { x: center.x, y: center.y - n * (height + 32) }
      );
    }
    const position = positions.find(({ x, y }) => existing.every(item =>
      x + width + 16 < item.x || item.x + item.width + 16 < x ||
      y + height + 16 < item.y || item.y + item.height + 16 < y)) || center;
    const frame = chosen.find(item => item.type === 'frame');
    const { items, selected } = insertWhiteboardFormat(kind, variant, position, nextOrder(), frame?.id);
    if (!addObjects(items, false, 'Add ' + formats[kind].label.toLowerCase())) return;
    setTool('select');
    setSelection(new Set(kind === 'diagram' ? items.map(item => item.id) : [selected]));
    if (items.length > 1) fit(items);
    else if (position !== center) centerObject(items[0]);
  }

  function checkFormat(original) {
    const item = current.current.objects.find(object => object.id === original.id);
    if (!item || item.locked) throw new Error('This format was deleted or locked.');
    if (item.text !== original.text || JSON.stringify(item.format) !== JSON.stringify(original.format)) {
      throw new Error('This format changed while it was open. Close it and reopen the latest version.');
    }
    return item;
  }

  function saveFormat(original, title, data) {
    if (!canEdit) return;
    try {
      checkFormat(original);
      const text = title.trim() || formats[data.kind].label;
      if (text !== original.text || JSON.stringify(data) !== JSON.stringify(original.format)) {
        const saved = commit(draft => {
          const item = draft.objects.find(object => object.id === original.id);
          Object.assign(item, { text, format: data });
        }, 'Edit ' + formats[data.kind].label.toLowerCase());
        if (!saved) return;
      }
      dialog.current.close();
    } catch (error) { notify(error.message); }
  }

  function runFormat(original, title, data) {
    if (!canEdit) throw new Error('Edit access is required to run a flow.');
    checkFormat(original);
    const objects = current.current.objects;
    const text = title.trim() || 'Instruction';
    const draft = objects.map(item => item.id === original.id ? { ...item, text, format: data } : item);
    const patch = runWhiteboardFlow(draft, original.id);
    const saved = commit(next => {
      next.objects = next.objects.map(item => {
        if (item.id === original.id) return { ...item, text, format: data };
        return patch.has(item.id) && !item.locked ? { ...item, format: patch.get(item.id) } : item;
      });
    }, 'Run flow');
    if (!saved) throw new Error('The flow did not change the whiteboard.');
    setModal({ kind: 'format', item: current.current.objects.find(item => item.id === original.id), name: 'Flows' });
    return patch.size;
  }
  async function share() {
    if (creating || !board) return;
    setCreating(true);
    try { location.assign(sharedEditor(await createSharedBoard(current.current))); }
    catch (error) { setCreating(false); notify(error.message); }
  }
  async function createDiagram(diagram) {
    if (creating) return;
    setCreating(true);
    try {
      await local.put([diagram], diagram.id);
      closeModal();
      location.assign('/editor?id=' + encodeURIComponent(diagram.id));
    } catch (error) {
      setCreating(false);
      closeModal();
      notify(error.message || 'Could not create the diagram.');
    }
  }
  async function download(format) {
    try {
      const { renderWhiteboardExport } = await import('./whiteboard-export.mjs');
      await renderWhiteboardExport(format, board, selectionOnly ? chosen : null);
      setModal(null);
    } catch (error) { notify(error.message); }
  }
  function endPresentation() {
    setPresenting(false);
    setTool('select');
    if (document.fullscreenElement === studio.current) document.exitFullscreen().catch(() => {});
  }
  function jumpFrame(index) {
    const next = (index + frames.length) % frames.length;
    setActiveFrame(next);
    fit([frames[next]]);
  }
  function present() {
    setModal(null);
    setPresenting(true);
    setTool('pan');
    if (frames.length) jumpFrame(0);
    else fit();
    studio.current.requestFullscreen?.().catch(() => {});
  }
  useEffect(() => {
    if (!presenting) return;
    function exited() { if (!document.fullscreenElement) endPresentation(); }
    document.addEventListener('fullscreenchange', exited);
    return () => document.removeEventListener('fullscreenchange', exited);
  }, [presenting]);

  useEffect(() => {
    if (!board) return;
    function handleKey(event) {
      const tag = event.target;
      if (modal || document.getElementById('wb-menu')?.matches(':popover-open') || tag.closest('input,textarea,select,[contenteditable]')) return;
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      if (key === 'escape') {
        interactions.cancel();
        setFollowing('');
        setSelection(new Set());
        if (presenting) endPresentation();
        else updateTool('select');
        return;
      }
      if (presenting && frames.length && ['arrowleft', 'arrowright'].includes(key)) {
        event.preventDefault();
        jumpFrame(activeFrame + (key === 'arrowright' ? 1 : -1));
        return;
      }
      if (event.code === 'Space' && !tag.closest('button,a')) { event.preventDefault(); setSpace(true); return; }
      if (mod && ['z', 'y', 'a', 'd', 'g', 'c'].includes(key) && !presenting) {
        if (key === 'c' && !chosen.length) return;
        event.preventDefault();
        if (key === 'a') setSelection(new Set(objects.map(item => item.id)));
        if (key === 'd' && canEdit) cloneItems(chosen);
        if (key === 'c') {
          copied.current = structuredClone(chosen);
          navigator.clipboard?.writeText(JSON.stringify({ diagclawObjects: copied.current })).catch(() => {});
        }
        if (key === 'g' && canEdit) changeSelection({ group: event.shiftKey ? '' : crypto.randomUUID() }, event.shiftKey ? 'Ungroup objects' : 'Group objects');
        if (key === 'z' || key === 'y') step(key === 'y' || event.shiftKey);
        return;
      }
      if (mod || event.altKey) return;
      if ((key === 'delete' || key === 'backspace') && canEdit && chosen.length && !presenting) { event.preventDefault(); remove(); }
      else if (key === '/' && !presenting) { event.preventDefault(); setLayerPanel(true); document.querySelector('#wb-layer-search')?.focus(); }
      else if (key === '0') fit();
      else if (key === '+' || key === '=') interactions.zoomAt(camera.zoom * 1.2);
      else if (key === '-') interactions.zoomAt(camera.zoom / 1.2);
      else if (key === 's' && event.shiftKey && canEdit && !presenting) {
        event.preventDefault();
        updateTool('shape-library');
      }
      else if (shortcuts[key] && (canEdit && !presenting || ['select', 'pan', 'laser'].includes(shortcuts[key]))) {
        if (key === 'e' && event.shiftKey) updateTool('partial-eraser');
        else updateTool(shortcuts[key]);
      }
      else if (canEdit && !presenting && chosen.length && /^arrow/.test(key)) {
        event.preventDefault();
        const amount = event.shiftKey ? 20 : 2;
        const dx = key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0;
        const dy = key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0;
        commit(draft => {
          draft.objects = draft.objects.map(item => selection.has(item.id) && !item.locked
            ? { ...item, x: item.x + dx, y: item.y + dy } : item);
        }, 'Nudge objects');
      }
    }
    const release = event => { if (event.code === 'Space') setSpace(false); };
    const blur = () => { setSpace(false); interactions.fly(cameraRef.current); };
    function paste(event) {
      if (!canEdit || presenting || modal || event.target.closest('textarea,input,[contenteditable]')) return;
      const image = [...(event.clipboardData?.files || [])].find(file => file.type.startsWith('image/'));
      if (image) { event.preventDefault(); void addImage(image); return; }
      const text = event.clipboardData?.getData('text/plain');
      if (text) {
        event.preventDefault();
        let source;
        try { source = JSON.parse(text)?.diagclawObjects; } catch { /* Plain clipboard text. */ }
        if (Array.isArray(source)) {
          if (text.length <= MAX_BYTES) cloneItems(normalizeObjects(source), camera);
        } else if (text.trim()) {
          addObjects([makeObject('text', camera, { ...style, order: nextOrder(), width: 290, height: 150, text })], true, 'Paste text');
        }
      } else if (copied.current.length) cloneItems(copied.current, camera);
    }
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', blur);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', blur);
      window.removeEventListener('paste', paste);
    };
  });

  const matches = objects.filter(item => [item.text, item.type, item.symbol?.name].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const shapeTip = armedShape ? (armedShape.line ? 'Drag to draw ' : 'Place ') + armedShape.name : '';
  const toolTip = shapeTip || toolNames[tool];
  const mapBox = boardBounds(objects);
  const transform = `translate(${size.width / 2} ${size.height / 2}) scale(${camera.zoom}) translate(${-camera.x} ${-camera.y})`;
  const editorTarget = editing?.item;
  const rect = editorTarget && objectBounds(editorTarget, dimensions);
  const textInput = editing && {
    ref: editingElement, 'aria-label': 'Edit object text', placeholder: 'Write here…', maxLength: 1600, value: editing.value,
    onChange: event => setEditing({ ...editing, value: event.target.value }),
    onBlur: event => finishText(event.target.value),
    onKeyDown: event => {
      if (event.key === 'Escape') { event.stopPropagation(); setEditing(null); }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') event.currentTarget.blur();
    }
  };
  const saved = status === 'Saved locally' || status === 'Synced';

  return <div className={'whiteboard-studio' + (presenting ? ' wb-presenting' : '')} ref={studio}>
    <header className="wb-header">
      <div className="wb-document">
        <a href="/" title="Back to workspace" aria-label="Back to workspace"><img src="/logo.jpeg" alt="" /></a>
        <div className="wb-title">
          {board && <input key={board.id + board.name} aria-label="Whiteboard name" defaultValue={board.name} readOnly={!canEdit}
            maxLength={80} onBlur={event => {
              if (!canEdit) return;
              const name = event.target.value.trim() || board.name;
              event.target.value = name;
              commit(draft => { draft.name = name; }, 'Rename whiteboard');
            }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />}
        </div>
        <button className="wb-icon" popoverTarget="wb-menu" aria-label="Whiteboard menu" title="Whiteboard menu"><Ellipsis size={19}/></button>
      </div>
      <BoardMenu id="wb-menu" label="Board actions" boardActions={<>
        <button className="board-menu-item" onClick={() => setModal('create')} disabled={creating || !board}><Plus/>New diagram</button>
        <button className="board-menu-item" onClick={() => setModal('export')} disabled={!board}><Download/>Export</button>
        <hr/>
        <button className="board-menu-item" onClick={() => setModal('history')} disabled={!board}><History/>History &amp; activity</button>
      </>}>
        <button className="board-menu-item" onClick={() => setModal('workshop')} disabled={!board}><Timer/>Workshop</button>
        <button className="board-menu-item" onClick={() => setModal('view')} disabled={!board}><SlidersHorizontal/>Canvas settings</button>
        <hr/>
        <button className="board-menu-item" onClick={() => setModal('help')}><Keyboard/>Keyboard shortcuts</button>
        <ThemeButton menu />
        <hr/>
        <button className="board-menu-item" onClick={onSignOut} disabled={signingOut}><LogOut/>Sign out</button>
      </BoardMenu>
      <div className="wb-header-actions">
        <span className={'wb-status' + (saved && !(room && !canEdit && self) ? ' wb-saved' : '')} aria-live="polite" title={status}>
          {room && !canEdit && self && <span>View only</span>}
          {saved && <Check size={16} aria-hidden="true"/>}
          <span className={saved ? 'visually-hidden' : undefined}>{status}</span>
        </span>
        {workshop.state.timerEnds > 0 && <button className="button button-secondary wb-clock" title="Workshop timer"
          onClick={() => setModal('workshop')}><Timer size={15}/>{workshop.clock}</button>}
        <IconButton icon={Download} label="Export" onClick={() => setModal('export')} disabled={!board} />
        <IconButton icon={Play} label="Present" onClick={present} disabled={!board} />
        <button className="button button-primary wb-labeled" aria-label="Share" title="Share" onClick={() => setModal('share')} disabled={!board}><Users size={17}/><span>Share</span></button>
      </div>
    </header>

    <main className="wb-stage">
      <svg ref={canvas} tabIndex={0} role="application" aria-label="Whiteboard canvas" className="whiteboard-paper"
        data-tool={space || interactions.dragging ? 'pan' : tool}
        onContextMenu={event => event.preventDefault()}
        onPointerDown={board ? interactions.start : undefined} onPointerMove={interactions.update}
        onPointerUp={interactions.finish} onPointerCancel={interactions.cancel} onLostPointerCapture={interactions.cancel}
        onPointerLeave={interactions.leave}
        onDragOver={event => { if (canEdit) event.preventDefault(); }}
        onDrop={event => {
          event.preventDefault();
          if (canEdit) void addImage(event.dataTransfer.files[0], interactions.point(event));
        }}>
        <defs><pattern id="wb-dots" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform={transform}>
          <circle cx="0" cy="0" r=".8" fill="var(--wb-grid)" />
        </pattern></defs>
        {board?.grid && !presenting && <rect width="100%" height="100%" fill="url(#wb-dots)" />}
        <g transform={transform}>
          <g className="wb-art" dangerouslySetInnerHTML={{ __html: artwork.markup }}/>
          {!presenting && (tool === 'select' || tool === 'lasso') && [...selection].map(id => {
            const item = dimensions.get(id);
            if (!item || id === editingNote?.id) return null;
            const box = objectBounds(item, dimensions);
            const gap = 4 / camera.zoom;
            const endpoints = ['arrow', 'line'].includes(item.type) ? linePoints(item, dimensions) : [];
            return <g key={id}>
              <rect x={box.x - gap} y={box.y - gap} width={box.width + gap * 2} height={box.height + gap * 2}
                fill="none" stroke="var(--wb-accent)" strokeWidth={1.25 / camera.zoom} pointerEvents="none"
                strokeDasharray={item.locked ? '4 3' : undefined} />
              {canEdit && !item.locked && selection.size === 1 && boxTypes.includes(item.type) &&
                <rect data-resize-object={id} x={box.x + box.width - gap * .25} y={box.y + box.height - gap * .25}
                  width={gap * 2.5} height={gap * 2.5} rx={gap * .4} className="wb-grip" />}
              {canEdit && !item.locked && selection.size === 1 && endpoints.length > 1 &&
                [endpoints[0], endpoints.at(-1)].map(([x, y], index) => <circle key={index} cx={x} cy={y} r={gap * 1.45}
                  className="wb-endpoint" data-connector={id} data-whiteboard-endpoint={index ? 'end' : 'start'}/>)}
            </g>;
          })}
          {interactions.marquee && <rect {...interactions.marquee} fill="var(--wb-accent)" fillOpacity=".12"
            stroke="var(--wb-accent)" strokeWidth={1 / camera.zoom} pointerEvents="none"/>}
          {interactions.lasso && <polygon points={interactions.lasso.map(point => point.join(',')).join(' ')}
            fill="var(--wb-accent)" fillOpacity=".1" stroke="var(--wb-accent)" strokeWidth={1.4 / camera.zoom}
            strokeDasharray={3 / camera.zoom + ' ' + 3 / camera.zoom} pointerEvents="none" />}
          {tool === 'partial-eraser' && !space && interactions.eraserCursor &&
            <circle cx={interactions.eraserCursor.x} cy={interactions.eraserCursor.y}
              r={eraserSize / (2 * camera.zoom)} fill="var(--wb-accent)" fillOpacity=".13"
              stroke="var(--wb-accent)" strokeWidth={1.4 / camera.zoom} pointerEvents="none" />}
          <g ref={laserLayer} className="wb-laser" pointerEvents="none"/>
          {peers.filter(peer => peer.visible).map(peer => <g key={peer.clientId}
            transform={`translate(${peer.x} ${peer.y}) scale(${1 / camera.zoom})`} pointerEvents="none"
            fill={colors[peer.colorIndex % colors.length]}>
            <path d="M0 0 4 17 8 10 15 9Z" stroke="white" paintOrder="stroke" strokeWidth="2"/>
            <text x="11" y="23" fontSize="12" stroke="var(--wb-paper)" strokeWidth="4" paintOrder="stroke">{peer.name}</text>
          </g>)}
        </g>
      </svg>
      {!board && <div className="wb-empty">Opening whiteboard…</div>}
      {editingNote ? <NoteEditor item={editingNote} camera={camera} size={size} input={textInput} />
        : editing && rect && <textarea {...textInput} className="wb-edit-text"
        style={{ left: Math.max(8, Math.min(size.width - 145, (rect.x - camera.x) * camera.zoom + size.width / 2)),
          top: Math.max(8, Math.min(size.height - 76, (rect.y - camera.y) * camera.zoom + size.height / 2)),
          width: Math.max(137, Math.min(size.width - 16, rect.width * camera.zoom)),
          minHeight: Math.max(68, Math.min(230, rect.height * camera.zoom)), fontSize: Math.max(13, editorTarget.fontSize * camera.zoom) }}/>}
    </main>
    {!presenting && <WhiteboardToolbar tool={tool} shapeChoice={armedShape} choose={updateTool} addFormat={addFormat} canEdit={canEdit} ready={Boolean(board)}
      canUndo={history.current.undo.length > 0} canRedo={history.current.redo.length > 0}
      undo={() => step()} redo={() => step(true)} brush={activeStyle} setBrush={changeStyle}
      eraserSize={eraserSize} setEraserSize={setEraserSize} />}
    {!presenting && toolTip && <div className="wb-tip">{toolTip}</div>}
    {!presenting && showProperties && board && !freehandTools.includes(tool) && (canEdit || chosen.length > 0) &&
      <WhiteboardProperties selection={tool === 'select' ? chosen : []} style={activeStyle} tool={tool} change={changeStyle} editText={startText}
        canEdit={canEdit} remove={remove} duplicate={() => cloneItems(chosen)} align={alignSelection}
        group={() => changeSelection({ group: crypto.randomUUID() }, 'Group objects')}
        ungroup={() => changeSelection({ group: '' }, 'Ungroup objects')}
        toggleLock={() => changeSelection({ locked: !chosen.every(item => item.locked) }, 'Change object lock', true)}
        arrange={front => {
          const sorted = sortedObjects(objects);
          const rest = sorted.filter(item => !selection.has(item.id) || item.locked);
          const moved = sorted.filter(item => selection.has(item.id) && !item.locked);
          const order = new Map((front ? [...rest, ...moved] : [...moved, ...rest]).map((item, index) => [item.id, index]));
          commit(draft => { draft.objects = draft.objects.map(item => ({ ...item, order: order.get(item.id) })); }, 'Reorder objects');
        }} comment={item => room ? setModal({ name: 'Comments', item }) : setModal('share')}/>}
    {!presenting && layerPanel && <aside className="wb-layers" aria-label="Whiteboard layers">
      <div className="wb-pane-title"><strong>Layers &amp; search</strong><IconButton icon={X} label="Close layers" onClick={() => setLayerPanel(false)} /></div>
      <input id="wb-layer-search" type="search" placeholder="Search this board" aria-label="Search this board" value={search} onChange={e => setSearch(e.target.value)} autoFocus />
      {sortedObjects(matches).reverse().map(item => <button key={item.id} type="button" className="wb-layer"
        aria-pressed={selection.has(item.id)} onClick={event => {
          if (event.shiftKey) {
            const next = new Set(selection);
            const group = selectedGroup(objects, item.id);
            group.forEach(id => { if (selection.has(item.id)) next.delete(id); else next.add(id); });
            setSelection(next);
          } else centerObject(item);
        }}><span>{item.text.trim().split('\n')[0] || item.symbol?.name || item.type}</span>{item.locked && <small>Locked</small>}</button>)}
      {!matches.length && <p>No matching objects.</p>}
    </aside>}
    {following && <button className="button button-secondary wb-follow" onClick={() => setFollowing('')}>
      Following {peers.find(peer => peer.userId === following)?.name} · Stop</button>}
    {map && !presenting && objects.length > 0 && <button className="wb-map" title="Fit board" aria-label="Minimap, fit board" onClick={() => fit()}>
      <svg viewBox={[mapBox.x - 20, mapBox.y - 30, mapBox.width + 40, mapBox.height + 50].join(' ')}
        dangerouslySetInnerHTML={{ __html: whiteboardArt(objects) }}/>
    </button>}
    {!presenting && <footer className="wb-footer">
      <div className="wb-control-group">
        <IconButton icon={Minus} label="Zoom out" onClick={() => interactions.zoomAt(camera.zoom / 1.2)}/>
        <button className="wb-zoom" aria-label="Reset zoom" onClick={() => interactions.zoomAt(1)}>{Math.round(camera.zoom * 100)}%</button>
        <IconButton icon={Plus} label="Zoom in" onClick={() => interactions.zoomAt(camera.zoom * 1.2)}/>
        <IconButton icon={Expand} label="Fit board (0)" onClick={() => fit()}/>
      </div>
      <div className="wb-control-group">
        <IconButton icon={Search} label="Layers & search" active={layerPanel} onClick={() => setLayerPanel(!layerPanel)}/>
        <IconButton icon={SlidersHorizontal} label="Properties" active={showProperties} onClick={() => setPropertyPanel(!showProperties)}/>
      </div>
    </footer>}
    {presenting && <div className="wb-presentation">
      {frames.length > 0 && <>
        <button onClick={() => jumpFrame(activeFrame - 1)} aria-label="Previous frame">‹</button>
        <span>{frame?.text || 'Frame'} · {activeFrame + 1} / {frames.length}</span>
        <button onClick={() => jumpFrame(activeFrame + 1)} aria-label="Next frame">›</button>
      </>}
      <IconButton icon={Scan} label="Laser pointer" active={tool === 'laser'} onClick={() => setTool(tool === 'laser' ? 'pan' : 'laser')}/>
      <IconButton icon={X} label="Exit presentation" onClick={endPresentation}/>
    </div>}
    <input type="file" hidden ref={fileInput} accept="image/png,image/jpeg,image/webp,image/gif"
      onChange={event => { void addImage(event.target.files[0]); event.target.value = ''; }}/>
    <dialog ref={dialog} className={'dialog wb-dialog' + (modal?.kind === 'format' ? ' wb-format-dialog' : modal === 'shape-library' ? ' wb-shape-dialog' : '')}
      aria-labelledby="wb-dialog-title" onClose={() => { if (!dialog.current?.open) setModal(null); }}
      onCancel={event => { event.preventDefault(); closeModal(); }}>
      {modal && <div className="dialog-body">
        <header className="dialog-title"><h2 id="wb-dialog-title">{{ share: 'Share whiteboard', history: 'History & activity',
          export: 'Export whiteboard', help: 'Keyboard shortcuts', view: 'Canvas settings', workshop: 'Workshop',
          create: 'New diagram', 'shape-library': 'Shape Library' }[modal] || modal.name}</h2>
          <IconButton icon={X} label="Close dialog" onClick={closeModal}/>
        </header>
        {modal === 'create' && <BoardTypeChoices onChoose={createDiagram} disabled={creating} />}
        {modal === 'shape-library' && <WhiteboardShapeLibrary select={armShape} accountId={account?.id} />}
        {modal === 'share' && <WhiteboardShare room={room} ready={Boolean(board) && !creating}
          peers={peers} self={self} create={share} follow={peer => {
            setFollowing(peer.userId); dialog.current.close();
          }}/>}
        {modal === 'history' && <Timeline boardId={board.id} room={room?.id} recovery={recovery} readOnly={!canEdit}
          restore={snapshot => {
            if (isWhiteboard(snapshot) && snapshot.id === board.id && confirm('Restore this whiteboard version?')) {
              commit(draft => { Object.assign(draft, snapshot); }, 'Restore version');
              dialog.current.close();
            }
          }}/>}
        {modal === 'export' && <div className="wb-dialog-form">
          {chosen.length > 0 && <label className="toggle-row">Selection only (images and PDF)<input className="toggle" type="checkbox" checked={selectionOnly} onChange={e => setSelectionOnly(e.target.checked)}/></label>}
          <div>{[['png', 'Image', Image], ['svg', 'Vector image', Image], ['pdf', 'Document', FileText], ['json', 'Editable board', FileJson]].map(([type, label, FileIcon]) =>
            <button className="menu-choice" key={type} aria-label={type.toUpperCase()} onClick={async () => { await download(type); if (dialog.current.open) dialog.current.close(); }}>
              <FileIcon/>{label}<small>{type.toUpperCase()}</small></button>)}</div>
        </div>}
        {modal === 'help' && <dl className="shortcuts">
          {Object.entries({ Pan: 'Space + drag / Right-drag', 'Add to selection': 'Shift + click', 'Constrain shape': 'Shift + drag',
            'Edit text': 'Double-click', 'Shape Library': 'Shift + S', Pen: 'P', Highlighter: 'M', 'Smart shapes': 'S',
            Eraser: 'E', 'Partial eraser': 'Shift + E', Lasso: 'Q', 'Fit board': '0', 'Search layers': '/',
            Group: 'Ctrl / ⌘ + G', Duplicate: 'Ctrl / ⌘ + D' }).map(([label, key]) =>
            <div className="shortcut-row" key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}
        </dl>}
        {modal === 'view' && <div className="wb-dialog-form">
          <label className="toggle-row">Snap to grid<input className="toggle" type="checkbox" checked={snap} onChange={event => setSnap(event.target.checked)}/></label>
          <label className="toggle-row">Dot grid<input className="toggle" type="checkbox" checked={Boolean(board?.grid)} disabled={!canEdit} onChange={event => {
            const value = event.target.checked;
            commit(draft => { draft.grid = value; }, 'Change grid visibility');
          }}/></label>
          <label className="toggle-row">Minimap<input className="toggle" type="checkbox" checked={map} onChange={event => setMap(event.target.checked)}/></label>
        </div>}
        {modal === 'workshop' && <WhiteboardWorkshop room={room} workshop={workshop} objects={objects}
          canEdit={canEdit} locate={item => { dialog.current.close(); centerObject(item); }} />}
        {modal.kind === 'format' && <WhiteboardFormatEditor key={modal.item.id} item={modal.item}
          readOnly={!canEdit || modal.item.locked} frames={frames}
          save={(title, data) => saveFormat(modal.item, title, data)}
          run={(title, data) => runFormat(modal.item, title, data)}
          goTo={frame => { dialog.current.close(); fit([frame]); }} />}
        {modal.item && modal.kind !== 'format' && <Comments id={room.id} node={modal.item.id} peers={peers} readOnly={!canEdit}/>}
      </div>}
    </dialog>
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}
