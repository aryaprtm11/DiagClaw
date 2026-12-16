import { MAX_WAYPOINTS, arrowSize, project, unproject } from './core.mjs';

export const endpoint = (end, nodes) => typeof end === 'string' ? nodes.get(end) : end;
const equal = (a, b) => a.x === b.x && a.y === b.y;
const position = (value) => Math.max(-250, Math.min(250, Math.round(value * 100) / 100));

export function connectorRoute(edge, nodes) {
  const a = endpoint(edge.from, nodes);
  const b = endpoint(edge.to, nodes);
  if (!a || !b || equal(a, b)) return null;
  let bends = edge.waypoints || [];
  if (!bends.length && a.id && b.id && a.x !== b.x && a.y !== b.y) {
    const mid = (a.x + b.x) / 2;
    bends = [{ x: mid, y: a.y }, { x: mid, y: b.y }];
  }
  const stops = [a, ...bends, b].filter((p, i, all) => !i || !equal(p, all[i - 1]));
  if (stops.length < 2) return null;
  const points = stops.map(({ x, y }) => {
    const p = project(x, y);
    return [p.x, p.y - 3];
  });
  const vector = (p, q) => [q[0] - p[0], q[1] - p[1]];
  const [dx, dy] = vector(points.at(-2), points.at(-1));
  // Keep the ends clear of the platforms and leave a usable segment on short links.
  function inset(point, delta) {
    const fraction = Math.min(points.length === 2 && a.id && b.id ? .36 : .72, 34 / Math.hypot(...delta));
    point[0] += delta[0] * fraction;
    point[1] += delta[1] * fraction;
  }
  if (a.id) inset(points[0], vector(points[0], points[1]));
  if (b.id) inset(points.at(-1), [-dx, -dy]);
  return { points, bends: stops.slice(1, -1), angle: Math.atan2(dy, dx) * 180 / Math.PI };
}

export function arrowPath(percent) {
  const size = arrowSize(percent) * .08;
  return `M0 0 L-${size} -${size / 2} V${size / 2} Z`;
}

export function connectorHandles(route, zoom) {
  if (!route) return '';
  const { points, bends } = route;
  function handle(key, [x, y], radius, hint) {
    return `<g class="connector-handle" data-connector="${key}" transform="translate(${x} ${y}) scale(${1 / zoom})">
      <title>${hint}</title><circle r="10" fill="transparent"/>
      <circle class="handle-ring" r="${radius}" stroke="#fff" stroke-width="4"/>
      <circle class="handle-ring" r="${radius}" stroke="var(--accent)" stroke-width="2"/>
    </g>`;
  }
  const controls = [];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [u, v] = points[i];
    if (bends.length < MAX_WAYPOINTS && Math.hypot(u - x, v - y) * zoom >= 48) {
      controls.push(handle('add-' + (i - 1), [(x + u) / 2, (y + v) / 2], 3, 'Drag to add a bend'));
    }
    if (i < points.length - 1) controls.push(handle('bend-' + (i - 1), points[i], 4, 'Drag to move bend'));
  }
  controls.push(handle('from', points[0], 6, 'Drag start to a component or empty space'),
    handle('to', points.at(-1), 6, 'Drag end to a component or empty space'));
  return controls.join('');
}

export function moveConnector(edge, route, handle, world, nodeId) {
  const grid = unproject(world.x, world.y + 3);
  const point = { x: position(grid.x), y: position(grid.y) };
  if (handle === 'from' || handle === 'to') {
    return { ...edge, [handle]: nodeId || point };
  }
  const [mode, index] = handle.split('-');
  const waypoints = route.bends.slice();
  waypoints.splice(Number(index), mode === 'add' ? 0 : 1, point);
  return { ...edge, waypoints };
}
