import { normalizeSymbol } from './shape-symbol.mjs';

const packages = new Map();
let index;
const area = 'M6 6H94V94H6Z';
const round = 'M18 6H82Q94 6 94 18V82Q94 94 82 94H18Q6 94 6 82V18Q6 6 18 6Z';
const circle = 'M50 5A45 45 0 1 1 49.99 5Z';
const diamond = 'M50 3L97 50L50 97L3 50Z';
const triangle = 'M50 6L96 92H4Z';
const capsule = 'M27 16H73A24 34 0 0 1 73 84H27A24 34 0 0 1 27 16Z';
const slash = 'M10 28H65M10 52H88M10 76H72';
const database = 'M8 24C8 1 92 1 92 24V76C92 99 8 99 8 76ZM8 24C8 47 92 47 92 24M8 49C8 72 92 72 92 49';
const cloud = 'M24 80C2 80 0 52 19 43C17 18 53 10 64 31C80 24 97 39 94 55C103 67 91 80 78 80Z';
const icon = (name, d, detail, label = 'inside') => ({
  name, width: 100, height: 100, label,
  paths: [
    { d, fill: 'fill', stroke: 'ink', width: 2.5 },
    ...(detail ? [{ d: detail, fill: 'none', stroke: 'ink', width: 2.6 }] : [])
  ]
});
const lineShape = (name, mode, type = 'arrow') => ({ name, line: { type, mode } });
function polygon(sides, tip = 1, inner = 1) {
  const points = Array.from({ length: inner === 1 ? sides : sides * 2 }, (_, i) => {
    const angle = i * Math.PI * 2 / (inner === 1 ? sides : sides * 2) - Math.PI / 2;
    const radius = (i % 2 && inner < 1 ? inner : tip) * 46;
    return [50 + Math.cos(angle) * radius, 50 + Math.sin(angle) * radius].map(value => Number(value.toFixed(2))).join(' ');
  });
  return 'M' + points.join('L') + 'Z';
}
const basic = [
  { name: 'Rectangle', native: 'rectangle' }, { name: 'Ellipse', native: 'ellipse' }, { name: 'Diamond', native: 'diamond' },
  icon('Rounded rectangle', round), icon('Circle', circle), icon('Triangle', triangle),
  icon('Right triangle', 'M8 6V94H94Z'), icon('Parallelogram', 'M25 6H98L75 94H2Z'),
  icon('Trapezoid', 'M25 6H75L96 94H4Z'), icon('Inverted trapezoid', 'M5 6H95L74 94H26Z'),
  icon('Hexagon', polygon(6)), icon('Pentagon', polygon(5)), icon('Heptagon', polygon(7)),
  icon('Octagon', polygon(8)), icon('Decagon', polygon(10)), icon('Dodecagon', polygon(12)),
  icon('Five-point star', polygon(5, 1, .43)), icon('Four-point star', polygon(4, 1, .36)),
  icon('Six-point star', polygon(6, 1, .49)), icon('Burst', polygon(12, 1, .7)),
  icon('Plus', 'M37 6H63V37H94V63H63V94H37V63H6V37H37Z'),
  icon('Minus', 'M7 38H93V62H7Z'), icon('Ring', 'M50 5A45 45 0 1 1 49.99 5ZM50 24A26 26 0 1 0 50.01 24Z'),
  icon('Half circle', 'M5 76A45 45 0 0 1 95 76Z'),
  icon('Pie wedge', 'M50 50V6A44 44 0 1 1 6 50Z'),
  icon('Heart', 'M50 91L11 52C-13 25 24 3 50 29C76 3 113 25 89 52Z'),
  icon('Cross', 'M20 5L50 35L80 5L95 20L65 50L95 80L80 95L50 65L20 95L5 80L35 50L5 20Z'),
  icon('Cylinder', database), icon('Cloud', cloud),
  icon('Chevron', 'M7 9H62L94 50L62 91H7L38 50Z'),
  icon('Block arrow right', 'M4 32H60V9L97 50L60 91V68H4Z'),
  icon('Block arrow left', 'M96 32H40V9L3 50L40 91V68H96Z'),
  icon('Block arrow up', 'M33 95V40H10L50 4L90 40H67V95Z'),
  icon('Block arrow down', 'M33 5V60H10L50 96L90 60H67V5Z'),
  icon('Double block arrow', 'M4 50L30 14V32H70V14L96 50L70 86V68H30V86Z')
];
const callouts = [
  icon('Speech bubble', 'M8 10H92V70H45L21 91V70H8Z'),
  icon('Rounded callout', 'M20 9H80Q94 9 94 23V64Q94 78 80 78H48L24 93V78H18Q6 78 6 65V23Q6 9 20 9Z'),
  icon('Oval callout', 'M52 8C105 8 110 68 49 73L25 91L31 72C-4 63 -5 8 52 8Z'),
  icon('Thought bubble', 'M22 58C1 58 5 27 23 25C34 4 62 5 73 20C99 18 106 52 85 61C77 78 37 78 22 58ZM29 77A6 6 0 1 1 28.9 77ZM18 90A4 4 0 1 1 17.9 90Z'),
  icon('Bracket', 'M26 7H13V93H26M74 7H87V93H74'),
  icon('Brace', 'M30 6Q15 6 15 22V35Q15 49 5 50Q15 51 15 65V78Q15 94 30 94M70 6Q85 6 85 22V35Q85 49 95 50Q85 51 85 65V78Q85 94 70 94'),
  icon('Annotation flag', 'M22 94V7H87L74 30L87 52H22')
];
const flowchart = [
  icon('Process', area), icon('Decision', diamond), icon('Terminator', capsule), icon('Input / output', 'M24 14H97L76 86H3Z'),
  icon('Document', 'M8 9H92V74C74 64 64 94 8 84Z'),
  icon('Multiple documents', 'M16 10H92V73M9 19H84V82C67 70 58 97 9 88Z'),
  icon('Database', database), icon('Predefined process', area, 'M21 6V94M79 6V94'),
  icon('Manual input', 'M6 30L94 7V94H6Z'), icon('Manual operation', 'M6 6H94L77 94H23Z'),
  icon('Delay', 'M8 13H52A34 37 0 0 1 52 87H8Z'), icon('Preparation', 'M23 13H77L96 50L77 87H23L4 50Z'),
  icon('Merge', 'M7 10H93L50 94Z'), icon('Extraction', triangle),
  icon('Off-page connector', 'M14 6H86V61L50 94L14 61Z'), icon('On-page connector', circle),
  icon('Display', 'M16 13H71Q96 15 96 50Q96 84 71 87H16L3 50Z'),
  icon('Direct data', 'M24 10H80C102 10 102 90 80 90H24C2 90 2 10 24 10Z', 'M80 10C58 10 58 90 80 90'),
  icon('Internal storage', area, 'M6 27H94M28 27V94'), icon('Sort', diamond, 'M3 50H97'),
  icon('Or junction', circle, 'M50 15V85M15 50H85'), icon('Summing junction', circle, 'M24 24L76 76M76 24L24 76'),
  icon('Swimlane', area, 'M6 24H94M34 24V94M65 24V94')
];
const connectors = [
  lineShape('Straight line', 'straight', 'line'), lineShape('Directed arrow', 'straight'),
  lineShape('Double-headed arrow', 'both'), lineShape('Elbow arrow', 'elbow'),
  lineShape('Elbow line', 'elbow', 'line'), lineShape('Dashed dependency', 'dashed'),
  lineShape('One to many', 'one-many'), lineShape('Zero to many', 'zero-many'),
  lineShape('Association', 'dashed', 'line'), lineShape('Many to many', 'many-many')
];
const uml = [
  icon('Class', 'M6 5H94V95H6Z', 'M6 28H94M6 61H94'),
  icon('Abstract class', area, 'M6 28H94M6 61H94M22 17H75'), icon('Object instance', area, 'M6 34H94'),
  icon('Interface', circle, 'M18 50H82'), icon('Use case', capsule), icon('System boundary', area),
  icon('Actor', 'M50 8A13 13 0 1 1 49.99 8Z', 'M50 34V71M25 48H75M50 71L28 94M50 71L72 94'),
  icon('Component', round, 'M13 30H40V44H13ZM13 54H40V68H13Z'),
  icon('Package', 'M5 16H44L53 28H94V90H5Z', 'M5 38H94'),
  icon('Artifact', 'M18 6H68L85 23V94H18Z', 'M68 6V23H85M32 48H72M32 63H72M32 78H57'),
  icon('Deployment node', 'M13 26L37 7H92V75L70 93H13Z', 'M13 26H70L92 7M70 26V93'),
  icon('Activity', round), icon('Initial state', circle), icon('Final state', circle, 'M50 21A29 29 0 1 1 49.99 21Z'),
  icon('State', round, 'M9 37H91'), icon('Decision merge', diamond),
  icon('Fork / join', 'M5 42H95V58H5Z'), icon('Lifeline', 'M10 7H90V28H10Z', 'M50 29V92'),
  icon('Activation', 'M42 8H58V92H42Z'), icon('Interaction fragment', area, 'M6 24H37L48 6'),
  lineShape('UML association', 'straight', 'line'), lineShape('UML dependency', 'dashed'),
  lineShape('UML message', 'straight'), lineShape('UML return message', 'dashed'),
  lineShape('UML generalization', 'triangle'), lineShape('UML aggregation', 'aggregation'),
  lineShape('UML composition', 'composition')
];
const erd = [
  icon('Entity', area, 'M6 27H94M6 48H94M6 70H94'),
  icon('Weak entity', area, 'M15 15H85V85H15ZM15 36H85M15 58H85'),
  icon('Associative entity', area, diamond),
  icon('Relationship', diamond), icon('Identifying relationship', diamond, 'M50 14L86 50L50 86L14 50Z'),
  icon('Attribute', capsule), icon('Multivalued attribute', capsule, 'M50 26A31 24 0 1 1 49.99 26Z'),
  icon('Primary key', capsule, 'M26 67H74'), icon('Database table', area, 'M6 25H94M29 25V94M6 49H94M6 71H94'),
  lineShape('ERD one to one', 'one-one'), lineShape('ERD one to many', 'one-many'),
  lineShape('ERD zero to many', 'zero-many'), lineShape('ERD many to many', 'many-many')
];
const dfd = [
  icon('External entity', area), icon('External entity (duplicate)', area, 'M13 6V94M6 87H94'),
  icon('Process (Yourdon)', circle), icon('Process (Gane–Sarson)', round, 'M8 31H92'),
  icon('Data store (Yourdon)', 'M6 23H94M6 77H94'),
  icon('Data store (Gane–Sarson)', 'M94 20H6V80H94M25 20V80'),
  icon('Data store (duplicate)', 'M94 20H6V80H94M22 20V80M31 20V80'),
  lineShape('DFD data flow', 'straight'), lineShape('DFD bidirectional flow', 'both')
];
const bpmn = [
  icon('BPMN task', round), icon('User task', round, 'M22 16A7 7 0 1 1 21.99 16ZM10 38Q10 29 22 29Q34 29 34 38'),
  icon('Service task', round, 'M20 13L24 17L31 16L35 22L31 27L33 34L25 36L20 32L14 35L8 30L11 24L8 18L14 15Z'),
  icon('Send task', round, 'M12 14H39V32H12ZM12 14L25.5 24L39 14'),
  icon('Receive task', round, 'M60 14H87V32H60ZM60 14L73.5 24L87 14'),
  icon('Script task', round, 'M16 14H34V37H16ZM19 20H31M19 26H31M19 32H29'),
  icon('Business rule task', round, 'M12 13H39V34H12ZM12 20H39M22 20V34M30 20V34'),
  icon('Subprocess', round, 'M44 68H56V81H44ZM47 74H53M50 71V78'),
  icon('Call activity', round, 'M21 13H79Q86 13 87 21V79Q87 87 79 87H21Q13 87 13 79V21Q13 13 21 13Z'),
  icon('Start event', circle), icon('Intermediate event', circle, 'M50 12A38 38 0 1 1 49.99 12Z'),
  icon('End event', circle, 'M50 11A39 39 0 1 1 49.99 11Z'),
  icon('Message event', circle, 'M21 33H79V67H21ZM21 33L50 54L79 33'),
  icon('Timer event', circle, 'M50 18A32 32 0 1 1 49.99 18ZM50 29V50L66 61'),
  icon('Signal event', circle, 'M50 23L76 69H24Z'), icon('Error event', circle, 'M31 75L52 25L52 51L69 29L57 75L52 58Z'),
  icon('Escalation event', circle, 'M23 70L50 25L77 70L50 56Z'),
  icon('Link event', circle, 'M23 43H55V32L78 50L55 68V57H23Z'),
  icon('Compensation event', circle, 'M49 29L24 50L49 71ZM75 29L50 50L75 71Z'),
  icon('Terminate event', circle, 'M50 22A28 28 0 1 1 49.99 22Z'),
  icon('Exclusive gateway', diamond, 'M32 32L68 68M68 32L32 68'),
  icon('Inclusive gateway', diamond, 'M50 29A21 21 0 1 1 49.99 29Z'),
  icon('Parallel gateway', diamond, 'M27 50H73M50 27V73'),
  icon('Complex gateway', diamond, 'M29 50H71M50 29V71M35 35L65 65M65 35L35 65'),
  icon('Event-based gateway', diamond, 'M50 26A24 24 0 1 1 49.99 26ZM50 34L65 45L59 63H41L35 45Z'),
  icon('Data object', 'M20 5H64L82 23V95H20Z', 'M64 5V23H82'),
  icon('Data store', database),
  icon('Pool with lanes', area, 'M18 6V94M18 38H94M18 66H94'),
  icon('Text annotation', 'M25 8H12V92H25'), lineShape('Sequence flow', 'straight'),
  lineShape('Message flow', 'dashed'), lineShape('BPMN association', 'dashed', 'line')
];
const agentic = [
  icon('Agent', 'M16 34H84V81H16ZM50 14V34M43 12A7 7 0 1 0 57 12A7 7 0 1 0 43 12Z', 'M32 53H37M63 53H68M37 68H63'),
  icon('Orchestrator', round, 'M50 20V38M22 69L50 51L78 69M22 69V80M78 69V80M50 51V80'),
  icon('Prompt', 'M8 12H92V72H48L24 92V72H8Z', slash),
  icon('Memory', database), icon('Tool call', round, 'M27 73L73 27M25 25L42 42M58 58L75 75'),
  icon('Knowledge source', 'M10 16H90V92H10ZM21 8H79V16H21Z', 'M23 36H77M23 53H77M23 70H64'),
  icon('Human approval', capsule, 'M26 52L43 67L75 33'),
  icon('Feedback loop', circle, 'M68 29A23 23 0 1 0 73 63M68 29L58 32M68 29L68 17'),
  icon('Guardrail', 'M50 5L89 22V53Q89 79 50 96Q11 79 11 53V22Z', 'M50 31V58M50 72H50.5'),
  icon('Evaluation', round, 'M20 68H80M26 60V72M43 48V72M60 34V72M77 22V72')
];
const native = { basic, callouts, flowchart, connectors, bpmn, uml, erd, dfd, agentic };
export const shapePacks = [
  ['basic', 'Basic shapes', 'Geometry'], ['callouts', 'Callouts', 'Geometry'], ['connectors', 'Connectors', 'Geometry'],
  ['flowchart', 'Flowchart', 'Process'], ['bpmn', 'BPMN', 'Process'], ['value-stream', 'Value Stream Mapping', 'Process'],
  ['dfd', 'Data Flow Diagram', 'Modeling'], ['erd', 'ERD', 'Modeling'], ['uml', 'UML', 'Modeling'],
  ['aws', 'AWS', 'Infrastructure'], ['azure', 'Azure', 'Infrastructure'], ['cisco', 'Cisco', 'Infrastructure'],
  ['google-cloud', 'Google Cloud', 'Infrastructure'], ['google-cloud-legacy', 'Google Cloud pre-2025', 'Infrastructure'],
  ['kubernetes', 'Kubernetes', 'Infrastructure'], ['vmware', 'VMware', 'Infrastructure'],
  ['salesforce', 'Salesforce', 'Infrastructure'], ['cloudflare', 'Cloudflare', 'Infrastructure'],
  ['tech', 'Tech & brands', 'Infrastructure'], ['agentic', 'Agentic Workflows', 'Modeling'],
  ['electrical', 'Electrical Engineering', 'Engineering'], ['process', 'Process Engineering', 'Engineering']
].map(([id, label, group]) => ({ id, label, group }));

