import assert from 'node:assert/strict';
import test from 'node:test';
import { blankWhiteboard, importDocuments, normalize } from './src/core.mjs';
import { applyBoardChanges, boardChanges, boardUndo } from './src/board-changes.mjs';
import { boardBounds, linePoints, makeObject } from './src/whiteboard-model.mjs';
import { exportWhiteboard, noteLayout, whiteboardArt } from './src/whiteboard-art.mjs';

test('sticky notes keep paper color, centered lines and local paint references in previews and exports', () => {
  const note = makeObject('sticky', { x: 0, y: 0 }, { text: 'One\nTwo', fill: '#ffbdd1' });
  assert.equal(note.width, note.height);
  assert.deepEqual(noteLayout(note).rows, ['One', 'Two']);
  assert.ok(noteLayout(note, 'More\n'.repeat(10)).height > note.height);
  const preview = whiteboardArt([note], { interactive: true });
  const svg = exportWhiteboard([note]);
  assert.match(preview, /data-object=/);
  assert.doesNotMatch(svg, /data-object=/);
  assert.match(svg, /fill="#ffbdd1"/);
  assert.match(svg, /text-anchor="middle"/);
  const paints = [...svg.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1]);
  assert.ok(paints.length > 0);
  for (const paint of paints) {
    assert.ok(svg.includes('id="' + paint + '"'));
    assert.ok(!preview.includes('id="' + paint + '"'));
  }
  const box = makeObject('rectangle', { x: 0, y: 0 });
  assert.doesNotMatch(exportWhiteboard([box]), /linearGradient/);
});

test('whiteboard objects merge concurrent edits and survive JSON import', () => {
  const previous = blankWhiteboard();
  const note = makeObject('sticky', { x: 0, y: 0 }, { text: '<Draft>', width: 140 });
  previous.objects = [note];
  const next = structuredClone(previous);
  next.objects[0].x = 42;
  const remote = structuredClone(previous);
  remote.objects[0].text = 'Review <today>';
  const merged = applyBoardChanges(remote, boardChanges(previous, next));
  assert.equal(merged.objects[0].text, 'Review <today>');
  assert.equal(merged.objects[0].x, 42);
  const reverted = applyBoardChanges(merged, boardUndo(merged, boardChanges(next, previous, true)));
  assert.equal(reverted.objects[0].x, 0);
  assert.equal(reverted.objects[0].text, 'Review <today>');
  const [imported] = importDocuments(JSON.parse(JSON.stringify(merged)));
  assert.equal(imported.mode, 'whiteboard');
  assert.notEqual(imported.id, merged.id);
  assert.deepEqual(imported.objects, merged.objects);
  assert.match(exportWhiteboard(imported.objects), /Review[\s\S]*&lt;today&gt;/);
});

test('bound arrows follow moved objects and frame bounds include negative coordinates', () => {
  const a = makeObject('rectangle', { x: -140, y: -40 }, { width: 100, height: 100 });
  const b = makeObject('diamond', { x: 40, y: -40 }, { width: 100, height: 100 });
  const arrow = makeObject('arrow', { x: -100, y: 10 }, { points: [[0, 0], [180, 0]], start: a.id, end: b.id });
  const objects = [a, b, arrow];
  const byId = new Map(objects.map(item => [item.id, item]));
  assert.deepEqual(linePoints(arrow, byId), [[-40, 10], [40, 10]]);
  b.x += 40;
  assert.deepEqual(linePoints(arrow, byId).map(point => point.map(Math.round)), [[-40, 10], [80, 10]]);
  assert.equal(boardBounds(objects).x, -140);
  assert.doesNotThrow(() => exportWhiteboard([arrow], objects));
});

test('basic Excalidraw elements import into the native whiteboard', () => {
  const [imported] = importDocuments({ type: 'excalidraw', elements: [
    { id: 'source', type: 'rectangle', x: 0, y: 0, width: 100, height: 50, backgroundColor: 'transparent' },
    { id: 'caption', type: 'text', containerId: 'source', text: 'Start' },
    { id: 'target', type: 'ellipse', x: 180, y: 0, width: 120, height: 60 },
    { id: 'link', type: 'arrow', x: 100, y: 0, points: [[0,0], [80,0]], startBinding: { elementId: 'source' }, endBinding: { elementId: 'target' } },
    { id: 'old', type: 'rectangle', isDeleted: true }
  ] });
  assert.equal(imported.mode, 'whiteboard');
  const [source, target, link] = normalize(imported).objects;
  assert.equal(source.text, 'Start');
  assert.equal(source.fill, 'none');
  assert.equal(link.start, source.id);
  assert.equal(link.end, target.id);
  assert.equal(imported.objects.length, 3);
});
