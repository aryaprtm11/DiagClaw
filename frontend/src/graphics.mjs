import { color, componentAsset, componentScale, esc, project, unproject } from './core.mjs';
import { blocksOf } from './rich-text.mjs';
import { arrowPath, connectorRoute, lineJumps, atFraction } from './connectors.mjs';
import { drawSticky, nextPaperID, paperDefs } from './note-paper.mjs';

export function boardFont(model) {
  const name = model.font === 'Poppins' ? 'Poppins' : 'Forum';
  const family = name === 'Poppins' ? 'Poppins, Arial, sans-serif' : 'Forum, Georgia, serif';
  return { name, family, asset: `/assets/fonts/${name}-Regular.ttf` };
}

const metrics = globalThis.document?.createElement('canvas').getContext('2d');
function textWidth(text, font, size, weight = 400, italic = false) {
  if (!metrics) return text.length * size * .6;
  metrics.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
  return Math.ceil(metrics.measureText(text).width);
}

function subtitleLayout(subtitle, font) {
  const rows = [];
  let height = 0;
  if (!subtitle) return { rows, height };
  for (const { level, runs } of blocksOf(subtitle)) {
    const size = [11, 17, 14][level];
    let parts = [], width = 0;
    function finish() {
      height += size + 3;
      rows.push({ parts, width, size, y: 45 + height, level });
      parts = [];
      width = 0;
    }
    for (const run of runs) {
      const measure = (text) => textWidth(text, font, size, run.bold || level ? 700 : 400, run.italic);
      function append(text) {
        const last = parts.at(-1);
        const prior = last?.run === run ? last.text : '';
        const delta = measure(prior + text) - (prior ? measure(prior) : 0);
        if (width + delta > 180) return false;
        if (prior) last.text += text;
        else parts.push({ text, run });
        width += delta;
        return true;
      }
      for (const word of run.text.match(/\s*\S+|\s+$/gu) || []) {
        if (append(word)) continue;
        if (parts.length) finish();
        const trimmed = word.trimStart();
        if (!trimmed || append(trimmed)) continue;
        for (const char of trimmed) {
          if (!append(char)) { finish(); append(char); }
        }
      }
    }
    finish();
  }
  return { rows, height };
}

function subtitleLine({ parts, y, size, level }) {
  const content = parts.map(({ text, run }) => {
    const attrs = (run.bold ? ' font-weight="700"' : '') + (run.italic ? ' font-style="italic"' : '') +
      (run.underline ? ' text-decoration="underline"' : '');
    return attrs ? `<tspan${attrs}>${esc(text)}</tspan>` : esc(text);
  }).join('');
  return `<text x="0" y="${y}" text-anchor="middle" fill="#53545c" font-size="${size}"${level ? ' font-weight="700"' : ''} xml:space="preserve">${content}</text>`;
}

function nodeCaption(node, font) {
  const label = node.label.length > 23 ? node.label.slice(0, 22) + '…' : node.label;
  const { rows, height } = subtitleLayout(node.subtitle, font);
  const services = subtitleLayout(node.services?.join('\n'), font);
  const width = Math.max(53, textWidth(label, font, 14, 700), ...rows.map(row => row.width),
    ...services.rows.map(row => row.width)) + 24;
  return { label, rows, width, serviceRows: services.rows, serviceOffset: height + 9,
    height: 25 + height + (services.height ? services.height + 9 : 0) };
}

function noteCaption(note, family) {
  const rows = (note.label || 'Note').split(/\r?\n/).flatMap(line =>
    (line.match(/.{1,22}(?:\s|$)|.{1,22}/gu) || ['']).map(row => row.trim()));
  const width = Math.max(125, ...rows.map(row => textWidth(row, family, 14) + 26));
  return { rows, width, height: Math.max(94, rows.length * 18 + 36) };
}

// Follow the lower-right edge from the bottom corner towards decreasing grid Y.
const edgeVector = project(0, -1);
const edgeAngle = Math.atan2(edgeVector.y, edgeVector.x);
function groupCaption(group, font, captions) {
  const { x, y } = project(group.x + group.width, group.y + group.height);
  const size = 20;
  const width = textWidth(group.label, font, size, 700);
  const start = x + 6;
  const right = start + width * Math.cos(edgeAngle) + 6;
  let baseline = y + size + 4;
  // Leave room for component cards that extend past the edge of their group.
  for (const [node, card] of captions) {
    if (node.x < group.x || node.x > group.x + group.width ||
        node.y < group.y || node.y > group.y + group.height) continue;
    const center = project(node.x, node.y);
    if (center.x + card.width / 2 < start || center.x - card.width / 2 > right) continue;
    const overlapEnd = Math.min(right, center.x + card.width / 2);
    const rise = (overlapEnd - start) * -Math.tan(edgeAngle);
    baseline = Math.max(baseline, center.y + 30 + card.height + size + rise + 4);
  }
  return { start, baseline, size, right, top: baseline + width * Math.sin(edgeAngle) - size };
}