const get = async name => {
  const response = await fetch('/assets/shape-packs/' + name + '.json');
  if (!response.ok) throw new Error('Could not load this shape pack.');
  return response.json();
};

function pretty(name) {
  return name.replace(/\b\w/g, letter => letter.toUpperCase()).replace(/\bApi\b/g, 'API').replace(/\bVm\b/g, 'VM');
}

function markFor(name, id) {
  const key = name.toLowerCase();
  const color = { aws: '#975414', azure: '#2262a0', cisco: '#226475', 'google-cloud': '#2a5ba4',
    'google-cloud-legacy': '#526a90', kubernetes: '#335bbb', vmware: '#526879',
    salesforce: '#22729f', cloudflare: '#ad5020', tech: '#625477' }[id] || '#aa3034';
  let detail;
  if (/(router|switch|gateway|network|route|port|dns|endpoint|balanc|vpc|bridge|ethernet|link)/.test(key)) detail = 'M24 32H76V68H24ZM30 43H70M32 55H40M46 55H54M60 55H68M20 75H80';
  else if (/(database|sql|cosmos|rds|dynamo|redis|cache|data store)/.test(key)) detail = 'M31 35C31 23 69 23 69 35V68C69 80 31 80 31 68ZM31 35C31 47 69 47 69 35M31 51C31 63 69 63 69 51';
  else if (/(storage|bucket|volume|disk|file|blob|s3|archive|snapshot)/.test(key)) detail = 'M28 35H72V70H28ZM33 30H67L72 35M42 51H58M38 63H62';
  else if (/(security|key|identity|auth|firewall|protect|waf|guard|shield|certificate|iam)/.test(key)) detail = 'M50 23L71 33V50Q71 66 50 77Q29 66 29 50V33ZM40 51L47 58L62 41';
  else if (/(analytics|chart|metric|data|monitor|search|compute|insight|observ)/.test(key)) detail = 'M27 71H76M32 65V51M45 65V42M58 65V54M71 65V29';
  else if (/(server|ec2|virtual|vm|instance|node|host|desktop)/.test(key)) detail = 'M29 29H71V47H29ZM29 53H71V71H29ZM36 38H39M36 62H39M48 38H64M48 62H64';
  else if (/(function|lambda|code|pipeline|dev|build|worker)/.test(key)) detail = 'M41 33L26 50L41 67M59 33L74 50L59 67M54 29L46 71';
  else if (/(pod|container|cluster|kube|helm|deployment|replica|task)/.test(key)) detail = 'M50 22L75 36V65L50 79L25 65V36ZM25 36L50 51L75 36M50 51V79';
  else if (/(message|queue|event|notification|mail|sns|sqs)/.test(key)) detail = 'M24 33H77V68H24ZM24 33L50 52L77 33';
  else if (/(person|user|client|customer|group|people|account)/.test(key)) detail = 'M50 27A11 11 0 1 1 49.99 27ZM26 71Q26 51 50 51Q74 51 74 71Z';
  else detail = 'M31 29H69V71H31ZM39 40H61M39 50H61M39 60H53';
  const base = id === 'cisco' ? 'M16 24H84V76H16Z' : id === 'kubernetes' ? polygon(7) : 'M19 7H81Q93 7 93 19V81Q93 93 81 93H19Q7 93 7 81V19Q7 7 19 7Z';
  return normalizeSymbol({ name: pretty(name), width: 100, height: 100, label: 'below', paths: [
    { d: base, fill: color, stroke: 'none' },
    { d: detail, fill: 'none', stroke: '#ffffff', width: 3.4 }
  ] });
}

