import {DAY, emptyState, normalize, normalizeAuditEntry, today} from './model.js?v=7';

// IndexedDB layout (all values sealed with AES-GCM; the key never leaves memory):
//   vault/state       {salt, generation, revision, sealed}   – the active state
//   snapshots/<id>    {id, kind, revision, created_at, sealed} – daily/manual/before-restore copies (30 days)
//   archive/<id>      {id, count, created_at, sealed}         – older audit entries moved out of the state
const DATABASE = 'elasal-backups-v2';
const VERSION = 3;
const LEGACY_KEYS = ['elasal_state_v2', 'elassal_members', 'elassal_expenses', 'elassal_manager_photo', 'elassal_admin_whatsapp', 'elasal_api_base', 'elasal_mode'];
const FORMAT = 'elasal-encrypted-backup';
const STORES = ['vault', 'snapshots', 'archive'];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let session;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', {keyPath: 'id'});
      if (!db.objectStoreNames.contains('vault')) db.createObjectStore('vault');
      if (!db.objectStoreNames.contains('archive')) db.createObjectStore('archive', {keyPath: 'id'});
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('أغلق أي تبويب قديم للوحة الإدارة وأعد المحاولة.'));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(names, mode, work) {
  const db = await openDB();
  try {
    const tx = db.transaction(names, mode);
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('توقفت عملية الحفظ.'));
    });
    finished.catch(() => {});
    try {
      const result = await work(tx);
      await finished;
      return result;
    } catch (error) {
      try { tx.abort(); } catch {}
      throw error;
    }
  } finally {
    db.close();
  }
}

const getStateRecord = tx => requestResult(tx.objectStore('vault').get('state'));
const getSnapshots = tx => requestResult(tx.objectStore('snapshots').getAll());
const getArchive = tx => requestResult(tx.objectStore('archive').getAll());
const readAll = () => transaction(STORES, 'readonly', async tx => ({
  record: await getStateRecord(tx), rows: await getSnapshots(tx), chunks: await getArchive(tx)
}));
const stateContext = record => 'state:' + record.generation + ':' + record.revision;
const snapshotContext = (row, generation) => 'snapshot:' + generation + ':' + row.id + ':' + row.revision;
const archiveContext = (chunk, generation) => 'archive:' + generation + ':' + chunk.id;
const recent = row => row.created_at > Date.now() - 30 * DAY;
const validRevision = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

function changed() {
  return Error('تغيّرت البيانات في تبويب آخر. حدّث البيانات أو أعد فتح اللوحة.');
}

function requireSession(record) {
  if (!session || record?.generation !== session.generation) throw Error('الجلسة مغلقة أو تغيّرت كلمة المرور. اقفل اللوحة وافتحها من جديد.');
  return session.key;
}

function requireUnchanged(actual, expected) {
  if (actual?.generation !== expected?.generation || actual?.revision !== expected?.revision) throw changed();
}

function toBase64(data) {
  const bytes = new Uint8Array(data);
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== 'string') throw Error('ملف النسخة المشفّرة غير صالح.');
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600_000},
    material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']
  );
}

async function seal(key, value, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv, additionalData: encoder.encode(context)},
    key, encoder.encode(JSON.stringify(value))
  );
  return {iv, ciphertext};
}

async function unseal(key, sealed, context) {
  const bytes = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: sealed.iv, additionalData: encoder.encode(context)},
    key, sealed.ciphertext
  );
  return JSON.parse(decoder.decode(bytes));
}

function legacyState() {
  const saved = localStorage.getItem(LEGACY_KEYS[0]);
  if (saved) {
    const value = JSON.parse(saved);
    // Older builds did not always store a numeric revision; NaN would block every later save.
    return {state: normalize(value.state ?? value), revision: validRevision(value.revision)};
  }
  const members = localStorage.getItem('elassal_members');
  if (!members) return {state: emptyState(), revision: 0};
  return {state: normalize({
    members: JSON.parse(members),
    expenses: JSON.parse(localStorage.getItem('elassal_expenses') || '[]'),
    managerPhoto: localStorage.getItem('elassal_manager_photo') || '',
    adminWhatsApp: localStorage.getItem('elassal_admin_whatsapp') || ''
  }), revision: 0};
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw Error('اختر كلمة مرور من 12 إلى 256 حرفًا.');
  }
}

async function newKey(password) {
  validatePassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {salt, generation: crypto.randomUUID(), key: await derive(password, salt)};
}

async function prepareVault(password, value, snapshots, chunks) {
  const {salt, generation, key} = await newKey(password);
  const record = {salt, generation, revision: validRevision(value.revision)};
  record.sealed = await seal(key, value.state, stateContext(record));
  const encryptedRows = await Promise.all(snapshots.filter(recent).map(async ({state, sealed, ...row}) => ({
    ...row, sealed: await seal(key, state, snapshotContext(row, generation))
  })));
  const encryptedChunks = await Promise.all(chunks.map(async ({entries, sealed, ...chunk}) => ({
    ...chunk, sealed: await seal(key, entries, archiveContext(chunk, generation))
  })));
  return {record, encryptedRows, encryptedChunks, key};
}

