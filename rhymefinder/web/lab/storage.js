const DATABASE_NAME = "lab";
let databasePromise = null;

function openDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("takes", { keyPath: "id" });
      request.result.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return databasePromise;
}

/**
 * Exécute une opération IndexedDB.
 * @param {string} storeName
 * @param {string} method méthode de IDBObjectStore
 * @param {...*} parameters
 * @returns {Promise<*>}
 */
async function runRequest(storeName, method, ...parameters) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName, "readwrite").objectStore(storeName)[method](...parameters);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const readTakes = () => runRequest("takes", "getAll");
export const writeTake = (take) => runRequest("takes", "put", take);
export const deleteTake = (id) => runRequest("takes", "delete", id);
export const clearTakes = () => runRequest("takes", "clear");
export const readBeatFile = () => runRequest("files", "get", "beat");
export const clearBeatFile = () => runRequest("files", "delete", "beat");

/**
 * @param {{name: string, bytes: ArrayBuffer}} file
 * @returns {Promise<void>}
 */
export const writeBeatFile = (file) => runRequest("files", "put", file, "beat");
