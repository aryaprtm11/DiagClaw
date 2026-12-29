import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { blank, createNode, importDocuments, normalize, project, sample, unproject } from './src/core.mjs';
import { artwork, bounds, resizeItem, svgFile } from './src/graphics.mjs';
import { applyBoardChanges, boardChanges, boardUndo } from './src/board-changes.mjs';
import { arrowPath, connectorHandles, connectorRoute, moveConnector } from './src/connectors.mjs';

test('shared edits merge different fields and undo respects changes from another editor', () => {
  const starting = normalize(sample());
  const mine = structuredClone(starting);
  mine.nodes[0].label = 'My label';
  mine.nodes[0].x += 1;
  const theirs = structuredClone(starting);
  theirs.nodes[0].description = 'Peer description';
  const merged = applyBoardChanges(mine, boardChanges(starting, theirs));
  assert.equal(merged.nodes[0].description, 'Peer description');
  const undo = boardUndo(merged, boardChanges(mine, starting, true));
  merged.nodes[0].label = 'Peer label';
  const undone = applyBoardChanges(merged, undo);
  assert.equal(undone.nodes[0].label, 'Peer label');
  assert.equal(undone.nodes[0].description, 'Peer description');
  assert.equal(undone.nodes[0].x, starting.nodes[0].x);
});

test('JSON imports get new IDs and preserve both the source document and custom images', () => {
  const source = blank('Original');
  const image = 'data:image/png;base64,YQ==';
  const uploaded = { id: 'uploaded-icon', label: 'Uploaded', image };
  source.icons.push(uploaded);
  source.nodes.push({ ...createNode(uploaded.id, 2, 4), description: 'Metadata', iconPlane: true });
  const previous = structuredClone(source);
  const [imported] = importDocuments(source);
  assert.notEqual(imported.id, source.id);
  assert.deepEqual(source, previous);
  assert.equal(imported.icons[0].image, image);
  assert.equal(imported.nodes[0].type, uploaded.id);
  assert.equal(imported.nodes[0].description, 'Metadata');
  assert.equal(imported.nodes[0].iconPlane, true);
  assert.equal(normalize(imported).icons[0].image, image);
  assert.throws(() => importDocuments({ title: 'Invalid document' }), /Choose a DiagClaw, FossFLOW, or Excalidraw/);
});

test('FossFLOW views retain nodes, anchors, groups, and notes', () => {
  const layout = {
    items: [{ id: 'compute', tile: { x: 0, y: 0 } }, { id: 'storage', tile: { x: 2, y: 3 } }],
    connectors: [{ anchors: [
      { ref: { item: 'compute' } }, { ref: { tile: { x: 0, y: 3 } } }, { ref: { item: 'storage' } }
    ], style: 'DASHED', showArrow: false }],
    rectangles: [{ from: { x: -1, y: -1 }, to: { x: 3, y: 4 } }],
    textBoxes: [{ tile: { x: 1, y: -1 }, content: 'Internal network' }]
  };
  const input = {
    title: 'Architecture',
    items: [{ id: 'compute', name: 'API', icon: 'aws-ec2' }, { id: 'storage', name: 'Database', icon: 'aws-rds' }],
    views: [{ ...layout, name: 'Primary' }, { ...layout, name: 'Secondary' }]
  };
  const output = importDocuments(input);
  assert.deepEqual(output.map(({ name }) => name), ['Primary', 'Secondary']);
  assert.notEqual(output[0].id, output[1].id);
  for (const model of output) {
    const [api, database] = model.nodes;
    assert.equal(api.type, 'server');
    assert.equal(database.type, 'database');
    assert.deepEqual(model.edges.map(({ from, to }) => [from, to]), [[api.id, database.id]]);
    assert.deepEqual(model.edges[0].waypoints, [{ x: 0, y: 3 }]);
    assert.equal(model.edges[0].style, 'DASHED');
    assert.equal(model.edges[0].arrow, false);
    assert.equal(model.groups[0].width, 4);
    assert.equal(model.notes[0].label, 'Internal network');
  }
  const compact = importDocuments({ t: 'Compact', i: [['API', 'server'], ['Queue', 'queue']], v: [[[[0, 1, 0], [1, 4, 2]], [[0, 1]]]], _: { f: 'compact' } });
  assert.equal(compact[0].edges.length, 1);
});