async function replaceVault(prepared, expected, originalRows, originalChunks) {
  await transaction(STORES, 'readwrite', async tx => {
    requireUnchanged(await getStateRecord(tx), expected);
    const signatures = values => JSON.stringify(values.map(row => [row.id, row.revision, row.created_at]).sort());
    if (signatures(await getSnapshots(tx)) !== signatures(originalRows)) throw changed();
    if (signatures(await getArchive(tx)) !== signatures(originalChunks)) throw changed();
    tx.objectStore('vault').put(prepared.record, 'state');
    const snapshots = tx.objectStore('snapshots');
    snapshots.clear();
    for (const row of prepared.encryptedRows) snapshots.put(row);
    const archive = tx.objectStore('archive');
    archive.clear();
    for (const chunk of prepared.encryptedChunks) archive.put(chunk);
  });
  session = {key: prepared.key, generation: prepared.record.generation};
}

export const vaultExists = () => transaction(['vault'], 'readonly', getStateRecord).then(Boolean);

export async function unlockVault(password, create = false) {
  if (!globalThis.crypto?.subtle) throw Error('افتح لوحة الإدارة على رابط HTTPS في متصفح حديث.');
  const {record, rows, chunks} = await readAll();
  let value;
  if (create) {
    if (record) throw Error('تم ضبط كلمة مرور في تبويب آخر. حدّث الصفحة.');
    value = legacyState();
    // A brand-new vault cannot decrypt leftovers sealed with a previous (reset) key.
    await replaceVault(await prepareVault(password, value, [], []), undefined, rows, chunks);
  } else {
    if (!record) throw Error('إعداد كلمة المرور مطلوب أولًا.');
    const key = await derive(password, record.salt);
    try {
      value = {state: normalize(await unseal(key, record.sealed, stateContext(record))), revision: record.revision};
    } catch {
      throw Error('تعذر فتح البيانات. تحقّق من كلمة المرور.');
    }
    session = {key, generation: record.generation};
  }
  for (const name of LEGACY_KEYS) localStorage.removeItem(name);
  return value;
}

export function lockVault() { session = undefined; }

// Deletes every record on this device (used when the password is forgotten). Irreversible.
export function resetVault() {
  session = undefined;
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('أغلق أي تبويب آخر للوحة الإدارة ثم أعد المحاولة.'));
  });
}

export async function changeVaultPassword(currentPassword, password) {
  validatePassword(password);
  const {record, rows, chunks} = await readAll();
  const oldKey = requireSession(record);
  const proof = await derive(currentPassword, record.salt);
  let state;
  try { state = await unseal(proof, record.sealed, stateContext(record)); }
  catch { throw Error('كلمة المرور الحالية غير صحيحة.'); }
  const snapshots = await Promise.all(rows.filter(recent).map(async row => ({
    ...row, state: await unseal(oldKey, row.sealed, snapshotContext(row, record.generation))
  })));
  const archive = await Promise.all(chunks.map(async chunk => ({
    ...chunk, entries: await unseal(oldKey, chunk.sealed, archiveContext(chunk, record.generation))
  })));
  await replaceVault(await prepareVault(password, {state, revision: record.revision}, snapshots, archive), record, rows, chunks);
}

export async function readLocal() {
  const record = await transaction(['vault'], 'readonly', getStateRecord);
  const key = requireSession(record);
  return {state: normalize(await unseal(key, record.sealed, stateContext(record))), revision: validRevision(record.revision)};
}

export async function writeLocal(state, revision) {
  const current = await transaction(['vault'], 'readonly', getStateRecord);
  const key = requireSession(current);
  if (current.revision !== revision) throw changed();
  const record = {...current, revision: validRevision(revision) + 1};
  record.sealed = await seal(key, state, stateContext(record));
  await transaction(['vault'], 'readwrite', async tx => {
    requireUnchanged(await getStateRecord(tx), current);
    tx.objectStore('vault').put(record, 'state');
  });
  return record.revision;
}

export async function localBackups() {
  const {record, rows} = await transaction(['vault', 'snapshots'], 'readonly', async tx => ({
    record: await getStateRecord(tx), rows: await getSnapshots(tx)
  }));
  requireSession(record);
  return rows.filter(recent).sort((a, b) => b.created_at - a.created_at);
}

export async function readSnapshot(snapshot) {
  const record = await transaction(['vault'], 'readonly', getStateRecord);
  return unseal(requireSession(record), snapshot.sealed, snapshotContext(snapshot, record.generation));
}

