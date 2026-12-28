import { blankWhiteboard } from './core.mjs';
import { makeObject } from './whiteboard-model.mjs';

export const whiteboardTemplates = [
  { id: 'whiteboard', name: 'Blank whiteboard', description: 'Draw, brainstorm or map an idea', make: () => blankWhiteboard() },
  { id: 'retrospective', name: 'Retrospective', description: 'Review, learn and plan next steps', make: makeRetrospective },
  { id: 'kanban', name: 'Kanban', description: 'Organize work by status', make: makeKanban },
  { id: 'mind-map', name: 'Mind map', description: 'Explore ideas around a central topic', make: makeMindMap }
];

function columns(name, labels, prompts) {
  const board = blankWhiteboard(name);
  const colors = ['#f9e7a5', '#cce7e5', '#f4d3dc'];
  labels.forEach((label, i) => {
    const x = i * 260;
    board.objects.push(makeObject('frame', { x, y: 0 }, { width: 232, height: 345, order: i }));
    board.objects.at(-1).text = label;
    board.objects.push(makeObject('sticky', { x: x + 20, y: 27 }, {
      width: 175, height: 120, text: prompts[i], fill: colors[i], order: i + 3
    }));
  });
  return board;
}

function makeRetrospective() {
  return columns('Retrospective', ['Went well', 'Needs attention', 'Next actions'],
    ['What should we keep doing?', 'Where did we get stuck?', 'What can we try next?']);
}

function makeKanban() {
  return columns('Kanban board', ['To do', 'In progress', 'Done'],
    ['Add a task', 'Move active work here', 'Move completed work here']);
}

function makeMindMap() {
  const board = blankWhiteboard('Mind map');
  const center = makeObject('ellipse', { x: 190, y: 125 }, { width: 170, height: 100, fill: '#f9e7a5', text: 'Central idea', bold: true, order: 9 });
  board.objects.push(center);
  for (const [i, point] of [{ x: 460, y: 25 }, { x: 480, y: 245 }, { x: -60, y: 155 }].entries()) {
    const branch = makeObject('rectangle', point, { width: 145, height: 65, fill: '#e3eee8', text: 'Branch ' + (i + 1), order: 8 });
    const arrow = makeObject('arrow', { x: 0, y: 0 }, { points: [[0, 0], [30, 30]], start: center.id, end: branch.id, order: i });
    board.objects.push(arrow, branch);
  }
  return board;
}
