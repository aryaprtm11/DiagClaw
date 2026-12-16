// Plain fields stay strings. Styled fields contain only text, two heading
// levels and allowlisted marks. No HTML is stored or interpolated.
export const marks = ['bold', 'italic', 'underline'];

export function blocksOf(value) {
  if (Array.isArray(value)) return value;
  return (value || '').split(/\r\n?|\n/).map((text) => ({ level: 0, runs: text ? [{ text }] : [] }));
}

export function normalizeText(value, max) {
  if (typeof value === 'string') return value.slice(0, max);
  if (!Array.isArray(value)) return '';
  const blocks = [];
  let styled = false;
  let remaining = max;
  for (const raw of value.slice(0, max + 1)) {
    if (blocks.length) remaining--;
    if (remaining < 0) break;
    const level = [1, 2].includes(raw?.level) ? raw.level : 0;
    if (level) styled = true;
    const runs = [];
    for (const item of Array.isArray(raw?.runs) ? raw.runs : []) {
      if (!remaining) break;
      if (typeof item?.text !== 'string' || !item.text) continue;
      const text = item.text.slice(0, remaining).replace(/[\r\n]/g, ' ');
      const run = { text };
      for (const mark of marks) {
        if (item[mark] === true) { run[mark] = true; styled = true; }
      }
      runs.push(run);
      remaining -= text.length;
    }
    blocks.push({ level, runs });
  }
  return styled ? blocks : blocks.map(({ runs }) => runs.map(({ text }) => text).join('')).join('\n');
}
