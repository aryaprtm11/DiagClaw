import { esc } from './core.mjs';
import { formats, KANBAN_STAGES, timelineRows } from './format-data.mjs';

const accent = '#aa3034', soft = '#f9e9e5';
const fill = '#2e2422', subtle = '#6d5d59', line = '#e8e1dc';
const date = value => new Date(value).toISOString().slice(5, 10);
function shorten(value = '', max = 44) {
  const chars = Array.from(String(value).replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, Math.max(1, max - 1)).join('') + '…' : chars.join('');
}

function label(text, x, y, { size = 12, ink = fill, weight = 400, max = 52 } = {}) {
  return `<text x="${x}" y="${y}" fill="${ink}" font-size="${size}" font-weight="${weight}" font-family="Poppins, Arial, sans-serif">${esc(shorten(text, max))}</text>`;
}

function box(x, y, width, height, tone, radius = 0) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${tone}"/>`;
}

function textRows(body, width, count) {
  const limit = Math.max(12, Math.floor(width / 7.7));
  const output = [];
  for (const line of (body || '').split(/\r?\n/)) {
    let buffer = '';
    for (const word of line.split(/\s+/)) {
      if (buffer.length + word.length > limit) {
        if (buffer) output.push(buffer);
        buffer = word;
      } else buffer += (buffer ? ' ' : '') + word;
      if (output.length === count) return output;
    }
    output.push(buffer);
    if (output.length === count) return output;
  }
  return output;
}

function grid(data, width, height, accent, soft) {
  const columns = data.columns.length ? data.columns : ['Content'];
  const visible = data.rows.slice(0, 4);
  const cellWidth = (width - 32) / columns.length, row = Math.min(30, (height - 115) / Math.max(1, visible.length));
  const body = visible.map(({ cells }, i) => {
    const y = 105 + i * row;
    return (i % 2 ? box(16, y, width - 32, row, '#fcfaf9') : '') +
      columns.map((_, j) => label(cells[j], 22 + j * cellWidth, y + 18, {
        max: Math.floor((cellWidth - 12) / 7), size: 11
      })).join('') + box(16, y + row, width - 32, 1, line);
  }).join('');
  return box(16, 78, width - 32, 27, soft, 6) +
    columns.map((name, i) => label(name, 22 + i * cellWidth, 96, {
      ink: accent, weight: 700, size: 11, max: Math.floor((cellWidth - 12) / 7)
    })).join('') + body +
    (data.rows.length > visible.length ? label('+' + (data.rows.length - visible.length) + ' rows', 18, height - 13, { ink: subtle, size: 10 }) : '');
}

function schedule(data, width, accent, soft) {
  const rows = timelineRows(data);
  if (!rows.length) return label('Add tasks with a start and end date.', 17, 108, { ink: subtle });
  const start = rows[0].from, end = Math.max(...rows.map(task => task.to));
  const span = end - start + 86400000;
  const chartX = 154, chartWidth = width - chartX - 24;
  return label(date(start), chartX, 91, { ink: subtle, size: 10 }) +
    label(date(end), width - 55, 91, { ink: subtle, size: 10 }) +
    rows.slice(0, 4).map((task, i) => {
      const y = 105 + 27 * i;
      return label(task.title, 17, y + 15, { max: 20, size: 11 }) +
        box(chartX, y, chartWidth, 18, soft, 5) +
        box(chartX + (task.from - start) / span * chartWidth, y,
          Math.max(5, (task.to - task.from + 86400000) / span * chartWidth), 18, accent, 5);
    }).join('');
}

function kanban(data, width, soft, accent) {
  const lane = (width - 48) / 3;
  return KANBAN_STAGES.map((stage, i) => {
    const x = 16 + (lane + 8) * i;
    const items = data.rows.filter(row => row.cells[0]?.trim() && row.cells[1] === stage);
    return box(x, 78, lane, 175, soft, 7) + label(stage + ' · ' + items.length, x + 9, 98, { ink: accent, weight: 700 }) +
      items.slice(0, 3).map(({ cells }, j) => {
        const y = 108 + j * 45;
        return box(x + 7, y, lane - 14, 38, '#ffffff', 5) + label(cells[0], x + 14, y + 16, { size: 11, max: 18 }) +
          label(cells[2], x + 14, y + 29, { size: 9, max: 21, ink: subtle });
      }).join('');
  }).join('');
}

export function formatArt(item) {
  const { format: data } = item;
  const { width, height, label: type } = formats[data.kind];
  const border = Math.min(6, item.strokeWidth);
  let content = '';
  if (['table', 'matrix', 'journey'].includes(data.kind)) content = grid(data, width, height, accent, soft);
  else if (data.kind === 'timeline') content = schedule(data, width, accent, soft);
  else if (data.kind === 'kanban') content = kanban(data, width, soft, accent);
  else if (data.kind === 'prototype') {
    const [screen, body, button] = data.rows[0]?.cells || [];
    content = box(104, 80, width - 208, 242, soft, 17) + box(114, 90, width - 228, 222, '#ffffff', 12) +
      label(screen || 'First screen', 128, 129, { weight: 700, size: 15, max: 15 }) +
      textRows(body, width - 252, 5).map((row, i) => label(row, 128, 160 + i * 18, { max: 21, size: 11, ink: subtle })).join('') +
      (button ? box(128, 259, width - 256, 32, accent, 7) + label(button, 136, 279, { ink: '#ffffff', size: 10, max: 16 }) : '') +
      label(data.rows.length + ' screens', 16, height - 15, { size: 10, ink: subtle });
  } else if (data.kind === 'slides') {
    const [title, body] = data.rows[0]?.cells || [];
    content = box(16, 80, width - 32, 161, soft, 9) +
      label(title || 'Opening slide', 37, 123, { weight: 700, size: 24, ink: accent, max: 31 }) +
      textRows(body, width - 76, 4).map((row, i) => label(row, 38, 156 + i * 19, { size: 12, ink: subtle })).join('') +
      label(data.rows.length + ' slides', 17, height - 15, { size: 10, ink: subtle });
  } else if (data.kind === 'flow') {
    content = box(17, 80, width - 34, 29, soft, 6) +
      label({ outline: 'Outline', table: 'Rows and columns', slides: 'Slide deck' }[data.operation], 28, 99, { ink: accent, weight: 700 }) +
      label('Runs on connected input', 18, 135, { size: 11, ink: subtle, max: 38 });
  } else {
    content = textRows(data.body || (data.kind === 'doc' ? 'Double-click to write' : 'Record or add narration notes'), width - 36,
      Math.floor((height - 104) / 19)).map((row, i) => label(row, 18, 94 + i * 19, { size: 12, ink: subtle, max: 49 })).join('');
    if (data.kind === 'talktrack') content += label(data.audio ? 'Narration recorded' : 'Microphone narration', 17, height - 14, { ink: accent, size: 10 });
  }
  return `<svg x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}"
    viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" overflow="hidden">
    <rect x="${border / 2}" y="${border / 2}" width="${width - border}" height="${height - border}" rx="12"
      fill="#ffffff" stroke="${item.stroke || line}" stroke-width="${border}" ${item.dashed ? 'stroke-dasharray="8 6"' : ''}/>
    <g pointer-events="none">
      ${label(type.toUpperCase(), 17, 25, { ink: accent, size: 10, weight: 700 })}
      ${label(item.text || type, 16, 52, { size: 19, weight: 700, max: Math.floor(width / 10) - 3 })}
      ${box(16, 64, width - 32, 1, line)}
      ${content}
    </g>
  </svg>`;
}
