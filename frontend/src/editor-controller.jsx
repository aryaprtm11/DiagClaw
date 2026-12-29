import { arrowSize, blank, color, componentAsset, componentScale, createNode, DEFAULT_EDGE_COLOR, DEFAULT_GROUP_COLOR,
  importDocuments, makeId, MAX_BYTES, normalize, PALETTE, project, sample, serviceNames, unproject } from './core.mjs';
import { artwork, boardFont, bounds, captionsFor, illustrationDefinitions, resizeHandles, resizeItem, svgFile } from './graphics.mjs';
import { cloudRequest, local } from './storage.mjs';
import { Icon } from './Icon.jsx';
import BoardTypeChoices from './BoardTypeChoices.jsx';
import { applyBoardChanges, boardChanges, boardUndo } from './board-changes.mjs';
import { connectSharedBoard, createSharedBoard, openSharedBoard, ownInvite, refreshInvite, sharedEditor } from './collaboration.mjs';
import { createLaserPointer } from './laser-pointer.mjs';
import { arrowPath, connectionPorts, connectorHandles, connectorRoute, endpoint, moveConnector } from './connectors.mjs';

import { sceneOf, copiesOf, devices, descendants, movers, translate, smartSnap, marquee, kinds } from './scene.mjs';
import { Comments, GuestLink, Inventory, Timeline } from './BoardTools.jsx';
import { monitorDevices } from './collaboration.mjs';
import { noteColors } from './whiteboard-model.mjs';

function setupTooltips(studio, listen) {
  const tooltip = studio.querySelector('#board-tooltip');
  let anchor, timer;
  function hide() {
    clearTimeout(timer);
    anchor?.removeAttribute('aria-describedby');
    anchor = null;
    tooltip.hidden = true;
  }
  function show(event) {
    if (event.pointerType === 'touch' || event.buttons) return;
    const button = event.target.closest('[data-tooltip]');
    if (!button || button === anchor) return;
    hide();
    anchor = button;
    button.setAttribute('aria-describedby', tooltip.id);
    tooltip.textContent = button.dataset.tooltip;
    timer = setTimeout(() => {
      if (!button.getClientRects().length) return hide();
      const rect = button.getBoundingClientRect();
      tooltip.hidden = false;
      const side = button.closest('.iso-rail') && rect.right < 90 && rect.bottom < innerHeight - 60;
      const left = side ? rect.right + 14 : rect.left + (rect.width - tooltip.offsetWidth) / 2;
      const above = rect.top - tooltip.offsetHeight - 9;
      tooltip.style.left = Math.max(8, Math.min(left, innerWidth - tooltip.offsetWidth - 8)) + 'px';
      tooltip.style.top = (side ? rect.top + (rect.height - tooltip.offsetHeight) / 2 :
        rect.bottom + tooltip.offsetHeight + 17 < innerHeight ? rect.bottom + 9 : above) + 'px';
    }, 280);
  }
  listen(studio, 'pointerover', show);
  listen(studio, 'pointerout', (event) => {
    if (anchor && !anchor.contains(event.relatedTarget)) hide();
  });
  listen(studio, 'focusin', (event) => { if (event.target.matches(':focus-visible')) show(event); });
  listen(studio, 'focusout', hide);
  listen(studio, 'pointerdown', hide);
  listen(studio, 'keydown', hide);
  listen(studio, 'scroll', hide, { capture: true });
  listen(window, 'blur', hide);
  listen(window, 'resize', hide);
  return hide;
}

