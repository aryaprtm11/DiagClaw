import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBoardChanges, boardChanges } from './src/board-changes.mjs';
import { blankWhiteboard, importDocuments } from './src/core.mjs';
import { createFormat, normalizeFormat, timelineRows } from './src/format-data.mjs';
import { insertWhiteboardFormat, runWhiteboardFlow } from './src/whiteboard-formats.mjs';
import { exportWhiteboard } from './src/whiteboard-art.mjs';

test('a format survives checked board changes, import, and escaped SVG output', () => {
  const initial = blankWhiteboard();
  const { items } = insertWhiteboardFormat('table', 0, { x: 12, y: 9 }, 0);
  initial.objects.push(...items);
  const next = structuredClone(initial);
  next.objects[0].format.rows[0].cells[0] = '<Release>';
  const revised = applyBoardChanges(initial, boardChanges(initial, next));
  const [copy] = importDocuments(revised);
  assert.deepEqual(copy.objects, revised.objects);
  assert.match(exportWhiteboard(copy.objects), /&lt;Release&gt;/);
});

test('a local flow sets table, slide, and outline content across connected formats', () => {
  for (const [variant, kind, expected] of [
    [0, 'doc', '• Discuss the goal'],
    [1, 'table', ['Define scope', 'Agree on priorities', 'In progress']],
    [2, 'slides', ['Overview', 'Introduce the goal']]
  ]) {
    const { items, selected } = insertWhiteboardFormat('flow', variant, { x: 0, y: 0 }, 0);
    const updates = runWhiteboardFlow(items, selected);
    const [output] = updates.values();
    assert.equal(output.kind, kind);
    if (kind === 'doc') assert.ok(output.body.startsWith(expected));
    else assert.deepEqual(output.rows[0].cells, expected);
    for (const item of items) if (updates.has(item.id)) item.format = updates.get(item.id);
    assert.deepEqual([...runWhiteboardFlow(items, selected).values()], [output]);
  }
});

test('flows reject loops and do not overwrite locked formats', () => {
  const { items, selected } = insertWhiteboardFormat('flow', 0, { x: 0, y: 0 }, 0);
  const output = items.at(-1);
  output.locked = true;
  assert.throws(() => runWhiteboardFlow(items, selected), /unlocked output/);
  output.locked = false;
  items.push({ ...items[0], id: 'cycle', start: output.id, end: selected });
  assert.throws(() => runWhiteboardFlow(items, selected), /circular connections/);
});

test('timeline rejects reversed dates and recording accepts only supported audio data', () => {
  const { data } = createFormat('timeline');
  const [task] = data.rows;
  task.cells[1] = '2027-02-19';
  task.cells[2] = '2027-02-09';
  assert.ok(!timelineRows(data).some(row => row.id === task.id));
  assert.equal(normalizeFormat({ kind: 'talktrack', audio: 'data:text/html;base64,ZXZpbA==' }).audio, undefined);
  assert.equal(normalizeFormat({ kind: 'talktrack', audio: 'data:audio/webm;codecs=opus;base64,AA==' }).audio,
    'data:audio/webm;codecs=opus;base64,AA==');
});