export function captionsFor(model) {
  const { family } = boardFont(model);
  const nodes = new Map(model.nodes.map((node) => [node, nodeCaption(node, family)]));
  const groups = new Map(model.groups.map((group) => [group, groupCaption(group, family, nodes)]));
  const notes = new Map(model.notes.map(note => [note, noteCaption(note, family)]));
  return { nodes, groups, notes };
}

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
  const platform = shade(c, .87);
  const platformSide = shade(c, .62);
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
  return `<path d="M-48 0 0 25 48 0 0-25Z" transform="translate(0 7)" fill="${edge}" opacity=".14"/>
    <path d="M-43-1 0 22 43-1V6L0 29-43 6Z" fill="${platformSide}" stroke="${platformSide}" stroke-linejoin="round"/>
    <path d="M-43-1 0 22V29L-43 6Z" fill="${shade(c, .74)}"/>
    <path d="M-43-1 0-24 43-1 0 22Z" fill="${platform}" stroke="${shade(c, .78)}" stroke-linejoin="round"/>
    <path d="M-42-1 0 21 42-1" stroke="#fff" opacity=".7" fill="none"/>
    <g class="component-illustration" transform="translate(0 ${frame.bottom * (1 - scale)}) scale(${scale})">${picture}</g>`;
}

function componentPicture(href, id) {
  const { halfWidth, top, bottom } = builtInFrame;
  return `<image${id ? ` id="illustration-${esc(id)}"` : ''} href="${esc(href)}" x="${-halfWidth}" y="${top}" width="${halfWidth * 2}" height="${bottom - top}"/>`;
}

export function illustrationDefinitions(illustrations) {
  return [...illustrations].map(([id, href]) => componentPicture(href, id)).join('');
}

const accessibility = (kind, item, interactive) => interactive
  ? `class="scene-item" data-kind="${kind}" data-id="${item.id}" role="button" tabindex="0" aria-label="${esc(item.label || kind)}"`
  : '';

function roundedGroup(points) {
  function inset([x, y], [u, v]) {
    const t = Math.min(.2, 9 / Math.hypot(u - x, v - y));
    return [x + (u - x) * t, y + (v - y) * t];
  }
  return points.map((corner, i) => {
    const start = inset(corner, points[(i + 3) % 4]);
    const end = inset(corner, points[(i + 1) % 4]);
    return `${i ? 'L' : 'M'}${start} Q${corner} ${end}`;
  }).join(' ') + 'Z';
}

