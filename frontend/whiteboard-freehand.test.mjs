import assert from 'node:assert/strict';
import test from 'node:test';
import { blankWhiteboard } from './src/core.mjs';
import { applyBoardChanges, boardChanges } from './src/board-changes.mjs';
import { guessInkShape, insideLasso, pressureOutline, smoothInkPath, splitInk } from './src/whiteboard-freehand.mjs';
import { makeObject } from './src/whiteboard-model.mjs';

test('partial erasing clips a sparse stroke even when both gestures are fast', () => {
  const stroke = [[0, 0, .2], [100, 0, .8]];
  const cut = splitInk(stroke, [50, -40], [50, 40], 6, 4);
  assert.equal(cut.length, 2);
  assert.equal(cut[0][0], stroke[0]);
  assert.equal(cut[1].at(-1), stroke[1]);
  assert(cut[0].at(-1)[0] < 44 && cut[1][0][0] > 56);
  assert(cut[0].at(-1)[2] > .2 && cut[1][0][2] < .8);
  assert.equal(splitInk(stroke, [0, 40], [100, 40], 6, 4), null);
  assert.deepEqual(splitInk([[1, 1]], [0, 0], [3, 0], 6, 4), []);
});

test('smart shapes distinguish a closed sketch, a line and an open curve', () => {
  const circle = Array.from({ length: 41 }, (_, i) =>
    [40 * Math.cos(i / 40 * 2 * Math.PI), 30 * Math.sin(i / 40 * 2 * Math.PI)]);
  assert.equal(guessInkShape(circle, 1).type, 'ellipse');
  const diagonal = [[0, 0], [20, 22], [41, 40], [62, 62]];
  assert.equal(guessInkShape(diagonal, 1).type, 'line');
  assert.equal(guessInkShape([[0, 0], [90, 5]], 1).type, 'line');
  assert.equal(guessInkShape([[0, 0], [45, 0], [45, 33], [0, 33], [0, 0]], 1).type, 'rectangle');
  assert.equal(guessInkShape(circle.slice(0, 15), 1), null);
});

test('lasso handles concave boundaries and points on an edge', () => {
  const loop = [[0, 0], [60, 0], [60, 20], [25, 20], [25, 65], [0, 65]];
  assert.equal(insideLasso([14, 45], loop), true);
  assert.equal(insideLasso([25, 36], loop), true);
  assert.equal(insideLasso([45, 33], loop), false);
});

test('stylus pressure survives the shared edit model and has a filled outline', () => {
  const board = blankWhiteboard();
  const item = makeObject('pen', { x: 2, y: 4 }, { strokeWidth: 5, points: [[0, 0, .2], [16, 4, .72], [33, 5, .45]] });
  const updated = { ...board, objects: [item] };
  const synced = applyBoardChanges(board, boardChanges(board, updated)).objects[0];
  assert.deepEqual(synced.points, item.points);
  assert.match(smoothInkPath(synced.points), /Q/);
  assert.match(pressureOutline(synced.points, synced.strokeWidth), /^M.*Z$/);
  assert.equal(pressureOutline([[0, 0], [5, 6]], 5), '');
});
