import test from 'node:test';
import assert from 'node:assert/strict';
import {freshBrowser} from './setup.js';
import {emptyState} from '../model.js?v=7';
import {
  archiveAudit, changeVaultPassword, decryptBackup, exportEncrypted, localBackups, localSnapshot, lockVault,
  mergeArchive, readArchive, readLocal, readSnapshot, resetVault, unlockVault, vaultExists, writeLocal
} from '../storage.js?v=7';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'another long password';
const sample = () => ({...emptyState(), adminWhatsApp: '01000000000'});
const entry = (id, at = '2026-01-01T00:00:00.000Z') => ({id, action: 'تسجيل حضور', subject: '1', at});

test.beforeEach(() => { lockVault(); freshBrowser(); });

test('create, write, lock and unlock the vault', async () => {
  assert.equal(await vaultExists(), false);
  const opened = await unlockVault(PASSWORD, true);
  assert.equal(opened.revision, 0);
  const revision = await writeLocal(sample(), 0);
  assert.equal(revision, 1);
  lockVault();
  await assert.rejects(readLocal(), /الجلسة مغلقة/);
  await assert.rejects(unlockVault('wrong password!!'), /تحقّق من كلمة المرور/);
  const reopened = await unlockVault(PASSWORD);
  assert.equal(reopened.revision, 1);
  assert.equal(reopened.state.adminWhatsApp, '01000000000');
});

test('rejects short passwords', async () => {
  await assert.rejects(unlockVault('short', true), /12 إلى 256/);
});

test('optimistic concurrency rejects stale revisions', async () => {
  await unlockVault(PASSWORD, true);
  await writeLocal(sample(), 0);
  await assert.rejects(writeLocal(sample(), 0), /تبويب آخر/);
});

test('legacy migration without a numeric revision does not block saving (NaN bug)', async () => {
  localStorage.setItem('elasal_state_v2', JSON.stringify({state: sample()}));
  const opened = await unlockVault(PASSWORD, true);
  assert.equal(opened.revision, 0);
  assert.equal(await writeLocal(opened.state, opened.revision), 1);
  assert.equal(await writeLocal(opened.state, 1), 2);
  assert.equal(localStorage.getItem('elasal_state_v2'), null);
});

test('daily snapshots are listed and readable', async () => {
  await unlockVault(PASSWORD, true);
  await localSnapshot(sample(), 0);
  const rows = await localBackups();
  assert.equal(rows.length, 1);
  assert.equal((await readSnapshot(rows[0])).adminWhatsApp, '01000000000');
});

test('audit archive round-trips and merges without duplicates', async () => {
  await unlockVault(PASSWORD, true);
  await archiveAudit([entry('a'), entry('b', '2026-01-02T00:00:00.000Z')]);
  assert.deepEqual((await readArchive()).map(e => e.id), ['a', 'b']);
  assert.equal(await mergeArchive([entry('b'), entry('c'), entry('d')], [entry('d')]), 1);
  assert.deepEqual((await readArchive()).map(e => e.id).sort(), ['a', 'b', 'c']);
});

test('password change re-encrypts state, snapshots and archive', async () => {
  await unlockVault(PASSWORD, true);
  await writeLocal(sample(), 0);
  await localSnapshot(sample(), 1);
  await archiveAudit([entry('a')]);
  await assert.rejects(changeVaultPassword('wrong password!!', NEW_PASSWORD), /غير صحيحة/);
  await changeVaultPassword(PASSWORD, NEW_PASSWORD);
  assert.equal((await readArchive()).length, 1);
  lockVault();
  await assert.rejects(unlockVault(PASSWORD), /تحقّق/);
  await unlockVault(NEW_PASSWORD);
  assert.equal((await readLocal()).revision, 1);
  assert.equal((await readSnapshot((await localBackups())[0])).adminWhatsApp, '01000000000');
  assert.deepEqual((await readArchive()).map(e => e.id), ['a']);
});

test('encrypted export (v2) includes the archive and opens with the old password after a change', async () => {
  await unlockVault(PASSWORD, true);
  const file = await exportEncrypted(sample(), [entry('a')]);
  assert.equal(file.version, 2);
  const same = await decryptBackup(file, () => assert.fail('should not ask for the current password'));
  assert.deepEqual(same.archive.map(e => e.id), ['a']);
  await changeVaultPassword(PASSWORD, NEW_PASSWORD);
  assert.equal(await decryptBackup(file, async () => null), null);
  await assert.rejects(decryptBackup(file, async () => 'wrong password!!'), /تعذر فتح النسخة/);
  const restored = await decryptBackup(file, async () => PASSWORD);
  assert.equal(restored.state.adminWhatsApp, '01000000000');
});

test('decryptBackup validates input and passes legacy plain files through', async () => {
  await unlockVault(PASSWORD, true);
  await assert.rejects(decryptBackup(null), /غير صالح/);
  const plain = {members: []};
  assert.equal(await decryptBackup(plain), plain);
  await assert.rejects(decryptBackup({format: 'elasal-encrypted-backup', version: 9}), /غير مدعوم/);
});

test('resetVault erases everything so a new password can be set', async () => {
  await unlockVault(PASSWORD, true);
  await writeLocal(sample(), 0);
  await resetVault();
  assert.equal(await vaultExists(), false);
  const fresh = await unlockVault(NEW_PASSWORD, true);
  assert.equal(fresh.state.adminWhatsApp, '');
});