export function mountEditor(publishView, account) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const render = (patch) => { if (!signal.aborted) publishView(patch); };
  const listen = (target, event, listener, options) => target.addEventListener(event, listener, { ...options, signal });

  const $ = (query) => document.querySelector(query);
  const hideTooltip = setupTooltips($('.studio'), listen);
  const canvas = $('#canvas');
  const scene = $('#scene');
  const handles = $('#resize-handles');
  const guides = $('#selection-guides');
  const grid = $('#grid-layer');
  const gridViewport = $('#grid-viewport');
  const guide = $('#connection-preview');
  const cursorLayer = $('#collaborator-cursors');
  const laserLayer = $('#laser-trails');
  const laser = createLaserPointer(laserLayer, () => zoom);
  const library = $('#library');
  const inspector = $('#inspector');
  const dialog = $('#dialog');
  const boardMenu = $('#board-menu');
  const smallWorkspace = matchMedia('(max-width: 940px)');
  const illustrations = new Map(PALETTE.map(({ id }) => [id, componentAsset(id)]));
  const layerSections = [
    { kind: 'nodes', name: 'Components', symbol: 'container' },
    { kind: 'groups', name: 'Groups', symbol: 'group' },
    { kind: 'notes', name: 'Notes', symbol: 'note' },
    { kind: 'edges', name: 'Connections', symbol: 'connection' }
  ];
  const positionLimits = { nodes: 400, groups: 80, notes: 100 };
  const documents = new Map();
  const histories = new Map();
  const cloudLinks = new Map();
  const cloudTimers = new Map();
  const cloudWrites = new Map();
  const url = new URL(location.href);
  const roomID = url.searchParams.get('room');
  let room;
  let live;
  let roomReady = false;
  let readOnly = Boolean(roomID);
  let connection = { ready: false, pending: 0 };
  let deferredRemote = false;
  let creatingRoom = false;
  let model = blank();
  let selected = null;
  let selection = new Set();
  let parentId = '';
  let savedIcons = [];
  let peers = [];
  let following = '';
  let presenting = false;
  let monitored = {};
  let monitorTimer, monitorKey;
  let monitoring = 'Manual status';
  const currentScene = () => sceneOf(model, parentId);
  const selectedIds = () => new Set([...selection, ...(selected ? [selected.id] : [])]);
  const icons = () => [...model.icons, ...savedIcons.filter(icon => !model.icons.some(other => other.id === icon.id))];

  function openScene(id) {
    parentId = id || '';
    selection.clear();
    selected = null;
    setTool('select');
    showInspector(false);
    fit();
    update();
  }

  function syncMonitor(force = false) {
    const instances = [...new Set(model.nodes.map(n=>n.instance).filter(Boolean))].sort();
    const key = JSON.stringify(instances);
    if (!force && monitorKey === key) return;
    clearTimeout(monitorTimer);
    monitorKey = key;
    if (!instances.length) { monitored = {}; monitoring = 'Manual status'; return; }
    monitorTimer = setTimeout(async () => {
      try {
        const data = await monitorDevices(instances, signal);
        if (key !== monitorKey || signal.aborted) return;
        monitored = data.statuses || {};
        monitoring = data.enabled ? 'Prometheus · '+Object.keys(monitored).length+' matched · '+new Date().toLocaleTimeString() : 'Monitoring disabled · manual status';
      } catch {
        if (key !== monitorKey || signal.aborted) return;
        monitored = {};
        monitoring = 'Prometheus unavailable · manual status';
      }
      draw();
      refreshInventory();
      monitorTimer = setTimeout(()=>syncMonitor(true),30000);
    },350);
  }

  // A pending copy is offered for review, never replayed over newer shared edits.
  const recoveryKey = 'pending-room-' + roomID;
  let recovery, pendingCopy = false;
  function syncStatus(state) {
    connection = state;
    status();
    if (state.pending) {
      pendingCopy = true;
      local.setSetting(recoveryKey,{board:model,at:new Date().toISOString()})
        .catch(()=>notify('Unable to back up pending edits.'));
    } else if (pendingCopy && state.ready && !readOnly) {
      pendingCopy = false;
      local.setSetting(recoveryKey,null).catch(()=>{});
    }
  }

  function checkpoint(previous, next) {
    const changes = boardChanges(previous,next);
    const summary = changes.slice(0,4).map(({kind,action,id})=>{
      const label = id && [...previous[kind],...next[kind]].find(item=>item.id===id)?.label;
      return ({add:'Added',delete:'Deleted',patch:'Updated'})[action]+' '+kind.replace(/s$/,'')+' '+(label || '');
    }).join(', ');
    if (summary) local.checkpoint(previous,account.name,summary).catch(()=>notify('Unable to save version history.'));
  }

  let tool = 'select';
  let placement = null;
  let source = null;
  let category = 'All';
  let space = false;
  let drag = null;
  let lastPick = null;
  let zoom = 1;
  let zoomLabel = '';
  let empty = false;
  let layerTab = 'components';
  let panelRevision = 0;
  let observer;
  let pan = { x: 0, y: 0 };
  let toastTimer;
  let pending = 0;
  let hasStorageError = false;
  const failedDocuments = new Set();
  let cloudToken = '';
  let nextWrite = Promise.resolve();

  function notify(message) {
    render({ toast: message });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => render({ toast: '' }), 4300);
  }

  function status() {
    if (roomID) {
      const saving = !roomReady ? 'Connecting…' : !connection.ready ? 'Reconnecting…'
        : connection.pending ? 'Syncing edits…' : 'Shared board';
      render({ saving, pending: !connection.ready || connection.pending > 0, failed: false });
      return;
    }
    const failed = hasStorageError || failedDocuments.has(model.id);
    const sync = cloudToken && cloudLinks.get(model.id);
    const saving = failed ? 'Local save failed' : pending ? 'Saving…' : sync?.paused
      ? 'Saved locally · Sync paused' : sync?.waiting ? 'Saved locally · Syncing'
        : sync ? 'Synced to server' : 'Saved locally';
    render({ saving, pending: pending > 0 || Boolean(sync?.waiting), failed });
  }

  function persist(work, diagramIds = []) {
    pending++;
    status();
    const operation = nextWrite.catch(() => {}).then(work);
    nextWrite = operation;
    operation.then(() => {
      if (diagramIds.length) hasStorageError = false;
      for (const id of diagramIds) failedDocuments.delete(id);
    }, () => {
      for (const id of diagramIds) failedDocuments.add(id);
      notify('Local storage could not save your changes. Export JSON to keep a copy.');
    }).finally(() => { pending--; status(); });
    return operation;
  }

  function history() {
    if (!histories.has(model.id)) histories.set(model.id, { past: [], future: [] });
    return histories.get(model.id);
  }

  function saveCurrent() {
    if (roomID) { status(); return; }
    model.updatedAt = new Date().toISOString();
    documents.set(model.id, model);
    const snapshot = structuredClone(model);
    persist(() => local.put([snapshot], snapshot.id), [snapshot.id]);
    scheduleCloud(snapshot);
  }

  function commit(change, refreshPanel = true, prior = model) {
    if (presenting || readOnly || (roomID && !roomReady)) return;
    const previous = structuredClone(prior);
    const draft = structuredClone(model);
    change(draft);
    if (JSON.stringify(previous) === JSON.stringify(draft)) return;
    const timeline = history();
    if (roomID) {
      const from = normalize(previous);
      const next = normalize(draft);
      const changes = boardChanges(from, next);
      if (!changes.length) { draw(); return; }
      timeline.past.push(boardChanges(next, from, true));
      model = next;
      live.enqueue(changes);
    } else {
      checkpoint(previous,draft);
      timeline.past.push(previous);
      model = draft;
    }
    if (timeline.past.length > 60) timeline.past.shift();
    timeline.future = [];
    saveCurrent();
    update(refreshPanel);
  }

  function step(direction) {
    if (readOnly) return;
    const timeline = history();
    const [from, to] = direction === 'undo' ? [timeline.past, timeline.future] : [timeline.future, timeline.past];
    if (roomID) {
      while (from.length) {
        const changes = boardUndo(model, from.pop());
        if (!changes.length) continue;
        const next = applyBoardChanges(model, changes);
        to.push(boardChanges(next, model, true));
        model = next;
        live.enqueue(changes);
        break;
      }
    } else {
      if (!from.length) return;
      to.push(structuredClone(model));
      checkpoint(model,from.at(-1));
      model = from.pop();
    }
    if (selected && !target()) {
      selected = null;
      showInspector(false);
    }
    saveCurrent();
    update();
  }

  function openModel(id, remember = true) {
    if (!documents.has(id)) return;
    if (documents.get(id).mode === 'whiteboard') {
      location.assign('/editor?id=' + encodeURIComponent(id));
      return;
    }
    if (roomID) { location.assign('/editor?id=' + encodeURIComponent(id)); return; }
    laser.clear();
    model = documents.get(id);
    parentId = ''; selection.clear();
    const url = new URL(location.href);
    url.searchParams.set('id', id);
    window.history.replaceState(null, '', url);
    selected = null;
    setTool('select');
    showLibrary(false);
    showInspector(false);
    fit();
    update();
    if (remember) persist(() => local.select(id));
  }

  function addDocuments(models) {
    for (const entry of models) documents.set(entry.id, entry);
    const count = models.length;
    const id = models[0].id;
    const copies = structuredClone(models);
    const saved = persist(() => local.put(copies, id), copies.map((copy) => copy.id));
    if (roomID || models[0].mode === 'whiteboard') saved.then(() => openModel(id, false), () => {});
    else openModel(id, false);
    return count;
  }

  function target() {
    return selected && model[selected.kind]?.find((entry) => entry.id === selected.id);
  }

  function activeTool() {
    return space ? 'hand' : tool;
  }

  function setTool(next, component) {
    if (readOnly && !['select', 'hand', 'laser'].includes(next)) return;
    if (next !== 'laser' && drag?.type === 'laser') {
      laser.finish(drag.stroke);
      drag = null;
    }
    tool = next;
    if (smallWorkspace.matches && next !== 'select') render({ libraryOpen: false, inspectorOpen: false });
    placement = component || null;
    source = null;
    lastPick = null;
    toolbar();
    palette();
    draw();
  }

  function toolbar() {
    canvas.dataset.tool = activeTool();
    if (source && !model.nodes.some(({ id }) => id === source)) source = null;
    if (!source) guide.setAttribute('hidden', '');
    const hint = {
      place: 'Click to place · Esc to cancel',
      connect: source ? 'Choose the destination' : 'Select the first component',
      note: 'Click to add a note',
      group: 'Drag to draw a group',
      laser: 'Drag to point'
    }[tool];
    const timeline = history();
    render({ tools: { name: tool, hint, grid: model.grid, undo: timeline.past.length > 0, redo: timeline.future.length > 0 } });
  }

  function palette() {
    const query = $('#search').value.trim().toLowerCase();
    const entries = [...PALETTE, ...icons().map((item) => ({
      id: item.id, label: item.label, family: 'Custom', custom: item
    }))];
    const filters = ['All', 'Compute', 'Data', 'Network', ...(icons().length ? ['Custom'] : [])];
    if (!filters.includes(category)) category = 'All';
    const components = entries.filter((entry) => (category === 'All' || entry.family === category) &&
      (entry.label + ' ' + entry.family).toLowerCase().includes(query));
    render({ filters, components, category, placement });
  }

  function selectLibraryTab(name) {
    layerTab = name;
    render({ tab: name });
    if (name === 'layers') renderLayers();
  }

  function showLibrary(visible) {
    render({ libraryOpen: visible, ...(visible && smallWorkspace.matches ? { inspectorOpen: false } : {}) });
  }

  function showInspector(visible) {
    render({ inspectorOpen: visible, ...(visible && smallWorkspace.matches ? { libraryOpen: false } : {}) });
  }

  listen(smallWorkspace, 'change', ({ matches }) => {
    if (matches && inspector.classList.contains('show')) showLibrary(false);
  });

  function openComponents() {
    if (readOnly) return;
    selectLibraryTab('components');
    showLibrary(true);
    $('#search').focus();
  }

  function renderLayerSelection() {
    render({ selected, selectedIds:selectedIds() });
  }

  function renderLayers() {
    const visible = currentScene();
    const closed = new Set([...$('#layer-list').querySelectorAll('details:not([open])')].map((entry) => entry.dataset.layerSection));
    const names = new Map(model.nodes.map((node) => [node.id, node.label]));
    const groups = layerSections.filter(({ kind }) => visible[kind].length).map(({ kind, name, symbol }) => ({
      kind, name, open: !closed.has(kind),
      rows: visible[kind].map((item) => ({
        id: item.id,
        locked:item.locked,
        label: (item.label || (kind === 'edges' ? (names.get(item.from) || 'Point') + ' → ' + (names.get(item.to) || 'Point') : name.slice(0, -1))),
        icon: item.type || symbol
      }))
    }));
    render({ groups, selected, selectedIds:selectedIds() });
  }

  function revealLayer(kind, id) {
    const item = model[kind].find((entry) => entry.id === id);
    if (!item) return;
    let point = item;
    if (kind === 'groups') point = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
    if (kind === 'edges') {
      const nodes = new Map(currentScene().nodes.map((node) => [node.id, node]));
      const from = endpoint(item.from, nodes), to = endpoint(item.to, nodes);
      point = from && to ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : { x: 0, y: 0 };
    }
    if (tool !== 'select') setTool('select');
    select(kind, id);
    const { x, y } = project(point.x, point.y);
    const { w, h } = viewport();
    if (Math.abs(x * zoom + pan.x) > w / 2 - 65 || Math.abs(y * zoom + pan.y) > h / 2 - 65) {
      pan = { x: -x * zoom, y: -y * zoom };
      transform();
    }
    if (smallWorkspace.matches) inspector.querySelector('[data-action="close-inspector"]')?.focus();
  }

  function panel() {
    render({ panel: { count: selectedIds().size, conflict: selected?.kind==='nodes' && devices(model).find(n=>n.id===selected.id)?.conflict, diagram: model, item: target(), kind: selected?.kind, shared: Boolean(roomID), readOnly, revision: ++panelRevision } });
  }

  function viewport() {
    return { w: canvas.clientWidth || 600, h: canvas.clientHeight || 500 };
  }

  function usesCustomIcon(item) {
    return item && model.icons.some(({ id }) => id === item.type);
  }

  function drawHandles() {
    if (readOnly || target()?.locked || presenting || selection.size>1) { handles.replaceChildren(); return; }
    if (selected?.kind === 'edges' && target()) {
      const edge = drag?.type === 'connector' && drag.preview ? drag.preview : target();
      const nodes = new Map(currentScene().nodes.map((node) => [node.id, node]));
      handles.innerHTML = connectorHandles(connectorRoute(edge, nodes), zoom);
      return;
    }
    const item = drag?.type === 'resize' && drag.preview ? drag.preview : target();
    handles.innerHTML = resizeHandles(selected?.kind, item, zoom, usesCustomIcon(item));
  }

  function transform() {
    const { w, h } = viewport();
    const move = `translate(${w / 2 + pan.x} ${h / 2 + pan.y}) scale(${zoom})`;
    grid.setAttribute('transform', move);
    gridViewport.setAttribute('x', (-w / 2 - pan.x) / zoom);
    gridViewport.setAttribute('y', (-h / 2 - pan.y) / zoom);
    gridViewport.setAttribute('width', w / zoom);
    gridViewport.setAttribute('height', h / zoom);
    scene.setAttribute('transform', move);
    guides.setAttribute('transform', move);
    if (!following && live && !drag) live.cursor({x:0,y:0,visible:false,view:camera()});
    handles.setAttribute('transform', move);
    guide.setAttribute('transform', move);
    cursorLayer.setAttribute('transform', move);
    laserLayer.setAttribute('transform', move);
    drawHandles();
    const value = Math.round(zoom * 100) + '%';
    if (value !== zoomLabel) {
      zoomLabel = value;
      render({ zoom: value, cursorScale: 1 / zoom });
    }
  }

  function fit() {
    const { w, h } = viewport();
    const visible = currentScene();
    const box = bounds(visible);
    const rail = $('.iso-rail').getBoundingClientRect();
    const bottomTools = rail.width > rail.height;
    const left = Math.max(bottomTools ? 0 : rail.right, library.getBoundingClientRect().right);
    const right = inspector.offsetWidth ? w - inspector.offsetLeft : 0;
    const available = w - left - right > 230;
    const padding = presenting ? 50 : bottomTools ? 198 : 150;
    zoom = Math.min(1.15, Math.max(.12, Math.min(((available ? w - left - right : w) - 45) / box.width, (h - padding) / box.height)));
    if (kinds.every(kind=>!visible[kind].length)) zoom = 1;
    pan = { x: (available ? (left - right) / 2 : 0) - (box.x + box.width / 2) * zoom,
      y: (bottomTools ? -25 : 0) - (box.y + box.height / 2) * zoom };
    transform();
  }

  function zoomTo(value, pivot) {
    const { w, h } = viewport();
    const next = Math.max(.12, Math.min(3, value));
    const point = pivot || { x: w / 2, y: h / 2 };
    pan.x = point.x - w / 2 - (point.x - w / 2 - pan.x) * next / zoom;
    pan.y = point.y - h / 2 - (point.y - h / 2 - pan.y) * next / zoom;
    zoom = next;
    transform();
  }

  function draw(servicePreview) {
    let display = model;
    if (drag?.preview && drag.type === 'group') {
      display = { ...model, groups: [...model.groups, drag.preview] };
    }
    if (drag?.preview && (drag.type === 'resize' || drag.type === 'connector')) {
      const { kind, id, preview } = drag;
      display = { ...model, [kind]: model[kind].map((item) => item.id === id ? preview : item) };
    }
    display = sceneOf({ ...display, nodes: devices(display,monitored) },parentId);
    if (Array.isArray(servicePreview) && selected?.kind === 'nodes') {
      const node = display.nodes.find(item => item.id === selected.id);
      if (node) node.services = servicePreview;
    }
    scene.setAttribute('font-family', boardFont(display).family);
    const captions = captionsFor(display);
    scene.innerHTML = artwork(display, { selected, selection, interactive: true, source: drag?.snapId || source, illustrations, captions });
    drawHandles();
    grid.style.display = model.grid ? '' : 'none';
    const showEmpty = (!roomID || roomReady) && kinds.every(kind=>!display[kind].length) && tool === 'select';
    if (showEmpty !== empty) {
      empty = showEmpty;
      render({ empty });
    }
    const box = bounds(display, captions);
    const map = $('#minimap > svg');
    map.setAttribute('viewBox', `${box.x - 15} ${box.y - 15} ${box.width + 30} ${box.height + 30}`);
    const nodes = new Map(display.nodes.map((node) => [node.id, node]));
    map.innerHTML = display.edges.map((edge) => {
      const route = connectorRoute(edge, nodes);
      return route ? `<polyline points="${route.points.join(' ')}" fill="none" stroke="var(--accent-line)" stroke-width="3"/>` : '';
    }).join('') + display.nodes.map((node) => {
      const p = project(node.x, node.y);
      return `<rect x="${p.x - 10}" y="${p.y - 8}" width="20" height="16" rx="4" fill="${color(node.color)}" fill-opacity=".65"/>`;
    }).join('');
  }

  function update(refreshPanel = true) {
    const parent = model.nodes.find(n=>n.id===parentId);
    if (!parent) parentId = '';
    const visible = currentScene();
    const active = new Set(kinds.flatMap(kind=>visible[kind].map(item=>item.id)));
    selection = new Set([...selection].filter(id=>active.has(id)));
    if (selected && !active.has(selected.id)) selected = null;
    syncMonitor();
    refreshInventory();
    render({ title: model.name, parentId, parentName: parent?.label });
    if (layerTab === 'layers') renderLayers();
    else renderLayerSelection();
    status();
    palette();
    toolbar();
    draw();
    if (refreshPanel) panel();
  }

  function select(kind, id) {
    selection.clear();
    selected = id ? { kind, id } : null;
    showInspector(Boolean(id));
    renderLayerSelection();
    draw();
    panel();
  }

  function selectMany(ids) {
    const visible = currentScene();
    const entries = kinds.flatMap(kind=>visible[kind].filter(item=>ids.has(item.id)).map(item=>({kind,id:item.id})));
    selection = new Set(entries.map(item=>item.id));
    selected = entries.find(entry=>entry.kind!=='edges') || entries.at(-1) || null;
    showInspector(Boolean(selected));
    update();
  }

  function removeSelected() {
    if (readOnly || !target() || presenting) return;
    const chosen = selectedIds();
    const remove = descendants(model,chosen);
    if (kinds.some(kind=>model[kind].some(item=>remove.has(item.id) && item.locked))) return notify('Unlock the affected layers first.');
    if (kinds.some(kind=>model[kind].some(item=>remove.has(item.parentId))) && !confirm('Delete the selected components and their nested diagrams?')) return;
    selection.clear();
    selected = null;
    showInspector(false);
    commit(draft=>{
      for (const kind of kinds) draft[kind] = draft[kind].filter(item=>!remove.has(item.id));
    });
  }

  function editSelectionLabel() {
    if (!target()) return;
    showInspector(true);
    $('[data-field="label"]')?.select();
  }

  function duplicateSelection() {
    if (readOnly || !target() || presenting) return;
    const {copies,ids} = copiesOf(model,selectedIds());
    if (!ids.size) return notify('Select both components to copy their connection.');
    if (kinds.some(kind=>model[kind].length+copies[kind].length>(positionLimits[kind] || 900)) ||
      new Blob([JSON.stringify(model),JSON.stringify(copies)]).size>MAX_BYTES) return notify('This board is full.');
    commit(draft=>{ for (const kind of kinds) draft[kind].push(...copies[kind]); });
    selectMany(ids);
  }

  function nudgeSelection(horizontal, vertical, distance) {
    if (presenting || readOnly || tool !== 'select' || space || !target() || (!positionLimits[selected.kind] && selectedIds().size===1)) return false;
    const ids = movers(currentScene(),selectedIds());
    commit(draft=>translate(draft,model,ids,(horizontal+vertical)*distance,(vertical-horizontal)*distance));
    return true;
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function worldPoint(point) {
    const { w, h } = viewport();
    return { x: (point.x - w / 2 - pan.x) / zoom, y: (point.y - h / 2 - pan.y) / zoom };
  }

  function gridPoint(point) {
    const { x, y } = worldPoint(point);
    return unproject(x, y);
  }

  function camera() { return { x:-pan.x/zoom,y:-pan.y/zoom,zoom,parent:parentId }; }

  function unfollow() {
    if (!following) return;
    following = '';
    render({ following:'' });
  }

  function followPeer() {
    if (!following) return;
    const person = peers.find(p=>p.userId===following);
    if (!person) return unfollow();
    const view = person.view;
    if (!view) return;
    if (parentId!==view.parent) openScene(view.parent);
    zoom = view.zoom;
    pan = { x:-view.x*zoom, y:-view.y*zoom };
    transform();
  }

  function sendPointer(event) {
    if (!live || event.pointerType === 'touch') return;
    live.cursor({ view:camera(), ...worldPoint(canvasPoint(event)), visible: true });
  }

  function traceLaser(event, stroke) {
    const position = worldPoint(canvasPoint(event));
    if (laser.sample(stroke, position, event.timeStamp)) {
      live?.cursor({ view:camera(), ...position, visible: false, laser: stroke });
    }
  }

  function showConnectionPreview(event) {
    const start = source && model.nodes.find(({ id }) => id === source);
    if (!start) return;
    const end = gridPoint(canvasPoint(event));
    const a = project(start.x, start.y);
    const b = project(end.x, end.y);
    guide.querySelector('path').setAttribute('d', `M ${a.x} ${a.y} L ${b.x} ${b.y}`);
    guide.querySelector('circle').setAttribute('cx', b.x);
    guide.querySelector('circle').setAttribute('cy', b.y);
    guide.removeAttribute('hidden');
  }

  const snap = (value) => Math.max(-250, Math.min(250, Math.round(value * 2) / 2));
  function place(component, position) {
    if (readOnly) return;
    if (!PALETTE.some((item) => item.id === component) && !icons().some((item) => item.id === component)) return;
    if (model.nodes.length >= 400) return notify('This diagram already has 400 components.');
    const item = createNode(component, snap(position.x), snap(position.y));
    item.parentId = parentId;
    const custom = icons().find((entry) => entry.id === component);
    const addIcon = custom && !model.icons.some(i=>i.id===component);
    if (addIcon && (model.icons.length>=32 || new Blob([JSON.stringify(model),custom.image]).size>MAX_BYTES-1024)) return notify('No room for another icon on this board.');
    selection.clear();
    if (custom) { item.label = custom.label; item.iconPlane = custom.iconPlane; }
    selected = { kind: 'nodes', id: item.id };
    setTool('select');
    commit(draft=>{ if (addIcon) draft.icons.push(custom); draft.nodes.push(item); });
  }

  function connect(id) {
    if (!source) {
      source = id;
      toolbar();
      draw();
      return;
    }
    if (source === id) return;
    if (model.edges.some((edge) => edge.from === source && edge.to === id)) {
      notify('These components are already connected in that direction.');
      return;
    }
    if (model.edges.length >= 900) return notify('This diagram already has 900 connectors.');
    selection.clear();
    const item = { parentId, id: makeId(), from: source, to: id, label: '', color: DEFAULT_EDGE_COLOR, arrow: true, arrowSize: 100, waypoints: [] };
    setTool('select');
    selected = { kind: 'edges', id: item.id };
    showInspector(true);
    commit((draft) => draft.edges.push(item));
  }

  function choose(kind, id, point) {
    if (tool === 'place') return place(placement, point);
    if (tool === 'connect') {
      if (kind === 'nodes') connect(id);
      return;
    }
    if (tool === 'note') {
      if (model.notes.length >= 100) return notify('This diagram already has 100 notes.');
      selection.clear();
      const note = { parentId, id: makeId(), x: snap(point.x), y: snap(point.y), label: 'New note', color: noteColors[0] };
      setTool('select');
      selected = { kind: 'notes', id: note.id };
      showInspector(true);
      commit((draft) => draft.notes.push(note));
      $('[data-field="label"]')?.select();
      return;
    }
    if (tool === 'select') select(kind, id);
  }

  function previewConnector(current, event) {
    const { item, route, handle } = current;
    if (handle === 'from' || handle === 'to') {
      const hit = document.elementsFromPoint(event.clientX, event.clientY)
        .map((element) => element.closest('[data-kind="nodes"]')).find(Boolean);
      const point = worldPoint(canvasPoint(event));
      current.snapId = hit?.dataset.id;
      current.port = 'auto';
      let nearest = 14 / zoom;
      for (const node of current.nodes.values()) {
        for (const port of connectionPorts(node)) {
          const dist = Math.hypot(point.x-port.x,point.y-port.y);
          if (dist<nearest) {
            current.snapId = node.id;
            current.port = port.side;
            nearest = dist;
          }
        }
      }
      const hovered = current.nodes.get(current.snapId);
      if (drag && hovered) {
        guides.innerHTML = connectionPorts(hovered).map(({x,y,side})=>
          `<circle cx="${x}" cy="${y}" r="${(side===current.port?7:5)/zoom}" stroke="var(--accent)" stroke-width="${2/zoom}" fill="${side===current.port?'var(--accent)':'white'}"/>`).join('');
      } else guides.replaceChildren();
    }
    const next = moveConnector(item, route, handle, worldPoint(canvasPoint(event)), current.snapId);
    if (current.port) next[handle+'Port'] = current.port;
    const duplicate = typeof next.from === 'string' && typeof next.to === 'string' &&
      model.edges.some((edge) => edge.id !== item.id && edge.from === next.from && edge.to === next.to);
    current.preview = !duplicate && connectorRoute(next, current.nodes) ? next : null;
    current.invalid = duplicate ? 'These components are already connected.' : 'Choose two different endpoints.';
  }

  listen(canvas, 'contextmenu', (event) => event.preventDefault());
  listen(canvas, 'pointerdown', (event) => {
    if (![0, 1, 2].includes(event.button) || drag) return;
    if (roomID && !roomReady) return;
    const item = event.target.closest('[data-kind]');
    const grip = event.button === 0 && activeTool() === 'select' && event.target.closest('[data-resize]');
    const handle = !readOnly && event.button === 0 && activeTool() === 'select' && event.target.closest('[data-connector]');
    canvas.focus({ preventScroll: true });
    if (event.button !== 0) event.preventDefault();
    if (following) unfollow();
    const type = presenting && tool !== 'laser' || activeTool() === 'hand' || event.button !== 0 ? 'pan' : ['group', 'laser'].includes(tool) ? tool : 'select';
    const start = canvasPoint(event);
    drag = { type, start, id: item?.dataset.id, kind: item?.dataset.kind, pointer: event.pointerId, moved: false };
    if (handle) {
      const edge = target();
      const nodes = new Map(currentScene().nodes.map((node) => [node.id, node]));
      Object.assign(drag, selected, { type: 'connector', item: edge, handle: handle.dataset.connector,
        route: connectorRoute(edge, nodes), nodes });
      canvas.classList.add('routing');
    } else if (grip) {
      const entry = target();
      Object.assign(drag, selected, { type: 'resize', corner: grip.dataset.resize, item: entry, customIcon: usesCustomIcon(entry), zoom });
      canvas.classList.add('resizing');
    } else if (type === 'pan') {
      drag.pan = { ...pan };
      canvas.classList.add('dragging');
      guide.setAttribute('hidden', '');
    } else if (type === 'laser') {
      drag.stroke = makeId();
      traceLaser(event, drag.stroke);
    } else if (type === 'select' && tool === 'select' && !item) {
      drag.type = 'marquee';
    } else if (!readOnly && type === 'select' && tool === 'select' && positionLimits[drag.kind] &&
      !model[drag.kind].find(node=>node.id===drag.id)?.locked) {
      const ids = selectedIds().has(drag.id) || event.shiftKey ? selectedIds() : new Set();
      ids.add(drag.id);
      drag.ids = ids;
      drag.moving = movers(currentScene(),ids);
      drag.prior = structuredClone(model);
    }
    drag.shift = event.shiftKey;
    canvas.setPointerCapture(event.pointerId);
  });

  listen(canvas, 'pointermove', (event) => {
    if (!drag) { sendPointer(event); showConnectionPreview(event); return; }
    if (event.pointerId !== drag.pointer) return;
    if (drag.type === 'laser') {
      for (const sample of event.getCoalescedEvents?.() ?? []) traceLaser(sample, drag.stroke);
      traceLaser(event, drag.stroke);
      return;
    }
    const point = canvasPoint(event);
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (drag.type === 'marquee') {
      const a = worldPoint(drag.start), b = worldPoint(point);
      guides.innerHTML = `<rect x="${Math.min(a.x,b.x)}" y="${Math.min(a.y,b.y)}" width="${Math.abs(a.x-b.x)}" height="${Math.abs(a.y-b.y)}" fill="var(--accent)" fill-opacity=".1" stroke="var(--accent)" stroke-width="${1/zoom}"/>`;
    } else if (drag.type === 'pan') {
      pan = { x: drag.pan.x + dx, y: drag.pan.y + dy };
      transform();
    } else if (drag.type === 'connector') {
      previewConnector(drag, event);
      draw();
    } else if (drag.type === 'resize') {
      const { kind, item, corner, customIcon, zoom: startZoom } = drag;
      drag.preview = { ...item, ...resizeItem(kind, item, corner, { x: dx / startZoom, y: dy / startZoom }, customIcon) };
      draw();
    } else if (drag.type === 'group' || drag.prior) {
      const start = gridPoint(drag.start);
      const end = gridPoint(point);
      if (drag.type === 'group') {
        drag.preview = {
          parentId, id: 'preview', label: 'NEW GROUP', color: DEFAULT_GROUP_COLOR,
          x: snap(Math.min(start.x, end.x)), y: snap(Math.min(start.y, end.y)),
          width: Math.max(1, Math.abs(snap(end.x - start.x))),
          height: Math.max(1, Math.abs(snap(end.y - start.y)))
        };
      } else {
        const initial = drag.prior[drag.kind].find(item=>item.id===drag.id);
        const raw = {x:initial.x+end.x-start.x, y:initial.y+end.y-start.y};
        const snapped = event.altKey || drag.kind==='groups' ? {point:raw, guides:[]} :
          smartSnap(currentScene(),drag.moving,raw,Math.min(.45,.22/zoom));
        const dest = { x: snapped.point.x===raw.x ? snap(raw.x) : snapped.point.x,
          y: snapped.point.y===raw.y ? snap(raw.y) : snapped.point.y };
        translate(model,drag.prior,drag.moving,dest.x-initial.x,dest.y-initial.y);
        const p = project(dest.x,dest.y);
        guides.innerHTML = snapped.guides.map(item=>{
          const q = project(item.x,item.y);
          return `<path d="M${p.x} ${p.y} L${q.x} ${q.y}" stroke="var(--accent)" stroke-dasharray="5 4" stroke-width="${1.5/zoom}"/>`;
        }).join('');
        selection = drag.ids;
        selected = { kind: drag.kind, id: drag.id };
      }
      draw();
    }
    sendPointer(event);
  });

  function endPointer(event, cancelled = false) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const current = drag;
    drag = null;
    guides.replaceChildren();
    canvas.classList.remove('dragging', 'resizing', 'routing');
    if (current.type === 'laser') {
      lastPick = null;
      if (!cancelled) traceLaser(event, current.stroke);
      laser.finish(current.stroke);
      sendPointer(event);
      return;
    }
    if (cancelled) {
      lastPick = null;
      if (current.prior) {
        model = current.prior;
        if (!roomID) documents.set(model.id, model);
      }
      update();
      return;
    }
    if (current.type==='marquee' && current.moved) {
      const ids = marquee(currentScene(),worldPoint(current.start),worldPoint(canvasPoint(event)));
      selectMany(new Set([...(current.shift ? selectedIds() : []),...ids]));
      lastPick = null;
      return;
    }
    if (tool==='select' && current.type==='select' && !current.moved && current.shift && current.id) {
      const ids = selectedIds();
      if (!ids.delete(current.id)) ids.add(current.id);
      selectMany(ids);
      lastPick = null;
      return;
    }
    if (current.type === 'pan') {
      lastPick = null;
      return;
    }
    if (current.type === 'connector') {
      lastPick = null;
      if (!current.moved) return;
      previewConnector(current, event);
      draw();
      if (!current.preview) return notify(current.invalid);
      const key = ['from', 'to'].includes(current.handle) ? current.handle : 'waypoints';
      commit((draft) => {
        const edge = draft.edges.find(({ id }) => id === current.id);
        if (edge) edge[key] = current.preview[key];
        if (edge && current.port) edge[key+'Port'] = current.port;
      });
      return;
    }
    if (current.type === 'resize') {
      lastPick = null;
      if (!current.moved) return;
      const point = canvasPoint(event);
      const { kind, id, item, corner, customIcon, start, zoom: startZoom } = current;
      const delta = { x: (point.x - start.x) / startZoom, y: (point.y - start.y) / startZoom };
      const change = resizeItem(kind, item, corner, delta, customIcon);
      draw();
      commit((draft) => {
        const entry = draft[kind].find((candidate) => candidate.id === id);
        if (entry) Object.assign(entry, change);
      });
      return;
    }
    const point = gridPoint(canvasPoint(event));
    if (current.type === 'group') {
      if (model.groups.length >= 80) { draw(); return notify('This diagram already has 80 groups.'); }
      selection.clear();
      const item = { parentId, ...(current.preview || { x: snap(point.x), y: snap(point.y), width: 4, height: 3, label: 'NEW GROUP', color: DEFAULT_GROUP_COLOR }), id: makeId() };
      selected = { kind: 'groups', id: item.id };
      setTool('select');
      commit((draft) => draft.groups.push(item));
      return;
    }
    if (current.moved && current.prior) {
      lastPick = null;
      commit(() => {}, true, current.prior);
    } else if (!current.moved) {
      const pick = tool === 'select' && current.id ? { id: current.id, at: performance.now(), ...current.start } : null;
      const edit = pick && lastPick?.id === pick.id && pick.at - lastPick.at < 420 &&
        Math.hypot(pick.x - lastPick.x, pick.y - lastPick.y) < 7;
      lastPick = edit ? null : pick;
      choose(current.kind, current.id, point);
      if (edit && current.kind==='nodes') openScene(current.id);
      else if (edit) editSelectionLabel();
    } else {
      lastPick = null;
    }
  }

  function finishPointer(event, cancelled = false) {
    endPointer(event, cancelled);
    if (!drag && deferredRemote) {
      deferredRemote = false;
      if (live.current) receiveSharedBoard(live.current);
    }
  }
  listen(canvas, 'pointerup', (event) => finishPointer(event));
  listen(canvas, 'pointercancel', (event) => finishPointer(event, true));
  listen(canvas, 'lostpointercapture', (event) => {
    if (drag?.pointer === event.pointerId) finishPointer(event, true);
  });
  listen(canvas, 'pointerleave', () => {
    guide.setAttribute('hidden', '');
    live?.cursor({ view:camera(), x: 0, y: 0, visible: false });
  });
  listen(canvas, 'wheel', (event) => {
    unfollow();
    event.preventDefault();
    lastPick = null;
    const speed = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport().h : 1;
    if (event.ctrlKey || event.metaKey) {
      zoomTo(zoom * Math.exp(-event.deltaY * speed * .002), canvasPoint(event));
      return;
    }
    const sideways = event.shiftKey && !event.deltaX;
    pan.x -= (sideways ? event.deltaY : event.deltaX) * speed;
    pan.y -= (sideways ? 0 : event.deltaY) * speed;
    transform();
  }, { passive: false });

  listen($('#palette'), 'dragstart', (event) => {
    const button = event.target.closest('[data-component]');
    if (!button) return;
    event.dataTransfer.setData('application/x-diagram-ic-component', button.dataset.component);
    event.dataTransfer.effectAllowed = 'copy';
  });
  listen(canvas, 'dragover', (event) => event.preventDefault());
  listen(canvas, 'drop', (event) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file) return readDiagram(file);
    const type = event.dataTransfer.getData('application/x-diagram-ic-component');
    if (type) place(type, gridPoint(canvasPoint(event)));
  });

  listen(inspector, 'input', (event) => {
    if (event.target.matches('[data-service-name]')) {
      const names = Array.from(inspector.querySelectorAll('[data-service-name]'), input => input.value);
      draw(serviceNames(names));
      return;
    }
    if (event.target.dataset.field==='thickness') {
      event.target.closest('label').querySelector('output').value=event.target.value+' px';
    }
    if (event.target.dataset.field === 'arrowSize' && selected?.kind === 'edges') {
      const size = arrowSize(event.target.valueAsNumber);
      const arrows = scene.querySelectorAll(`[data-id="${selected.id}"] .connector-arrow`);
      arrows.forEach(arrow=>arrow.setAttribute('d',arrowPath(size)));
      inspector.querySelector('.arrow-size output').value = size + '%';
    }
  });

  listen(inspector, 'keydown', (event) => {
    const field = event.target.dataset.field;
    if (!field) return;
    if (event.key === 'Escape' && ['text', 'number'].includes(event.target.type)) {
      const value = (target() || model)[field];
      event.target.value = field === 'scale' ? Math.round(componentScale(value) * 100) : value ?? '';
    } else if (event.key !== 'Enter' || !['text', 'number'].includes(event.target.type)) {
      return;
    }
    event.preventDefault();
    canvas.focus({ preventScroll: true });
  });

  function changeField(key, value) {
    if (target()?.locked) return;
    if (selected?.kind==='groups' && ['x','y'].includes(key)) {
      const delta = value-target()[key];
      const ids = movers(currentScene(),new Set([selected.id]));
      commit(draft=>translate(draft,model,ids,key==='x'?delta:0,key==='y'?delta:0));
      return;
    }
    const current = selected;
    commit((draft) => {
      const entry = current ? draft[current.kind].find(({ id }) => id === current.id) : draft;
      if (entry) entry[key] = value;
    }, key === 'arrow' || key==='network' || key==='ip');
  }
  listen(inspector, 'services-change', (event) => {
    if (selected?.kind === 'nodes' && selected.id === event.detail.id) changeField('services', event.detail.services);
  });
  listen(inspector, 'rich-change', (event) => {
    const key = event.target.dataset.field;
    if (key === 'description' || key === 'subtitle') changeField(key, event.detail);
  });
  listen(inspector, 'change', (event) => {
    const input = event.target;
    const key = input.dataset.field;
    if (!key) return;
    let value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? snap(input.valueAsNumber || 0) : input.value.trim();
    if (key === 'thickness') value = input.valueAsNumber;
    if (key === 'arrowSize') value = arrowSize(input.valueAsNumber);
    if (key === 'scale') {
      value = componentScale(Number.isFinite(input.valueAsNumber) ? input.valueAsNumber / 100 : target()?.scale);
    }
    if (key === 'name' && !value) value = 'Untitled diagram';
    if (key === 'label' && selected?.kind === 'nodes' && !value) value = 'Component';
    if (key === 'width' || key === 'height') value = Math.max(1, value);
    if (input.type !== 'checkbox') input.value = key === 'scale' ? Math.round(value * 100) : value;
    changeField(key, value);
  });

  function modal(title, body, participants = false) {
    if (signal.aborted) return;
    render({ dialog: { title, body, participants } });
    if (!dialog.open) dialog.showModal();
  }

  function collaborationDialog() {
    if (!roomID) {
      modal('Collaborate on this board', <>
        <p>People with the link join as viewers. Give them edit access in Shared board.</p>
        <div className="dialog-buttons"><button className="button button-secondary" data-action="close-dialog">Cancel</button>
          <button className="button button-primary" data-action="start-collaboration">Create shared board</button></div>
      </>);
      return;
    }
    const invite = room?.owner ? ownInvite(roomID) : '';
    modal('Shared board', <>
      {room?.owner && <p>New participants join with view access. You can change access while they’re here.</p>}
      {invite && <label className="field">Invite link<input id="share-link" type="text" value={invite} readOnly /></label>}
      <div className="dialog-buttons">
        {room?.owner && <button className={'button ' + (invite ? 'button-secondary' : 'button-primary')}
          data-action="renew-invite">{invite ? 'Replace invite' : 'Create invite link'}</button>}
        {invite && <button className="button button-primary" data-action="copy-invite">Copy link</button>}
        {!room?.owner && <button className="button button-secondary" data-action="close-dialog">Done</button>}
      </div>
      {room?.owner && <GuestLink id={roomID}/>}
    </>, true);
  }

  function receiveSharedBoard(next) {
    if (drag && drag.type !== 'pan' && drag.type !== 'laser') { deferredRemote = true; return; }
    const first = !roomReady;
    roomReady = true;
    model = next;
    const lostSelection = selected && !target();
    if (lostSelection) { selected = null; showInspector(false); }
    if (first) { fit(); live?.cursor({x:0,y:0,visible:false,view:camera()}); }
    render({ roomLoading: false });
    update(first || lostSelection || !inspector.contains(document.activeElement));
  }

  async function startSharedBoard(invite) {
    try {
      room = await openSharedBoard(roomID, invite, signal);
      recovery = await local.setting(recoveryKey).catch(()=>null);
      if (recovery) notify('There is a local draft. Open History & activity to review it.');
      if (signal.aborted) return;
      if (invite) window.history.replaceState(null, '', sharedEditor(roomID));
      live = connectSharedBoard(roomID, {
        onDiagram: receiveSharedBoard,
        onPeers: (members, self) => {
          peers = members;
          render({ peers, self });
          followPeer();
        },
        onComment: comment => {
          window.dispatchEvent(new CustomEvent('room-comment',{detail:comment}));
          const node = model.nodes.find(item=>item.id===comment.node);
          if (comment.text.toLowerCase().includes('@'+account.name.toLowerCase()))
            notify(comment.author+' mentioned you on '+(node?.label || 'a component')+' · '+comment.text.slice(0,80));
        },
        onAccess: (canEdit) => {
          if (readOnly === !canEdit) return;
          readOnly = !canEdit;
          if (readOnly) {
            if (drag && drag.type !== 'laser') finishPointer({ pointerId: drag.pointer }, true);
            histories.clear();
            setTool('select');
            showLibrary(false);
          }
          render({ readOnly });
          panel();
          if (roomReady) notify(readOnly ? 'You now have view-only access.' : 'You can now edit this board.');
        },
        onLaser: (clientId, samples) => {
          for (const point of samples) laser.sample(clientId + '/' + point.id, point);
        },
        onStatus: syncStatus,
        onError: notify
      });
    } catch (error) {
      if (signal.aborted) return;
      render({ roomLoading: false, roomError: error.message, failed: true, saving: 'Shared board unavailable' });
    }
  }
  listen(dialog, 'close', () => { if (!dialog.open) render({ dialog: null }); });

  const choice = (label, action, symbol, shortcut) => <button className="menu-choice" data-action={action}>
    <Icon name={symbol} />{label}{shortcut && <small>{shortcut}</small>}</button>;

  function download(content, extension, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = (model.name.replace(/[<>:"/\\|?*]/g, '-').trim() || 'diagram') + '.' + extension;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function png() {
    const image = new Image();
    const url = URL.createObjectURL(new Blob([await portableSvg(currentScene())], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      image.src = url;
      await image.decode();
      const surface = document.createElement('canvas');
      const ratio = Math.min(2, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
      surface.width = Math.ceil(image.naturalWidth * ratio);
      surface.height = Math.ceil(image.naturalHeight * ratio);
      surface.getContext('2d').drawImage(image, 0, 0, surface.width, surface.height);
      const blob = await new Promise((resolve) => surface.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not render PNG.');
      download(blob, 'png', 'image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function exportAsset(url, errorMessage) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(errorMessage);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function portableSvg(diagram) {
    const usedTypes = [...new Set(diagram.nodes.map(({ type }) => type))].filter((type) => illustrations.has(type));
    const [font, embedded] = await Promise.all([
      exportAsset(boardFont(diagram).asset, 'The board font could not be loaded for export.'),
      Promise.all(usedTypes.map(async (type) => [
        type, await exportAsset(illustrations.get(type), 'The component illustrations could not be loaded for export.')
      ]))
    ]);
    await document.fonts.load(`14px ${boardFont(diagram).name}`);
    return svgFile(diagram, new Map(embedded), font);
  }

  async function readDiagram(file) {
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error('The JSON file exceeds the 6 MB limit.');
      const models = importDocuments(JSON.parse(await file.text()));
      const count = addDocuments(models);
      notify(count === 1 ? 'Imported as a new diagram.' : `Imported ${count} diagrams, one per view.`);
    } catch (error) {
      notify(error instanceof SyntaxError ? 'The file does not contain valid JSON.' : error.message);
    }
  }

  async function readIcon(file) {
    if (!file) return;
    try {
      const extension = file.name.split('.').at(-1).toLowerCase();
      const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
      if (!types[extension] || file.size > 440_000) throw new Error('Choose a PNG, JPEG, WebP or SVG file under 440 KB.');
      if (model.icons.length >= 32) throw new Error('This diagram already has 32 custom icons.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text = '';
      for (let index = 0; index < bytes.length; index += 4096) {
        text += String.fromCharCode(...bytes.subarray(index, index + 4096));
      }
      const image = 'data:' + types[extension] + ';base64,' + btoa(text);
      const test = new Image();
      test.src = image;
      await test.decode();
      const entry = { id: makeId(), label: file.name.replace(/\.[^.]+$/, '').slice(0, 45) || 'Custom icon', image };
      if (new Blob([JSON.stringify(model), image]).size > MAX_BYTES - 1024) throw new Error('This diagram has reached the 6 MB size limit.');
      category = 'Custom';
      savedIcons = [entry,...savedIcons].slice(0,100);
      local.setSetting('icon-library',savedIcons).catch(()=>notify('Unable to save icon library.'));
      commit((draft) => draft.icons.push(entry));
      setTool('place', entry.id);
      notify('Custom icon added. Click the grid to place it.');
    } catch (error) {
      notify(error.message || 'The image could not be opened.');
    }
  }

  async function showCloud() {
    const status = await cloudRequest('/status');
    if (!status.enabled) {
      modal('Server storage', <p>Server storage is disabled for this instance. Your documents are saved in this browser. Use JSON export to take a copy with you.</p>);
      return;
    }
    if (!cloudToken) {
      modal('Connect to server storage', <>
        <p>Enter the token configured for this DiagClaw server.</p>
        <form id="cloud-login"><label className="field">Access token<input type="password" name="token" autoComplete="off" required /></label>
          <div className="dialog-buttons"><button className="button button-primary">Connect</button></div></form>
      </>);
      return;
    }
    const result = await cloudRequest('', cloudToken);
    const link = cloudLinks.get(model.id);
    modal('Server storage', <>
      <p>Publish the current edit or open a server diagram as its own local copy.</p>
      {choice(link ? 'Save a new server revision' : 'Publish current diagram', 'cloud-save', 'upload')}
      {link && choice('Publish as a separate copy', 'cloud-copy', 'copy')}
      <div className="cloud-list">{result.diagrams.map((entry) => <button key={entry.id}
        className="menu-choice" data-cloud-document={entry.id}><Icon name="diagram" />{entry.name}
        <small>{entry.archived ? 'Archived · ' : ''}v{entry.revision}</small></button>)}</div>
      <div className="dialog-buttons"><button className="button button-secondary" data-action="cloud-logout">Disconnect</button></div>
    </>);
  }

  async function publish(copy = false) {
    const snapshot = structuredClone(model);
    clearTimeout(cloudTimers.get(snapshot.id));
    cloudTimers.delete(snapshot.id);
    const response = await writeCloud(snapshot, copy);
    await showCloud();
    notify('Server revision ' + response.revision + ' saved.');
  }

  function scheduleCloud(snapshot) {
    const link = cloudLinks.get(snapshot.id);
    if (!cloudToken || !link || link.paused) return;
    link.waiting = true;
    status();
    clearTimeout(cloudTimers.get(snapshot.id));
    const timer = setTimeout(() => {
      cloudTimers.delete(snapshot.id);
      writeCloud(snapshot).catch((error) => notify('Saved locally. ' + error.message));
    }, 1100);
    cloudTimers.set(snapshot.id, timer);
  }

  async function writeCloud(snapshot, copy = false) {
    const localId = snapshot.id;
    const earlier = cloudWrites.get(localId) || Promise.resolve();
    const token = cloudToken;
    const operation = earlier.catch(() => {}).then(async () => {
      const link = cloudLinks.get(localId);
      if (token !== cloudToken || !token) throw new Error('Connect to server storage to sync.');
      if (!documents.has(localId)) throw new Error('The local diagram was removed.');
      const existing = copy ? null : link;
      const id = existing?.id || (copy ? makeId() : localId);
      const diagram = { ...normalize(snapshot), id };
      try {
        const response = await cloudRequest('/' + id, token, {
          method: 'PUT', body: JSON.stringify({ diagram, revision: existing?.revision || 0 })
        });
        if (documents.has(localId)) {
          cloudLinks.set(localId, { id, revision: response.revision, waiting: cloudTimers.has(localId) });
        }
        return response;
      } catch (error) {
        if (link) Object.assign(link, { paused: true, waiting: false });
        throw error;
      }
    });
    cloudWrites.set(localId, operation);
    try {
      return await operation;
    } finally {
      if (cloudWrites.get(localId) === operation) cloudWrites.delete(localId);
      status();
    }
  }

  async function showServerDocument(id) {
    const record = await cloudRequest('/' + id, cloudToken);
    modal(record.diagram.name, <>
      <p>Open the latest version or recover an earlier version as a separate local document.</p>
      {record.archived && <p>This server diagram is archived. Restore it to publish edits.</p>}
      <button className="menu-choice" data-cloud-open={id}>
        <Icon name="folder" />{record.archived ? 'Open an archived copy' : 'Open latest version'}<small>v{record.revision}</small></button>
      {record.history.map((entry) => <button key={entry.revision} className="menu-choice" data-cloud-open={id} data-backup={entry.revision}>
        <Icon name="undo" />Restore a local copy<small>v{entry.revision}</small></button>)}
      <div className="dialog-buttons"><button className="button button-secondary" data-action="cloud">Back</button>
        <button className="button button-secondary" data-cloud-archive={id} data-revision={record.revision} data-archived={!record.archived}>
          {record.archived ? 'Restore on server' : 'Archive on server'}</button></div>
    </>);
  }

  async function openServerDocument(id, backup) {
    const record = await cloudRequest('/' + id + (backup ? '/history/' + backup : ''), cloudToken);
    const [copy] = importDocuments(record.diagram);
    if (!backup && !record.archived) cloudLinks.set(copy.id, { id, revision: record.revision });
    addDocuments([copy]);
    dialog.close();
    notify(backup ? 'Backup restored as a separate local diagram.' : 'Server diagram opened as a local copy.');
  }

  listen(dialog, 'submit', async (event) => {
    if (event.target.id !== 'cloud-login') return;
    event.preventDefault();
    try {
      const token = new FormData(event.target).get('token');
      await cloudRequest('', token);
      cloudToken = token;
      render({ workspace: 'Server connected' });
      await showCloud();
    } catch (error) {
      notify(error.message);
    }
  });

  function endShow() {
    presenting = false;
    $('.studio').classList.remove('presenting');
    if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
    setTool('select');
    fit();
  }
  listen(document,'fullscreenchange',()=>{
    if (presenting && !document.fullscreenElement) endShow();
    else if (presenting) fit();
  });

  function refreshInventory() {
    if (!dialog.open || !dialog.querySelector('.inventory')) return;
    window.dispatchEvent(new CustomEvent('device-status',{detail:{rows:devices(model,monitored),monitoring}}));
  }

  function inventory() {
    modal('Device inventory',<Inventory rows={devices(model,monitored)} monitoring={monitoring} locate={row=>{
      dialog.close();
      openScene(row.parentId);
      revealLayer('nodes',row.id);
    }}/>);
  }

  async function exportReport(format) {
    const copy = structuredClone(model);
    const { report } = await import('./reports.mjs');
    const blob = await report(format,copy,devices(copy,monitored),portableSvg);
    download(blob,format,blob.type);
    dialog.close();
  }

  const actions = {
    inside: ()=>openScene(selected.id),
    outside: ()=>{ unfollow(); openScene(model.nodes.find(item=>item.id===parentId)?.parentId); },
    unfollow,
    inventory,
    xlsx: ()=>exportReport('xlsx'),
    pdf: ()=>exportReport('pdf'),
    comments: ()=>{
      if (!roomID) return collaborationDialog();
      modal('Comments · '+target().label,<Comments node={selected.id} peers={peers} id={roomID} readOnly={readOnly}/>);
    },
    timeline: ()=>modal('History & activity', <Timeline boardId={model.id} room={roomID} recovery={recovery} readOnly={readOnly}
      restore={snapshot=>{
        if (snapshot.id!==model.id || readOnly || !confirm('Restore all diagrams to this version? This affects everyone on the board.')) return;
        commit(draft=>Object.assign(draft,snapshot));
        recovery = null;
        dialog.close();
        openScene('');
      }}/>),
    lock: ()=>{
      const ids = selectedIds();
      const locked = !target()?.locked;
      commit(draft=>{
        for (const kind of kinds) for (const item of draft[kind]) if (ids.has(item.id)) item.locked=locked;
      });
    },
    present: async ()=>{
      select(null,null);
      showLibrary(false);
      presenting = true;
      $('.studio').classList.add('presenting');
      setTool('hand');
      fit();
      try { await $('.studio').requestFullscreen(); } catch { notify('Presentation in this window. Press Esc to exit.'); }
    },
    'end-present':endShow,
    library: () => {
      if (library.classList.contains('show') && !$('#components-panel').hidden) showLibrary(false);
      else openComponents();
    },
    'open-components': openComponents,
    'browse-layers': () => {
      selectLibraryTab('layers');
      showLibrary(true);
      $('#layers-tab').focus();
    },
    'toggle-layers': () => {
      if (library.classList.contains('show') && layerTab === 'layers') showLibrary(false);
      else actions['browse-layers']();
    },
    'close-library': () => {
      showLibrary(false);
      $(layerTab === 'layers' || readOnly ? '[data-action="toggle-layers"]' : '[data-action="library"]').focus();
    },
    'toggle-inspector': () => showInspector(!inspector.classList.contains('show')),
    'close-inspector': () => { showInspector(false); canvas.focus(); },
    collaborate: collaborationDialog,
    'start-collaboration': async () => {
      if (creatingRoom) return;
      creatingRoom = true;
      try {
        const id = await createSharedBoard(model);
        location.assign(sharedEditor(id));
      } finally { creatingRoom = false; }
    },
    'renew-invite': async () => {
      if (ownInvite(roomID) && !window.confirm('Replace this link? Existing participants keep their access.')) return;
      await refreshInvite(roomID);
      collaborationDialog();
    },
    'copy-invite': async () => {
      const input = $('#share-link');
      try { await navigator.clipboard.writeText(input.value); notify('Invite link copied.'); }
      catch { input.select(); notify('Copy the selected link.'); }
    },
    new: () => modal('New diagram', <BoardTypeChoices onChoose={(diagram) => {
      dialog.close();
      addDocuments([diagram]);
    }} />),
    rename: () => { select(null, null); showInspector(true); $('[data-field="name"]')?.select(); },
    duplicate: () => {
      const [copy] = importDocuments(model);
      copy.name = (copy.name.slice(0, 72) + ' copy');
      addDocuments([copy]);
      notify('Diagram duplicated.');
    },
    'delete-document': () => modal('Delete diagram?', <>
      <p>This removes the diagram from this browser. Any published server versions are kept.</p>
      <div className="dialog-buttons"><button className="button button-secondary" data-action="close-dialog">Cancel</button>
        <button className="button button-primary" data-action="confirm-delete">Delete diagram</button></div>
    </>),
    'confirm-delete': () => {
      if (roomID) return;
      const id = model.id;
      documents.delete(id);
      histories.delete(id);
      clearTimeout(cloudTimers.get(id));
      cloudTimers.delete(id);
      cloudLinks.delete(id);
      failedDocuments.delete(id);
      const replacement = documents.values().next().value || blank();
      if (!documents.size) addDocuments([replacement]);
      else openModel(replacement.id);
      persist(() => local.remove(id, replacement.id));
      dialog.close();
    },
    'delete-selection': removeSelected,
    'duplicate-selection': duplicateSelection,
    'zoom-out': () => zoomTo(zoom / 1.2),
    'zoom-in': () => zoomTo(zoom * 1.2),
    'zoom-reset': () => zoomTo(1),
    'toggle-grid': () => commit((draft) => { draft.grid = !draft.grid; }),
    'reset-route': () => {
      if (selected?.kind === 'edges' && !target()?.locked) commit((draft) => { draft.edges.find((edge) => edge.id === selected.id).waypoints = []; });
    },
    'toggle-minimap': () => {
      render({ map: $('#minimap').hidden });
    },
    undo: () => step('undo'),
    redo: () => step('redo'),
    fit: () => {
      if (smallWorkspace.matches) { showLibrary(false); showInspector(false); }
      fit();
    },
    import: () => $('#diagram-file').click(),
    export: () => modal('Export diagram', <>
      {choice('Device inventory', 'xlsx', 'file', 'XLSX')}
      {choice('Diagram documentation', 'pdf', 'file', 'PDF')}
      {choice('Editable diagram', 'export-json', 'file', 'JSON')}
      {choice('Scalable image', 'export-svg', 'image', 'SVG')}
      {choice('High-resolution image', 'export-png', 'image', 'PNG')}
    </>),
    'export-json': () => { download(JSON.stringify(model, null, 2), 'json', 'application/json'); dialog.close(); },
    'export-svg': async () => { download(await portableSvg(currentScene()), 'svg', 'image/svg+xml'); dialog.close(); },
    'export-png': async () => { await png(); dialog.close(); },
    'add-icon': () => $('#icon-file').click(),
    'close-dialog': () => dialog.close(),
    help: () => modal('Keyboard shortcuts', <>
      <p>Use these shortcuts while the canvas is active.</p>
      <dl className="shortcuts">{[['Select', 'V'], ['Pan canvas', 'Right-drag / Scroll / Space + drag'], ['Zoom at pointer', 'Ctrl / Cmd + scroll'],
        ['Hand tool', 'H'], ['Connect', 'C'], ['Add note', 'T'], ['Draw a group', 'G'], ['Laser pointer', 'K'],
        ['Fit diagram', 'F'], ['Find a component', '/'], ['Undo', 'Ctrl / Cmd + Z'], ['Redo', 'Ctrl / Cmd + Shift + Z'],
        ['Select multiple', 'Shift + click / drag'], ['Select all', 'Ctrl / Cmd + A'],
        ['Skip smart guides', 'Alt + drag'], ['Open nested diagram', 'Double-click component'],
        ['Move selection', 'Arrow keys'], ['Duplicate selection', 'Ctrl / Cmd + D'], ['Delete selection', 'Delete'],
        ['Cancel tool', 'Esc']].map(([label, key]) => <div key={label} className="shortcut-row"><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
    </>),
    cloud: showCloud,
    'cloud-save': () => publish(),
    'cloud-copy': () => publish(true),
    'cloud-logout': () => {
      cloudToken = '';
      for (const timer of cloudTimers.values()) clearTimeout(timer);
      cloudTimers.clear();
      for (const link of cloudLinks.values()) link.waiting = false;
      render({ workspace: 'Local workspace' });
      status();
      dialog.close();
    }
  };

  listen(document, 'click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    try {
      if (data.follow) {
        following = data.follow;
        render({following:peers.find(p=>p.userId===following)?.name});
        dialog.close();
        followPeer();
      }
      if (data.action && actions[data.action]) await actions[data.action]();
      if (data.tool) {
        setTool(data.tool);
        if (event.detail) canvas.focus({ preventScroll: true });
      }
      if (data.component) {
        setTool('place', data.component);
        showLibrary(false);
        showInspector(false);
        canvas.focus({ preventScroll: true });
      }
      if (data.category) { category = data.category; palette(); }
      if (data.tone) changeField('color', data.tone);
      if (data.libraryTab) selectLibraryTab(data.libraryTab);
      if (data.layerId) {
        if (event.shiftKey) {
          const ids = selectedIds();
          if (!ids.delete(data.layerId)) ids.add(data.layerId);
          selectMany(ids);
        } else revealLayer(data.layerKind, data.layerId);
      }
      if (data.cloudDocument) await showServerDocument(data.cloudDocument);
      if (data.cloudOpen) await openServerDocument(data.cloudOpen, data.backup);
      if (data.cloudArchive) {
        await cloudRequest('/' + data.cloudArchive, cloudToken, {
          method: 'PATCH', body: JSON.stringify({ revision: Number(data.revision), archived: data.archived === 'true' })
        });
        for (const link of cloudLinks.values()) {
          if (link.id === data.cloudArchive) Object.assign(link, { paused: true, waiting: false });
        }
        status();
        await showServerDocument(data.cloudArchive);
        notify(data.archived === 'true' ? 'Server diagram archived.' : 'Server diagram restored.');
      }
    } catch (error) {
      notify(error.message);
    }
  });

  for (const [name, read] of [['diagram', readDiagram], ['icon', readIcon]]) {
    listen($('#' + name + '-file'), 'change', (event) => {
      read(event.target.files[0]);
      event.target.value = '';
    });
  }
  listen($('#search'), 'input', palette);
  listen($('#search'), 'keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      actions['close-library']();
    }
  });
  listen($('.library-tabs'), 'keydown', (event) => {
    if (readOnly) return;
    const tab = event.target.closest('[data-library-tab]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' || (event.key !== 'End' && tab.dataset.libraryTab === 'components')
      ? 'layers' : 'components';
    selectLibraryTab(next);
    document.getElementById(next + '-tab').focus();
  });
  listen(document, 'keydown', (event) => {
    if (event.defaultPrevented || dialog.open || boardMenu.matches(':popover-open') || event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (drag?.type === 'connector') {
      if (key === 'escape') finishPointer({ pointerId: drag.pointer }, true);
      return;
    }
    if (presenting) { if (key==='escape') endShow(); if (key==='k') setTool(tool==='laser'?'hand':'laser'); if (key==='f') fit(); return; }
    if ((event.ctrlKey || event.metaKey) && key==='a') {
      event.preventDefault();
      selectMany(new Set(kinds.flatMap(kind=>currentScene()[kind].map(item=>item.id))));
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (event.target.closest('[data-kind]') && ['enter', ' '].includes(key)) {
      const data = event.target.closest('[data-kind]').dataset;
      event.preventDefault();
      choose(data.kind, data.id, { x: 0, y: 0 });
      return;
    }
    if (mod && ['z', 'y'].includes(key)) { event.preventDefault(); step(key === 'y' || event.shiftKey ? 'redo' : 'undo'); return; }
    if (mod && key === 's') { event.preventDefault(); saveCurrent(); return; }
    if (mod && key === 'd' && target()) { event.preventDefault(); duplicateSelection(); return; }
    if (mod || event.altKey) return;
    const keyTools = { v: 'select', h: 'hand', c: 'connect', t: 'note', g: 'group', k: 'laser' };
    if (keyTools[key]) setTool(keyTools[key]);
    if (key === ' ' && !event.target.closest('button')) { event.preventDefault(); space = true; toolbar(); }
    if (key === 'escape') { unfollow(); setTool('select'); select(null, null); showLibrary(false); canvas.focus(); }
    if (key === 'delete' || key === 'backspace') { event.preventDefault(); removeSelected(); }
    if (key === 'f') actions.fit();
    if (key === '+' || key === '=') zoomTo(zoom * 1.2);
    if (key === '-') zoomTo(zoom / 1.2);
    if (key === '/') {
      event.preventDefault();
      openComponents();
    }
    if (key.startsWith('arrow') && (event.target === document.body || canvas.contains(event.target))) {
      event.preventDefault();
      const dx = key === 'arrowright' ? 1 : key === 'arrowleft' ? -1 : 0;
      const dy = key === 'arrowdown' ? 1 : key === 'arrowup' ? -1 : 0;
      if (!nudgeSelection(dx, dy, event.shiftKey ? 2 : .5)) {
        pan.x -= dx * 23; pan.y -= dy * 23; transform();
      }
    }
  });
  listen(document, 'keyup', (event) => {
    if (event.key === ' ' && space) { space = false; toolbar(); }
  });
  function hideSharedCursor() { live?.cursor({ view:camera(), x: 0, y: 0, visible: false }); }
  listen(window, 'blur', () => { space = false; toolbar(); hideSharedCursor(); });
  listen(document, 'visibilitychange', () => { if (document.hidden) hideSharedCursor(); });
  listen(window, 'pagehide', () => live?.pause());
  listen(window, 'pageshow', (event) => { if (event.persisted) live?.resume(); });
  listen(window, 'beforeunload', (event) => {
    if (pending || failedDocuments.size || hasStorageError || live?.pending) event.preventDefault();
  });

  async function start() {
    listen(document.fonts, 'loadingdone', () => draw());
    canvas.insertAdjacentHTML('afterbegin', `<defs><pattern id="iso-grid" width="76" height="40" patternUnits="userSpaceOnUse" color="#747474">
      <path d="M0 20 38 0 76 20 38 40Z" fill="none" stroke="currentColor" stroke-opacity=".19" stroke-width=".75"/>
      <circle cx="0" cy="20" r=".85" fill="currentColor" fill-opacity=".25"/>
      <circle cx="38" cy="0" r=".85" fill="currentColor" fill-opacity=".25"/></pattern>${illustrationDefinitions(illustrations)}</defs>`);
    guide.setAttribute('hidden', '');
    observer = new ResizeObserver(transform);
    observer.observe(canvas);
    if (roomID) {
      render({ shared: true, roomID, readOnly, roomLoading: true });
      status();
      void startSharedBoard(new URLSearchParams(url.hash.slice(1)).get('invite'));
    }
    try {
      const requestedId = new URL(location.href).searchParams.get('id');
      savedIcons = await local.setting('icon-library') || [];
      if (signal.aborted) return;
      palette();
      await local.seed(sample());
      const [stored, last] = await Promise.all([local.list(), local.active()]);
      if (signal.aborted) return;
      for (const entry of stored) {
        try { documents.set(entry.id, normalize(entry)); } catch { /* Leave the stored copy available for recovery. */ }
      }
      if (roomID) return;
      if (!documents.size) addDocuments([blank()]);
      else openModel([requestedId, last].find((id) => documents.has(id)) || documents.keys().next().value);
    } catch {
      if (signal.aborted || roomID) return;
      model = sample();
      documents.set(model.id, model);
      hasStorageError = true;
      status();
      fit();
      update();
      notify('Local storage is unavailable. Export JSON to keep your work.');
    }
  }

  start();
  return () => {
    lifecycle.abort();
    clearTimeout(monitorTimer);
    hideTooltip();
    laser.clear();
    live?.close();
    observer?.disconnect();
    clearTimeout(toastTimer);
    for (const timer of cloudTimers.values()) clearTimeout(timer);
  };
}
