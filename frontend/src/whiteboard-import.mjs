import { MAX_OBJECTS, normalizeObjects } from './whiteboard-model.mjs';

export function importExcalidraw(file) {
  const importedTypes = {
    rectangle: 'rectangle', ellipse: 'ellipse', diamond: 'diamond', line: 'line',
    arrow: 'arrow', freedraw: 'pen', text: 'text', image: 'image', frame: 'frame'
  };
  const elements = file.elements.slice(0, MAX_OBJECTS * 2).filter(element => element && !element.isDeleted);
  const ids = new Map(elements.map(element => [element.id, crypto.randomUUID()]));
  const labels = new Map();
  for (const element of elements) {
    if (element.type === 'text' && ids.has(element.containerId)) labels.set(element.containerId, element.text);
  }
  const drafts = [];
  for (const element of elements) {
    if (!Object.hasOwn(importedTypes, element.type)) continue;
    if (element.type === 'text' && labels.has(element.containerId)) continue;
    const order = drafts.length;
    const dataURL = element.type === 'image' && Object.hasOwn(file.files || {}, element.fileId)
      ? file.files[element.fileId]?.dataURL : undefined;
    drafts.push({
      id: ids.get(element.id), type: importedTypes[element.type], order,
      x: element.x, y: element.y, width: (element.width || 0) + (element.type === 'text' ? 22 : 0),
      height: (element.height || 0) + (element.type === 'text' ? 22 : 0),
      text: labels.get(element.id) ?? element.text ?? element.name,
      stroke: element.strokeColor, fill: element.backgroundColor === 'transparent' || element.type === 'text' ? 'none' : element.backgroundColor,
      strokeWidth: element.strokeWidth, fontSize: element.fontSize, opacity: element.opacity / 100,
      dashed: element.strokeStyle === 'dashed' || element.strokeStyle === 'dotted',
      sketch: element.roughness > 0, locked: element.locked, group: element.groupIds?.at(-1),
      points: element.points, image: dataURL,
      start: ids.get(element.startBinding?.elementId), end: ids.get(element.endBinding?.elementId)
    });
  }
  return normalizeObjects(drafts);
}
