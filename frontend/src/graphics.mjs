import { color, componentAsset, componentScale, esc, project, unproject } from './core.mjs';

export const boardFontAsset = '/assets/fonts/Forum-Regular.ttf';

function shade(hex, amount) {
  const value = parseInt(color(hex).slice(1), 16);
  const target = amount < 0 ? 0 : 255;
  return '#' + [16, 8, 0].map((shift) => {
    const channel = (value >> shift) & 255;
    return Math.round(channel + (target - channel) * Math.abs(amount)).toString(16).padStart(2, '0');
  }).join('');
}
const poly = (points) => points.map(([x, y]) => `${x},${y}`).join(' ');
const groupCorners = { nw: [0, 0], ne: [1, 0], se: [1, 1], sw: [0, 1] };
const labelWidth = (node) => Math.max(73, Math.min(190, Math.max(node.label.length * 7.1, node.subtitle.length * 6) + 20));
const builtInFrame = { halfWidth: 41, top: -78, bottom: 4 };
const uprightFrame = { halfWidth: 26, top: -62, bottom: -8 };
const planeFrame = { halfWidth: 39, top: -23, bottom: 19 };
const illustrationFrame = (custom, iconPlane) => custom ? (iconPlane ? planeFrame : uprightFrame) : builtInFrame;

export function resizeHandles(kind, item, zoom, custom = false) {
  if (!item || (kind !== 'nodes' && kind !== 'groups')) return '';
  let handles;
  if (kind === 'nodes') {
    const center = project(item.x, item.y);
    const frame = illustrationFrame(custom, item.iconPlane);
    const scale = componentScale(item.scale);
    handles = [['component', {
      x: center.x + frame.halfWidth * scale,
      y: center.y + frame.bottom + (frame.top - frame.bottom) * scale
    }]];
  } else {
    handles = Object.entries(groupCorners).map(([corner, [x, y]]) => [corner, project(item.x + x * item.width, item.y + y * item.height)]);
  }
  return handles.map(([corner, { x, y }]) => `<g class="resize-handle" data-resize="${corner}" transform="translate(${x} ${y}) scale(${1 / zoom})">
    <rect x="-12" y="-12" width="24" height="24" fill="transparent" />
    <rect class="resize-handle-mark" x="-4" y="-4" width="8" height="8" rx="1.5" />
  </g>`).join('');
}

function resizeAxis(start, size, delta, leading) {
  const shift = Math.round(delta * 2) / 2;
  if (!leading) return [start, Math.max(1, Math.min(250, size + shift))];

  const end = start + size;
  const min = Math.max(1, end - 250);
  const max = Math.min(250, end + 250);
  const nextSize = Math.max(min, Math.min(max, size - shift));
  return [start + (size - nextSize), nextSize];
}

export function resizeItem(kind, item, corner, delta, custom = false) {
  if (kind === 'nodes') {
    const { halfWidth: x, top, bottom } = illustrationFrame(custom, item.iconPlane);
    const y = top - bottom;
    const change = (delta.x * x + delta.y * y) / (x * x + y * y);
    return { scale: componentScale(componentScale(item.scale) + change) };
  }

  const [sideX, sideY] = groupCorners[corner];
  const grid = unproject(delta.x, delta.y);
  const [x, width] = resizeAxis(item.x, item.width, grid.x, sideX === 0);
  const [y, height] = resizeAxis(item.y, item.height, grid.y, sideY === 0);
  return { x, y, width, height };
}

function tile(node, custom, embedded) {
  const c = color(node.color);
  const platform = shade(c, .83);
  const platformSide = shade(c, .72);
  const edge = shade(c, -.18);
  const frame = illustrationFrame(Boolean(custom), node.iconPlane);
  let picture;
  if (custom) {
    picture = node.iconPlane
      ? `<image href="${esc(custom.image)}" x="-25" y="-25" width="50" height="50" transform="matrix(.78 .42 -.78 .42 0 -2)" preserveAspectRatio="xMidYMid meet"/>`
      : `<image href="${esc(custom.image)}" x="${-frame.halfWidth}" y="${frame.top}" width="${frame.halfWidth * 2}" height="${frame.bottom - frame.top}" preserveAspectRatio="xMidYMid meet"/>`;
  } else if (embedded) {
    picture = `<use href="#illustration-${esc(node.type)}"/>`;
  } else {
    picture = componentPicture(componentAsset(node.type));
  }
  const scale = componentScale(node.scale);
  return `<path d="M-48 0 0 25 48 0 0-25Z" transform="translate(0 6)" fill="${edge}" opacity=".12"/>
    <path d="M-43-1 0 22 43-1V6L0 29-43 6Z" fill="${platformSide}" stroke="${shade(c, .65)}" stroke-linejoin="round"/>
    <path d="M-43-1 0-24 43-1 0 22Z" fill="${platform}" stroke="${shade(c, .65)}" stroke-linejoin="round"/>
    <g class="component-illustration" transform="translate(0 ${frame.bottom * (1 - scale)}) scale(${scale})">${picture}</g>`;
}

