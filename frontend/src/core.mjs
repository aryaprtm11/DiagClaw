import { normalizeText } from './rich-text.mjs';
import { isWhiteboard, normalizeObjects } from './whiteboard-model.mjs';
import { importExcalidraw } from './whiteboard-import.mjs';

export const MAX_BYTES = 6 * 1024 * 1024;
const DEFAULT_NODE_COLOR = '#b44c4e';
export const DEFAULT_EDGE_COLOR = '#b85353';
export const MIN_ARROW_SIZE = 50;
export const MAX_ARROW_SIZE = 300;
export const MAX_WAYPOINTS = 48;
export const arrowSize = (value) => Number.isFinite(value)
  ? Math.min(MAX_ARROW_SIZE, Math.max(MIN_ARROW_SIZE, Math.round(value))) : 100;
export const DEFAULT_GROUP_COLOR = '#426196';
export const BOARD_FONTS = ['Forum', 'Poppins'];
export const MAX_SUBTITLE = 500;
export const MAX_SERVICES = 100;
export const MAX_SERVICE_NAME = 100;
export function serviceNames(values) {
  if (!Array.isArray(values)) return [];
  return values.slice(0, MAX_SERVICES).map(value => typeof value === 'string'
    ? value.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_SERVICE_NAME) : '').filter(Boolean);
}
export const MIN_COMPONENT_SCALE = .25;
export const MAX_COMPONENT_SCALE = 4;
export function componentScale(value) {
  return Number.isFinite(value)
    ? Math.max(MIN_COMPONENT_SCALE, Math.min(MAX_COMPONENT_SCALE, Math.round(value * 100) / 100))
    : 1;
}

export const PALETTE = [
  { id: 'server', label: 'Server', family: 'Compute', color: DEFAULT_NODE_COLOR },
  { id: 'database', label: 'Database', family: 'Data', color: '#447bd2' },
  { id: 'gateway', label: 'Gateway', family: 'Network', color: '#d98042' },
  { id: 'cloud', label: 'Cloud', family: 'Network', color: '#478eb9' },
  { id: 'users', label: 'Users', family: 'Network', color: '#c46960' },
  { id: 'storage', label: 'Storage', family: 'Data', color: '#3e9b84' },
  { id: 'queue', label: 'Queue', family: 'Compute', color: '#c56594' },
  { id: 'function', label: 'Function', family: 'Compute', color: '#a64143' },
  { id: 'container', label: 'Container', family: 'Compute', color: '#4589bd' },
  { id: 'external', label: 'External', family: 'Network', color: '#66778d' }
];
export const componentAsset = (type) => '/assets/components/' + type + '.png';
export const makeId = () => crypto.randomUUID();
export const isId = (id) => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id);
export const color = (value, fallback = DEFAULT_NODE_COLOR) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const trim = (value, max = 120) => typeof value === 'string' ? value.slice(0, max) : '';
const coordinate = (value) => Number.isFinite(value) ? Math.max(-250, Math.min(250, value)) : 0;
const isPoint = (value) => Number.isFinite(value?.x) && Number.isFinite(value?.y);
const cleanPoint = ({ x, y }) => ({ x: coordinate(x), y: coordinate(y) });
const cleanEnd = (end) => isPoint(end) ? cleanPoint(end) : end;
const safeImage = (value) => typeof value === 'string' && value.length <= 600_000 &&
  /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value);
const bounded = (list, max) => Array.isArray(list) ? list.slice(0, max) : [];

export function blank(name = 'Untitled diagram') {
  const now = new Date().toISOString();
  return {
    format: 'diagram-ic', version: 1, id: makeId(), name,
    description: '', grid: true, arrows: true, font: BOARD_FONTS[0],
    icons: [], nodes: [], edges: [], notes: [], groups: [],
    createdAt: now, updatedAt: now
  };
}

export function blankWhiteboard(name = 'Untitled whiteboard') {
  return { ...blank(name), mode: 'whiteboard', objects: [] };
}

export function createNode(kind, x, y) {
  const item = PALETTE.find((entry) => entry.id === kind);
  return {
    ...layerFields({}), ...Object.fromEntries(Object.keys(deviceFields).map(key => [key, ''])), status: 'Unknown',
    id: makeId(), type: kind, x, y, scale: 1, services: [],
    label: item?.label || 'Custom component', subtitle: item?.family || 'Custom',
    color: item?.color || DEFAULT_NODE_COLOR, description: '', iconPlane: false
  };
}