test('isometric projection round-trips and SVG escapes user labels', () => {
  const point = project(-2.5, 4);
  assert.deepEqual(unproject(point.x, point.y), { x: -2.5, y: 4 });
  const diagram = sample();
  diagram.name = '<Example> & peers';
  diagram.nodes[0].label = '<script>';
  const svg = svgFile(diagram);
  assert.match(svg, /&lt;Example&gt; &amp; peers/);
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
});

test('legacy components default to full size and resizing survives JSON and shared edits', () => {
  const legacy = blank();
  legacy.nodes.push(createNode('server', 0, 0));
  delete legacy.nodes[0].scale;
  const original = normalize(legacy);
  assert.equal(original.nodes[0].scale, 1);

  const enlarged = structuredClone(original);
  Object.assign(enlarged.nodes[0], resizeItem('nodes', enlarged.nodes[0], 'component', { x: 41, y: -82 }));
  assert.equal(enlarged.nodes[0].scale, 2);
  assert.equal(resizeItem('nodes', enlarged.nodes[0], 'component', { x: -410, y: 820 }).scale, .25);
  assert.deepEqual(applyBoardChanges(original, boardChanges(original, enlarged)).nodes, enlarged.nodes);
  assert.equal(importDocuments(JSON.parse(JSON.stringify(enlarged)))[0].nodes[0].scale, 2);
  assert.equal(bounds(enlarged).y, -160);
  assert.equal(bounds(enlarged).width, bounds(original).width);
  assert.match(svgFile(enlarged), /class="component-illustration" transform="translate\(0 -4\) scale\(2\)"/);
});