function componentPicture(href, id) {
  const { halfWidth, top, bottom } = builtInFrame;
  return `<image${id ? ` id="illustration-${esc(id)}"` : ''} href="${esc(href)}" x="${-halfWidth}" y="${top}" width="${halfWidth * 2}" height="${bottom - top}"/>`;
}

export function illustrationDefinitions(illustrations) {
  return [...illustrations].map(([id, href]) => componentPicture(href, id)).join('');
}

function pathFor(a, b, waypoints = []) {
  const mid = (a.x + b.x) / 2;
  const stops = waypoints.length ? [a, ...waypoints, b] : [a, { x: mid, y: a.y }, { x: mid, y: b.y }, b];
  const points = stops.map(({ x, y }) => project(x, y))
    .map(({ x, y }) => [x, y - 3])
    .filter(([x, y], index, list) => index === 0 || x !== list[index - 1][0] || y !== list[index - 1][1]);
  if (points.length < 2) return null;
  const end = points.at(-1);
  const before = points.at(-2);
  const length = Math.hypot(end[0] - before[0], end[1] - before[1]);
  const gap = Math.min(29, length * .65);
  end[0] -= (end[0] - before[0]) / length * gap;
  end[1] -= (end[1] - before[1]) / length * gap;
  return { points, angle: Math.atan2(end[1] - before[1], end[0] - before[0]) * 180 / Math.PI };
}

const accessibility = (kind, item, interactive) => interactive
  ? `class="scene-item" data-kind="${kind}" data-id="${item.id}" role="button" tabindex="0" aria-label="${esc(item.label || kind)}"`
  : '';

export function artwork(model, options = {}) {
  const { selected, interactive, source, illustrations, labels = true } = options;
  const picked = (item) => selected?.id === item.id;
  const nodes = new Map(model.nodes.map((node) => [node.id, node]));
  const icons = new Map(model.icons.map((item) => [item.id, item]));
  const groups = model.groups.map((group) => {
    const x = group.x;
    const y = group.y;
    const points = [[x, y], [x + group.width, y], [x + group.width, y + group.height], [x, y + group.height]]
      .map(([gx, gy]) => Object.values(project(gx, gy)));
    const label = project(x, y + group.height);
    const c = color(group.color);
    return `<g ${accessibility('groups', group, interactive)}>
      <polygon points="${poly(points)}" fill="${c}" fill-opacity=".075" stroke="${c}" stroke-opacity="${picked(group) ? 1 : .57}" stroke-width="${picked(group) ? 2 : 1.2}" stroke-dasharray="5 5"/>
      ${labels && group.label ? `<text x="${label.x + 4}" y="${label.y - 16}" text-anchor="middle" fill="${shade(c, -.37)}" font-size="11" letter-spacing=".8">${esc(group.label)}</text>` : ''}
    </g>`;
  });
  const paths = model.edges.map((edge) => {
    const a = nodes.get(edge.from);
    const b = nodes.get(edge.to);
    const route = a && b && pathFor(a, b, edge.waypoints);
    if (!route) return '';
    const { points, angle } = route;
    const end = points.at(-1);
    const middle = points[Math.floor(points.length / 2)];
    const c = color(edge.color);
    const line = poly(points);
    return `<g ${accessibility('edges', edge, interactive)}>
      ${interactive ? `<polyline points="${line}" fill="none" stroke="transparent" stroke-width="17"/>` : ''}
      <polyline points="${line}" fill="none" stroke="#fffaf6" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>
      <polyline points="${line}" fill="none" stroke="${c}" stroke-width="${picked(edge) ? 3.6 : 2.3}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${edge.style === 'DOTTED' ? '1 5' : edge.style === 'DASHED' ? '8 5' : 'none'}" pointer-events="none"/>
      ${edge.arrow && model.arrows ? `<path d="M-7-4 1 0-7 4Z" transform="translate(${end[0]} ${end[1]}) rotate(${angle})" fill="${c}" pointer-events="none"/>` : ''}
      ${labels && edge.label ? `<text x="${middle[0]}" y="${middle[1] - 8}" text-anchor="middle" fill="${shade(c, -.35)}" font-size="13" paint-order="stroke" stroke="#fffaf6" stroke-width="4">${esc(edge.label)}</text>` : ''}
    </g>`;
  });
  const shapes = model.nodes.slice().sort((a, b) => a.x + a.y - b.x - b.y).map((node) => {
    const { x, y } = project(node.x, node.y);
    const width = labelWidth(node);
    const label = node.label.length > 23 ? node.label.slice(0, 22) + '…' : node.label;
    const subtitle = node.subtitle.length > 26 ? node.subtitle.slice(0, 25) + '…' : node.subtitle;
    const ring = picked(node) || source === node.id;
    return `<g transform="translate(${x} ${y})" ${accessibility('nodes', node, interactive)}>
      <path class="selection-ring" d="M-50 0 0-27 50 0 0 27Z" fill="none" stroke-width="2" opacity="${ring ? 1 : 0}"/>
      <path class="hover-shape" d="M-50 0 0-27 50 0 0 27Z" fill="none" stroke-width="2" opacity="0"/>
      ${tile(node, icons.get(node.type), illustrations?.has(node.type))}
      ${labels ? `<rect x="${-width / 2}" y="30" width="${width}" height="${subtitle ? 33 : 22}" rx="6" fill="#fffdfa" stroke="#eadbd6"/>
      <text x="0" y="44" text-anchor="middle" fill="#2e2422" font-size="14">${esc(label)}</text>
      ${subtitle ? `<text x="0" y="57" text-anchor="middle" fill="#6d5d59" font-size="11">${esc(subtitle)}</text>` : ''}` : ''}
    </g>`;
  });
  const notes = model.notes.map((note) => {
    const { x, y } = project(note.x, note.y);
    const rows = note.label.match(/.{1,27}(?:\s|$)|.{1,27}/g) || ['Note'];
    const width = Math.max(75, Math.max(...rows.map((row) => row.length)) * 6 + 16);
    return `<g transform="translate(${x} ${y})" ${accessibility('notes', note, interactive)}>
      <rect x="-6" y="-24" width="${width}" height="${rows.length * 15 + 13}" rx="6" fill="${shade(note.color, .86)}" stroke="${color(note.color)}" stroke-width="${picked(note) ? 2 : 1}"/>
      ${rows.map((row, index) => `<text x="3" y="${-7 + index * 15}" font-size="13" fill="#513b41">${esc(row.trim())}</text>`).join('')}
    </g>`;
  });
  return [...groups, ...paths, ...shapes, ...notes].join('');
}

