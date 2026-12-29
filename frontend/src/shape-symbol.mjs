const colors = new Set(['none', 'ink', 'fill', 'paper']);
const paint = (value, fallback) => colors.has(value) || (typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) ? value : fallback;
const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function normalizeSymbol(value) {
  if (!value || !Array.isArray(value.paths)) return null;
  let bytes = 0;
  const paths = [];
  for (const part of value.paths.slice(0, 240)) {
    if (typeof part?.d !== 'string' || part.d.length > 30000 || !/^[\s0-9,.+\-eEMmLlHhVvCcSsQqTtAaZz]+$/.test(part.d)) continue;
    bytes += part.d.length;
    if (bytes > 100000) break;
    paths.push({
      d: part.d,
      fill: paint(part.fill, 'fill'),
      stroke: paint(part.stroke, 'ink'),
      width: number(part.width, 0, 120, 1),
      ...(part.dash && typeof part.dash === 'string' && /^\d+(?:[. ,]+\d+)*$/.test(part.dash) && part.dash.length < 50 && { dash: part.dash }),
      ...(Number.isFinite(part.opacity) && { opacity: number(part.opacity, 0, 1, 1) })
    });
  }
  if (!paths.length) return null;
  return {
    name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 100) : 'Shape',
    width: number(value.width, 1, 3000, 100),
    height: number(value.height, 1, 3000, 100),
    label: value.label === 'below' ? 'below' : 'inside',
    paths
  };
}

export function symbolPaths(symbol, { stroke = '#2e2422', fill = '#ffffff', weight = 1, dashed = false } = {}) {
  const colors = { ink: stroke, fill, paper: '#ffffff', none: 'none' };
  const resolve = token => colors[token] || token;
  return symbol.paths.map(part => {
    const dash = part.dash || (dashed && part.stroke !== 'none' ? '6 4' : '');
    return `<path d="${part.d}" fill="${resolve(part.fill)}" stroke="${resolve(part.stroke)}" stroke-width="${part.width * weight}"
      stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="' + dash + '"' : ''}${part.opacity !== undefined ? ' opacity="' + part.opacity + '"' : ''}/>`;
  }).join('');
}
