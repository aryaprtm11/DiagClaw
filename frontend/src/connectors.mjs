import { MAX_WAYPOINTS, arrowSize, project, unproject } from './core.mjs';

export const endpoint = (end, nodes) => typeof end === 'string' ? nodes.get(end) : end;
const equal = (a, b) => a.x === b.x && a.y === b.y;
const position = (value) => Math.max(-250, Math.min(250, Math.round(value * 100) / 100));

const offsets = { left: [-.57,.57], right: [.57,-.57], top: [-.57,-.57], bottom: [.57,.57] };
function port(node, side) {
  const delta = node.id && Object.hasOwn(offsets,side) && offsets[side];
  return delta ? { x: node.x + delta[0], y: node.y + delta[1] } : node;
}

export function connectionPorts(node) {
  return Object.keys(offsets).map(side=>{
    const p = port(node,side);
    const { x, y } = project(p.x,p.y);
    return { x, y:y-3, side };
  });
}

// Prefer short isometric routes. Score alternatives only if the first route is obstructed.
function automatic(a, b, nodes, edge) {
  const obstacles = [];
  for (const node of nodes.values()) {
    if (node.id !== edge.from && node.id !== edge.to) obstacles.push(node);
  }
  const horizontal = x => [{ x, y:a.y }, { x, y:b.y }];
  const vertical = y => [{ x:a.x, y }, { x:b.x, y }];
  let best = a.x === b.x || a.y === b.y ? [] : horizontal((a.x+b.x)/2);
  function hits(route) {
    const points = [a,...route,b];
    return obstacles.filter(node => points.some((p,i) => {
      if (!i) return false;
      const q = points[i-1];
      return node.x > Math.min(p.x,q.x)-1 && node.x < Math.max(p.x,q.x)+1 &&
        node.y > Math.min(p.y,q.y)-1 && node.y < Math.max(p.y,q.y)+1;
    }));
  }
  const blocked = hits(best);
  if (!blocked.length) return best;
  let score = blocked.length;
  const alternatives = [vertical((a.y+b.y)/2), horizontal(a.x), horizontal(b.x)];
  for (const axis of ['x','y']) {
    const lane = axis === 'x' ? horizontal : vertical;
    const coords = blocked.map(node => node[axis]);
    alternatives.push(lane(Math.min(...coords)-1.5), lane(Math.max(...coords)+1.5));
  }
  for (const route of alternatives) {
    const count = hits(route).length;
    if (count < score) { score = count; best = route; }
    if (!score) break;
  }
  return best;
}

export function atFraction(points, fraction) {
  const lengths = points.slice(1).map(([x,y],i) => Math.hypot(x-points[i][0], y-points[i][1]));
  let left = lengths.reduce((a,b) => a+b, 0)*fraction;
  for (let i=0; i<lengths.length; i++) {
    if (left <= lengths[i]) return points[i].map((v,j) => v+(points[i+1][j]-v)*left/(lengths[i] || 1));
    left -= lengths[i];
  }
  return points.at(-1);
}

// Only the later connector bridges a crossing. Bucket long diagrams by screen-space cells.
export function lineJumps() {
  const buckets = new Map();
  let budget = 250000;
  return points => {
    let path = 'M' + points[0];
    if (budget<=0) return 'M'+points.join(' L');
    for (let i = 1; i < points.length; i++) {
      const [x,y] = points[i-1], [u,v] = points[i], dx = u-x, dy = v-y;
      const len = Math.hypot(dx,dy);
      const segment = { x,y,dx,dy,points };
      const hits = [], seen = new Set();
      const steps = Math.ceil(len/100);
      for (let k=0; k<=steps; k++) {
        const col = Math.floor((x+dx*k/(steps||1))/160), row = Math.floor((y+dy*k/(steps||1))/160);
        for (let a=col-1;a<=col+1;a++) for (let b=row-1;b<=row+1;b++) {
          const key = a+','+b;
          for (const prior of buckets.get(key) || []) {
            if (--budget<=0) return 'M'+points.join(' L');
            if (prior.points === points || seen.has(prior)) continue;
            seen.add(prior);
            const det = dx*prior.dy-dy*prior.dx;
            if (Math.abs(det)<.001) continue;
            const rx = prior.x-x, ry = prior.y-y;
            const t = (rx*prior.dy-ry*prior.dx)/det, s = (rx*dy-ry*dx)/det;
            if (t*len>7 && (1-t)*len>7 && s>.001 && s<.999) hits.push(t);
          }
          if (a===col && b===row) {
            if (!buckets.has(key)) buckets.set(key,new Set());
            buckets.get(key).add(segment);
          }
        }
      }
      let last = -1;
      for (const t of hits.sort((a,b)=>a-b)) {
        if ((t-last)*len<12) continue;
        const pos = offset => [x+dx*(t+offset/len), y+dy*(t+offset/len)];
        path += ' L'+pos(-5)+' A5 5 0 0 1 '+pos(5);
        last = t;
      }
      path += ' L'+points[i];
    }
    return path;
  };
}

export function connectorRoute(edge, nodes) {
  const a = endpoint(edge.from, nodes);
  const b = endpoint(edge.to, nodes);
  if (!a || !b || equal(a, b)) return null;
  const start = port(a, edge.fromPort), end = port(b, edge.toPort);
  const bends = edge.waypoints?.length ? edge.waypoints : a.id && b.id ? automatic(start, end, nodes, edge) : [];
  const stops = [start, ...bends, end].filter((p, i, all) => !i || !equal(p, all[i - 1]));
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
  if (a.id && start === a) inset(points[0], vector(points[0], points[1]));
  if (b.id && end === b) inset(points.at(-1), [-dx, -dy]);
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
