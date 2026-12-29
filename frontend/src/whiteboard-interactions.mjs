import { useRef, useState } from 'react';
import { bindable, boxTypes, linePoints, makeObject, MAX_OBJECTS, MAX_STROKE_POINTS, objectBounds, removeWhiteboardObjects,
  signed } from './whiteboard-model.mjs';
import { guessInkShape, insideLasso, isInk, penTools, splitInk } from './whiteboard-freehand.mjs';
import { shapeSize } from './shape-library.mjs';

const limitZoom = zoom => Math.max(.12, Math.min(3, zoom));
const snap = value => Math.round(value / 20) * 20;
const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
const contains = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export function selectedGroup(objects, id) {
  const target = objects.find(item => item.id === id);
  return new Set(target?.group ? objects.filter(item => item.group === target.group).map(item => item.id) : [id]);
}

function sampleInk(gesture, event, size, screen) {
  const events = event.nativeEvent?.getCoalescedEvents?.() || [];
  for (const sample of [...events, event]) {
    const pixel = screen(sample);
    const { x, y } = gesture.start;
    const zoom = gesture.camera.zoom;
    const point = [signed(gesture.camera.x + (pixel.x - size.width / 2) / zoom - x),
      signed(gesture.camera.y + (pixel.y - size.height / 2) / zoom - y)];
    const last = gesture.draft.points.at(-1);
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) <= .9 / zoom) continue;
    if (gesture.draft.type === 'pen' && sample.pointerType === 'pen') {
      point.push(sample.pressure || last?.[2] || .2);
    }
    if (gesture.draft.points.length >= MAX_STROKE_POINTS) {
      gesture.draft.points = gesture.draft.points.filter((_, i, points) => i % 2 === 0 || i === points.length - 1);
    }
    gesture.draft.points.push(point);
  }
}

function sweepInk(gesture, position, radius) {
  const from = gesture.lastErase;
  const area = rect(from, position);
  let changed = false;
  for (const { item, box } of gesture.candidates) {
    const padding = radius + item.strokeWidth;
    if (box.x + box.width < area.x - padding || area.x + area.width < box.x - padding ||
        box.y + box.height < area.y - padding || area.y + area.height < box.y - padding) continue;
    const a = [from.x - item.x, from.y - item.y], b = [position.x - item.x, position.y - item.y];
    let touched = false;
    const chunks = gesture.cuts.get(item.id) || [item.points];
    const next = chunks.flatMap(points => {
      const result = splitInk(points, a, b, radius, item.strokeWidth);
      if (result === null) return [points];
      touched = true;
      return result;
    });
    if (touched) {
      gesture.cuts.set(item.id, next);
      changed = true;
    }
  }
  gesture.lastErase = position;
  return changed;
}

function unchangedInk(item, original) {
  return item.type === original.type && item.x === original.x && item.y === original.y &&
    item.strokeWidth === original.strokeWidth && JSON.stringify(item.points) === JSON.stringify(original.points);
}

function movableObjects(objects, ids) {
  const frames = objects.filter(item => item.type === 'frame' && ids.has(item.id) && !item.locked);
  const byId = new Map(objects.map(item => [item.id, item]));
  return objects.filter(item => !item.locked && (ids.has(item.id) || frames.some(frame =>
    frame.id !== item.id && contains(frame, objectBounds(item, byId)))));
}

function alignment(anchor, moved, others, zoom) {
  const tolerance = 6 / zoom;
  const adjusted = { ...moved };
  for (const [axis, dimension] of [['x', 'width'], ['y', 'height']]) {
    let closest = tolerance;
    const center = anchor[axis] + adjusted[axis] + anchor[dimension] / 2;
    for (const candidate of others) {
      const offset = candidate[axis] + candidate[dimension] / 2 - center;
      if (Math.abs(offset) < closest) {
        closest = Math.abs(offset);
        adjusted[axis] = moved[axis] + offset;
      }
    }
  }
  return adjusted;
}

