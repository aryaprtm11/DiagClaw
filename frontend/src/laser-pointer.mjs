import { LaserPointer } from '@excalidraw/laser-pointer';

const lifetime = 1000;
const taperSamples = 50;
const sampleSpacing = 2.75;
const radius = 2;
const maxPoints = 384;
const maxStrokes = 48;
const fade = (progress) => 1 - (1 - Math.max(0, Math.min(1, progress))) ** 4;

function outlinePath(points) {
  if (points.length < 4) return '';
  const commands = [];
  const last = points.at(-1);
  const first = points[0];
  const midpoint = (first, second) => ((first + second) / 2).toFixed(2);
  commands.push(`M${midpoint(last[0], first[0])} ${midpoint(last[1], first[1])}`);
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[(i + 1) % points.length];
    commands.push(`Q${x.toFixed(2)} ${y.toFixed(2)} ${midpoint(x, nextX)} ${midpoint(y, nextY)}`);
  }
  return commands.join(' ') + 'Z';
}

function dotPath([x, y], size) {
  if (size < .05) return '';
  return `M${x - size} ${y} a${size} ${size} 0 1 0 ${size * 2} 0 a${size} ${size} 0 1 0 ${-size * 2} 0Z`;
}

export function createLaserPointer(layer, getZoom) {
  const trails = new Map();
  let frame = 0;
  let time = 0;

  function createStroke() {
    return new LaserPointer({
      simplify: 0,
      streamline: .4,
      sizeMapping: ({ pressure, currentIndex, totalLength }) => Math.min(
        fade(1 - (time - pressure) / lifetime),
        fade((totalLength - currentIndex) / taperSamples)
      )
    });
  }

  function removeTrail(id) {
    trails.get(id).path.remove();
    trails.delete(id);
  }

  function render(now) {
    frame = 0;
    time = now;
    const size = radius / getZoom();
    for (const [id, trail] of trails) {
      const points = trail.stroke.originalPoints;
      const last = points.at(-1);
      const remaining = 1 - (now - last[2]) / lifetime;
      if (remaining <= 0) {
        removeTrail(id);
        continue;
      }

      if (points.length > maxPoints || (points[15] && now - points[15][2] >= lifetime)) {
        trail.stroke = createStroke();
        for (const point of points.filter((point) => now - point[2] < lifetime).slice(48 - maxPoints)) {
          trail.stroke.addPoint(point);
        }
      }

      const path = outlinePath(trail.stroke.getStrokeOutline(size));
      trail.path.setAttribute('d', path || dotPath(last, size * fade(remaining)));
    }
    if (trails.size) frame = requestAnimationFrame(render);
  }

  return {
    sample(id, { x, y }, timestamp = performance.now()) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      if (!trails.has(id)) {
        if (trails.size === maxStrokes) removeTrail(trails.keys().next().value);
        const path = layer.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
        trails.set(id, { stroke: createStroke(), path });
        layer.append(path);
      }

      const now = performance.now();
      const sampleTime = Number.isFinite(timestamp) && now - timestamp < lifetime ? Math.min(timestamp, now) : now;
      const trail = trails.get(id);
      let previous = trail.stroke.originalPoints.at(-1);
      if (previous && sampleTime - previous[2] >= lifetime) {
        trail.stroke = createStroke();
        previous = undefined;
      }
      if (previous?.[0] === x && previous?.[1] === y) return false;
      if (previous) {
        const dx = x - previous[0];
        const dy = y - previous[1];
        const elapsed = Math.max(0, sampleTime - previous[2]);
        const intervals = Math.min(48, Math.ceil(Math.hypot(dx, dy) * getZoom() / sampleSpacing));
        for (let i = 1; i < intervals; i++) {
          const ratio = i / intervals;
          trail.stroke.addPoint([previous[0] + dx * ratio, previous[1] + dy * ratio, previous[2] + elapsed * ratio]);
        }
      }
      trail.stroke.addPoint([x, y, Math.max(sampleTime, previous?.[2] ?? sampleTime)]);
      if (!frame) frame = requestAnimationFrame(render);
      return true;
    },
    finish(id) { trails.get(id)?.stroke.close(); },
    clear() {
      cancelAnimationFrame(frame);
      frame = 0;
      trails.clear();
      layer.replaceChildren();
    }
  };
}
