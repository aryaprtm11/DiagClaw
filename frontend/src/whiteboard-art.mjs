import { esc } from './core.mjs';
import { formatArt } from './format-art.mjs';
import { boardBounds, boxTypes, linePoints, sortedObjects } from './whiteboard-model.mjs';
import { isInk, pressureOutline, smoothInkPath } from './whiteboard-freehand.mjs';
import { symbolPaths } from './shape-symbol.mjs';

const metrics = globalThis.document?.createElement('canvas').getContext('2d');

function wrappedText(text, size, width, font, weight) {
  if (metrics) metrics.font = weight + ' ' + size + 'px ' + font;
  const measure = value => metrics?.measureText(value).width ?? value.length * size * .56;
  return text.split(/\r?\n/).flatMap(line => {
    const rows = [];
    let current = '';
    for (const word of line.match(/\s*\S+|\s+$/gu) || []) {
      if (current && measure(current + word) > width) {
        rows.push(current);
        current = '';
      }
      for (const char of current ? word : word.trimStart()) {
        if (current && measure(current + char) > width) {
          rows.push(current);
          current = '';
        }
        current += char;
      }
    }
    rows.push(current);
    return rows;
  });
}

export const whiteboardFont = 'Poppins, Arial, sans-serif';
const path = points => points.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ');

// Each embedded board (including previews and the minimap) needs its own paint IDs.
let paperSequence = 0;
function paperDefs(id) {
  return `<defs>
    <linearGradient id="${id}-paper" x2="0" y2="1">
      <stop stop-color="#543414" stop-opacity=".085"/>
      <stop offset=".14" stop-color="#543414" stop-opacity=".045"/>
      <stop offset=".145" stop-color="#fff" stop-opacity=".04"/>
      <stop offset=".8" stop-color="#fff" stop-opacity=".16"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".03"/>
    </linearGradient>
    <linearGradient id="${id}-curl" x2="1" y2="1">
      <stop stop-color="#442903" stop-opacity=".28"/>
      <stop offset=".37" stop-color="#442903" stop-opacity=".12"/>
      <stop offset=".6" stop-color="#fff" stop-opacity=".55"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".8"/>
    </linearGradient>
    <radialGradient id="${id}-shadow">
      <stop stop-color="#261a0f" stop-opacity=".28"/>
      <stop offset="1" stop-color="#261a0f" stop-opacity="0"/>
    </radialGradient>
  </defs>`;
}

function drawSticky({ width: w, height: h, fill, stroke, strokeWidth, dashed }, id) {
  const fold = Math.min(34, w * .18, h * .21);
  const lift = fold * .11;
  const edge = `M${w} ${h - fold} Q${w - fold * .28} ${h - lift} ${w - fold} ${h - lift}`;
  const sheet = `${edge} Q${w * .46} ${h + lift * .6} 0 ${h} V0 H${w}Z`;
  const curl = `${edge} q${fold * .25} ${-fold * .33} ${lift} ${-fold * .86} Q${w - fold * .38} ${h - fold * .85} ${w} ${h - fold}Z`;
  const clear = fill === 'none';
  const outline = dashed || clear ? `stroke="${stroke}" stroke-width="${strokeWidth}" ${dashed ? 'stroke-dasharray="8 6"' : ''}`
    : 'stroke="#513611" stroke-opacity=".06" stroke-width="1"';
  return `<g pointer-events="none" stroke-linejoin="round">
    ${clear ? '' : `<ellipse cx="${w * .54}" cy="${h - lift}" rx="${w * .57}" ry="${fold * .52}" fill="url(#${id}-shadow)"/>
      <path d="${sheet}" transform="translate(0 ${lift * .55})" fill="#362611" opacity=".07"/>`}
    <path d="${sheet}" fill="${fill}" ${outline}/>
    ${clear ? '' : `<path d="${sheet}" fill="url(#${id}-paper)"/>`}
    <path d="${curl}" fill="url(#${id}-curl)" stroke="#50350d" stroke-opacity=".09" stroke-width=".75"/>
  </g>`;
}

export function noteLayout(item, text = item.text) {
  const padding = Math.min(11, item.width * .16);
  const rows = wrappedText(text, item.fontSize, item.width - padding * 2, whiteboardFont, item.bold ? 700 : 400);
  const content = rows.length * item.fontSize * 1.28;
  return { rows, padding, content, height: Math.max(item.height, Math.ceil(content + 34)) };
}