export function useWhiteboardInteractions(options) {
  const { canvas, camera, setCamera, size, objects, selection, setSelection, tool, setTool, space,
    canEdit, snapEnabled, style, shapeChoice, eraserSize, notify, commit, addObjects, nextOrder, startText, laser, live, stopFollow } = options;
  const drag = useRef(null);
  const lastClick = useRef(null);
  const [preview, setPreview] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [lasso, setLasso] = useState(null);
  const [eraserCursor, setEraserCursor] = useState(null);
  const [dragging, setDragging] = useState(false);

  function screen(event) {
    const bounds = canvas.current.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function point(event, view = camera) {
    const local = screen(event);
    return { x: view.x + (local.x - size.width / 2) / view.zoom, y: view.y + (local.y - size.height / 2) / view.zoom };
  }

  function fly(next, visible = false, cursor = { x: 0, y: 0 }, pointer) {
    live.current?.cursor({ ...cursor, visible, view: { ...next, parent: '' }, ...(pointer && { laser: pointer }) });
  }

  function zoomAt(value, local = { x: size.width / 2, y: size.height / 2 }) {
    stopFollow();
    const zoom = limitZoom(value);
    const scale = 1 / camera.zoom - 1 / zoom;
    const next = { x: signed(camera.x + (local.x - size.width / 2) * scale),
      y: signed(camera.y + (local.y - size.height / 2) * scale), zoom };
    setCamera(next);
    fly(next);
  }

  function adjust(position, event) {
    return snapEnabled && !event.altKey ? { x: snap(position.x), y: snap(position.y) } : position;
  }

  function hit(event) {
    for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
      const id = element.closest('[data-object]')?.dataset.object;
      const target = objects.find(item => item.id === id);
      if (target) return target;
    }
  }

  function start(event) {
    if (drag.current || ![0, 1, 2].includes(event.button) || event.target.closest('textarea,button')) return;
    event.preventDefault();
    canvas.current.focus({ preventScroll: true });
    stopFollow();
    const pan = tool === 'pan' || space || event.button !== 0;
    const elementId = event.target.closest('[data-object]')?.dataset.object;
    const item = objects.find(object => object.id === elementId);
    const origin = point(event);
    const g = { type: pan ? 'pan' : tool, pointer: event.pointerId, origin, screen: screen(event), camera, moved: false };
    if (pan) {
      setDragging(true);
    } else if (tool === 'laser') {
      g.stroke = crypto.randomUUID();
      laser.current?.sample(g.stroke, origin);
      fly(camera, false, origin, g.stroke);
    } else if (tool === 'select' || !canEdit) {
      const resizeId = event.target.closest('[data-resize-object]')?.dataset.resizeObject;
      const resize = canEdit && objects.find(object => object.id === resizeId && !object.locked);
      const endpoint = event.target.closest('[data-whiteboard-endpoint]');
      const connector = canEdit && objects.find(object => object.id === endpoint?.dataset.connector && !object.locked);
      if (connector) {
        Object.assign(g, { type: 'endpoint', item: connector, end: endpoint.dataset.whiteboardEndpoint });
      } else if (resize) {
        Object.assign(g, { type: 'resize', item: resize });
      } else if (item) {
        const ids = selectedGroup(objects, item.id);
        let next = selection;
        if (event.shiftKey) {
          next = new Set(selection);
          if (ids.size && [...ids].every(id => next.has(id))) ids.forEach(id => next.delete(id));
          else ids.forEach(id => next.add(id));
        } else if (!selection.has(item.id)) next = ids;
        setSelection(next);
        const targets = canEdit && !item.locked && next.has(item.id) ? movableObjects(objects, next) : [];
        Object.assign(g, { type: 'move', item, targets });
      } else {
        if (!event.shiftKey) setSelection(new Set());
        Object.assign(g, { type: 'marquee', prior: event.shiftKey ? selection : new Set() });
      }
    } else if (tool === 'eraser') {
      g.erased = new Set(item && !item.locked ? [item.id] : []);
      setPreview({ hidden: g.erased });
    } else if (tool === 'partial-eraser') {
      const candidates = objects.filter(object => isInk(object.type) && !object.locked)
        .map(object => ({ item: object, box: objectBounds(object) }));
      Object.assign(g, { lastErase: origin, candidates, cuts: new Map(), radius: eraserSize / (2 * camera.zoom) });
      setEraserCursor(origin);
      if (sweepInk(g, origin, g.radius)) setPreview({ fragments: new Map(g.cuts) });
    } else if (tool === 'lasso') {
      g.loop = [[origin.x, origin.y]];
      g.prior = event.shiftKey ? selection : new Set();
      setLasso(g.loop);
    } else {
      const type = tool === 'smart' ? 'pen' : tool === 'stencil-image' ? 'image' : tool;
      const start = penTools.includes(tool) ? origin : adjust(origin, event);
      const initial = type === 'pen' && event.pointerType === 'pen' ? [0, 0, event.pressure || .2] : [0, 0];
      const extra = shapeChoice?.symbol ? {
        symbol: shapeChoice.symbol, ...shapeSize(shapeChoice.symbol),
        ...(shapeChoice.symbol.label === 'below' && { text: shapeChoice.name, fontSize: 13 })
      } : shapeChoice?.image ? {
        image: shapeChoice.image, width: shapeChoice.width, height: shapeChoice.height, text: shapeChoice.name
      } : shapeChoice?.line ? { connector: shapeChoice.line.mode } : {};
      const candidate = makeObject(type, start, { ...style, ...extra, order: nextOrder(), points: [initial] });
      if (!candidate) return;
      const bind = type === 'arrow' || Boolean(shapeChoice?.line);
      if (bind && bindable(item)) candidate.start = item.id;
      Object.assign(g, { type: 'create', item: candidate, start, draft: candidate, smart: tool === 'smart', bind });
      setPreview({ add: candidate });
    }
    drag.current = g;
    canvas.current.setPointerCapture(event.pointerId);
  }

  function update(event) {
    const cursor = point(event);
    const g = drag.current;
    if (tool === 'partial-eraser' && !space && g?.type !== 'pan') setEraserCursor(cursor);
    if (!g || g.pointer !== event.pointerId) {
      fly(camera, true, cursor);
      return;
    }
    const pixel = screen(event);
    const displacement = { x: (pixel.x - g.screen.x) / g.camera.zoom, y: (pixel.y - g.screen.y) / g.camera.zoom };
    const end = { x: g.origin.x + displacement.x, y: g.origin.y + displacement.y };
    g.moved ||= Math.hypot(displacement.x, displacement.y) * g.camera.zoom > 4;
    if (g.type === 'pan') {
      const next = { ...g.camera, x: signed(g.camera.x - displacement.x), y: signed(g.camera.y - displacement.y) };
      setCamera(next);
      fly(next);
    } else if (g.type === 'laser') {
      if (laser.current?.sample(g.stroke, end)) fly(camera, false, end, g.stroke);
    } else if (g.type === 'marquee') {
      if (g.moved) setMarquee(rect(g.origin, end));
    } else if (g.type === 'eraser') {
      const item = hit(event);
      if (item && !item.locked) {
        g.erased.add(item.id);
        setPreview({ hidden: new Set(g.erased) });
      }
    } else if (g.type === 'partial-eraser') {
      if (sweepInk(g, end, g.radius)) setPreview({ fragments: new Map(g.cuts) });
    } else if (g.type === 'lasso') {
      const last = g.loop.at(-1);
      if (Math.hypot(end.x - last[0], end.y - last[1]) * camera.zoom > 3) {
        if (g.loop.length >= MAX_STROKE_POINTS) g.loop = g.loop.filter((_, i) => i % 2 === 0);
        g.loop.push([end.x, end.y]);
        setLasso([...g.loop]);
      }
    } else if (g.type === 'move' && g.moved && g.targets.length) {
      const targetIds = new Set(g.targets.map(item => item.id));
      const snapped = adjust({ x: g.item.x + displacement.x, y: g.item.y + displacement.y }, event);
      let delta = { x: snapped.x - g.item.x, y: snapped.y - g.item.y };
      if (!snapEnabled && !event.altKey && boxTypes.includes(g.item.type)) {
        delta = alignment(g.item, delta, objects.filter(item => boxTypes.includes(item.type) && !targetIds.has(item.id)), camera.zoom);
      }
      g.patches = new Map(g.targets.map(item => [item.id, { x: signed(item.x + delta.x), y: signed(item.y + delta.y) }]));
      setPreview({ patches: g.patches });
    } else if (g.type === 'resize' && g.moved) {
      const far = adjust({ x: g.item.x + g.item.width + displacement.x, y: g.item.y + g.item.height + displacement.y }, event);
      const width = Math.max(30, far.x - g.item.x);
      const proportional = event.shiftKey || g.item.type === 'image';
      const height = proportional ? width * g.item.height / g.item.width : Math.max(28, far.y - g.item.y);
      g.patches = new Map([[g.item.id, { width, height }]]);
      setPreview({ patches: g.patches });
    } else if (g.type === 'endpoint' && g.moved) {
      const item = g.item;
      const position = adjust(end, event);
      const target = item.type === 'arrow' || item.connector || item.start || item.end ? hit(event) : null;
      const otherEnd = g.end === 'start' ? item.end : item.start;
      const route = linePoints(item, new Map(objects.map(object => [object.id, object])));
      const points = (item.connector === 'elbow' && route.length > 2 ? [route[0], route.at(-1)] : route)
        .map(([x, y]) => [signed(x - item.x), signed(y - item.y)]);
      points[g.end === 'start' ? 0 : points.length - 1] = [signed(position.x - item.x), signed(position.y - item.y)];
      const binding = bindable(target) && target.id !== otherEnd ? target.id : '';
      g.patches = new Map([[item.id, { points, [g.end]: binding }]]);
      setPreview({ patches: g.patches });
    } else if (g.type === 'create') {
      const type = g.item.type;
      let to = adjust(end, event);
      if (event.shiftKey && type !== 'text' && type !== 'pen' && type !== 'highlight') {
        const dx = to.x - g.start.x, dy = to.y - g.start.y;
        if (boxTypes.includes(type)) {
          to = { x: g.start.x + Math.sign(dx || 1) * Math.max(Math.abs(dx), Math.abs(dy)),
            y: g.start.y + Math.sign(dy || 1) * Math.max(Math.abs(dx), Math.abs(dy)) };
        } else {
          const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
          to = { x: g.start.x + Math.cos(angle) * Math.hypot(dx, dy), y: g.start.y + Math.sin(angle) * Math.hypot(dx, dy) };
        }
      }
      if (type === 'pen' || type === 'highlight') {
        sampleInk(g, event, size, screen);
        fly(camera, true, cursor);
      } else if (boxTypes.includes(type)) {
        if (g.moved) {
          const box = rect(g.start, to);
          g.draft = { ...g.item, ...box, width: Math.max(24, box.width), height: Math.max(28, box.height) };
        }
      } else {
        const target = g.bind ? hit(event) : null;
        g.draft = { ...g.item, points: [[0, 0], [signed(to.x - g.start.x), signed(to.y - g.start.y)]],
          end: bindable(target) && target.id !== g.item.start ? target.id : '' };
      }
      setPreview({ add: isInk(type) ? { ...g.draft, points: [...g.draft.points] } : g.draft });
    }
  }

  function cancel() {
    if (!drag.current) return;
    const { pointer, stroke } = drag.current;
    drag.current = null;
    if (stroke) laser.current?.finish(stroke);
    if (canvas.current?.hasPointerCapture(pointer)) canvas.current.releasePointerCapture(pointer);
    setPreview(null);
    setMarquee(null);
    setLasso(null);
    setDragging(false);
  }

  function finish(event) {
    const g = drag.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (g.type !== 'pan') update(event);
    cancel();
    if (g.type === 'move' && !g.moved && !event.shiftKey && canEdit && !g.item.locked) {
      const previous = lastClick.current;
      const now = performance.now();
      if (previous?.id === g.item.id && now - previous.at < 390 &&
          Math.hypot(g.screen.x - previous.x, g.screen.y - previous.y) < 7) {
        lastClick.current = null;
        startText(g.item);
      } else lastClick.current = { id: g.item.id, at: now, ...g.screen };
    } else lastClick.current = null;
    if (g.type === 'marquee' && g.moved) {
      const box = rect(g.origin, point(event, g.camera));
      const byId = new Map(objects.map(item => [item.id, item]));
      const ids = new Set(g.prior);
      for (const item of objects) if (contains(box, objectBounds(item, byId))) {
        selectedGroup(objects, item.id).forEach(id => ids.add(id));
      }
      setSelection(ids);
    } else if (g.type === 'eraser' && g.erased.size) {
      commit(draft => { draft.objects = removeWhiteboardObjects(draft.objects, g.erased); }, 'Erase objects');
    } else if (g.type === 'partial-eraser' && g.cuts.size) {
      const original = new Map(g.candidates.map(({ item }) => [item.id, item]));
      commit(draft => {
        const pieces = draft.objects.flatMap(item => {
          const chunks = g.cuts.get(item.id);
          if (!chunks || item.locked || !unchangedInk(item, original.get(item.id))) return [item];
          return chunks.map((points, i) => ({ ...item, id: i === 0 ? item.id : crypto.randomUUID(), points }));
        });
        if (pieces.length <= MAX_OBJECTS) draft.objects = pieces;
        else notify('This stroke could not be split because the whiteboard reached its object limit.');
      }, 'Erase part of stroke');
    } else if (g.type === 'lasso' && g.loop.length >= 3) {
      const ids = new Set(g.prior);
      const byId = new Map(objects.map(item => [item.id, item]));
      for (const item of objects) {
        const { x, y, width, height } = objectBounds(item, byId);
        const points = boxTypes.includes(item.type)
          ? [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]
          : linePoints(item, byId);
        if (points.length && points.every(point => insideLasso(point, g.loop))) {
          selectedGroup(objects, item.id).forEach(id => ids.add(id));
        }
      }
      setSelection(ids);
      setTool('select');
    } else if (g.patches) {
      commit(draft => {
        draft.objects = draft.objects.map(item => item.locked ? item : { ...item, ...g.patches.get(item.id) });
      }, { resize: 'Resize object', endpoint: 'Move connector end' }[g.type] || 'Move objects');
    } else if (g.type === 'create') {
      let item = g.draft;
      if (g.smart) {
        const shape = guessInkShape(item.points, g.camera.zoom);
        if (shape) {
          const { x = 0, y = 0, ...geometry } = shape;
          item = { ...item, ...geometry, x: item.x + x, y: item.y + y, fill: 'none' };
        }
        addObjects([item], false, shape ? 'Draw shape from sketch' : 'Draw stroke');
        return;
      }
      if (['arrow', 'line'].includes(item.type) && !g.moved) return;
      if (!g.moved && boxTypes.includes(item.type)) {
        const sizes = { text: [240, 64], frame: [560, 350] };
        if (item.type === 'stencil' || item.type === 'image') {
          item.x -= item.width / 2;
          item.y -= item.height / 2;
        } else if (item.type !== 'sticky') [item.width, item.height] = sizes[item.type] || [145, 92];
      }
      const editOnCreate = ['text', 'sticky'].includes(item.type);
      if (editOnCreate) {
        setTool('select');
        startText(item, true);
      } else if (addObjects([item], !['pen', 'highlight'].includes(item.type), 'Add ' + item.type) &&
        !['pen', 'highlight'].includes(item.type)) setTool('select');
    }
  }
  function leave() {
    setEraserCursor(null);
    fly(camera);
  }
  return { start, update, finish, cancel, preview, marquee, lasso, eraserCursor, leave, dragging, zoomAt, fly, point };
}
