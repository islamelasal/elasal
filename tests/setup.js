// Browser-like globals for running storage.js in Node.
import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';

class MemoryStorage {
  #items = new Map();
  getItem(key) { return this.#items.has(key) ? this.#items.get(key) : null; }
  setItem(key, value) { this.#items.set(key, String(value)); }
  removeItem(key) { this.#items.delete(key); }
  clear() { this.#items.clear(); }
}
Object.defineProperty(globalThis, 'localStorage', {value: new MemoryStorage(), configurable: true, writable: true});

export function freshBrowser() {
  globalThis.indexedDB = new IDBFactory();
  globalThis.localStorage.clear();
}