export function bounds(model) {
  const points = [];
  const customIcons = new Set(model.icons.map(({ id }) => id));
  for (const node of model.nodes) {
    const { x, y } = project(node.x, node.y);
    const frame = illustrationFrame(customIcons.has(node.type), node.iconPlane);
    const scale = componentScale(node.scale);
    const halfWidth = Math.max(100, frame.halfWidth * scale);
    const top = Math.min(-78, frame.bottom + (frame.top - frame.bottom) * scale);
    points.push([x - halfWidth, y + top], [x + halfWidth, y + 67]);
  }
  for (const group of model.groups) {
    for (const x of [group.x, group.x + group.width]) {
      for (const y of [group.y, group.y + group.height]) {
        const point = project(x, y);
        points.push([point.x - 15, point.y - 12], [point.x + 15, point.y + 12]);
      }
    }
  }
  for (const note of model.notes) {
    const { x, y } = project(note.x, note.y);
    points.push([x - 10, y - 26], [x + 181, y + 60]);
  }
  for (const edge of model.edges) {
    for (const tile of edge.waypoints || []) {
      const { x, y } = project(tile.x, tile.y);
      points.push([x - 20, y - 20], [x + 20, y + 20]);
    }
  }
  if (!points.length) return { x: -235, y: -140, width: 470, height: 280 };
  const x = Math.min(...points.map((point) => point[0]));
  const y = Math.min(...points.map((point) => point[1]));
  return { x, y, width: Math.max(...points.map((point) => point[0])) - x, height: Math.max(...points.map((point) => point[1])) - y };
}

export function svgFile(model, illustrations = new Map(), fontData = '') {
  const box = bounds(model);
  const width = Math.ceil(box.width + 50);
  const height = Math.ceil(box.height + 50);
  const definitions = illustrationDefinitions(illustrations);
  const font = fontData ? `<style>@font-face { font-family: 'Forum'; src: url('${esc(fontData)}') format('truetype'); }</style>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box.x - 25} ${box.y - 25} ${width} ${height}" font-family="Forum, Georgia, serif">
    <title>${esc(model.name)}</title><defs>${font}${definitions}</defs><rect x="${box.x - 25}" y="${box.y - 25}" width="${width}" height="${height}" fill="#faf7f3"/>${artwork(model, { illustrations })}
  </svg>`;
}