function drawLabel(item, ink) {
  if (!item.text) return '';
  const below = item.symbol?.label === 'below';
  const centered = ['rectangle', 'ellipse', 'diamond', 'stencil', 'sticky'].includes(item.type);
  const weight = item.bold || item.type === 'frame' ? 700 : 400;
  const size = item.type === 'frame' ? 14 : item.fontSize;
  const space = below ? Math.max(item.width, size * 9) : centered && item.type !== 'rectangle' ? item.width * .65 : item.width - 22;
  const rows = item.type === 'sticky' ? noteLayout(item).rows : wrappedText(item.text, size, Math.max(18, space), whiteboardFont, weight);
  if (below && rows.length > 2) { rows[1] = rows[1].slice(0, -1) + '…'; rows.length = 2; }
  const step = size * 1.28;
  const y = below ? item.height + size * 1.25 : item.type === 'frame' ? -9 :
    centered ? Math.max(size + 6, (item.height - (rows.length - 1) * step + size * .7) / 2) : size + 10;
  return `<text font-family="${whiteboardFont}" font-size="${size}" font-weight="${weight}"
    text-anchor="${centered ? 'middle' : 'start'}" fill="${ink}" pointer-events="none" xml:space="preserve">
    ${rows.map((row, i) => `<tspan x="${centered ? item.width / 2 : 11}" y="${y + i * step}">${esc(row)}</tspan>`).join('')}
  </text>`;
}

function drawBox(item, interactive, paper) {
  const { width: w, height: h, type, fill, stroke, strokeWidth } = item;
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" ${item.dashed ? 'stroke-dasharray="8 6"' : ''}`;
  let geometry = '';
  if (type === 'stencil') {
    const { symbol } = item;
    geometry = `<svg width="${w}" height="${h}" viewBox="0 0 ${symbol.width} ${symbol.height}"
      preserveAspectRatio="${symbol.label === 'below' ? 'xMidYMid meet' : 'none'}" overflow="visible">
      ${symbolPaths(symbol, { stroke, fill, weight: strokeWidth / 2, dashed: item.dashed })}
    </svg>`;
  } else if (type === 'image') {
    geometry = `<image href="${esc(item.image)}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>`;
  } else if (type === 'frame') {
    geometry = `<rect width="${w}" height="${h}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"
      stroke-dasharray="8 6" ${interactive ? 'pointer-events="stroke"' : ''}/>
      ${interactive ? `<rect x="0" y="-30" width="${Math.min(w, 200)}" height="30" fill="transparent"/>` : ''}`;
  } else if (type === 'ellipse') {
    geometry = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${style}/>`;
    if (item.sketch) geometry += `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - 2}" ry="${h / 2 + 1}" fill="none" stroke="${stroke}" opacity=".55"/>`;
  } else if (type === 'diamond') {
    geometry = `<path d="M${w / 2} 0 L${w} ${h / 2} ${w / 2} ${h} 0 ${h / 2}Z" ${style}/>`;
  } else if (type === 'sticky') {
    geometry = drawSticky(item, paper);
  } else if (type === 'rectangle') {
    geometry = item.sketch
      ? `<path d="M1 2 Q${w / 2} -2 ${w - 1} 1 L${w + 1} ${h - 1} Q${w / 2} ${h + 3} 0 ${h}Z" ${style}/>
        <path d="M-1 1 L${w + 1} -1 ${w - 2} ${h + 1} 2 ${h - 2} Z" stroke="${stroke}" fill="none" opacity=".52"/>`
      : `<rect width="${w}" height="${h}" rx="9" ${style}/>`;
  }
  const hit = interactive && type !== 'frame' ? `<rect width="${w}" height="${h}" fill="transparent"/>` : '';
  const clip = type === 'image' ? '' : type === 'frame' || item.symbol?.label === 'below' ? drawLabel(item, stroke)
    : `<svg width="${w}" height="${h}" overflow="hidden" pointer-events="none">${drawLabel(item, stroke)}</svg>`;
  return `<g transform="translate(${item.x} ${item.y})">${geometry}${hit}${clip}</g>`;
}