export function sample() {
  const model = blank('Cloud architecture');
  model.description = 'Reference architecture for an event-driven cloud application.';
  const nodes = [
    ['users', -7.5, 2, 'Users', 'Public internet'],
    ['gateway', -4.5, 2, 'API Gateway', 'Entry point'],
    ['server', 0, -1, 'Web Service', 'Application'],
    ['queue', 4, -2, 'Event Queue', 'Messaging'],
    ['database', 3, 3, 'Database', 'PostgreSQL'],
    ['storage', 6.5, 2.5, 'Object Store', 'Blob storage']
  ];
  model.nodes = nodes.map(([type, x, y, label, subtitle]) => ({ ...createNode(type, x, y), label, subtitle }));
  model.edges = [[0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 5]].map(([from, to]) => ({
    id: makeId(), from: model.nodes[from].id, to: model.nodes[to].id,
    color: DEFAULT_EDGE_COLOR, label: '', arrow: true
  }));
  model.groups = [
    { id: makeId(), x: -9, y: 0, width: 6.7, height: 4, label: 'PUBLIC EDGE', color: '#ac373b' },
    { id: makeId(), x: -1.1, y: -3.5, width: 10.1, height: 8.5, label: 'PRIVATE CLOUD', color: DEFAULT_GROUP_COLOR }
  ];
  return model;
}

export const deviceFields = {
  hostname: 'Hostname', ip: 'IP address', network: 'Network / VLAN', os: 'Operating system',
  cpu: 'CPU', ram: 'RAM', storage: 'Storage', environment: 'Environment', location: 'Location',
  status: 'Status', instance: 'Prometheus instance'
};
export const ports = ['auto', 'left', 'top', 'right', 'bottom'];
export const statuses = ['Unknown', 'Online', 'Offline', 'Maintenance'];
function layerFields(item) {
  return { locked: item.locked === true, parentId: isId(item.parentId) ? item.parentId : '' };
}
const validPort = value => ports.includes(value) ? value : 'auto';

