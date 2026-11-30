// Password-encrypted backup files (AES-GCM 256, key from PBKDF2-SHA256 600k iterations).
// Same file format as the old local-only dashboard ("elasal-encrypted-backup" v1/v2), so files
// downloaded before the move to Supabase can still be opened and uploaded.

export const BACKUP_FORMAT = 'elasal-encrypted-backup';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(data) {
  const bytes = new Uint8Array(data);
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192) binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
}
function fromBase64(value) {
  if (typeof value !== 'string') throw Error('ملف النسخة المشفّرة غير صالح.');
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}
async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600_000},
    material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

export function validateBackupPassword(password) {
  if (typeof password !== 'string' || password.length < 12) throw Error('كلمة مرور النسخة يجب أن تكون 12 حرفًا على الأقل.');
  if (password.length > 256) throw Error('كلمة مرور النسخة طويلة جدًا.');
}

// value = {state, archive}
export async function encryptBackup(value, password) {
  validateBackupPassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: encoder.encode(BACKUP_FORMAT + ':2')},
    key, encoder.encode(JSON.stringify(value)));
  return {format: BACKUP_FORMAT, version: 2, created_at: new Date().toISOString(), salt: toBase64(salt), iv: toBase64(iv), data: toBase64(ciphertext)};
}

// Returns {state, archive} for encrypted files, the input itself for legacy plain JSON files,
// or null when the password prompt is cancelled. readPassword() may be called again after a wrong password.
export async function decryptBackup(backup, readPassword, attempts = 3) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw Error('ملف النسخة غير صالح.');
  if (backup.format !== BACKUP_FORMAT) return backup;
  if (![1, 2].includes(backup.version)) throw Error('إصدار النسخة المشفّرة غير مدعوم.');
  const salt = fromBase64(backup.salt), iv = fromBase64(backup.iv), data = fromBase64(backup.data);
  if (salt.length !== 16 || iv.length !== 12) throw Error('ملف النسخة المشفّرة غير صالح.');
  for (let attempt = 1; ; attempt++) {
    const password = await readPassword(attempt > 1);
    if (password === null || password === undefined) return null;
    try {
      const bytes = await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: encoder.encode(BACKUP_FORMAT + ':' + backup.version)},
        await derive(password, salt), data);
      const value = JSON.parse(decoder.decode(bytes));
      return backup.version === 1 ? {state: value, archive: []} : value;
    } catch {
      if (attempt >= attempts) throw Error('تعذر فتح النسخة. تحقّق من كلمة مرور النسخة وسلامة الملف.');
    }
  }
}