export function artwork(model, options = {}) {
  const { family } = boardFont(model);
  const { selected, interactive, source, illustrations, labels = true } = options;
  const captions = options.captions ?? (labels ? captionsFor(model) : null);
  const picked = (item) => selected?.id === item.id || options.selection?.has(item.id);
  // Lift a selection locally without changing document order or exported layers.
  let foreground = '';
  function layer(kind, item, markup) {
    if (!interactive || !picked(item)) return markup;
    foreground += kind === 'groups' ? `<g data-kind="groups" data-id="${item.id}">${markup}</g>` : markup;
    return '';
  }
  const nodes = new Map(model.nodes.map((node) => [node.id, node]));
  const icons = new Map(model.icons.map((item) => [item.id, item]));
  const groups = model.groups.map((group) => {
    const x = group.x;
    const y = group.y;
    const points = [[x, y], [x + group.width, y], [x + group.width, y + group.height], [x, y + group.height]]
      .map(([gx, gy]) => Object.values(project(gx, gy)));
    const caption = captions?.groups.get(group);
    const c = color(group.color);
    return `<g ${accessibility('groups', group, interactive)}>
      <path d="${roundedGroup(points)}" fill="${c}" fill-opacity=".7" stroke="${picked(group) ? shade(c, -.4) : c}" stroke-width="${picked(group) ? 2.5 : 1}"/>
      ${labels && group.label ? layer('groups', group, `<text class="group-label" transform="translate(${caption.start} ${caption.baseline}) rotate(${edgeAngle * 180 / Math.PI})" fill="#17191f" font-weight="700" font-size="${caption.size}">${esc(group.label)}</text>`) : ''}
    </g>`;
  });
  const bridge = lineJumps();
  const paths = model.edges.map((edge) => {
    const route = connectorRoute(edge, nodes);
    if (!route) return '';
    const { points, angle } = route;
    const end = points.at(-1);
    const path = bridge(points);
    const width = (edge.thickness || 2.3) + (picked(edge) ? 1.3 : 0);
    const reverse = Math.atan2(points[0][1]-points[1][1], points[0][0]-points[1][0])*180/Math.PI;
    const c = color(edge.color);
    const line = poly(points);
    return layer('edges', edge, `<g ${accessibility('edges', edge, interactive)}>
      ${interactive ? `<polyline points="${line}" fill="none" stroke="transparent" stroke-width="17"/>` : ''}
      <path class="connector-outline" d="${path}" fill="none" stroke="#fffaf6" stroke-width="${width+3}" stroke-linejoin="round" pointer-events="none"/>
      <path d="${path}" fill="none" stroke="${c}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${edge.style === 'DOTTED' ? '1 5' : edge.style === 'DASHED' ? '8 5' : 'none'}" pointer-events="none"/>
      ${edge.traffic ? `<path class="traffic" d="${path}" fill="none" stroke="white" stroke-width="${width*.7}" stroke-dasharray="5 18" pointer-events="none"/>` : ''}
      ${edge.arrow && edge.both && model.arrows ? `<path class="connector-arrow" d="${arrowPath(edge.arrowSize)}" transform="translate(${points[0]}) rotate(${reverse})" fill="${c}"/>` : ''}
      ${edge.arrow && model.arrows ? `<path class="connector-arrow" d="${arrowPath(edge.arrowSize)}" transform="translate(${end[0]} ${end[1]}) rotate(${angle})" fill="${c}"/>` : ''}
      ${labels ? [edge.startLabel,edge.label,edge.endLabel].map((text,index) => {
        if (!text) return '';
        const [x,y] = atFraction(points,[.15,.5,.85][index]);
        return `<text class="connector-caption" x="${x}" y="${y-8}" text-anchor="middle" fill="${shade(c,-.35)}" font-size="13" paint-order="stroke" stroke="#fffaf6" stroke-width="4">${esc(text)}</text>`;
      }).join('') : ''}
    </g>`);
  });
  const shapes = model.nodes.slice().sort((a, b) => a.x + a.y - b.x - b.y).map((node) => {
    const { x, y } = project(node.x, node.y);
    const { width, height, label, rows, serviceRows, serviceOffset } = captions?.nodes.get(node) ?? {};
    const ring = picked(node) || source === node.id;
    return layer('nodes', node, `<g transform="translate(${x} ${y})" ${accessibility('nodes', node, interactive)}>
      <path class="selection-ring" d="M-50 0 0-27 50 0 0 27Z" fill="none" stroke-width="2" opacity="${ring ? 1 : 0}"/>
      <path class="hover-shape" d="M-50 0 0-27 50 0 0 27Z" fill="none" stroke-width="2" opacity="0"/>
      ${tile(node, icons.get(node.type), illustrations?.has(node.type))}
      ${node.conflict || (node.status && node.status !== 'Unknown') ? `<circle cx="32" cy="-20" r="6" stroke="white" stroke-width="2" fill="${node.conflict ? '#ef8b11' : node.status === 'Online' ? '#119368' : node.status === 'Offline' ? '#d33b40' : '#5974b0'}"><title>${node.conflict ? 'Duplicate IP' : esc(node.status)}</title></circle>` : ''}
      ${labels ? `<g class="node-caption"><rect x="${-width / 2}" y="32" width="${width}" height="${height}" rx="9" fill="#282432" opacity=".09"/>
      <rect class="caption-card${ring ? ' selected' : ''}" x="${-width / 2}" y="30" width="${width}" height="${height}" rx="9" fill="#fff" stroke="${ring ? 'var(--accent)' : '#e5e3e1'}"/>
      <text x="0" y="45" text-anchor="middle" fill="#24242b" font-size="14" font-weight="700">${esc(label)}</text>
      ${rows.map(subtitleLine).join('')}
      ${serviceRows.length ? `<g class="service-names" transform="translate(0 ${serviceOffset})">
        <path d="M${8 - width / 2} 45 H${width / 2 - 8}" stroke="#e5e2e2"/>
        ${serviceRows.map(subtitleLine).join('')}
      </g>` : ''}</g>` : ''}
    </g>`);
  });
  const paper = model.notes.length ? options.paperID ?? nextPaperID() : '';
  const notes = model.notes.map((note) => {
    const { x, y } = project(note.x, note.y);
    const { rows, width, height } = captions?.notes.get(note) || noteCaption(note, family);
    const fill = color(note.color);
    const [r, g, b] = fill.slice(1).match(/../g).map(value => parseInt(value, 16));
    const ink = r * .299 + g * .587 + b * .114 < 125 ? '#fff' : '#292427';
    return layer('notes', note, `<g transform="translate(${x - 6} ${y - 24})" ${accessibility('notes', note, interactive)}>
      ${drawSticky({ width, height, fill }, paper)}
      ${interactive ? `<rect class="selection-ring" fill="transparent" width="${width}" height="${height}" opacity="${picked(note) ? 1 : 0}" stroke-width="1.5"/>` : ''}
      ${rows.map((row, index) => `<text x="${width / 2}" text-anchor="middle" y="${height / 2 + 5 + (index - (rows.length - 1) / 2) * 18}" font-size="14" fill="${ink}">${esc(row)}</text>`).join('')}
    </g>`);
  });
  return [paper ? paperDefs(paper) : '', ...groups, ...paths, ...shapes, ...notes, foreground].join('');
}

