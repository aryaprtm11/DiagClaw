import { normalizeFormat } from './format-data.mjs';
import { normalizeSymbol } from './shape-symbol.mjs';

export const MAX_OBJECTS = 1000;
export const MAX_STROKE_POINTS = 1500;
export const noteColors = ['#ffea80', '#a9eed2', '#b6ddff', '#ffbdd1', '#d9c6ff', '#ffd09d'];
export const whiteboardTypes = ['frame', 'rectangle', 'ellipse', 'diamond', 'sticky', 'text', 'line', 'arrow', 'pen', 'highlight', 'image', 'format', 'stencil'];
export const isWhiteboard = board => board?.mode === 'whiteboard';
export const boxTypes = ['frame', 'rectangle', 'ellipse', 'diamond', 'sticky', 'text', 'image', 'format', 'stencil'];
export const bindable = item => item && boxTypes.includes(item.type) && item.type !== 'frame';
export const signed = n => Math.round(Math.max(-100000, Math.min(100000, Number.isFinite(n) ? n : 0)) * 100) / 100;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id);
const hex = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const raster = value => typeof value === 'string' && value.length <= 1_600_000 &&
  /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);
const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const connectors = ['elbow', 'both', 'dashed', 'one-one', 'one-many', 'zero-many', 'many-many', 'triangle', 'aggregation', 'composition'];

export function normalizeObjects(values) {
  if (!Array.isArray(values)) return [];
  const ids = new Set();
  const objects = [];
  for (const item of values.slice(0, MAX_OBJECTS)) {
    if (!validId(item?.id) || ids.has(item.id) || !whiteboardTypes.includes(item.type)) continue;
    if (item.type === 'image' && !raster(item.image)) continue;
    const format = item.type === 'format' ? normalizeFormat(item.format) : null;
    if (item.type === 'format' && !format) continue;
    const symbol = item.type === 'stencil' ? normalizeSymbol(item.symbol) : null;
    if (item.type === 'stencil' && !symbol) continue;
    const connector = ['line', 'arrow'].includes(item.type) && connectors.includes(item.connector) ? item.connector : null;
    ids.add(item.id);
    const points = Array.isArray(item.points) ? item.points.slice(0, MAX_STROKE_POINTS)
      .filter(point => Number.isFinite(point?.[0]) && Number.isFinite(point?.[1]))
      .map(([x, y, pressure]) => item.type === 'pen' && Number.isFinite(pressure)
        ? [signed(x), signed(y), number(Math.round(pressure * 100) / 100, 0, 1, .5)]
        : [signed(x), signed(y)]) : [];
    objects.push({
      id: item.id, type: item.type, x: signed(item.x), y: signed(item.y),
      width: number(item.width, 8, 100000, 120), height: number(item.height, 8, 100000, 80),
      text: typeof item.text === 'string' ? item.text.slice(0, 1600) : '',
      stroke: hex(item.stroke, '#2c333a'), fill: item.fill === 'none' ? 'none' : hex(item.fill, '#ffffff'),
      strokeWidth: number(item.strokeWidth, 1, 32, 2), fontSize: number(item.fontSize, 10, 96, 18),
      opacity: number(item.opacity, .1, 1, 1), order: signed(item.order), locked: item.locked === true,
      dashed: item.dashed === true, sketch: item.sketch === true, bold: item.bold === true,
      group: validId(item.group) ? item.group : '', points,
      ...(item.type === 'image' && { image: item.image }),
      ...(format && { format }),
      ...(symbol && { symbol }),
      ...(connector && { connector }),
      start: validId(item.start) ? item.start : '', end: validId(item.end) ? item.end : ''
    });
  }
  return objects;
}

export function makeObject(type, point, style = {}) {
  return normalizeObjects([{
    ...style, id: crypto.randomUUID(), type, x: point.x, y: point.y,
    ...(type === 'frame' && { text: 'Frame', fill: 'none' }),
    ...(type === 'sticky' && {
      width: style.width ?? 184, height: style.height ?? 184,
      fill: style.fill ?? noteColors[0]
    }),
    ...(type === 'text' && { fill: 'none' })
  }])[0];
}

export function sortedObjects(objects) {
  return [...objects].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.order - b.order);
}

export function linePoints(item, byId) {
  const points = item.points.map(([x, y]) => [x + item.x, y + item.y]);
  if (points.length < 2 || !['arrow', 'line'].includes(item.type)) return points;
  function port(node, towards) {
    const x = node.x + node.width / 2, y = node.y + node.height / 2;
    const dx = towards[0] - x, dy = towards[1] - y;
    const u = Math.abs(dx / (node.width / 2)), v = Math.abs(dy / (node.height / 2));
    const factor = node.type === 'diamond' ? u + v : node.type === 'ellipse' ? Math.hypot(u, v) : Math.max(u, v);
    return factor ? [x + dx / factor, y + dy / factor] : [x, y];
  }
  const from = byId.get(item.start), to = byId.get(item.end);
  const center = node => [node.x + node.width / 2, node.y + node.height / 2];
  if (bindable(from)) points[0] = port(from, bindable(to) ? center(to) : points[1]);
  if (bindable(to)) points[points.length - 1] = port(to, bindable(from) ? center(from) : points.at(-2));
  if (item.connector === 'elbow' && points.length === 2 && points[0][0] !== points[1][0] && points[0][1] !== points[1][1]) {
    const middle = (points[0][0] + points[1][0]) / 2;
    return [points[0], [middle, points[0][1]], [middle, points[1][1]], points[1]];
  }
  return points;
}

export function objectBounds(item, byId) {
  if (boxTypes.includes(item.type)) return { x: item.x, y: item.y, width: item.width, height: item.height };
  const points = linePoints(item, byId);
  if (!points.length) return { x: item.x, y: item.y, width: 1, height: 1 };
  const x = Math.min(...points.map(p => p[0])), y = Math.min(...points.map(p => p[1]));
  return { x, y, width: Math.max(1, Math.max(...points.map(p => p[0])) - x),
    height: Math.max(1, Math.max(...points.map(p => p[1])) - y) };
}

export function removeWhiteboardObjects(objects, ids) {
  const removed = new Set(objects.filter(item => ids.has(item.id) && !item.locked).map(item => item.id));
  const byId = new Map(objects.map(item => [item.id, item]));
  return objects.filter(item => !removed.has(item.id)).map(item => {
    const detachStart = removed.has(item.start), detachEnd = removed.has(item.end);
    if (!detachStart && !detachEnd) return item;
    const route = linePoints(item, byId);
    const points = (item.connector === 'elbow' && route.length > 2 ? [route[0], route.at(-1)] : route)
      .map(([x, y]) => [signed(x - item.x), signed(y - item.y)]);
    return { ...item, points, start: detachStart ? '' : item.start, end: detachEnd ? '' : item.end };
  });
}

export function boardBounds(objects, all = objects) {
  if (!objects.length) return { x: -320, y: -200, width: 640, height: 400 };
  const byId = new Map(all.map(item => [item.id, item]));
  const boxes = objects.map(item => {
    const bounds = objectBounds(item, byId);
    if (item.symbol?.label !== 'below' || !item.text) return bounds;
    const caption = Math.max(bounds.width, item.fontSize * 9);
    return { ...bounds, width: caption, x: bounds.x - (caption - bounds.width) / 2,
      height: bounds.height + item.fontSize * 2.7 };
  });
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, width: Math.max(1, Math.max(...boxes.map(b => b.x + b.width)) - x),
    height: Math.max(1, Math.max(...boxes.map(b => b.y + b.height)) - y) };
}
