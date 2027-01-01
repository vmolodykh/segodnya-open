const CACHE = 'segodnya-v1-1-16-b144';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' }))))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('segodnya-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
function scopeStore(mode, action) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('segodnya-push-scope', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, transaction = db.transaction('settings', mode), operation = action(transaction.objectStore('settings'));
      operation.onerror = () => reject(operation.error);
      transaction.oncomplete = () => { const result = operation.result; db.close(); resolve(result); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  });
}
self.addEventListener('message', event => {
  if (event.data?.type === 'VERIFY_REMINDER_ACTION' && event.ports[0]) event.waitUntil((async () => {
    const { proof, id, scope, at, action } = event.data;
    const stored = await scopeStore('readonly', store => store.get('pendingReminderAction'));
    const valid = !!stored && stored.expires > Date.now() && stored.proof === proof
      && stored.id === id && stored.scope === scope && stored.at === at && stored.action === action;
    if (valid) await scopeStore('readwrite', store => store.delete('pendingReminderAction'));
    event.ports[0].postMessage(valid);
  })());
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'SET_PUSH_SCOPE') event.waitUntil((async () => {
    const uid = typeof event.data.uid === 'string' ? event.data.uid : null;
    const current = await scopeStore('readonly', store => store.get('uid'));
    await scopeStore('readwrite', store => { if (current !== uid) store.delete('notificationsEnabled'); store.put(uid, 'uid'); return store.get('uid'); });
  })());
  if (event.data?.type === 'SET_NOTIFICATION_ENABLED' && typeof event.data.enabled === 'boolean') event.waitUntil((async () => {
    const current = await scopeStore('readonly', store => store.get('uid'));
    if (current === (typeof event.data.uid === 'string' ? event.data.uid : null)) await scopeStore('readwrite', store => store.put(event.data.enabled, 'notificationsEnabled'));
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== 'GET') return;
  if (['/version.json', '/release.json', '/push-config.json'].includes(url.pathname)) { event.respondWith(fetch(event.request, { cache: 'no-store' })); return; }
  if (event.request.mode === 'navigate') { event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(() => caches.match(/^\/download\/?$/.test(url.pathname) ? './download.html' : './index.html'))); return; }
  if (url.pathname.startsWith('/downloads/')) return;
  event.respondWith(caches.match(event.request, { ignoreVary: true }).then(cached => cached || fetch(event.request).then(async response => {
    if (response.ok) { const copy = response.clone(); await (await caches.open(CACHE)).put(event.request, copy); }
    return response;
  })));
});
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload; try { payload = event.data?.json(); } catch { return; }
    if (!payload || typeof payload.reminderId !== 'string') return;
    const uid = await scopeStore('readonly', store => store.get('uid'));
    if (!uid || uid !== payload.uid) return;
    if (await scopeStore('readonly', store => store.get('notificationsEnabled')) === false) return;
    const title = typeof payload.title === 'string' ? payload.title.slice(0, 10000) : 'Напоминание';
    const at = Number(payload.at) || 0;
    const params = new URLSearchParams({ reminder: payload.reminderId, scope: uid, at: String(at) });
    const actions = at && !payload.reminderId.startsWith('calendar:') ?
      [{ action: 'done', title: 'Сделано' }, { action: 'snooze', title: 'Отложить' }] : [];
    await self.registration.showNotification('Сегодня · напоминание', { body: title,
      tag: `reminder:${payload.reminderId}:${Number(payload.at) || 0}`, icon: '/icon-192.png',
      actions, data: { reminderId: payload.reminderId, url: `/?${params}` } });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const requested = new URL(event.notification.data?.url || '/', location.origin); if (requested.origin !== location.origin) return;
    if (event.action === 'done' || event.action === 'snooze') {
      const params = requested.searchParams;
      const proof = crypto.randomUUID();
      await scopeStore('readwrite', store => store.put({ proof, id: params.get('reminder'), scope: params.get('scope'),
        at: params.get('at'), action: event.action, expires: Date.now() + 600000 }, 'pendingReminderAction'));
      params.set('action', event.action);
      params.set('proof', proof);
    }
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === location.origin);
    if (existing) { await existing.navigate(requested.href); await existing.focus(); } else await self.clients.openWindow(requested.href);
  })());
});
