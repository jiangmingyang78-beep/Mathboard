const BoardStore = (() => {
  const DB_NAME = 'whiteboard';
  const DB_VERSION = 1;

  const request = (r) => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const finished = (tx) => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Save was aborted'));
  });

  function indexedDbStore(db) {
    return {
      kind: 'indexeddb',
      list: () => request(db.transaction('boards').objectStore('boards').getAll()),
      async load(id) {
        const record = await request(db.transaction('content').objectStore('content').get(id));
        return record ? record.strokes : [];
      },
      save(meta, strokes) {
        const tx = db.transaction(['boards', 'content'], 'readwrite');
        tx.objectStore('boards').put(meta);
        if (strokes) tx.objectStore('content').put({ id: meta.id, strokes });
        return finished(tx);
      },
      remove(id) {
        const tx = db.transaction(['boards', 'content'], 'readwrite');
        tx.objectStore('boards').delete(id);
        tx.objectStore('content').delete(id);
        return finished(tx);
      },
    };
  }

  const localStore = {
    kind: 'localstorage',
    async list() {
      const all = JSON.parse(localStorage.getItem('wb.boards') || '[]');
      return Array.isArray(all) ? all : [];
    },
    async load(id) {
      return JSON.parse(localStorage.getItem(`wb.board.${id}`) || '[]');
    },
    async save(meta, strokes) {
      if (strokes) localStorage.setItem(`wb.board.${meta.id}`, JSON.stringify(strokes));
      const all = (await this.list()).filter((b) => b.id !== meta.id);
      localStorage.setItem('wb.boards', JSON.stringify([...all, meta]));
    },
    async remove(id) {
      localStorage.removeItem(`wb.board.${id}`);
      localStorage.setItem('wb.boards', JSON.stringify((await this.list()).filter((b) => b.id !== id)));
    },
  };

  async function open() {
    try {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('boards', { keyPath: 'id' });
        r.result.createObjectStore('content', { keyPath: 'id' });
      };
      return indexedDbStore(await request(r));
    } catch {
      return localStore;
    }
  }

  return { open };
})();
