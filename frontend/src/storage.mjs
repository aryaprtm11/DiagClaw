const legacyDatabase = 'diagram-ic';
let workspaceDatabase;
const connections = new Map();
function open(name) {
  if (connections.has(name)) return connections.get(name);
  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('diagrams', { keyPath: 'id' });
      request.result.createObjectStore('settings');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  connections.set(name, database);
  database.catch(() => connections.delete(name));
  return database;
}

async function transaction(stores, mode, work, name = workspaceDatabase) {
  if (!name) throw new Error('Sign in to open a local workspace.');
  const db = await open(name);
  return new Promise((resolve, reject) => {
    const job = db.transaction(stores, mode);
    const result = work(job);
    job.oncomplete = () => resolve(typeof result === 'function' ? result() : result?.result);
    job.onabort = () => reject(job.error || new Error('Storage transaction was interrupted.'));
    job.onerror = () => reject(job.error || new Error('Diagram storage is unavailable.'));
  });
}

export const dashboardPreferencesKey = (accountID) => 'diagram-ic-dashboard-' + accountID;

export async function openAccountWorkspace(accountID) {
  const name = 'diagram-ic-account-' + accountID;
  workspaceDatabase = name;
  const migrated = await transaction(['settings'], 'readonly', (job) => job.objectStore('settings').get('imported-legacy'), name);
  if (migrated) return;

  const legacy = await transaction(['diagrams', 'settings'], 'readwrite', (job) => {
    const settings = job.objectStore('settings');
    const owner = settings.get('account-owner');
    let snapshot;
    owner.onsuccess = () => {
      if (owner.result && owner.result !== accountID) return;
      const diagrams = job.objectStore('diagrams').getAll();
      const active = settings.get('active');
      active.onsuccess = () => {
        if (!diagrams.result.length) return;
        settings.put(accountID, 'account-owner');
        snapshot = { diagrams: diagrams.result, active: active.result };
      };
    };
    return () => snapshot;
  }, legacyDatabase);

  await transaction(['diagrams', 'settings'], 'readwrite', (job) => {
    const settings = job.objectStore('settings');
    const store = job.objectStore('diagrams');
    const already = settings.get('imported-legacy');
    already.onsuccess = () => {
      if (already.result) return;
      if (legacy) {
        const active = settings.get('active');
        active.onsuccess = () => {
          if (active.result === undefined && legacy.diagrams.some((diagram) => diagram.id === legacy.active)) {
            settings.put(legacy.active, 'active');
          }
        };
        for (const diagram of legacy.diagrams) {
          const existing = store.get(diagram.id);
          existing.onsuccess = () => { if (!existing.result) store.put(diagram); };
        }
      }
      settings.put(true, 'imported-legacy');
    };
  }, name);
  if (legacy) {
    try {
      const old = localStorage.getItem('diagram-ic-dashboard');
      const key = dashboardPreferencesKey(accountID);
      if (old && !localStorage.getItem(key)) localStorage.setItem(key, old);
    } catch { /* Diagram migration already completed. */ }
  }
}

export const local = {
  setting: key => transaction(['settings'], 'readonly', job => job.objectStore('settings').get(key)),
  setSetting: (key, value) => transaction(['settings'], 'readwrite', job => job.objectStore('settings').put(value, key)),
  seed: (example) => transaction(['diagrams', 'settings'], 'readwrite', (job) => {
    const settings = job.objectStore('settings');
    const diagrams = job.objectStore('diagrams');
    const active = settings.get('active');
    active.onsuccess = () => {
      if (active.result !== undefined) return;
      const count = diagrams.count();
      count.onsuccess = () => {
        if (count.result || !example) return;
        diagrams.add(example);
        settings.put(example.id, 'active');
      };
    };
  }),
  list: () => transaction(['diagrams'], 'readonly', (job) => job.objectStore('diagrams').getAll()),
  get: (id) => transaction(['diagrams'], 'readonly', (job) => job.objectStore('diagrams').get(id)),
  active: () => transaction(['settings'], 'readonly', (job) => job.objectStore('settings').get('active')),
  select: (id) => transaction(['settings'], 'readwrite', (job) => job.objectStore('settings').put(id, 'active')),
  checkpoint: (board, author, summary) => transaction(['settings'], 'readwrite', job => {
    const store = job.objectStore('settings');
    const key = 'history-' + board.id;
    const request = store.get(key);
    request.onsuccess = () => {
      const entry = { at: new Date().toISOString(), author, summary, board, available: true,
        revision: crypto.randomUUID(), size: new Blob([JSON.stringify(board)]).size };
      let bytes = 0;
      const list = [entry, ...(request.result || [])].slice(0,150);
      for (const [index,item] of list.entries()) {
        bytes += item.size;
        if (index >= 30 || bytes > 8*1024*1024) { delete item.board; item.available = false; }
      }
      store.put(list,key);
    };
  }),
  put: (models, activeId) => transaction(['diagrams', 'settings'], 'readwrite', (job) => {
    for (const model of models) job.objectStore('diagrams').put(model);
    if (activeId) job.objectStore('settings').put(activeId, 'active');
  }),
  rename: (id, name) => transaction(['diagrams'], 'readwrite', (job) => {
    const store = job.objectStore('diagrams');
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, name, updatedAt: new Date().toISOString() });
    };
    return request;
  }),
  remove: (id, activeId) => transaction(['diagrams', 'settings'], 'readwrite', (job) => {
    job.objectStore('diagrams').delete(id);
    job.objectStore('settings').delete('history-' + id);
    const settings = job.objectStore('settings');
    const current = settings.get('active');
    current.onsuccess = () => {
      if (current.result === id || current.result === undefined) settings.put(activeId, 'active');
    };
  })
};

export async function cloudRequest(route = '', token = '', options = {}) {
  const response = await fetch('/api/storage' + route, {
    ...options,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(options.body && { 'Content-Type': 'application/json' })
    }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Server storage request failed.');
  return body;
}
