import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { applyBoardChanges, boardChanges } from './src/board-changes.mjs';
import { blankWhiteboard, importDocuments } from './src/core.mjs';
import { fetchShapePack, shapeIndex, shapePacks } from './src/shape-library.mjs';
import { normalizeSymbol } from './src/shape-symbol.mjs';
import { exportWhiteboard } from './src/whiteboard-art.mjs';
import { linePoints, makeObject, normalizeObjects } from './src/whiteboard-model.mjs';

const requests = [];
globalThis.fetch = async pathname => {
  requests.push(pathname.split('/').at(-1));
  const file = await readFile(new URL('.' + pathname, new URL('./public/', import.meta.url)), 'utf8');
  return { ok: true, json: () => JSON.parse(file) };
};

test('every indexed shape can be placed and pack geometry is loaded on demand', async () => {
  const index = await shapeIndex();
  assert.deepEqual(requests, ['index.json']);
  assert.equal(shapePacks.length, 22);
  const packs = await Promise.all(shapePacks.map(pack => fetchShapePack(pack.id)));
  for (const [i, items] of packs.entries()) {
    const { id } = shapePacks[i];
    assert(items.length > 0, id);
    assert.deepEqual(items.map(item => item.name), index[id], id);
    items.forEach((item, n) => {
      assert.equal(item.id, id + '-' + n);
      if (item.symbol) assert(makeObject('stencil', { x: 0, y: 0 }, { symbol: item.symbol }), item.name);
      else assert(item.line || item.native, item.name);
    });
  }
  const total = packs.reduce((count, pack) => count + pack.length, 0);
  assert(total > 4000);
  assert(packs[shapePacks.findIndex(pack => pack.id === 'aws')].some(item => /\bEC2\b/i.test(item.name)));
});

test('stencils and attached connectors survive shared edits, JSON import, and SVG export', async () => {
  const [entry] = (await fetchShapePack('basic')).filter(item => item.name === 'Five-Point Star');
  const stencil = makeObject('stencil', { x: 10, y: 15 }, { symbol: entry.symbol, text: 'Review <today>' });
  const target = makeObject('rectangle', { x: 260, y: 190 }, { width: 100, height: 60 });
  const arrow = makeObject('arrow', { x: 30, y: 35 }, {
    connector: 'elbow', points: [[0, 0], [230, 155]], start: stencil.id, end: target.id
  });
  const empty = blankWhiteboard();
  const changed = applyBoardChanges(empty, boardChanges(empty, { ...empty, objects: [stencil, target, arrow] }));
  const [imported] = importDocuments(JSON.parse(JSON.stringify(changed)));
  assert.deepEqual(imported.objects, [stencil, target, arrow]);
  const objects = new Map(imported.objects.map(item => [item.id, item]));
  const route = linePoints(arrow, objects);
  assert.equal(route.length, 4);
  assert.equal(route[0][1], route[1][1]);
  assert.equal(route[1][0], route[2][0]);
  assert.equal(route[2][1], route[3][1]);
  target.x += 80;
  assert.notDeepEqual(linePoints(arrow, new Map([[stencil.id, stencil], [target.id, target]])), route);
  assert.match(exportWhiteboard(imported.objects), /Review[\s\S]*&lt;today&gt;/);
  assert(exportWhiteboard(imported.objects).includes(stencil.symbol.paths[0].d));
});

test('a stencil import rejects SVG attributes and markup embedded in its data', () => {
  const symbol = { name: 'Unsafe', width: 100, height: 100, paths: [
    { d: 'M0 0Z" onload="alert(1)', fill: 'none', stroke: 'ink' }
  ] };
  assert.equal(normalizeSymbol(symbol), null);
  assert.deepEqual(normalizeObjects([{ id: 'bad', type: 'stencil', symbol }]), []);
});
