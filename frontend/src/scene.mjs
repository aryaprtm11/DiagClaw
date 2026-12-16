import { makeId, project } from './core.mjs';

export const kinds = ['nodes', 'groups', 'notes', 'edges'];
export function sceneOf(board, parentId = '') {
  const scene = { ...board };
  for (const key of kinds) scene[key] = board[key].filter(item => (item.parentId || '') === parentId);
  return scene;
}

export function descendants(board, ids) {
  const result = new Set(ids);
  let size;
  do {
    size = result.size;
    for (const key of kinds) for (const item of board[key]) {
      if (result.has(item.parentId)) result.add(item.id);
    }
  } while (size !== result.size);
  for (const edge of board.edges) if (result.has(edge.from) || result.has(edge.to)) result.add(edge.id);
  return result;
}

export function copiesOf(board, selection) {
  const ids = descendants(board, selection);
  // Include a connection only when both of its attached endpoints will be cloned.
  for (const edge of board.edges) {
    if ([edge.from,edge.to].some(end=>typeof end==='string' && !ids.has(end))) ids.delete(edge.id);
  }
  const keys = new Map([...ids].map(id=>[id,makeId()]));
  const moved = p=>({x:Math.min(250,p.x+1),y:p.y});
  const copies = {};
  for (const kind of kinds) {
    copies[kind] = board[kind].filter(item=>ids.has(item.id)).map(item=>{
      const copy = { ...structuredClone(item),id:keys.get(item.id) };
      const nested = keys.has(copy.parentId);
      if (nested) copy.parentId = keys.get(copy.parentId);
      if (kind==='edges') {
        for (const end of ['from','to']) {
          if (typeof item[end]==='string') copy[end]=keys.get(item[end]);
          else if (!nested) copy[end]=moved(item[end]);
        }
        if (!nested) copy.waypoints=(item.waypoints || []).map(moved);
      } else if (!nested) Object.assign(copy,moved(copy));
      return copy;
    });
  }
  return { copies, ids:new Set([...selection].map(id=>keys.get(id)).filter(Boolean)) };
}

export function marquee(scene, a, b) {
  const inside = p => (p.x - a.x) * (p.x - b.x) <= 0 && (p.y - a.y) * (p.y - b.y) <= 0;
  return [...scene.nodes, ...scene.notes, ...scene.groups].filter(item =>
    inside(project(item.x, item.y)) && (!item.width || inside(project(item.x + item.width, item.y + item.height))))
    .map(item => item.id);
}

export function movers(scene, selection) {
  const groups = scene.groups.filter(g => selection.has(g.id) && !g.locked);
  return new Set([...scene.nodes, ...scene.notes, ...scene.groups].filter(item => !item.locked &&
    (selection.has(item.id) || (!item.width && groups.some(g => item.x >= g.x && item.x <= g.x + g.width &&
      item.y >= g.y && item.y <= g.y + g.height)))).map(item => item.id));
}

// Apply one bounded translation to the original geometry, including internal routes.
export function translate(board, original, ids, dx, dy) {
  const moving = [...original.nodes, ...original.groups, ...original.notes].filter(item => ids.has(item.id));
  for (const item of moving) {
    dx = Math.max(-250 - item.x, Math.min(250 - item.x, dx));
    dy = Math.max(-250 - item.y, Math.min(250 - item.y, dy));
  }
  const positions = new Map(moving.map(item => [item.id, item]));
  const shift = p => ({ x: p.x + dx, y: p.y + dy });
  for (const item of [...board.nodes, ...board.notes, ...board.groups]) {
    if (positions.has(item.id)) Object.assign(item, shift(positions.get(item.id)));
  }
  board.edges.forEach((edge, i) => {
    if (!edge.locked && ids.has(edge.from) && ids.has(edge.to) && edge.waypoints?.length)
      edge.waypoints = original.edges[i].waypoints.map(shift);
  });
}

export function smartSnap(scene, ids, point, tolerance) {
  const rest = [...scene.nodes, ...scene.notes].filter(item => !ids.has(item.id));
  const guides = [];
  const result = { ...point };
  for (const axis of ['x', 'y']) {
    const other = axis === 'x' ? 'y' : 'x';
    let best = tolerance, match;
    function tryValue(value, refs) {
      const d = Math.abs(point[axis] - value);
      if (d < best) { best = d; match = refs; result[axis] = value; }
    }
    const row = rest.filter(item => Math.abs(item[other] - point[other]) < tolerance).sort((a,b) => a[axis] - b[axis]);
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1][axis], b = row[i][axis];
      if (b - a < .5) continue;
      for (const v of [2*a-b, 2*b-a, (a+b)/2]) tryValue(v, [row[i-1], row[i]]);
    }
    for (const item of rest) tryValue(item[axis], [item]);
    if (match) guides.push(...match);
  }
  return { point: result, guides };
}

export function devices(board, live = {}) {
  const counts = new Map();
  const net = n => [n.network.trim().toLowerCase() || n.parentId, n.ip.trim().toLowerCase().split('/')[0]].join('|');
  const rows = board.nodes.map(node => {
    const item = { network: '', ip: '', parentId: '', ...node };
    const key = net(item);
    if (item.ip.trim()) counts.set(key, (counts.get(key) || 0) + 1);
    const status = item.instance && Object.hasOwn(live, item.instance) && live[item.instance];
    return { ...item, status: status || item.status || 'Unknown', monitored: Boolean(status) };
  });
  return rows.map(row => ({ ...row, conflict: counts.get(net(row)) > 1 }));
}
