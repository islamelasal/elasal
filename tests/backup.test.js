// backup.js (password-encrypted files) and the pure parts of db.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {freshBrowser} from './setup.js';
import {daysBetween, emptyState} from '../model.js?v=7';
import {decryptBackup, encryptBackup, validateBackupPassword} from '../backup.js?v=7';
import {exportEncrypted, lockVault, unlockVault, writeLocal} from '../storage.js?v=7';
import {friendlyError, memberFromRow} from '../db.js?v=7';

const state = () => ({...emptyState(), adminWhatsApp: '01000000000'});

test('encrypt/decrypt round trip with retry after a wrong password', async () => {
  assert.throws(() => validateBackupPassword('short'), /12 حرفًا/);
  const file = await encryptBackup({state: state(), archive: []}, 'backup password 1');
  assert.equal(file.format, 'elasal-encrypted-backup');
  assert.equal(file.version, 2);
  assert.doesNotMatch(JSON.stringify(file), /01000000000/, 'contents are encrypted');
  const answers = ['wrong one', 'backup password 1'];
  const retries = [];
  const value = await decryptBackup(file, async retry => { retries.push(retry); return answers.shift(); });
  assert.deepEqual(retries, [false, true]);
  assert.equal(value.state.adminWhatsApp, '01000000000');
  await assert.rejects(decryptBackup(file, async () => 'always wrong'), /تعذر فتح النسخة/);
  assert.equal(await decryptBackup(file, async () => null), null, 'cancel returns null');
  const plain = {members: []};
  assert.equal(await decryptBackup(plain, async () => 'x'), plain, 'plain legacy files pass through');
});

test('files downloaded from the old local-only dashboard still open', async () => {
  lockVault();
  freshBrowser();
  await unlockVault('old dashboard password', true);
  await writeLocal(state(), 0);
  const legacyFile = await exportEncrypted(state(), [{id: 'a', action: 'x', subject: '', at: '2025-01-01T00:00:00.000Z'}]);
  lockVault();
  const value = await decryptBackup(legacyFile, async () => 'old dashboard password');
  assert.equal(value.state.adminWhatsApp, '01000000000');
  assert.equal(value.archive.length, 1);
});

test('database rows map to the dashboard member shape', () => {
  const m = memberFromRow({
    id: 7, name: 'يوسف', phone: '010', photo: '', notes: 'x', user_id: null, created_at: '2026-01-01T00:00:00Z',
    subscription_id: 3, package_type: 'p8', start_date: '2026-01-01', end_date: '2026-01-31', validity_days: 30,
    total_sessions: 8, remaining_sessions: 5, carried_sessions: 0, price: '2800.00', debt_carried: 0, paid: 1000, remaining: '1800.00'
  });
  assert.deepEqual([m.id, m.startDate, m.validityDays, m.totalPrice, m.remaining, m.remainingSessions], [7, '2026-01-01', 30, 2800, 1800, 5]);
  assert.equal(daysBetween(m.startDate, m.endDate), m.validityDays);
  const none = memberFromRow({id: 8, name: 'x', phone: '1', created_at: '2026-02-01T00:00:00Z', subscription_id: null});
  assert.equal(none.remainingSessions, 0, 'a member without an active subscription shows as expired');
});

test('errors are translated to clear Arabic messages', () => {
  assert.match(friendlyError({message: 'Invalid login credentials', status: 400}).message, /غير صحيحة/);
  assert.match(friendlyError({message: 'Could not find the function public.admin_attend', code: 'PGRST202'}).message, /schema\.sql/);
  assert.match(friendlyError({message: 'permission denied for table members', code: '42501'}).message, /صلاحية/);
  assert.match(friendlyError({message: 'الاشتراك منتهٍ؛ جدّد الاشتراك.', code: '22023'}).message, /الاشتراك منتهٍ/);
  assert.match(friendlyError(new TypeError('Failed to fetch')).message, /الإنترنت/);
  assert.match(friendlyError({message: 'JWT expired', code: 'PGRST301'}).message, /انتهت الجلسة/);
});
