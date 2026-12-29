import { normalize } from './core.mjs';

const collections = ['icons', 'nodes', 'edges', 'groups', 'notes', 'objects'];
const properties = ['name', 'description', 'grid', 'arrows', 'font'];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function fieldChanges(previous, current, keys) {
  const changed = keys.filter((key) => !equal(previous[key], current[key]));
  return {
    values: Object.fromEntries(changed.map((key) => [key, current[key]])),
    expected: Object.fromEntries(changed.map((key) => [key, previous[key]]))
  };
}

export function boardChanges(previous, current, checked = false) {
  const changes = [];
  const root = fieldChanges(previous, current, properties);
  if (Object.keys(root.values).length) {
    changes.push({ kind: 'diagram', action: 'patch', values: root.values, ...(checked && { expected: root.expected }) });
  }
  for (const kind of collections) {
    const before = new Map((previous[kind] || []).map((item) => [item.id, item]));
    const after = new Map((current[kind] || []).map((item) => [item.id, item]));
    for (const [id, currentItem] of after) {
      const { id: _, ...values } = currentItem;
      const former = before.get(id);
      if (!former) changes.push({ kind, id, action: 'add', values });
      else {
        const fields = fieldChanges(former, currentItem, Object.keys(values));
        if (Object.keys(fields.values).length) changes.push({
          kind, id, action: 'patch', values: fields.values, ...(checked && { expected: fields.expected })
        });
      }
    }
    for (const [id, item] of before) {
      if (!after.has(id)) changes.push({ kind, id, action: 'delete', ...(checked && { expected: item }) });
    }
  }
  return changes;
}

export function boardUndo(model, inverse) {
  const changes = [];
  for (const { expected, ...change } of inverse) {
    const entry = change.kind === 'diagram' ? model : model[change.kind]?.find(({ id }) => id === change.id);
    if (change.action === 'add') {
      if (!entry) changes.push(change);
    } else if (entry && change.action === 'delete') {
      if (matchesFields(entry, expected)) changes.push({ ...change, expected });
    } else if (entry) {
      const values = matchingValues(entry, change.values, expected);
      if (Object.keys(values).length) changes.push({ ...change, values, expected });
    }
  }
  return changes;
}

function matchesFields(entry, expected = {}) {
  return Object.entries(expected).every(([key, value]) => equal(entry[key], value));
}

function matchingValues(entry, values, expected) {
  if (!expected) return values;
  return Object.fromEntries(Object.entries(values).filter(([key]) => !Object.hasOwn(expected, key) || equal(entry[key], expected[key])));
}

export function applyBoardChanges(model, changes) {
  const next = structuredClone(model);
  for (const { kind, id, action, values, expected } of changes) {
    if (kind === 'diagram') {
      const patch = matchingValues(next, values, expected);
      for (const key of properties) {
        if (Object.hasOwn(patch, key)) next[key] = patch[key];
      }
      continue;
    }
    if (!collections.includes(kind) || !Array.isArray(next[kind])) continue;
    const index = next[kind].findIndex((entry) => entry.id === id);
    const entry = next[kind][index];
    if (action === 'add' && index === -1) next[kind].push({ ...values, id });
    if (action === 'delete' && entry && matchesFields(entry, expected)) next[kind].splice(index, 1);
    if (action === 'patch' && entry) next[kind][index] = { ...entry, ...matchingValues(entry, values, expected), id };
  }
  return normalize(next);
}
