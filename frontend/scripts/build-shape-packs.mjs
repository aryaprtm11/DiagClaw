/*
 * Converts selected draw.io stencil data into inert paths. Reads the packed
 * tables as text; it never evaluates the source JavaScript.
 * Packed stream format based on draw.io's stencils.min.js decoder (Apache-2.0).
 * See public/assets/shape-packs/NOTICE.md.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const [dataFile, treeFile, destination] = process.argv.slice(2);
if (!dataFile || !treeFile || !destination) {
  throw new Error('Usage: node build-shape-packs.mjs <stencils.min.js> <tree.json> <destination>');
}
const source = readFileSync(dataFile, 'utf8');
const tree = JSON.parse(readFileSync(treeFile, 'utf8'));
const packed = new Map([...source.matchAll(/^f\['([^']+\.xml)'\] = '([A-Za-z0-9+/=]+)';$/gm)]
  .map(([, name, blob]) => [name, blob]));
const xFields = new Set(['x', 'x1', 'x2', 'x3']), yFields = new Set(['y', 'y1', 'y2', 'y3']);
const positionCommands = new Set(['move', 'line', 'quad', 'curve', 'arc', 'rect', 'roundrect', 'ellipse', 'text', 'image', 'include-shape']);

function decode(base64) {
  const data = inflateRawSync(Buffer.from(base64, 'base64'));
  let offset = 20;
  const streams = Array.from({ length: 5 }, (_, i) => {
    const length = data.readUInt32BE(i * 4);
    const stream = data.subarray(offset, offset + length);
    offset += length;
    return stream;
  });
  const strings = streams[4].toString('utf8').split('\0');
  const cursors = [0, 0, 0, 0];
  const tags = [], attributes = [], stack = [], roots = [];
  let text = 0, x = 0, y = 0;
  const numbers = new Map();
  function delta(index) {
    let n = 0, shift = 1, byte;
    do {
      byte = streams[index][cursors[index]++];
      if (byte === undefined) throw new Error('Truncated stencil number');
      n += (byte & 127) * shift;
      shift *= 128;
    } while (byte & 128);
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }
  const ops = streams[0];
  while (cursors[0] < ops.length) {
    const op = ops[cursors[0]++];
    if (op === 255) { stack.pop(); continue; }
    const key = op >> 1;
    if (key === tags.length) tags.push(strings[text++]);
    const tag = tags[key], count = ops[cursors[0]++];
    const attrs = Object.create(null), node = { tag, attrs, children: [] };
    (stack.at(-1)?.children || roots).push(node);
    if (tag === 'shape') { x = 0; y = 0; numbers.clear(); }
    for (let i = 0; i < count; i++) {
      const id = ops[cursors[0]++];
      if (id === attributes.length) attributes.push(strings[text++]);
      const name = attributes[id];
      if (ops[cursors[0]++] === 0) attrs[name] = strings[text++];
      else if (positionCommands.has(tag) && xFields.has(name)) { x += delta(1); attrs[name] = x / 1000; }
      else if (positionCommands.has(tag) && yFields.has(name)) { y += delta(2); attrs[name] = y / 1000; }
      else {
        const field = tag + '/' + name;
        const value = (numbers.get(field) || 0) + delta(3);
        numbers.set(field, value);
        attrs[name] = value / 1000;
      }
    }
    if (!(op & 1)) stack.push(node);
  }
  return roots[0]?.children.filter(child => child.tag === 'shape') || [];
}

const cache = new Map();
function shapes(filename) {
  if (!cache.has(filename)) {
    if (!packed.has(filename)) throw new Error('Missing source pack: ' + filename);
    cache.set(filename, decode(packed.get(filename)));
  }
  return cache.get(filename);
}
const validPaint = value => {
  if (typeof value !== 'string') return null;
  const color = value.toLowerCase();
  if (/^#[a-f0-9]{6}$/.test(color)) return color === '#ffffff' ? 'paper' : color === '#000000' ? 'ink' : color;
  if (/^#[a-f0-9]{3}$/.test(color)) return validPaint('#' + [...color.slice(1)].map(c => c + c).join(''));
  return { none: 'none', inherit: null, white: 'paper', black: 'ink' }[color] || null;
};
const numeric = (a, name) => Number.isFinite(Number(a[name])) ? Number(a[name]) : 0;
function pathsFor(shape) {
  let state = { stroke: 'ink', fill: 'fill', width: numeric(shape.attrs, 'strokewidth') || 1, opacity: 1, dash: '' };
  const output = [], stack = [];
  let d = '', unsupported = false;
  function add(type) {
    if (!d) return;
    const fill = type === 'stroke' ? 'none' : state.fill;
    const stroke = type === 'fill' ? 'none' : state.stroke;
    if (fill !== 'none' || stroke !== 'none') output.push({
      d, fill, stroke, width: state.width, ...(state.opacity !== 1 && { opacity: state.opacity }), ...(state.dash && { dash: state.dash })
    });
  }
  function path(node) {
    const n = a => numeric(node.attrs, a);
    const p = names => names.map(n).join(' ');
    switch (node.tag) {
      case 'move': return 'M' + p(['x', 'y']);
      case 'line': return 'L' + p(['x', 'y']);
      case 'quad': return 'Q' + p(['x1', 'y1', 'x2', 'y2']);
      case 'curve': return 'C' + p(['x1', 'y1', 'x2', 'y2', 'x3', 'y3']);
      case 'arc': return 'A' + p(['rx', 'ry', 'x-axis-rotation', 'large-arc-flag', 'sweep-flag', 'x', 'y']);
      case 'close': return 'Z';
      default: unsupported = true; return '';
    }
  }
  for (const layer of shape.children.filter(node => ['background', 'foreground'].includes(node.tag))) {
    for (const { tag, attrs: a, children } of layer.children) {
      const n = name => numeric(a, name);
      const x = n('x'), y = n('y'), w = n('w'), h = n('h');
      switch (tag) {
        case 'path': d = children.map(path).join(' '); break;
        case 'rect': d = `M${x} ${y}h${w}v${h}h${-w}Z`; break;
        case 'roundrect': {
          const r = Math.min(w, h) * Math.min(50, n('arcsize') || 15) / 100;
          d = `M${x+r} ${y}H${x+w-r}Q${x+w} ${y} ${x+w} ${y+r}V${y+h-r}Q${x+w} ${y+h} ${x+w-r} ${y+h}H${x+r}Q${x} ${y+h} ${x} ${y+h-r}V${y+r}Q${x} ${y} ${x+r} ${y}Z`;
          break;
        }
        case 'ellipse': {
          const rx = w / 2, ry = h / 2;
          d = `M${x} ${y+ry}a${rx} ${ry} 0 1 0 ${w} 0a${rx} ${ry} 0 1 0 ${-w} 0Z`;
          break;
        }
        case 'fill': case 'stroke': case 'fillstroke': add(tag); break;
        case 'fillcolor': state.fill = validPaint(a.color) || state.fill; break;
        case 'strokecolor': state.stroke = validPaint(a.color) || state.stroke; break;
        case 'strokewidth': state.width = n('width') || 1; break;
        case 'dashed': state.dash = n('dashed') ? '3 3' : ''; break;
        case 'dashpattern': if (typeof a.pattern === 'string' && /^\d+(?:[. ,]+\d+)*$/.test(a.pattern)) state.dash = a.pattern; break;
        case 'alpha': case 'fill-alpha': case 'stroke-alpha': state.opacity = Math.max(0, Math.min(1, n('alpha'))); break;
        case 'save': stack.push({ ...state }); break;
        case 'restore': state = stack.pop() || state; break;
        case 'linecap': case 'linejoin': case 'miterlimit': case 'fontcolor': case 'fontsize': case 'fontstyle': break;
        default: unsupported = true;
      }
    }
  }
  if (unsupported || !output.length || output.length > 240 || output.some(path => path.d.length > 30000) ||
    output.reduce((size, path) => size + path.d.length, 0) > 100000) return [];
  return output;
}
const unique = entries => {
  const used = new Set();
  return entries.filter(item => {
    const name = item.name.trim().toLowerCase();
    if (!name || used.has(name)) return false;
    used.add(name);
    return true;
  });
};
const files = [...packed.keys()];
const vectors = {
  'basic': ['basic.xml'],
  'connectors': ['arrows.xml'],
  'flowchart': ['flowchart.xml'],
  'bpmn': ['bpmn.xml'],
  'value-stream': ['lean_mapping.xml'],
  'electrical': files.filter(name => name.startsWith('electrical/')),
  'process': files.filter(name => name.startsWith('pid/'))
};
const names = {
  'aws': ['aws4.xml'], 'azure': ['azure.xml', ...files.filter(name => name.startsWith('mscae/'))],
  'cisco': ['cisco19.xml', ...files.filter(name => name.startsWith('cisco/'))],
  'google-cloud': ['gcp3.xml'], 'google-cloud-legacy': ['gcp2.xml', ...files.filter(name => name.startsWith('gcp/'))],
  'kubernetes': ['kubernetes2.xml', 'kubernetes.xml'], 'vmware': ['vvd.xml'],
  'salesforce': ['salesforce.xml'], 'cloudflare': ['cloudflare.xml'], 'tech': ['weblogos.xml', 'webicons.xml']
};
const nameOf = text => String(text || '').replace(/^\d+-icon-service-/, '').replaceAll('_', ' ').replace(/\s+/g, ' ').trim();
const groups = {};
for (const [id, filenames] of Object.entries(vectors)) {
  groups[id] = unique(filenames.flatMap(filename => shapes(filename).flatMap(shape => {
    const paths = pathsFor(shape);
    const width = numeric(shape.attrs, 'w'), height = numeric(shape.attrs, 'h');
    if (!paths.length || width < 1 || height < 1) return [];
    return [{ name: nameOf(shape.attrs.name), width, height, paths }];
  })));
}
for (const [id, filenames] of Object.entries(names)) {
  groups[id] = unique(filenames.flatMap(filename => shapes(filename).map(shape => ({ name: nameOf(shape.attrs.name) }))));
}
groups.azure = unique([...tree.tree.filter(entry => /^src\/main\/webapp\/img\/lib\/azure2\/.+\.svg$/i.test(entry.path))
  .map(entry => ({ name: nameOf(entry.path.split('/').at(-1).replace(/\.svg$/i, '')) })), ...groups.azure]);
mkdirSync(destination, { recursive: true });
for (const [id, entries] of Object.entries(groups)) {
  if (entries.length) writeFileSync(destination + '/' + id + '.json', JSON.stringify(entries) + '\n');
}
writeFileSync(destination + '/index.json', JSON.stringify(Object.fromEntries(
  Object.entries(groups).filter(([, entries]) => entries.length).map(([id, entries]) => [id, entries.map(item => item.name)]))) + '\n');
console.log(Object.fromEntries(Object.entries(groups).map(([id, shapes]) => [id, shapes.length])));