export async function localSnapshot(state, revision, kind = 'daily') {
  const current = await transaction(['vault'], 'readonly', getStateRecord);
  const key = requireSession(current);
  const day = today();
  const id = kind + ':' + day + (kind === 'before-restore' ? ':' + revision : '');
  const row = {id, kind, revision, created_at: Date.now()};
  row.sealed = await seal(key, state, snapshotContext(row, current.generation));
  await transaction(['vault', 'snapshots'], 'readwrite', async tx => {
    const latest = await getStateRecord(tx);
    requireSession(latest);
    if (latest.generation !== current.generation) throw changed();
    if (kind === 'before-restore' && latest.revision !== revision) throw changed();
    const rows = await getSnapshots(tx);
    const stored = rows.find(candidate => candidate.id === id);
    if (stored && stored.revision >= revision && kind === 'daily') return;
    const store = tx.objectStore('snapshots');
    store.put(row);
    for (const old of rows) if (old.id !== id && !recent(old)) store.delete(old.id);
    const extras = rows.filter(old => old.kind !== 'daily' && old.id !== id && recent(old));
    extras.sort((a, b) => b.created_at - a.created_at);
    for (const old of extras.slice(59)) store.delete(old.id);
  });
}

// ---- Audit archive -------------------------------------------------------

export async function archiveAudit(entries) {
  if (!entries.length) return;
  const current = await transaction(['vault'], 'readonly', getStateRecord);
  const key = requireSession(current);
  const chunk = {id: 'audit:' + crypto.randomUUID(), count: entries.length, created_at: Date.now()};
  chunk.sealed = await seal(key, entries, archiveContext(chunk, current.generation));
  await transaction(['vault', 'archive'], 'readwrite', async tx => {
    const latest = await getStateRecord(tx);
    if (latest?.generation !== current.generation) throw changed();
    tx.objectStore('archive').put(chunk);
  });
}

export async function readArchive() {
  const {record, chunks} = await transaction(['vault', 'archive'], 'readonly', async tx => ({
    record: await getStateRecord(tx), chunks: await getArchive(tx)
  }));
  const key = requireSession(record);
  const byId = new Map();
  for (const chunk of chunks) {
    for (const entry of await unseal(key, chunk.sealed, archiveContext(chunk, record.generation))) byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
}

// Adds archived entries from a restored backup, skipping ones already stored or still in the active state.
export async function mergeArchive(entries, activeAudit = []) {
  if (!Array.isArray(entries) || !entries.length) return 0;
  const known = new Set([...(await readArchive()).map(entry => entry.id), ...activeAudit.map(entry => entry.id)]);
  const fresh = [];
  for (const entry of entries) {
    const value = normalizeAuditEntry(entry);
    if (!known.has(value.id)) { known.add(value.id); fresh.push(value); }
  }
  await archiveAudit(fresh);
  return fresh.length;
}

// ---- Backup files --------------------------------------------------------

export async function exportEncrypted(state, archive = []) {
  const record = await transaction(['vault'], 'readonly', getStateRecord);
  const key = requireSession(record);
  const {iv, ciphertext} = await seal(key, {state, archive}, FORMAT + ':2');
  return {format: FORMAT, version: 2, created_at: new Date().toISOString(), salt: toBase64(record.salt), iv: toBase64(iv), data: toBase64(ciphertext)};
}

// Returns {state, archive} for encrypted files (v1 files contain only the state),
// the input itself for legacy plain files, or null when the password prompt is cancelled.
export async function decryptBackup(backup, readPassword) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw Error('ملف النسخة غير صالح.');
  if (backup.format !== FORMAT) return backup;
  if (![1, 2].includes(backup.version)) throw Error('إصدار النسخة المشفّرة غير مدعوم.');
  const record = await transaction(['vault'], 'readonly', getStateRecord);
  const current = requireSession(record);
  const salt = fromBase64(backup.salt);
  const sealed = {iv: fromBase64(backup.iv), ciphertext: fromBase64(backup.data)};
  if (salt.length !== 16 || sealed.iv.length !== 12) throw Error('ملف النسخة المشفّرة غير صالح.');
  const context = FORMAT + ':' + backup.version;
  let value;
  try {
    if (backup.salt === toBase64(record.salt)) value = await unseal(current, sealed, context);
    else {
      const password = await readPassword();
      if (password === null || password === undefined) return null;
      value = await unseal(await derive(password, salt), sealed, context);
    }
  } catch {
    throw Error('تعذر فتح النسخة. تحقّق من كلمة مرور النسخة وسلامة الملف.');
  }
  return backup.version === 1 ? {state: value, archive: []} : value;
}

// ---- Browser storage health ---------------------------------------------

export async function storageHealth() {
  const storage = globalThis.navigator?.storage;
  const result = {persisted: null, usage: null, quota: null};
  try { if (storage?.persisted) result.persisted = await storage.persisted(); } catch {}
  try { if (storage?.estimate) Object.assign(result, await storage.estimate()); } catch {}
  return result;
}

export async function requestPersistence() {
  try { return await globalThis.navigator?.storage?.persist?.() ?? null; } catch { return null; }
}
