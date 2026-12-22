import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, createNode, normalize } from './src/core.mjs';
import { sceneOf, movers, translate, smartSnap, copiesOf, descendants, devices, marquee } from './src/scene.mjs';
import { lineJumps, connectorRoute, atFraction } from './src/connectors.mjs';
import { applyBoardChanges, boardChanges } from './src/board-changes.mjs';
import { artwork, captionsFor, svgFile } from './src/graphics.mjs';

function fixture() {
  const board = blank();
  const [a,b] = board.nodes = [0,3,6].map(x=>createNode('server',x,0));
  board.groups.push({id:'rack',x:-1,y:-1,width:5,height:2});
  board.edges.push({id:'link',from:a.id,to:b.id,waypoints:[{x:1,y:2}]});
  board.notes.push({id:'note',parentId:a.id,label:'Child',x:0,y:0});
  return normalize(board);
}

test('services round-trip through shared edits, grow the caption and escape names in exports', () => {
  const old = fixture();
  delete old.nodes[0].services;
  const board = normalize(old);
  assert.deepEqual(board.nodes[0].services, []);
  assert.doesNotMatch(artwork(board), /service-names/);
  const next = structuredClone(board);
  next.nodes[0].services = [' Nginx ', '   ', null, 'API <internal>', 'a'.repeat(95)];
  const updated = applyBoardChanges(board, boardChanges(board, normalize(next)));
  const node = updated.nodes[0];
  assert.deepEqual(node.services, ['Nginx', 'API <internal>', 'a'.repeat(95)]);
  const caption = captionsFor(updated).nodes.get(node);
  assert.ok(caption.serviceRows.length > 3);
  assert.ok(caption.height > captionsFor(board).nodes.get(board.nodes[0]).height);
  assert.match(svgFile(updated), /Nginx[\s\S]*API &lt;internal&gt;/);
  assert.deepEqual(applyBoardChanges(updated, boardChanges(updated, board)).nodes[0].services, []);
});

test('marquee and group movement respect diagram, locks and manual bends',()=>{
  const board=fixture();
  const [a,b]=board.nodes;
  assert.deepEqual(marquee(sceneOf(board),{x:-1,y:-1},{x:130,y:61}),[a.id,b.id]);
  const ids=movers(sceneOf(board),new Set(['rack']));
  const next=structuredClone(board);
  translate(next,board,ids,2,3);
  assert.deepEqual(next.nodes.map(n=>n.x),[2,5,6]);
  assert.equal(next.notes[0].x,0);
  assert.deepEqual(next.edges[0].waypoints,[{x:3,y:5}]);
  b.locked=true;
  assert(!movers(sceneOf(board),new Set(['rack'])).has(b.id));
  assert.equal(smartSnap(sceneOf(board),new Set([a.id]),{x:9.1,y:.1},.2).point.x,9);
});

test('nested scenes are copied with remapped links and removed with their parent',()=>{
  const board=fixture();
  const [a,b]=board.nodes;
  const {copies}=copiesOf(board,new Set([a.id,b.id]));
  assert.equal(copies.notes[0].parentId,copies.nodes[0].id);
  assert.equal(copies.edges[0].to,copies.nodes[1].id);
  assert.equal(copies.edges[0].from,copies.nodes[0].id);
  assert.equal(sceneOf(board,a.id).notes[0].label,'Child');
  assert.deepEqual(descendants(board,[a.id]),new Set([a.id,'note','link']));
  a.parentId=b.id;
  b.parentId=a.id;
  assert.equal(sceneOf(normalize(board)).nodes.length,2);
});

test('connector routing avoids an intervening node and bridges a crossing',()=>{
  const board=fixture();
  const [a,b,c]=board.nodes;
  const nodes=new Map(board.nodes.map(n=>[n.id,n]));
  const route=connectorRoute({from:a.id,to:c.id},nodes);
  assert(route.bends.length>=2);
  assert(route.bends.every(p=>Math.abs(p.y-b.y)>=1));
  assert.deepEqual(atFraction([[0,0],[4,0],[4,2]],.5),[3,0]);
  const jump=lineJumps();
  jump([[0,0],[40,40]]);
  assert.match(jump([[0,40],[40,0]]),/A5 5/);
  assert.doesNotMatch(jump([[40,40],[40,80]]),/A5 5/);
});

test('shared changes carry port, arrow, traffic, labels and device details safely',()=>{
  const board=fixture();
  const next=structuredClone(board);
  Object.assign(next.edges[0],{both:true,traffic:true,fromPort:'top',toPort:'right',thickness:7,startLabel:'<one>',endLabel:'TCP'});
  Object.assign(next.nodes[0],{ip:'10.0.0.1',network:'LAN',hostname:'host',locked:true,instance:'host:9000'});
  assert.deepEqual(applyBoardChanges(board,boardChanges(board,next)),next);
  const svg=artwork(sceneOf(next));
  assert.equal(svg.match(/connector-arrow/g).length,2);
  assert.match(svg,/&lt;one&gt;/);
  assert.match(svg,/traffic/);
  next.nodes[1].ip='10.0.0.1/24';
  next.nodes[1].network='lan';
  const rows=devices(next,{'host:9000':'Online'});
  assert.equal(rows[0].status,'Online');
  assert.equal(rows[0].conflict,true);
  next.nodes[1].network='WAN';
  assert.equal(devices(next)[0].conflict,false);
});