export function normalize(input) {
  if (!input || input.format !== 'diagram-ic' || input.version !== 1 ||
      !isId(input.id) || typeof input.name !== 'string' ||
      !['icons', 'nodes', 'edges', 'groups', 'notes'].every((key) => Array.isArray(input[key]))) {
    throw new Error('This file is not a supported DiagClaw document.');
  }
  const now = new Date().toISOString();
  const ids = new Set();
  const distinct = (value) => {
    if (!isId(value?.id) || ids.has(value.id)) return false;
    ids.add(value.id);
    return true;
  };
  const icons = bounded(input.icons, 32).filter((item) => safeImage(item?.image) && distinct(item))
    .map(({ id, label, image, iconPlane }) => ({ id, label: trim(label, 45) || 'Custom icon', image, iconPlane: iconPlane === true }));
  const types = new Set([...PALETTE.map((item) => item.id), ...icons.map((item) => item.id)]);
  const nodes = bounded(input.nodes, 400).filter(distinct).map((node) => ({
    ...layerFields(node), services: serviceNames(node.services),
    ...Object.fromEntries(Object.keys(deviceFields).map(key => [key, trim(node[key], 100)])),
    status: statuses.includes(node.status) ? node.status : 'Unknown',
    id: node.id, type: types.has(node.type) ? node.type : 'external',
    x: coordinate(node.x), y: coordinate(node.y), scale: componentScale(node.scale),
    label: trim(node.label, 60) || 'Component', subtitle: normalizeText(node.subtitle, MAX_SUBTITLE),
    description: normalizeText(node.description, 1000), color: color(node.color), iconPlane: node.iconPlane === true
  }));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const validEnd = (end) => nodeIds.has(end) || isPoint(end);
  const edges = bounded(input.edges, 900).filter((edge) => edge && edge.from !== edge.to &&
    !(isPoint(edge.from) && isPoint(edge.to) && edge.from.x === edge.to.x && edge.from.y === edge.to.y) &&
    validEnd(edge.from) && validEnd(edge.to) && distinct(edge)).map((edge) => ({
    ...layerFields(edge),
    fromPort: validPort(edge.fromPort), toPort: validPort(edge.toPort),
    traffic: edge.traffic === true, both: edge.both === true,
    startLabel: trim(edge.startLabel, 60), endLabel: trim(edge.endLabel, 60),
    thickness: Number.isFinite(edge.thickness) ? Math.min(10, Math.max(1, edge.thickness)) : 2.3,
    id: edge.id, from: cleanEnd(edge.from), to: cleanEnd(edge.to), label: trim(edge.label, 60),
    color: color(edge.color, DEFAULT_EDGE_COLOR), arrow: edge.arrow !== false, arrowSize: arrowSize(edge.arrowSize),
    style: ['SOLID', 'DOTTED', 'DASHED'].includes(edge.style) ? edge.style : 'SOLID',
    waypoints: bounded(edge.waypoints, MAX_WAYPOINTS).filter(isPoint).map(cleanPoint)
  }));
  const groups = bounded(input.groups, 80).filter(distinct).map((group) => ({
    ...layerFields(group),
    id: group.id, x: coordinate(group.x), y: coordinate(group.y),
    width: Math.max(1, Math.abs(coordinate(group.width))),
    height: Math.max(1, Math.abs(coordinate(group.height))),
    label: trim(group.label, 60), color: color(group.color, DEFAULT_GROUP_COLOR)
  }));
  const notes = bounded(input.notes, 100).filter(distinct).map((note) => ({
    ...layerFields(note),
    id: note.id, x: coordinate(note.x), y: coordinate(note.y), label: trim(note.label, 110),
    color: color(note.color, '#d99a54')
  }));
  const parents = new Map(nodes.map(node => [node.id, node]));
  for (const item of [...nodes, ...notes, ...groups, ...edges]) {
    const seen = new Set([item.id]);
    let cursor = item;
    while (cursor.parentId) {
      if (seen.has(cursor.parentId) || !parents.has(cursor.parentId)) { item.parentId = ''; break; }
      seen.add(cursor.parentId);
      cursor = parents.get(cursor.parentId);
    }
  }
  return {
    format: 'diagram-ic', version: 1, id: input.id,
    name: trim(input.name, 80).trim() || 'Untitled diagram',
    description: normalizeText(input.description, 1000), grid: input.grid !== false,
    font: BOARD_FONTS.includes(input.font) ? input.font : BOARD_FONTS[0],
    arrows: input.arrows !== false, icons, nodes, edges, groups, notes,
    ...(isWhiteboard(input) && { mode: 'whiteboard', objects: normalizeObjects(input.objects) }),
    createdAt: trim(input.createdAt, 30) || now, updatedAt: trim(input.updatedAt, 30) || now
  };
}

function typeFor(icon) {
  const name = String(icon || '').toLowerCase();
  return [
    [/database|postgres|mysql|redis|rds|sql|dynamo/, 'database'],
    [/bucket|storage|blob|s3/, 'storage'],
    [/queue|sns|sqs|kafka|topic|message/, 'queue'],
    [/gateway|router|firewall|balancer|proxy/, 'gateway'],
    [/user|client|person/, 'users'],
    [/lambda|function/, 'function'],
    [/container|docker|kube/, 'container'],
    [/cloud|internet|network/, 'cloud'],
    [/server|ec2|compute|web|api|application/, 'server']
  ].find(([pattern]) => pattern.test(name))?.[1] || 'external';
}

function compactView(data, index) {
  const view = data.v[index];
  if (!Array.isArray(view)) throw new Error('The compact diagram is missing its layout.');
  const ids = [];
  const nodes = bounded(view[0], 400).flatMap(([itemIndex, x, y]) => {
    const item = data.i[itemIndex];
    if (!Array.isArray(item)) return [];
    const node = createNode(typeFor(item[1]), coordinate(x), coordinate(y));
    ids[itemIndex] = node.id;
    return [{ ...node, label: trim(item[0], 60) || node.label, description: trim(item[2], 1000) }];
  });
  const edges = bounded(view[1], 900).map(([from, to]) => ({
    id: makeId(), from: ids[from], to: ids[to], color: DEFAULT_EDGE_COLOR, label: '', arrow: true
  }));
  return { nodes, edges };
}

