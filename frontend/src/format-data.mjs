export const FORMAT_ROWS = 60;
export const FORMAT_COLUMNS = 10;
export const KANBAN_STAGES = ['To do', 'In progress', 'Done'];
export const FLOW_OPERATIONS = ['outline', 'table', 'slides'];

export const formats = {
  prototype: { label: 'Prototype', hint: 'Test a sequence of screens', width: 390, height: 364 },
  diagram: { label: 'Diagram', hint: 'Build a connected diagram' },
  table: { label: 'Table', hint: 'Organize records', width: 510, height: 225, variants: ['Blank table', 'Task tracker'] },
  timeline: { label: 'Timeline', hint: 'Plan work by date', width: 580, height: 230, variants: ['Project timeline', 'Roadmap'] },
  kanban: { label: 'Kanban', hint: 'Move cards between stages', width: 560, height: 270, variants: ['Task board', 'Sprint board'] },
  matrix: { label: 'Matrix', hint: 'Compare ideas in a grid', width: 460, height: 256, variants: ['Priority matrix', 'Risk matrix'] },
  journey: { label: 'Journey map', hint: 'Map stages, pain points and ideas', width: 560, height: 248 },
  doc: { label: 'Doc', hint: 'Write and organize notes', width: 398, height: 272 },
  slides: { label: 'Slides', hint: 'Create a deck to present', width: 460, height: 282 },
  workshop: { label: 'Engage activities', hint: 'Open timer and sticky-note voting' },
  talktrack: { label: 'Talktrack', hint: 'Record narration for a board section', width: 376, height: 210 },
  flow: { label: 'Flows', hint: 'Connect inputs, steps and outputs', width: 315, height: 157, variants: ['Notes to outline', 'Notes to table', 'Notes to slides'] }
};

const clip = (text, limit = 400) => typeof text === 'string' ? Array.from(text).slice(0, limit).join('') : '';
const media = /^data:audio\/(?:webm|ogg|mp4|wav|mpeg)(?:;(?:codecs=[a-z0-9,._ -]+|base64))*;base64,[a-z0-9+/=]+$/i;
const key = () => crypto.randomUUID();

export function normalizeFormat(value) {
  if (typeof value?.kind !== 'string' || !Object.hasOwn(formats, value.kind) || !formats[value.kind].width) return null;
  const { kind } = value;
  const columns = Array.isArray(value.columns) ? value.columns.slice(0, FORMAT_COLUMNS).map(name => clip(name, 60)) : [];
  const ids = new Set();
  const rows = Array.isArray(value.rows) ? value.rows.slice(0, FORMAT_ROWS).filter(row => {
    if (!row || typeof row.id !== 'string' || !/^[\w-]{1,80}$/.test(row.id) || ids.has(row.id) || !Array.isArray(row.cells)) return false;
    ids.add(row.id);
    return true;
  }).map(({ id, cells }) => ({ id, cells: columns.map((_, i) => clip(cells[i])) })) : [];
  const target = typeof value.target === 'string' && /^[\w-]{1,80}$/.test(value.target) ? value.target : '';
  const clean = { kind, columns, rows, body: clip(value.body, 12000) };
  if (kind === 'flow') clean.operation = FLOW_OPERATIONS.includes(value.operation) ? value.operation : 'outline';
  if (kind === 'talktrack') {
    clean.target = target;
    if (typeof value.audio === 'string' && value.audio.length <= 920_000 && media.test(value.audio)) clean.audio = value.audio;
  }
  return clean;
}

export function emptyRow(columns, values = []) {
  return { id: key(), cells: columns.map((_, i) => values[i] || '') };
}

export function createFormat(kind, variant = 0) {
  const today = new Date().toISOString().slice(0, 10);
  const dateAfter = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  let columns = [], rows = [], body = '';
  const title = formats[kind].variants?.[variant] || formats[kind].label;
  switch (kind) {
  case 'prototype':
    columns = ['Screen', 'Content', 'Button label', 'Next screen'];
    rows = [['Welcome', 'Introduce your idea', 'Get started', 'Dashboard'], ['Dashboard', 'Show what happens next', 'Back to start', 'Welcome']];
    break;
  case 'table':
    columns = variant ? ['Task', 'Owner', 'Status'] : ['Name', 'Details', 'Status'];
    rows = [[], [], []];
    break;
  case 'timeline':
    columns = ['Task', 'Start', 'End', 'Owner'];
    rows = [[variant ? 'Quarter planning' : 'Kickoff', today, dateAfter(4)], [variant ? 'Review' : 'Delivery', dateAfter(5), dateAfter(14)]];
    break;
  case 'kanban':
    columns = ['Card', 'Stage', 'Owner', 'Notes'];
    rows = [[variant ? 'Plan the sprint' : 'First task', KANBAN_STAGES[0]], ['', KANBAN_STAGES[1]], ['', KANBAN_STAGES[2]]];
    break;
  case 'matrix':
    columns = variant ? ['Impact', 'Low likelihood', 'High likelihood'] : ['Impact', 'Low effort', 'High effort'];
    rows = [['High impact', '', ''], ['Low impact', '', '']];
    break;
  case 'journey':
    columns = ['Experience', 'Discover', 'Try', 'Return'];
    rows = [['Actions'], ['Pain points'], ['Opportunities']];
    break;
  case 'slides':
    columns = ['Slide title', 'Content'];
    rows = [['Opening', 'Introduce your topic.'], ['Next steps', 'Add takeaways or actions.']];
    break;
  case 'doc':
    body = '';
    break;
  case 'talktrack':
    body = '';
    break;
  }
  return {
    title,
    data: normalizeFormat({ kind, columns, rows: rows.map(values => emptyRow(columns, values)), body })
  };
}

export function formatToText(item) {
  if (!item?.format) return item?.text?.trim() || '';
  const { kind, rows, columns, body } = item.format;
  if (kind === 'doc' || kind === 'talktrack') return body.trim();
  return [columns.join('\t'), ...rows.filter(row => row.cells.some(cell => cell.trim()))
    .map(row => row.cells.join('\t').trimEnd())].filter(Boolean).join('\n');
}

export function timelineRows(data) {
  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return NaN;
    const date = Date.parse(value);
    return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value ? date : NaN;
  };
  return data.rows.flatMap(({ id, cells: [title, start, end, owner] }) => {
    const from = validDate(start), to = validDate(end);
    return title && Number.isFinite(from) && Number.isFinite(to) && from <= to
      ? [{ id, title, from, to, owner }] : [];
  }).sort((a, b) => a.from - b.from);
}
