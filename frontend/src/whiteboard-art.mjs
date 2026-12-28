import { esc } from './core.mjs';
import { formatArt } from './format-art.mjs';
import { boardBounds, boxTypes, linePoints, sortedObjects } from './whiteboard-model.mjs';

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

function drawLabel(item, ink) {
  if (!item.text) return '';
  const centered = ['rectangle', 'ellipse', 'diamond'].includes(item.type);
  const weight = item.bold || item.type === 'frame' ? 700 : 400;
  const size = item.type === 'frame' ? 14 : item.fontSize;
  const space = centered && item.type !== 'rectangle' ? item.width * .65 : item.width - 22;
  const rows = wrappedText(item.text, size, Math.max(18, space), whiteboardFont, weight);
  const step = size * 1.28;
  const y = item.type === 'frame' ? -9 : centered ? Math.max(size + 9, (item.height - (rows.length - 1) * step + size * .7) / 2) : size + 10;
  return `<text font-family="${whiteboardFont}" font-size="${size}" font-weight="${weight}"
    text-anchor="${centered ? 'middle' : 'start'}" fill="${ink}" pointer-events="none" xml:space="preserve">
    ${rows.map((row, i) => `<tspan x="${centered ? item.width / 2 : 11}" y="${y + i * step}">${esc(row)}</tspan>`).join('')}
  </text>`;
}

function drawBox(item, interactive) {
  const { width: w, height: h, type, fill, stroke, strokeWidth } = item;
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" ${item.dashed ? 'stroke-dasharray="8 6"' : ''}`;
  let geometry = '';
  if (type === 'image') {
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
  } else if (type === 'rectangle' || type === 'sticky') {
    geometry = type === 'sticky' ? `<rect x="2" y="4" width="${w}" height="${h}" rx="3" fill="#000000" opacity=".08"/>` : '';
    geometry += item.sketch && type === 'rectangle'
      ? `<path d="M1 2 Q${w / 2} -2 ${w - 1} 1 L${w + 1} ${h - 1} Q${w / 2} ${h + 3} 0 ${h}Z" ${style}/>
        <path d="M-1 1 L${w + 1} -1 ${w - 2} ${h + 1} 2 ${h - 2} Z" stroke="${stroke}" fill="none" opacity=".52"/>`
      : `<rect width="${w}" height="${h}" rx="${type === 'sticky' ? 3 : 9}" ${style}/>`;
  }
  const hit = interactive && type !== 'frame' ? `<rect width="${w}" height="${h}" fill="transparent"/>` : '';
  const clip = type === 'frame' ? drawLabel(item, stroke)
    : `<svg width="${w}" height="${h}" overflow="hidden" pointer-events="none">${drawLabel(item, stroke)}</svg>`;
  return `<g transform="translate(${item.x} ${item.y})">${geometry}${hit}${clip}</g>`;
}

function drawStroke(item, byId, interactive) {
  const points = linePoints(item, byId);
  if (!points.length) return '';
  const d = path(points.length === 1 ? [points[0], [points[0][0] + .03, points[0][1]]] : points);
  let arrow = '';
  if (item.type === 'arrow' && points.length > 1) {
    const [x, y] = points.at(-1);
    const [a, b] = points.at(-2);
    const angle = Math.atan2(y - b, x - a) * 180 / Math.PI;
    const size = Math.max(9, item.strokeWidth * 3);
    arrow = `<path d="M-${size} -${size * .47} L0 0 -${size} ${size * .47}" fill="none"
      transform="translate(${x} ${y}) rotate(${angle})" />`;
  }
  const middle = points.length >= 2 ? [(points[0][0] + points.at(-1)[0]) / 2, (points[0][1] + points.at(-1)[1]) / 2] : points[0];
  return `<g stroke="${item.stroke}" stroke-width="${item.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
    <path d="${d}" fill="none" ${item.dashed ? 'stroke-dasharray="8 6"' : ''}/>${arrow}
    ${interactive ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(16, item.strokeWidth + 8)}"/>` : ''}
    ${item.text ? `<text x="${middle[0]}" y="${middle[1] - 9}" fill="${item.stroke}" stroke="none"
      text-anchor="middle" font-family="${whiteboardFont}" font-size="${item.fontSize}">${esc(item.text.replace(/\s+/g, ' ').slice(0, 120))}</text>` : ''}
  </g>`;
}

export function whiteboardArt(objects, { interactive = false, all = objects } = {}) {
  const byId = new Map(all.map(item => [item.id, item]));
  return sortedObjects(objects).map(item => {
    const body = item.type === 'format' ? formatArt(item) :
      boxTypes.includes(item.type) ? drawBox(item, interactive) : drawStroke(item, byId, interactive);
    const identity = interactive ? `data-object="${esc(item.id)}" aria-label="${esc(item.text || item.type)}"` : '';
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