test('resizing component images keeps labels, platforms and connector geometry in place', () => {
  const original = sample();
  original.icons.push({ id: 'custom', image: 'data:image/png;base64,YQ==' });
  original.nodes[1].type = 'custom';
  original.nodes[2].type = 'custom';
  original.nodes[2].iconPlane = true;
  const resized = structuredClone(original);
  resized.nodes[0].scale = 3;
  resized.nodes[1].scale = 2;
  resized.nodes[2].scale = .5;
  const rendered = artwork(resized);
  const fixedArtwork = (markup) => markup.replace(/<g class="component-illustration"[^>]*>.*?<\/g>/g, '');
  assert.equal(fixedArtwork(rendered), fixedArtwork(artwork(original)));
  assert.match(rendered, /translate\(0 8\) scale\(2\)"><image[^>]*x="-26" y="-62"/);
  assert.match(rendered, /translate\(0 9.5\) scale\(0.5\)"><image[^>]*matrix\(\.78 \.42 -\.78 \.42 0 -2\)/);
});

test('resizing a group keeps the opposite corner anchored on the isometric grid', () => {
  const group = { x: -2, y: 1, width: 5, height: 4 };
  assert.deepEqual(resizeItem('groups', group, 'se', project(2, 1)), { x: -2, y: 1, width: 7, height: 5 });
  assert.deepEqual(resizeItem('groups', group, 'nw', project(2, -1)), { x: 0, y: 0, width: 3, height: 5 });
  assert.deepEqual(resizeItem('groups', group, 'nw', project(20, 20)), { x: 2, y: 4, width: 1, height: 1 });
  assert.deepEqual(resizeItem('groups', { x: -249, y: 249, width: 4, height: 4 }, 'nw', project(-10, 10)),
    { x: -250, y: 250, width: 5, height: 3 });
});

test('the portable SVG embeds the board font and each component illustration once', () => {
  const diagram = blank('Servers');
  diagram.nodes.push(createNode('server', 0, 0), createNode('server', 2, 1));
  const svg = svgFile(diagram, new Map([['server', 'data:image/png;base64,YQ==']]), 'data:font/ttf;base64,YQ==');
  assert.match(svg, /@font-face \{ font-family: 'Forum'; src: url\('data:font\/ttf;base64,YQ=='\)/);
  assert.equal(svg.match(/data:image\/png/g)?.length, 1);
  assert.equal(svg.match(/<use href="#illustration-server"/g)?.length, 2);
  assert.doesNotMatch(svg, /\/assets\/components/);
});

test('isometric sticky notes grow with multiline text and export with self-contained paper shading', () => {
  const diagram = blank('Notes');
  const note = { id: 'note', x: 0, y: 0, label: 'Review <API>', color: '#ffea80' };
  diagram.notes.push(note);
  const start = bounds(diagram);
  note.label += '\nDatabase\nQueue\nStorage\nCache\nGateway';
  assert.ok(bounds(diagram).height > start.height);
  const svg = svgFile(diagram);
  assert.match(svg, /Review &lt;API&gt;<\/text>/);
  assert.match(svg, />Gateway<\/text>/);
  assert.match(svg, /fill="#ffea80"/);
  assert.match(svg, /url\(#.+-curl\)/);
  for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(svg.includes(`id="${id}"`));
  assert.equal(svgFile(diagram), svg);
});

test('board typography survives collaboration, undo, JSON and SVG export', () => {
  const original = blank();
  original.nodes.push(createNode('server', 0, 0));
  assert.equal(normalize({ ...original, font: undefined }).font, 'Forum');
  assert.equal(normalize({ ...original, font: 'unrecognized' }).font, 'Forum');
  const edited = structuredClone(original);
  edited.font = 'Poppins';
  edited.nodes[0].subtitle = 'Server <A>\n\n192.168.1.2\n' + 'abcdefghij'.repeat(8);
  const shared = applyBoardChanges(original, boardChanges(original, edited));
  const [imported] = importDocuments(JSON.parse(JSON.stringify(shared)));
  assert.equal(imported.font, 'Poppins');
  assert.equal(imported.nodes[0].subtitle, edited.nodes[0].subtitle);
  const svg = svgFile(imported, new Map(), 'data:font/ttf;base64,YQ==');
  assert.match(svg, /font-family: 'Poppins'/);
  assert.match(svg, /y="59"[^>]*>Server &lt;A&gt;<\/text>/);
  assert.match(svg, /y="87"[^>]*>192\.168\.1\.2<\/text>/);
  assert.doesNotMatch(svg, /…/);
  assert.ok(bounds(imported).height > bounds(original).height + 56);
  const restored = applyBoardChanges(shared, boardUndo(shared, boardChanges(edited, original, true)));
  assert.equal(restored.font, 'Forum');
  assert.equal(restored.nodes[0].subtitle, 'Compute');
});

test('group text follows the projected edge and fits outside component captions', () => {
  const diagram = blank();
  diagram.groups.push({ id: 'g', label: 'DCI - Cibitung', x: 0, y: 0, width: 2, height: 2, color: '#426196' });
  const before = bounds(diagram);
  const markup = artwork(diagram);
  assert.match(markup, /class="group-label" transform="translate\(6 104\) rotate\(-27\.75/);
  assert.match(markup, /fill-opacity="\.7"/);
  assert.doesNotMatch(markup, /<rect/);
  diagram.nodes.push({ ...createNode('server', 2, 2), subtitle: 'One\nTwo\nThree' });
  const after = bounds(diagram);
  assert.ok(after.y + after.height > before.y + before.height + 90);
  assert.doesNotMatch(artwork(diagram, { labels: false }), /group-label/);
});

test('selection raises a covered component without reordering the saved diagram', () => {
  const board = blank();
  const back = createNode('gateway', 0, 0);
  const front = createNode('external', 1, 0);
  board.nodes.push(back, front);
  const saved = svgFile(board);
  const selected = { kind: 'nodes', id: back.id };
  const raised = artwork(board, { interactive: true, selected });
  assert.ok(raised.indexOf(front.id) < raised.indexOf(back.id));
  const normal = artwork(board, { interactive: true });
  assert.ok(normal.indexOf(front.id) > normal.indexOf(back.id));
  assert.equal(svgFile(board), saved);
  assert.equal(board.nodes[0], back);
});

test('connector ends can be freed, bent and reattached without mutating the original', () => {
  const board = normalize(sample());
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  const edge = board.edges[0];
  const route = connectorRoute(edge, nodes);
  const handles = connectorHandles(route, 2);
  assert.match(handles, /data-connector="from"/);
  assert.match(handles, /data-connector="to"/);
  assert.match(handles, /data-connector="add-0"/);
  const free = moveConnector(edge, route, 'to', { x: 190, y: 17 });
  assert.deepEqual(free.to, { x: 3, y: -2 });
  assert.equal(edge.to, board.nodes[1].id);
  const bent = moveConnector(free, connectorRoute(free, nodes), 'add-0', { x: 38, y: 17 });
  assert.deepEqual(bent.waypoints, [{ x: 1, y: 0 }]);
  const moved = moveConnector(bent, connectorRoute(bent, nodes), 'bend-0', { x: 0, y: 77 });
  assert.deepEqual(moved.waypoints, [{ x: 2, y: 2 }]);
  const linked = moveConnector(moved, connectorRoute(moved, nodes), 'from', { x: 0, y: 0 }, board.nodes[3].id);
  assert.equal(linked.from, board.nodes[3].id);
  assert.deepEqual(linked.waypoints, moved.waypoints);
  assert.equal(connectorRoute({ ...linked, to: linked.from }, nodes), null);
});

test('free connectors and arrow sizes survive sync, undo and export', () => {
  const board = normalize(sample());
  assert.equal(board.edges[0].arrowSize, 100);
  const next = structuredClone(board);
  Object.assign(next.edges[0], { from: { x: 45, y: 0 }, to: { x: 50, y: 0 }, arrowSize: 250 });
  const shared = applyBoardChanges(board, boardChanges(board, next));
  const [restored] = importDocuments(JSON.parse(JSON.stringify(shared)));
  assert.deepEqual(restored.edges[0], next.edges[0]);
  const undone = applyBoardChanges(shared, boardUndo(shared, boardChanges(shared, board, true)));
  assert.deepEqual(undone.edges, board.edges);
  restored.nodes = [];
  const only = normalize(restored);
  assert.equal(only.edges.length, 1);
  assert.ok(bounds(only).x + bounds(only).width > 1900);
  const svg = svgFile(only);
  assert.ok(svg.includes(arrowPath(250)));
  assert.doesNotMatch(svg, /connector-handle|NaN/);
  only.edges[0].arrow = false;
  assert.doesNotMatch(svgFile(only), /connector-arrow/);
  assert.equal(arrowPath(0), arrowPath(50));
  assert.equal(arrowPath(999), arrowPath(300));
});

test('formatted text is limited to supported marks and round-trips through shared edits and exports', () => {
  const board = blank();
  board.nodes.push(createNode('gateway', 0, 0));
  const next = structuredClone(board);
  next.nodes[0].subtitle = [
    { level: 1, runs: [{ text: 'Gateway' }] },
    { level: 2, runs: [{ text: 'Private ', italic: true }, { text: '<IP>', bold: true, underline: true }] }
  ];
  next.description = next.nodes[0].description = next.nodes[0].subtitle;
  const shared = applyBoardChanges(board, boardChanges(board, next));
  const [imported] = importDocuments(JSON.parse(JSON.stringify(shared)));
  assert.deepEqual(imported.nodes[0], next.nodes[0]);
  assert.deepEqual(imported.description, next.description);
  const svg = svgFile(imported);
  assert.match(svg, /font-size="17" font-weight="700"[^>]*>Gateway/);
  assert.match(svg, /font-size="14" font-weight="700"[^>]*><tspan font-style="italic">Private <\/tspan>/);
  assert.match(svg, /<tspan font-weight="700" text-decoration="underline">&lt;IP&gt;<\/tspan>/);
  assert.doesNotMatch(svg, /<IP>/);
  const undone = applyBoardChanges(shared, boardUndo(shared, boardChanges(shared, board, true)));
  assert.equal(undone.nodes[0].subtitle, board.nodes[0].subtitle);
  next.nodes[0].subtitle = [{ level: 12, runs: [{ text: 'x'.repeat(600), bold: 'bad', extra: true }] }];
  assert.equal(normalize(next).nodes[0].subtitle, 'x'.repeat(500));
});
