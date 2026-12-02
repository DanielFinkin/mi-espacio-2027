/**
 * Mi Espacio 2027 - Capa de Persistencia Local IndexedDB
 * Wrapper modular basado en Promises con soporte de migraciones y transacciones seguras.
 */

import { DB_NAME, CURRENT_DB_VERSION, MIGRATIONS, STORES } from './schemas.js';

let dbInstance = null;

/**
 * Abre o inicializa la base de datos IndexedDB aplicando las migraciones requeridas.
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase() {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }

  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB no está soportado en este entorno.'));
    }

    const request = indexedDB.open(DB_NAME, CURRENT_DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      const oldVersion = event.oldVersion || 0;
      const newVersion = event.newVersion || CURRENT_DB_VERSION;

      console.info(`[IndexedDB] Actualizando esquema de v${oldVersion} a v${newVersion}...`);

      for (let version = oldVersion + 1; version <= newVersion; version++) {
        if (typeof MIGRATIONS[version] === 'function') {
          console.info(`[IndexedDB] Ejecutando migración para versión ${version}...`);
          MIGRATIONS[version](db, event.target.transaction);
        }
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      
      // Manejar cierres inesperados (ej. base de datos bloqueada o eliminada por el sistema)
      dbInstance.onversionchange = () => {
        dbInstance.close();
        dbInstance = null;
        console.warn('[IndexedDB] Conexión cerrada por cambio de versión concurrente.');
      };

      dbInstance.onclose = () => {
        dbInstance = null;
        console.warn('[IndexedDB] Conexión cerrada.');
      };

      resolve(dbInstance);
    };

    request.onerror = (event) => {
      console.error('[IndexedDB] Error al abrir la base de datos:', event.target.error);
      reject(event.target.error);
    };

    request.onblocked = () => {
      console.warn('[IndexedDB] Apertura bloqueada por otra pestaña abierta.');
    };
  });
}

/**
 * Cierra formalmente la conexión activa a IndexedDB (útil para pruebas o reinicios).
 */
export function closeDatabase() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/**
 * Ejecuta una transacción genérica sobre uno o más almacenes.
 * @param {string|string[]} storeNames 
 * @param {'readonly'|'readwrite'} mode 
 * @param {Function} callback 
 * @returns {Promise<any>}
 */
export async function executeTransaction(storeNames, mode, callback) {
  const db = await openDatabase();
  const stores = Array.isArray(storeNames) ? storeNames : [storeNames];

  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result = undefined;

    tx.oncomplete = () => resolve(result);
    tx.onerror = (event) => reject(event.target.error);
    tx.onabort = (event) => reject(event.target.error || new Error('Transacción abortada.'));

    try {
      result = callback(tx);
    } catch (err) {
      tx.abort();
      reject(err);
    }
  });
}

/**
 * Obtiene un registro por su clave primaria.
 * @param {string} storeName 
 * @param {string|number} key 
 * @returns {Promise<any>}
 */
export async function getById(storeName, key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(key);

    request.onsuccess = () => resolve(request.result || null);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Obtiene todos los registros de un almacén.
 * @param {string} storeName 
 * @returns {Promise<any[]>}
 */
export async function getAll(storeName) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Consulta registros utilizando un índice.
 * @param {string} storeName 
 * @param {string} indexName 
 * @param {IDBKeyRange|any} query 
 * @returns {Promise<any[]>}
 */
export async function getByIndex(storeName, indexName, query) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    const request = index.getAll(query);

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Inserta o actualiza un registro.
 * @param {string} storeName 
 * @param {object} item 
 * @returns {Promise<string|number>} Clave del registro guardado
 */
export async function putItem(storeName, item) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(item);

    request.onsuccess = () => resolve(request.result);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Inserta o actualiza múltiples registros en una sola transacción atómica.
 * @param {string} storeName 
 * @param {object[]} items 
 * @returns {Promise<void>}
 */
export async function putBatch(storeName, items) {
  if (!items || items.length === 0) return Promise.resolve();
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);

    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);

    for (const item of items) {
      store.put(item);
    }
  });
}

/**
 * Elimina un registro por su clave primaria.
 * @param {string} storeName 
 * @param {string|number} key 
 * @returns {Promise<void>}
 */
export async function deleteItem(storeName, key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(key);

    request.onsuccess = () => resolve();
    request.onerror = (e) => reject(e.target.error);
  });
}

export { STORES };
