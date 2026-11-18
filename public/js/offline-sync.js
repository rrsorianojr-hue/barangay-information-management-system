// IndexedDB Offline Storage & Auto-Sync Engine for Barangay Staff (Android, iOS & Laptop)
(function () {
  const DB_NAME = 'bims_offline_db';
  const DB_VERSION = 1;

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('sitios')) db.createObjectStore('sitios', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('households')) db.createObjectStore('households', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('residents')) db.createObjectStore('residents', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'client_uuid' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGetAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbReplaceAll(storeName, rows) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      (rows || []).forEach((r) => store.put(r));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function makeUUID() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'off-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  let syncInProgress = false;

  const BimsOffline = {
    async downloadResources() {
      if (!navigator.onLine) throw new Error('You must be online first to download barangay resources.');
      const res = await fetch('/api/offline/bootstrap', { credentials: 'same-origin' });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        throw new Error('Session expired or server unavailable. Please sign in while online first.');
      }
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to download offline resources.');

      await idbReplaceAll('sitios', data.sitios);
      await idbReplaceAll('households', data.households);
      await idbReplaceAll('residents', data.residents);
      await idbPut('meta', {
        key: 'bootstrap_info',
        downloaded_at: data.downloaded_at,
        barangay: data.barangay,
        user: data.user,
        custom_fields: data.custom_fields || [],
        counts: {
          sitios: (data.sitios || []).length,
          households: (data.households || []).length,
          residents: (data.residents || []).length,
        },
      });

      // Pre-cache the offline app HTML page so opening it offline works immediately
      if ('caches' in window) {
        try {
          const cache = await caches.open('bims-offline-v2');
          await cache.add('/offline-app');
        } catch (e) { /* ignore */ }
      }

      window.dispatchEvent(new CustomEvent('bims-offline-updated'));
      return data;
    },

    async getBootstrapInfo() {
      return idbGet('meta', 'bootstrap_info');
    },

    async getSitios() {
      return idbGetAll('sitios');
    },

    async getHouseholds() {
      return idbGetAll('households');
    },

    async getResidents() {
      return idbGetAll('residents');
    },

    async getOutbox() {
      const items = await idbGetAll('outbox');
      return items.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    },

    async enqueue(type, label, payload) {
      const item = {
        client_uuid: makeUUID(),
        type,
        label,
        payload,
        created_at: new Date().toISOString(),
        status: 'pending',
        error: null,
      };
      await idbPut('outbox', item);

      // Optimistically reflect new/updated resident in local IndexedDB list immediately
      if (type === 'resident_create') {
        const localResidents = await idbGetAll('residents');
        localResidents.unshift({
          id: 'local-' + item.client_uuid,
          ...payload,
          status: 'active',
          _pending_sync: true,
        });
        await idbReplaceAll('residents', localResidents);
      } else if (type === 'resident_update' && payload.id) {
        const existing = await idbGet('residents', Number(payload.id)) || await idbGet('residents', payload.id);
        if (existing) {
          await idbPut('residents', { ...existing, ...payload, _pending_sync: true });
        }
      }

      window.dispatchEvent(new CustomEvent('bims-offline-updated'));

      // If currently online, trigger immediate auto-sync
      if (navigator.onLine) {
        this.syncNow().catch(() => {});
      }
      return item;
    },

    async removeOutboxItem(uuid) {
      await idbDelete('outbox', uuid);
      window.dispatchEvent(new CustomEvent('bims-offline-updated'));
    },

    async syncNow() {
      if (syncInProgress || !navigator.onLine) return { synced: 0, failed: 0 };
      const outbox = await this.getOutbox();
      if (!outbox.length) return { synced: 0, failed: 0 };

      syncInProgress = true;
      window.dispatchEvent(new CustomEvent('bims-sync-state', { detail: { syncing: true } }));

      let synced = 0;
      let failed = 0;

      try {
        const res = await fetch('/api/offline/sync', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: outbox }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          throw new Error('Cannot sync right now (please ensure you are signed in).');
        }
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Sync failed.');

        for (const r of (data.results || [])) {
          if (r.ok) {
            await idbDelete('outbox', r.client_uuid);
            synced++;
          } else {
            const orig = outbox.find((x) => x.client_uuid === r.client_uuid);
            if (orig) {
              orig.status = 'error';
              orig.error = r.error || 'Server rejected record';
              await idbPut('outbox', orig);
            }
            failed++;
          }
        }

        if (synced > 0) {
          await this.downloadResources().catch(() => {});
        }
      } finally {
        syncInProgress = false;
        window.dispatchEvent(new CustomEvent('bims-sync-state', { detail: { syncing: false, synced, failed } }));
        window.dispatchEvent(new CustomEvent('bims-offline-updated'));
      }

      return { synced, failed };
    },
  };

  window.BimsOffline = BimsOffline;

  // Auto-sync whenever connection comes back
  window.addEventListener('online', () => {
    BimsOffline.syncNow().catch(() => {});
  });

  // Periodic check every 30 seconds when online in case queued items remain
  setInterval(() => {
    if (navigator.onLine) BimsOffline.syncNow().catch(() => {});
  }, 30000);
})();