export function bounds(model, captions = captionsFor(model)) {
  const points = [];
  const customIcons = new Set(model.icons.map(({ id }) => id));
  for (const node of model.nodes) {
    const { x, y } = project(node.x, node.y);
    const frame = illustrationFrame(customIcons.has(node.type), node.iconPlane);
    const scale = componentScale(node.scale);
    const caption = captions.nodes.get(node);
    const halfWidth = Math.max(100, frame.halfWidth * scale, caption.width / 2);
    const top = Math.min(-78, frame.bottom + (frame.top - frame.bottom) * scale);
    points.push([x - halfWidth, y + top], [x + halfWidth, y + 30 + caption.height]);
  }
  for (const group of model.groups) {
    if (group.label) {
      const caption = captions.groups.get(group);
      points.push([caption.start, caption.baseline + 6], [caption.right, caption.top]);
    }
    for (const x of [group.x, group.x + group.width]) {
      for (const y of [group.y, group.y + group.height]) {
        const point = project(x, y);
        points.push([point.x - 15, point.y - 12], [point.x + 15, point.y + 12]);
      }
    }
  }
  for (const note of model.notes) {
    const { x, y } = project(note.x, note.y);
    const { width, height } = captions.notes.get(note);
    points.push([x - 10, y - 26], [x + width, y + height - 14]);
  }
  for (const edge of model.edges) {
    for (const tile of [edge.from, ...(edge.waypoints || []), edge.to]) {
      if (typeof tile === 'string') continue;
      const { x, y } = project(tile.x, tile.y);
      points.push([x - 30, y - 33], [x + 30, y + 27]);
    }
  }
  if (!points.length) return { x: -235, y: -140, width: 470, height: 280 };
  const x = Math.min(...points.map((point) => point[0]));
  const y = Math.min(...points.map((point) => point[1]));
  return { x, y, width: Math.max(...points.map((point) => point[0])) - x, height: Math.max(...points.map((point) => point[1])) - y };
}

export function svgFile(model, illustrations = new Map(), fontData = '') {
  const captions = captionsFor(model);
  const box = bounds(model, captions);
  const width = Math.ceil(box.width + 50);
  const height = Math.ceil(box.height + 50);
  const definitions = illustrationDefinitions(illustrations);
  const { name, family } = boardFont(model);
  const font = fontData ? `<style>@font-face { font-family: '${name}'; src: url('${esc(fontData)}') format('truetype'); }</style>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box.x - 25} ${box.y - 25} ${width} ${height}" font-family="${family}">
    <title>${esc(model.name)}</title><defs>${font}${definitions}</defs><rect x="${box.x - 25}" y="${box.y - 25}" width="${width}" height="${height}" fill="#fff"/>${artwork(model, { illustrations, captions, paperID: 'iso-note' })}
  </svg>`;
}
