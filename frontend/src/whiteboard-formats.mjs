import { createFormat, emptyRow, FORMAT_ROWS, formatToText, formats, normalizeFormat } from './format-data.mjs';
import { makeObject } from './whiteboard-model.mjs';

export const diagramVariants = ['Flowchart', 'Decision tree', 'Mind map'];

function card(kind, x, y, order, title, data) {
  const { width, height } = formats[kind];
  return makeObject('format', { x, y }, { text: title, width, height, order, format: data });
}

function link(from, to, order, text = '') {
  const x = from.x + from.width / 2, y = from.y + from.height / 2;
  return makeObject('arrow', { x, y }, {
    start: from.id, end: to.id, order, text,
    points: [[0, 0], [to.x + to.width / 2 - x, to.y + to.height / 2 - y]]
  });
}

function diagram(variant, { x, y }, order) {
  const group = crypto.randomUUID();
  const node = (type, dx, dy, title, fill = '#ffffff') => makeObject(type, { x: x + dx, y: y + dy }, {
    group, text: title, fill, order: order + 10, width: 146, height: 66, fontSize: 15
  });
  const things = variant === 2
    ? [node('ellipse', 190, 86, 'Central idea', '#f9e7a5'), node('rectangle', 0, 0, 'Topic A'),
      node('rectangle', 380, 30, 'Topic B'), node('rectangle', 380, 153, 'Topic C')]
    : variant === 1
      ? [node('ellipse', 0, 71, 'Start', '#cce7e5'), node('diamond', 193, 71, 'Decision?', '#f9e7a5'),
        node('rectangle', 405, 0, 'Proceed'), node('rectangle', 405, 143, 'Review')]
      : [node('ellipse', 0, 0, 'Start', '#cce7e5'), node('rectangle', 191, 0, 'Process'),
        node('ellipse', 382, 0, 'End', '#e8dff6')];
  const routes = variant === 2 ? [[0, 1], [0, 2], [0, 3]] : variant === 1 ? [[0, 1], [1, 2, 'Yes'], [1, 3, 'No']] : [[0, 1], [1, 2]];
  return { items: [...routes.map(([a, b, text], i) => ({ ...link(things[a], things[b], order + i, text), group })), ...things],
    selected: things[0].id };
}

export function insertWhiteboardFormat(kind, variant, position, order, target = '') {
  if (kind === 'diagram') return diagram(variant, position, order);
  if (kind === 'flow') {
    const operation = ['outline', 'table', 'slides'][variant] || 'outline';
    const outputKind = operation === 'table' ? 'table' : operation === 'slides' ? 'slides' : 'doc';
    const source = createFormat('doc');
    source.data.body = {
      outline: 'Discuss the goal\nList the key decisions\nCapture next steps',
      table: 'Define scope\tAgree on priorities\tIn progress\nReview plan\tShare with the team\tTo do',
      slides: 'Overview: Introduce the goal\nDecisions: Share what the team agreed\nNext steps: Assign follow-up work'
    }[operation];
    const targetFormat = createFormat(outputKind);
    targetFormat.data.rows = [];
    const from = card('doc', position.x, position.y, order + 2, 'Source notes', source.data);
    const step = card('flow', position.x + from.width + 80, position.y + 45, order + 3,
      ['Build outline', 'Build table', 'Build slides'][variant] || 'Build outline',
      normalizeFormat({ kind: 'flow', operation }));
    const to = card(outputKind, step.x + step.width + 80, position.y, order + 4, 'Output · ' + formats[outputKind].label, targetFormat.data);
    return { items: [link(from, step, order), link(step, to, order + 1), from, step, to], selected: step.id };
  }
  const { title, data } = createFormat(kind, variant);
  if (kind === 'talktrack') data.target = target;
  const item = card(kind, position.x, position.y, order, title, data);
  return { items: [item], selected: item.id };
}

