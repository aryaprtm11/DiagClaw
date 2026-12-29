const EPSILON = 1e-7;
export const isInk = type => type === 'pen' || type === 'highlight';
export const penTools = ['pen', 'highlight', 'smart'];
export const freehandTools = [...penTools, 'eraser', 'partial-eraser', 'lasso', 'laser'];

const mid = (a, b) => (a + b) / 2;
const pair = ([x, y]) => x + ' ' + y;

export function smoothInkPath(points, firstCommand = 'M') {
  if (!points.length) return '';
  if (points.length === 1) return firstCommand + pair(points[0]) + ' l.04 0';
  const parts = [firstCommand + pair(points[0])];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    parts.push('Q' + x + ' ' + y + ' ' + mid(x, nextX) + ' ' + mid(y, nextY));
  }
  parts.push('L' + pair(points.at(-1)));
  return parts.join(' ');
}

function strokeRadius(size, pressure) {
  return size * (0.3 + 0.9 * (pressure ?? 0.5)) / 2;
}

export function pressureOutline(points, size) {
  if (!points.some(point => Number.isFinite(point[2]))) return '';
  const first = points[0];
  if (points.length === 1) {
    const [x, y, force] = first;
    const r = strokeRadius(size, force);
    return `M${x-r} ${y} a${r} ${r} 0 1 0 ${2*r} 0 a${r} ${r} 0 1 0 ${-2*r} 0Z`;
  }
  const sides = [[], []];
  let radius = strokeRadius(size, first[2]);
  for (let i = 0; i < points.length; i++) {
    const [x, y, force] = points[i];
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    const dx = after[0] - before[0], dy = after[1] - before[1];
    const length = Math.hypot(dx, dy) || 1;
    radius = radius * .4 + strokeRadius(size, force) * .6;
    const px = -dy / length * radius;
    const py = dx / length * radius;
    sides[0].push([x + px, y + py]);
    sides[1].push([x - px, y - py]);
  }
  const returning = smoothInkPath(sides[1].reverse(), 'L');
  return smoothInkPath(sides[0]) + returning + 'Z';
}

function closestDistanceSquared(point, start, end) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length)) : 0;
  return (point[0] - start[0] - dx * t) ** 2 + (point[1] - start[1] - dy * t) ** 2;
}

function circleInterval(a, b, center, radius) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const x = a[0] - center[0], y = a[1] - center[1];
  const m = vx * vx + vy * vy, n = x * vx + y * vy;
  const c = x * x + y * y - radius * radius;
  if (m < EPSILON) return c < 0 ? [0, 1] : null;
  const discriminant = n * n - m * c;
  if (discriminant <= 0) return null;
  const root = Math.sqrt(discriminant);
  const enter = Math.max(0, (-n - root) / m), leave = Math.min(1, (-n + root) / m);
  return leave > enter ? [enter, leave] : null;
}

function slab(initial, velocity, lower, upper) {
  if (Math.abs(velocity) < EPSILON) return initial >= lower && initial <= upper ? [0, 1] : null;
  const a = (lower - initial) / velocity, b = (upper - initial) / velocity;
  return [Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))];
}

// Intersect a stroke segment with the swept brush circle, including both end caps.
function sweptInterval(a, b, start, end, radius) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length < EPSILON) return circleInterval(a, b, start, radius);
  const ux = dx / length, uy = dy / length;
  const x = a[0] - start[0], y = a[1] - start[1];
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const p = slab(x * ux + y * uy, vx * ux + vy * uy, 0, length);
  const q = slab(y * ux - x * uy, vy * ux - vx * uy, -radius, radius);
  const ranges = [circleInterval(a, b, start, radius), circleInterval(a, b, end, radius)];
  if (p && q && Math.min(p[1], q[1]) > Math.max(p[0], q[0])) {
    ranges.push([Math.max(p[0], q[0]), Math.min(p[1], q[1])]);
  }
  const overlaps = ranges.filter(Boolean);
  return overlaps.length ? [Math.min(...overlaps.map(range => range[0])), Math.max(...overlaps.map(range => range[1]))] : null;
}

function interpolate(a, b, t) {
  if (t === 0) return a;
  if (t === 1) return b;
  const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  if (Number.isFinite(a[2]) || Number.isFinite(b[2])) point.push((a[2] ?? .5) * (1 - t) + (b[2] ?? .5) * t);
  return point;
}

// Null means the stroke was untouched. An empty list means it was fully erased.
export function splitInk(points, start, end, radius, width) {
  if (!points.length) return null;
  if (points.length === 1) {
    const brush = radius + (points[0].length > 2 ? strokeRadius(width, points[0][2]) : width / 2);
    return closestDistanceSquared(points[0], start, end) < brush * brush ? [] : null;
  }
  const result = [];
  let keep = [points[0]], cut = false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const padding = a.length > 2 || b.length > 2 ? Math.max(strokeRadius(width, a[2]), strokeRadius(width, b[2])) : width / 2;
    const range = sweptInterval(a, b, start, end, radius + padding);
    if (!range) {
      if (!keep.length) keep.push(a);
      keep.push(b);
      continue;
    }
    cut = true;
    const [enter, leave] = range;
    if (enter > EPSILON) {
      if (!keep.length) keep.push(a);
      keep.push(interpolate(a, b, enter));
    }
    if (keep.length > 1) result.push(keep);
    keep = leave < 1 - EPSILON ? [interpolate(a, b, leave), b] : [];
  }
  if (keep.length > 1) result.push(keep);
  return cut ? result : null;
}

export function insideLasso(point, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if (closestDistanceSquared(point, a, b) < EPSILON) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function evenlySpaced(points, length, count) {
  const samples = [points[0]];
  let segment = 1, soFar = 0;
  for (let i = 1; i < count - 1; i++) {
    const distance = length * i / (count - 1);
    while (segment < points.length) {
      const a = points[segment - 1], b = points[segment];
      const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (span > 0 && soFar + span >= distance) {
        samples.push(interpolate(a, b, (distance - soFar) / span));
        break;
      }
      soFar += span;
      segment++;
    }
  }
  samples.push(points.at(-1));
  return samples;
}

export function guessInkShape(points, zoom) {
  if (points.length < 2) return null;
  const a = points[0], b = points.at(-1);
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  if (chord * zoom > 20 && length < chord * 1.1 && points.every(point => closestDistanceSquared(point, a, b) < (chord * .07) ** 2)) {
    return { type: 'line', points: [a.slice(0, 2), b.slice(0, 2)] };
  }
  if (points.length < 4) return null;
  const minX = Math.min(...points.map(p => p[0])), maxX = Math.max(...points.map(p => p[0]));
  const minY = Math.min(...points.map(p => p[1])), maxY = Math.max(...points.map(p => p[1]));
  const width = maxX - minX, height = maxY - minY;
  if (Math.min(width, height) * zoom < 18 || chord > Math.hypot(width, height) * .24) return null;
  const samples = evenlySpaced(points, length, 48);
  const scores = { rectangle: 0, ellipse: 0, diamond: 0 };
  for (const [x, y] of samples) {
    const u = Math.abs(2 * (x - minX) / width - 1), v = Math.abs(2 * (y - minY) / height - 1);
    scores.rectangle += Math.abs(Math.max(u, v) - 1);
    scores.ellipse += Math.abs(Math.hypot(u, v) - 1);
    scores.diamond += Math.abs(u + v - 1);
  }
  const [type, score] = Object.entries(scores).sort((l, r) => l[1] - r[1])[0];
  return score / samples.length <= .19 ? { type, x: minX, y: minY, width, height, points: [] } : null;
}
