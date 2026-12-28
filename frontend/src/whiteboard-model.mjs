import { normalizeFormat } from './format-data.mjs';

export const MAX_OBJECTS = 1000;
export const MAX_STROKE_POINTS = 1500;
export const whiteboardTypes = ['frame', 'rectangle', 'ellipse', 'diamond', 'sticky', 'text', 'line', 'arrow', 'pen', 'highlight', 'image', 'format'];
export const isWhiteboard = board => board?.mode === 'whiteboard';
export const boxTypes = ['frame', 'rectangle', 'ellipse', 'diamond', 'sticky', 'text', 'image', 'format'];
export const bindable = item => item && ['rectangle', 'ellipse', 'diamond', 'sticky', 'text', 'image', 'format'].includes(item.type);
export const signed = n => Math.round(Math.max(-100000, Math.min(100000, Number.isFinite(n) ? n : 0)) * 100) / 100;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id);
const hex = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const raster = value => typeof value === 'string' && value.length <= 1_600_000 &&
  /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);
const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

export function normalizeObjects(values) {
  if (!Array.isArray(values)) return [];
  const ids = new Set();
  const objects = [];
  for (const item of values.slice(0, MAX_OBJECTS)) {
    if (!validId(item?.id) || ids.has(item.id) || !whiteboardTypes.includes(item.type)) continue;
    if (item.type === 'image' && !raster(item.image)) continue;
    const format = item.type === 'format' ? normalizeFormat(item.format) : null;
    if (item.type === 'format' && !format) continue;
    ids.add(item.id);
    const points = Array.isArray(item.points) ? item.points.slice(0, MAX_STROKE_POINTS)
      .filter(point => Number.isFinite(point?.[0]) && Number.isFinite(point?.[1]))
      .map(([x, y]) => [signed(x), signed(y)]) : [];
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
      start: validId(item.start) ? item.start : '', end: validId(item.end) ? item.end : ''
    });
  }
  return objects;
}

export function makeObject(type, point, style = {}) {
  return normalizeObjects([{
    ...style, id: crypto.randomUUID(), type, x: point.x, y: point.y,
    ...(type === 'frame' && { text: 'Frame', fill: 'none' }),
    ...(type === 'sticky' && { fill: style.fill && style.fill !== 'none' && style.fill !== '#ffffff' ? style.fill : '#f9e7a5' }),
    ...(type === 'text' && { fill: 'none' })
  }])[0];
}

export function sortedObjects(objects) {
  return [...objects].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.order - b.order);
}

export function linePoints(item, byId) {
  const points = item.points.map(([x, y]) => [x + item.x, y + item.y]);
  if (points.length < 2 || item.type !== 'arrow') return points;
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
    const points = linePoints(item, byId).map(([x, y]) => [signed(x - item.x), signed(y - item.y)]);
    return { ...item, points, start: detachStart ? '' : item.start, end: detachEnd ? '' : item.end };
  });
}

export function boardBounds(objects, all = objects) {
  if (!objects.length) return { x: -320, y: -200, width: 640, height: 400 };
  const byId = new Map(all.map(item => [item.id, item]));
  const boxes = objects.map(item => objectBounds(item, byId));
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, width: Math.max(1, Math.max(...boxes.map(b => b.x + b.width)) - x),
    height: Math.max(1, Math.max(...boxes.map(b => b.y + b.height)) - y) };
}