const mergePack = (id, remote) => {
  const used = new Set();
  return [...(native[id] || []), ...remote].filter(item => {
    const key = item.name.toLowerCase().replace(/[\s_-]+/g, '');
    if (used.has(key)) return false;
    used.add(key);
    return true;
  });
};

export async function shapeIndex() {
  if (!index) index = get('index').catch(error => { index = undefined; throw error; });
  const remote = await index;
  return Object.fromEntries(shapePacks.map(({ id }) => [
    id, mergePack(id, (remote[id] || []).map(name => ({ name }))).map(item => pretty(item.name))
  ]));
}

export async function fetchShapePack(id) {
  const definition = shapePacks.find(pack => pack.id === id);
  if (!definition) return [];
  if (!packages.has(id)) packages.set(id, (async () => {
    await shapeIndex();
    const table = await index;
    const remote = Object.hasOwn(table, id) ? await get(id) : [];
    return mergePack(id, remote).map((item, n) => {
      const name = pretty(item.name);
      const defaults = { id: id + '-' + n, pack: id, name };
      if (item.native || item.line) return { ...defaults, ...(item.native && { native: item.native }), ...(item.line && { line: item.line }) };
      const symbol = item.paths ? normalizeSymbol({ ...item, name }) : markFor(name, id);
      return symbol ? { ...defaults, symbol } : null;
    }).filter(Boolean);
  })().catch(error => { packages.delete(id); throw error; }));
  return packages.get(id);
}

export function shapeSize(symbol) {
  if (!symbol) return { width: 120, height: 80 };
  const ratio = Math.max(.25, Math.min(4, symbol.width / symbol.height));
  const largest = symbol.label === 'below' ? 78 : 130;
  return { width: Math.max(28, largest * Math.min(1, ratio)), height: Math.max(28, largest / Math.max(1, ratio)) };
}
