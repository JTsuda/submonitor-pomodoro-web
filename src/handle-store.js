// 選んだファイルのハンドルを残す。ハンドルはlocalStorageに入らないので、IndexedDBを使う。

const STORE = 'handles';
const KEY = 'plan';

const finished = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function withStore(mode, action) {
  const opening = indexedDB.open('submonitor-pomodoro', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const database = await finished(opening);
  try {
    return await finished(action(database.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    database.close();
  }
}

export const loadHandle = async () => (await withStore('readonly', (store) => store.get(KEY))) ?? null;
export const saveHandle = (handle) => withStore('readwrite', (store) => store.put(handle, KEY));
export const deleteHandle = () => withStore('readwrite', (store) => store.delete(KEY));