export function connectedFlow(objects, selectedId) {
  const cards = new Map(objects.filter(item => item.format || ['sticky', 'text'].includes(item.type)).map(item => [item.id, item]));
  const selected = cards.get(selectedId);
  if (!selected) throw new Error('Select a format or an instruction on the canvas.');
  const outgoing = new Map(), incoming = new Map();
  for (const arrow of objects.filter(item => item.type === 'arrow' && cards.has(item.start) && cards.has(item.end))) {
    if (!cards.get(arrow.start).format && !cards.get(arrow.end).format) continue;
    const next = outgoing.get(arrow.start) || new Set();
    const prior = incoming.get(arrow.end) || new Set();
    next.add(arrow.end);
    prior.add(arrow.start);
    outgoing.set(arrow.start, next);
    incoming.set(arrow.end, prior);
  }
  const component = new Set([selectedId]);
  const queue = [selectedId];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const adjacent of [...(outgoing.get(id) || []), ...(incoming.get(id) || [])]) {
      if (!component.has(adjacent)) { component.add(adjacent); queue.push(adjacent); }
    }
  }
  const steps = queue.filter(id => cards.get(id).format?.kind === 'flow');
  if (!steps.length) throw new Error('Connect an instruction block to the format with an arrow.');
  if (queue.length > 50) throw new Error('Run this flow in sections of 50 blocks or fewer.');
  const temporary = new Set(), done = new Set(), order = [];
  function visit(id) {
    if (done.has(id)) return;
    if (temporary.has(id)) throw new Error('Remove circular connections before running this flow.');
    temporary.add(id);
    for (const parent of incoming.get(id) || []) visit(parent);
    temporary.delete(id);
    done.add(id);
    order.push(id);
  }
  for (const id of queue) visit(id);
  return { cards, incoming, order, steps };
}

function logicalLines(text) {
  return text.split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*#•]+|\d+[.)])\s+/, '').trim()).filter(Boolean);
}

function replaceOutput(item, text) {
  const existing = item.format;
  if (['doc', 'talktrack'].includes(existing.kind)) return normalizeFormat({ ...existing, body: text });
  const lines = logicalLines(text).slice(0, FORMAT_ROWS);
  const columns = existing.columns.length ? existing.columns : ['Content'];
  const rows = lines.map((line, index) => {
    const values = line.includes('\t') ? line.split('\t') : [line];
    if (existing.kind === 'kanban' && !values[1]) values[1] = 'To do';
    const row = emptyRow(columns, values);
    if (existing.rows[index]) row.id = existing.rows[index].id;
    return row;
  });
  return normalizeFormat({ ...existing, columns, rows });
}

export function runWhiteboardFlow(objects, selectedId) {
  const { cards, incoming, order } = connectedFlow(objects, selectedId);
  const values = new Map(), updated = new Map();
  for (const id of order) {
    const item = cards.get(id);
    const parents = [...(incoming.get(id) || [])];
    const sources = parents.map(key => values.get(key)).filter(entry => entry?.text);
    const content = sources.map(entry => entry.text).join('\n').slice(0, 12000);
    const passed = sources.some(entry => entry.processed);
    if (item.format?.kind !== 'flow') {
      if (item.format && passed && !item.locked && content) {
        const format = replaceOutput(item, content);
        updated.set(id, format);
        values.set(id, { text: content, processed: true });
      } else {
        values.set(id, { text: formatToText(item), processed: false });
      }
      continue;
    }
    if (!content) throw new Error('Add content to an input connected to “' + item.text + '”.');
    const lines = logicalLines(content).slice(0, FORMAT_ROWS);
    let text;
    switch (item.format.operation) {
    case 'table': text = lines.map(line => line.includes('\t') ? line : line.replace(/\s+(?:—|–|:)\s+/, '\t')).join('\n'); break;
    case 'slides': text = lines.map(line => {
      if (line.includes('\t')) return line;
      const [heading, ...detail] = line.split(/:\s+/);
      return [heading, detail.join(': ')].join('\t');
    }).join('\n'); break;
    default: text = lines.map(line => '• ' + line).join('\n');
    }
    values.set(id, { text, processed: true });
  }
  if (!updated.size) throw new Error('Connect the instruction to an unlocked output format.');
  return updated;
}
