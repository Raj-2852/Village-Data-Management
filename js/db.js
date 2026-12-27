/**
 * IndexedDB Offline Storage Wrapper
 * Stores: villages, members, customColumns, settings
 */
const DB_NAME = 'VillageHouseholdDB';
const DB_VERSION = 1;
const DEFAULT_CLOUD_DB_URL = 'https://village-data-sync.krjh1998.workers.dev';

const dbHelper = {
  db: null,
  cloudUrl: DEFAULT_CLOUD_DB_URL,

  getCloudUrl() {
    return (localStorage.getItem('cloudDbUrl') || this.cloudUrl || DEFAULT_CLOUD_DB_URL).replace(/\/+$/, '');
  },

  _getPendingQueue() {
    try {
      return JSON.parse(localStorage.getItem('pendingCloudSync') || '[]');
    } catch {
      return [];
    }
  },

  _savePendingQueue(queue) {
    try {
      localStorage.setItem('pendingCloudSync', JSON.stringify(queue));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cloud-sync-queue-changed', { detail: { count: queue.length } }));
      }
    } catch (err) {
      console.warn('Failed to save pendingCloudSync queue:', err);
    }
  },

  getPendingCount() {
    return this._getPendingQueue().length;
  },

  _enqueuePending(op) {
    const queue = this._getPendingQueue();
    queue.push(op);
    this._savePendingQueue(queue);
  },

  async flushPendingSync() {
    const queue = this._getPendingQueue();
    if (queue.length === 0) return true;
    const baseUrl = this.getCloudUrl();
    if (!baseUrl) return false;

    const remaining = [];
    for (let i = 0; i < queue.length; i++) {
      const op = queue[i];
      try {
        const endpoint = op.type === 'delete' ? '/api/delete' : '/api/upsert';
        const body = op.type === 'delete'
          ? { store: op.store, key: op.key }
          : { store: op.store, item: op.item };
        const res = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (!res.ok) {
          remaining.push(op);
        }
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }
    this._savePendingQueue(remaining);
    return remaining.length === 0;
  },

  async syncUpsert(storeName, item) {
    try {
      const baseUrl = this.getCloudUrl();
      if (!baseUrl) return false;
      const res = await fetch(`${baseUrl}/api/upsert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ store: storeName, item })
      });
      if (!res.ok) {
        this._enqueuePending({ type: 'upsert', store: storeName, item });
        return false;
      }
      return true;
    } catch (err) {
      console.warn('Cloudflare syncUpsert failed (offline or network error), queued for auto-sync:', err);
      this._enqueuePending({ type: 'upsert', store: storeName, item });
      return false;
    }
  },

  async syncDelete(storeName, key) {
    try {
      const baseUrl = this.getCloudUrl();
      if (!baseUrl) return false;
      const res = await fetch(`${baseUrl}/api/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ store: storeName, key })
      });
      if (!res.ok) {
        this._enqueuePending({ type: 'delete', store: storeName, key });
        return false;
      }
      return true;
    } catch (err) {
      console.warn('Cloudflare syncDelete failed (offline or network error), queued for auto-sync:', err);
      this._enqueuePending({ type: 'delete', store: storeName, key });
      return false;
    }
  },

  async syncAllToCloud() {
    try {
      const baseUrl = this.getCloudUrl();
      if (!baseUrl) return false;
      await this.flushPendingSync();
      const [villages, members, customColumns, settings] = await Promise.all([
        this.getAll('villages'),
        this.getAll('members'),
        this.getAll('customColumns'),
        this.getAll('settings')
      ]);
      const res = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ villages, members, customColumns, settings })
      });
      return res.ok;
    } catch (err) {
      console.warn('Cloudflare syncAllToCloud failed:', err);
      return false;
    }
  },

  async pullFromCloud() {
    try {
      const baseUrl = this.getCloudUrl();
      if (!baseUrl) return false;
      const res = await fetch(`${baseUrl}/api/sync?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      if (!data.ok) return false;

      const replaceLocalStore = (storeName, items) => {
        if (!Array.isArray(items)) return Promise.resolve();
        return new Promise((resolve, reject) => {
          const tx = this.db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          store.clear();
          for (const item of items) store.put(item);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      };

      await Promise.all([
        replaceLocalStore('villages', data.villages),
        replaceLocalStore('members', data.members),
        replaceLocalStore('customColumns', data.customColumns),
        replaceLocalStore('settings', data.settings)
      ]);
      return true;
    } catch (err) {
      console.warn('Cloudflare pullFromCloud failed:', err);
      return false;
    }
  },

  init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('villages')) {
          db.createObjectStore('villages', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('members')) {
          const memberStore = db.createObjectStore('members', { keyPath: 'id' });
          memberStore.createIndex('villageId', 'villageId', { unique: false });
          memberStore.createIndex('familyId', 'familyId', { unique: false });
        }
        if (!db.objectStoreNames.contains('customColumns')) {
          db.createObjectStore('customColumns', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };

      request.onerror = (e) => reject(e.target.error);
    });
  },

  getAll(storeName) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  },

  put(storeName, item) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(item);
      req.onsuccess = async () => {
        await this.syncUpsert(storeName, item);
        resolve(item);
      };
      req.onerror = () => reject(req.error);
    });
  },

  delete(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(key);
      req.onsuccess = async () => {
        await this.syncDelete(storeName, key);
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
  },

  clearStore(storeName) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  },

  async getSetting(key, defaultValue = null) {
    const all = await this.getAll('settings');
    const found = all.find((s) => s.key === key);
    return found ? found.value : defaultValue;
  },

  async setSetting(key, value) {
    if (key === 'cloudDbUrl') {
      if (value) {
        localStorage.setItem('cloudDbUrl', value);
      } else {
        localStorage.removeItem('cloudDbUrl');
      }
    }
    return this.put('settings', { key, value });
  }
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    dbHelper.flushPendingSync();
  });

  // Silent background auto-sync every 4 seconds when online (non-overlapping)
  let _autoSyncInProgress = false;
  setInterval(async () => {
    if (_autoSyncInProgress || !navigator.onLine) return;
    if (dbHelper.getPendingCount() === 0) return;
    _autoSyncInProgress = true;
    try {
      await dbHelper.flushPendingSync();
    } catch {
      // Silent retry on next interval
    } finally {
      _autoSyncInProgress = false;
    }
  }, 4000);
}
