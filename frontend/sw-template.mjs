const APP = /* SHELL_ASSETS */ [];
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('diagram-ic-offline', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('assets');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(mode, work) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const job = db.transaction('assets', mode);
    const result = work(job.objectStore('assets'));
    job.oncomplete = () => resolve(result?.result);
    job.onabort = () => reject(job.error);
  });
}

async function snapshot(path, response) {
  if (!response.ok) throw new Error('App asset could not be loaded.');
  const headers = [...response.headers].filter(([name]) => !['content-encoding', 'content-length'].includes(name));
  return [path, { headers, body: await response.arrayBuffer() }];
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const assets = await Promise.all(APP.map(async (path) => snapshot(path, await fetch(path, { cache: 'reload' }))));
    await transaction('readwrite', (store) => {
      for (const [path, asset] of assets) store.put(asset, path);
    });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !APP.includes(url.pathname)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(event.request);
      if (response.ok) {
        await snapshot(url.pathname, response.clone()).then(([path, asset]) => {
          return transaction('readwrite', (store) => store.put(asset, path));
        }).catch(() => {});
      }
      return response;
    } catch {
      const stored = await transaction('readonly', (store) => store.get(url.pathname));
      return stored ? new Response(stored.body, { headers: stored.headers }) : Response.error();
    }
  })());
});