function fossilView(data, view) {
  const items = new Map(data.items.filter(Boolean).map((item) => [item.id, item]));
  const icons = new Map(bounded(data.icons, 4000).filter(Boolean).map((icon) => [icon.id, icon]));
  const colors = new Map(bounded(data.colors, 200).filter(Boolean).map((entry) => [entry.id, entry.value]));
  const typeMap = new Map();
  const customIcons = [];
  const ids = new Map();
  const nodes = bounded(view.items, 400).filter(Boolean).map((position) => {
    const item = items.get(position.id) || position;
    const iconId = typeof item.icon === 'object' ? item.icon?.id : item.icon;
    const icon = icons.get(iconId);
    const image = icon?.url || icon?.src;
    if (!typeMap.has(iconId) && icon?.collection === 'imported' && safeImage(image)) {
      const id = makeId();
      customIcons.push({ id, image, label: trim(icon.name, 45) || 'Imported icon', iconPlane: icon.isIsometric === false });
      typeMap.set(iconId, id);
    }
    const type = typeMap.get(iconId) || typeFor(icon?.name || iconId);
    const node = createNode(type, coordinate(position.tile?.x), coordinate(position.tile?.y));
    ids.set(position.id, node.id);
    return {
      ...node, label: item.name || item.label || node.label, description: item.description,
      iconPlane: icon?.isIsometric === false && typeMap.has(iconId)
    };
  });
  const edges = bounded(view.connectors, 900).filter(Boolean).map((edge) => {
    const path = Array.isArray(edge.anchors) ? edge.anchors : Array.isArray(edge.path) ? edge.path : [];
    const anchor = (point) => typeof point === 'string' ? point : point?.ref?.item || point?.item || point?.id;
    const from = anchor(edge.from) || anchor(path[0]);
    const to = anchor(edge.to) || anchor(path.at(-1));
    return {
      id: makeId(), from: ids.get(from), to: ids.get(to),
      label: edge.label || edge.description, color: colors.get(edge.color) || edge.color,
      arrow: edge.showArrow !== false, style: edge.style,
      waypoints: path.slice(1, -1).map((point) => point?.ref?.tile)
    };
  });
  const groups = bounded(view.rectangles, 80).filter((item) => item?.from && item?.to).map((item) => ({
    id: makeId(), x: Math.min(item.from.x, item.to.x), y: Math.min(item.from.y, item.to.y),
    width: Math.abs(item.from.x - item.to.x), height: Math.abs(item.from.y - item.to.y),
    label: item.label || '', color: colors.get(item.color) || item.color
  }));
  const notes = bounded(view.textBoxes, 100).filter((item) => item?.tile).map((item) => ({
    id: makeId(), x: item.tile.x, y: item.tile.y, label: item.content, color: '#d99a54'
  }));
  return { nodes, edges, groups, notes, icons: customIcons };
}

export function importDocuments(input) {
  if (input?.type === 'excalidraw' && Array.isArray(input.elements)) {
    const board = blankWhiteboard(trim(input.appState?.name, 80) || 'Imported whiteboard');
    board.objects = importExcalidraw(input);
    return [board];
  }
  if (input?.format === 'diagram-ic') {
    const clean = normalize(input);
    const { id, createdAt, updatedAt } = blank();
    return [{ ...clean, id, createdAt, updatedAt }];
  }
  const compact = input?._?.f === 'compact' && Array.isArray(input.i) && Array.isArray(input.v);
  const full = Array.isArray(input?.items) && Array.isArray(input?.views);
  if (!compact && !full) throw new Error('Choose a DiagClaw, FossFLOW, or Excalidraw file.');
  const views = bounded(compact ? input.v : input.views, 30);
  const title = trim(compact ? input.t : input.title, 70) || 'Imported diagram';
  return (views.length ? views : [null]).map((view, index) => {
    const layout = view ? (compact ? compactView(input, index) : fossilView(input, view)) : {};
    const name = views.length > 1 ? (trim(view?.name, 70) || title + ' · View ' + (index + 1)) : title;
    return normalize({ ...blank(name), ...layout, description: trim(input.description, 1000) });
  });
}

export const project = (x, y) => ({ x: (x - y) * 38, y: (x + y) * 20 });
export const unproject = (x, y) => ({ x: (x / 38 + y / 20) / 2, y: (y / 20 - x / 38) / 2 });