function endMarker(points, atStart, kind, item) {
  const [x, y] = atStart ? points[0] : points.at(-1);
  const [a, b] = atStart ? points[1] : points.at(-2);
  const angle = Math.atan2(y - b, x - a) * 180 / Math.PI;
  const size = Math.max(10, item.strokeWidth * 3);
  const half = size * .43;
  const poses = {
    arrow: [`M-${size} -${half}L0 0L-${size} ${half}`, 'none'],
    triangle: [`M-${size} -${half}L0 0L-${size} ${half}Z`, '#ffffff'],
    aggregation: [`M0 0L-${size*.65} -${half}L-${size*1.3} 0L-${size*.65} ${half}Z`, '#ffffff'],
    composition: [`M0 0L-${size*.65} -${half}L-${size*1.3} 0L-${size*.65} ${half}Z`, item.stroke],
    many: [`M0 -${half}L-${size} 0L0 ${half}M-${size} 0H0`, 'none'],
    one: [`M-${size*.45} -${half}V${half}`, 'none'],
    zero: [`M-${size*.88} 0a${half} ${half} 0 1 1 ${half*2} 0a${half} ${half} 0 1 1 -${half*2} 0`, '#ffffff']
  };
  const [d, fill] = poses[kind];
  return `<path d="${d}" fill="${fill}" transform="translate(${x} ${y}) rotate(${angle})"/>`;
}

function drawStroke(item, byId, interactive) {
  if (isInk(item.type)) {
    const points = item.points.map(([x, y, pressure]) => [x + item.x, y + item.y, pressure]);
    const d = smoothInkPath(points);
    if (!d) return '';
    const outline = item.type === 'pen' && !item.dashed ? pressureOutline(points, item.strokeWidth) : '';
    return `<g stroke-linecap="round" stroke-linejoin="round">
      ${outline ? `<path fill="${item.stroke}" d="${outline}"/>` : `<path d="${d}" fill="none" stroke="${item.stroke}"
        stroke-width="${item.strokeWidth}" ${item.dashed ? 'stroke-dasharray="8 6"' : ''}/>`}
      ${interactive ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(16, item.strokeWidth + 8)}"/>` : ''}
    </g>`;
  }
  const points = linePoints(item, byId);
  if (!points.length) return '';
  const d = path(points.length === 1 ? [points[0], [points[0][0] + .03, points[0][1]]] : points);
  let arrow = '';
  if (item.type === 'arrow' && points.length > 1) {
    const cardinalities = { 'one-many': ['one', 'many'], 'one-one': ['one', 'one'], 'zero-many': ['zero', 'many'], 'many-many': ['many', 'many'] };
    const kinds = cardinalities[item.connector] || [item.connector === 'both' ? 'arrow' : null,
      ['triangle', 'aggregation', 'composition'].includes(item.connector) ? item.connector : 'arrow'];
    arrow = kinds.map((kind, i) => kind ? endMarker(points, i === 0, kind, item) : '').join('');
  }
  const middle = points.length >= 2 ? [(points[0][0] + points.at(-1)[0]) / 2, (points[0][1] + points.at(-1)[1]) / 2] : points[0];
  return `<g stroke="${item.stroke}" stroke-width="${item.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
    <path d="${d}" fill="none" ${item.dashed || item.connector === 'dashed' ? 'stroke-dasharray="8 6"' : ''}/>${arrow}
    ${interactive ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(16, item.strokeWidth + 8)}"/>` : ''}
    ${item.text ? `<text x="${middle[0]}" y="${middle[1] - 9}" fill="${item.stroke}" stroke="none"
      text-anchor="middle" font-family="${whiteboardFont}" font-size="${item.fontSize}">${esc(item.text.replace(/\s+/g, ' ').slice(0, 120))}</text>` : ''}
  </g>`;
}

export function whiteboardArt(objects, { interactive = false, all = objects } = {}) {
  const byId = new Map(all.map(item => [item.id, item]));
  const paper = objects.some(item => item.type === 'sticky') ? 'wb-note-' + (++paperSequence) : '';
  return (paper ? paperDefs(paper) : '') + sortedObjects(objects).map(item => {
    const body = item.type === 'format' ? formatArt(item) :
      boxTypes.includes(item.type) ? drawBox(item, interactive, paper) : drawStroke(item, byId, interactive);
    const identity = interactive ? `data-object="${esc(item.id)}" aria-label="${esc(item.text || item.symbol?.name || item.type)}"` : '';
    const transparent = item.fill === 'none' || !boxTypes.includes(item.type);
    return `<g ${identity}${transparent ? ' class="wb-transparent-object"' : ''} opacity="${item.opacity}">${body}</g>`;
  }).join('');
}

export function exportWhiteboard(objects, all = objects) {
  const { x, y, width, height } = boardBounds(objects, all);
  const w = Math.ceil(width + 96), h = Math.ceil(height + 96);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x - 48} ${y - 48} ${w} ${h}">
    <rect width="${w}" height="${h}" x="${x - 48}" y="${y - 48}" fill="#ffffff"/>
    ${whiteboardArt(objects, { all })}
  </svg>`;
}
