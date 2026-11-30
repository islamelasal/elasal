// End-to-end smoke test of the admin dashboard in jsdom: real admin.html + app.js + events.js + db.js,
// with an in-memory Supabase (tests/fake-supabase.js) and Node's WebCrypto. Covers the daily flows.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {freshBrowser} from './setup.js';
import {createFakeSupabase} from './fake-supabase.js';
import {addDays, normalize, today} from '../model.js?v=7';
import {decryptBackup, encryptBackup} from '../backup.js?v=7';

freshBrowser();
const fake = createFakeSupabase();
fake.addUser('admin@elasal.test', 'admin password 123', 'admin');
fake.addUser('stranger@elasal.test', 'stranger password', null);
fake.addUser('member@elasal.test', 'member password', null);
globalThis.supabase = fake.lib;

const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8')
  .replace(/<script[^>]*><\/script>/g, '');
const dom = new JSDOM(html, {url: 'https://elasal.github.io/academy/admin.html', pretendToBeVisual: true});
const {window} = dom;
const {document} = window;

// <dialog> is not implemented by jsdom.
window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
window.HTMLDialogElement.prototype.close = function () {
  if (!this.open) return;
  this.open = false;
  this.dispatchEvent(new window.Event('close'));
};
window.scrollTo = () => {};
// window.open('') (a tab opened during the click and filled in after the save) returns a fake tab.
window.open = (url) => {
  if (url) { opened.push(url); return null; }
  return {closed: false, opener: {}, close() { this.closed = true; }, location: {set href(value) { opened.push(value); }}};
};
window.print = () => {};
const opened = [];
const downloads = [];
globalThis.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:test'; };
globalThis.URL.revokeObjectURL = () => {};
window.HTMLAnchorElement.prototype.click = function () {};
// Long timers (auto-lock, periodic refresh) must not keep the test process alive.
for (const name of ['setTimeout', 'setInterval']) {
  const original = globalThis[name];
  globalThis[name] = (fn, ms, ...args) => { const t = original(fn, ms, ...args); if (ms >= 30_000) t.unref?.(); return t; };
}
Object.assign(globalThis, {window, document, location: window.location, Option: window.Option, Event: window.Event, FormData: window.FormData, Blob: globalThis.Blob});

const {ui, temporaryPassword, realPhoto} = await import('../app.js?v=7');
const {siteContent} = await import('../db.js?v=7');
await import('../events.js?v=7');

const $ = id => document.getElementById(id);
const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw Error('Timed out waiting for: ' + label);
    await tick();
  }
}
const submit = form => form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
const click = el => el.dispatchEvent(new window.MouseEvent('click', {bubbles: true, cancelable: true}));
const input = (id, value) => { $(id).value = value; $(id).dispatchEvent(new window.Event('input', {bubbles: true})); };
const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new window.Event('change', {bubbles: true})); };
const card = name => [...document.querySelectorAll('#list-active .member-gold-card, #list-expired .member-gold-card')].find(c => c.querySelector('h3').textContent === name);
const action = (name, act) => card(name).querySelector(`[data-action="${act}"]`);
async function answerAsk(values = {}) {
  await until(() => $('ask-dialog').open, 'ask dialog');
  for (const [name, value] of Object.entries(values)) $('ask-' + name).value = value;
  submit($('ask-form'));
}
async function saved(check, label) { await until(() => check() && $('app').dataset.busy !== 'true', label); await tick(50); }
async function chooseFile(content, name = 'backup.json') {
  const file = new File([JSON.stringify(content)], name, {type: 'application/json'}); // Node's File (jsdom's lacks text())
  Object.defineProperty($('import-file'), 'files', {value: [file], configurable: true});
  $('import-file').dispatchEvent(new window.Event('change', {bubbles: true}));
}

test('login: wrong password, non-admin account, then the admin opens the dashboard', async () => {
  await until(() => !$('login-form').hidden, 'login form');
  assert.equal($('package').options.length, 9, 'package select is generated from model.PACKAGES');
  $('admin-email').value = 'admin@elasal.test';
  $('admin-password').value = 'wrong';
  submit($('login-form'));
  await until(() => /غير صحيحة/.test($('entry-status').textContent), 'invalid credentials message');

  $('admin-email').value = 'stranger@elasal.test';
  $('admin-password').value = 'stranger password';
  submit($('login-form'));
  await until(() => !$('role-notice').hidden, 'non-admin notice');
  assert.match($('entry-status').textContent, /لا يملك صلاحية الإدارة/);
  assert.equal($('app').hidden, true, 'dashboard stays closed for non-admins');
  await fake.client.auth.signOut();

  $('login-form').hidden = false;
  $('admin-email').value = 'admin@elasal.test';
  $('admin-password').value = 'admin password 123';
  submit($('login-form'));
  await until(() => !$('app').hidden, 'dashboard', 20_000);
  assert.equal($('total-members').textContent, '0');
  assert.match($('storage-status').textContent, /admin@elasal\.test/);
});

test('add member validates input, computes start/end dates and saves to the database', async () => {
  click(document.querySelector('[data-onclick="openAddMember"]'));
  assert.equal($('modal-add').open, true);
  submit($('add-form'));
  await until(() => $('add-form').querySelector('.form-error').textContent, 'validation error');
  assert.match($('add-form').querySelector('.form-error').textContent, /اسم المشترك مطلوب/);
  $('name').value = 'يوسف';
  $('phone').value = '٠١٠١٢٣٤٥٦٧٨';
  change('package', 'p5');
  assert.equal($('start-date').value, today());
  assert.equal($('end-date').value, addDays(today(), 30), 'end date follows the package length');
  assert.match($('duration').textContent, /٣٠ يوم/);
  // The end date can be adjusted by hand; an end before the start is rejected.
  change('end-date', addDays(today(), -1));
  assert.match($('duration').textContent, /بعد تاريخ البداية/);
  change('end-date', addDays(today(), 35));
  assert.match($('duration').textContent, /٣٥ يوم/);
  input('paid', '١٠٠٠');
  assert.equal($('remaining').value, '1050');
  submit($('add-form'));
  await saved(() => !$('modal-add').open, 'member saved');
  assert.equal($('total-members').textContent, '1');
  assert.ok(card('يوسف'), 'card rendered');
  assert.match(card('يوسف').textContent, /01012345678/);
  assert.match(card('يوسف').textContent, new RegExp('النهاية ' + addDays(today(), 35)));
  assert.equal(card('يوسف').querySelector('.progress-gold-fill').style.width, '0%');
  const [sub] = fake.db.subscriptions;
  assert.deepEqual([sub.start_date, sub.end_date, sub.total_sessions, sub.price, sub.paid], [today(), addDays(today(), 35), 5, 2050, 1000]);
  assert.ok(fake.calls.some(c => c.rpc === 'admin_add_member'), 'saved through the admin_add_member RPC');
});

const lastMessage = () => decodeURIComponent(opened.at(-1).split('?text=')[1]);

test('attendance asks for confirmation, decrements sessions and sends a WhatsApp confirmation', async () => {
  click(action('يوسف', 'attend'));
  await until(() => $('ask-dialog').open, 'ask dialog');
  assert.equal($('ask-send').checked, true, 'WhatsApp confirmation is on by default');
  submit($('ask-form'));
  await saved(() => /المتبقي 4 \/ 5/.test(card('يوسف').textContent), 'attendance');
  assert.equal(card('يوسف').querySelector('.progress-gold-fill').style.width, '20%');
  assert.equal(fake.db.attendance.length, 1);
  await until(() => opened.length && /wa\.me\/201012345678/.test(opened.at(-1)), 'WhatsApp confirmation');
  const text = lastMessage();
  assert.match(text, /أكاديمية العسال للملاكمة/);
  assert.match(text, /يوسف/);
  assert.match(text, /(السبت|الأحد|الاثنين|الثلاثاء|الأربعاء|الخميس|الجمعة)/, 'day name');
  assert.match(text, /4/, 'remaining sessions');
  assert.match(card('يوسف').querySelector('.badge-last').textContent, /آخر حضور/);
  assert.equal($('ask-dialog').open, false);
});

test('attendance log lists day/date/time, deletes a wrong entry (session returned) and sends the table on WhatsApp', async () => {
  click(action('يوسف', 'attend'));
  await until(() => $('ask-dialog').open, 'ask dialog');
  $('ask-send').checked = false;
  const before = opened.length;
  submit($('ask-form'));
  await saved(() => /المتبقي 3 \/ 5/.test(card('يوسف').textContent), 'second attendance');
  assert.equal(opened.length, before, 'no WhatsApp when unchecked');

  click(action('يوسف', 'attendance'));
  await until(() => $('modal-attendance').open && $('attendance-list').children.length === 2, 'attendance log');
  assert.equal($('attendance-done').textContent, '2');
  assert.equal($('attendance-left').textContent, '3');
  const first = $('attendance-list').children[0];
  assert.equal(first.children[0].textContent, '#2');
  assert.match(first.children[2].textContent, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(first.children[3].textContent, /\d{1,2}:\d{2}/);

  click($('modal-attendance').querySelector('[data-onclick="sendAttendanceLog"]'));
  assert.match(opened.at(-1), /^https:\/\/wa\.me\/201012345678\?text=/);
  assert.match(lastMessage(), /1\. يوم/);
  assert.match(lastMessage(), /2\. يوم/);

  click(first.querySelector('[data-attendance-delete]'));
  await answerAsk();
  await saved(() => /المتبقي 4 \/ 5/.test(card('يوسف').textContent), 'attendance deleted');
  await until(() => $('attendance-list').children.length === 1, 'log refreshed');
  assert.equal(fake.db.attendance.length, 1);
  assert.ok(fake.calls.some(c => c.rpc === 'admin_delete_attendance'));
  $('modal-attendance').close();
});

test('settle rejects amounts above the debt and records valid ones', async () => {
  click(action('يوسف', 'settle'));
  await answerAsk({amount: '5000'});
  await tick();
  assert.match($('ask-error').textContent, /بين/);
  $('ask-amount').value = '50';
  submit($('ask-form'));
  await saved(() => /مستحق ١٬٠٠٠/.test(card('يوسف').textContent), 'settlement');
});

test('editing a name keeps the recorded package price and dates (no silent repricing)', async () => {
  const {PACKAGES} = await import('../model.js?v=7');
  const p5 = PACKAGES.find(p => p.id === 'p5');
  p5.price = 2500;
  click(action('يوسف', 'edit'));
  assert.equal($('modal-edit').open, true);
  assert.equal($('edit-price').value, '2050');
  assert.equal($('edit-end-date').value, addDays(today(), 35), 'shows the recorded end date');
  assert.equal($('edit-current-price-box').hidden, false, 'shows recorded vs current price');
  $('edit-name').value = 'يوسف علي';
  submit($('edit-form'));
  await saved(() => !$('modal-edit').open && card('يوسف علي'), 'edit');
  assert.match(card('يوسف علي').textContent, /مستحق ١٬٠٠٠/);
  assert.equal(fake.db.subscriptions[0].end_date, addDays(today(), 35));
  click(action('يوسف علي', 'edit'));
  $('edit-apply-current').checked = true;
  $('edit-apply-current').dispatchEvent(new window.Event('change', {bubbles: true}));
  assert.equal($('edit-price').value, '2500');
  click(document.querySelector('[data-dialog="modal-edit"]'));
  p5.price = 2050;
});

test('blank paid amount in edit is rejected instead of becoming 0', async () => {
  click(action('يوسف علي', 'edit'));
  $('edit-paid').value = '';
  submit($('edit-form'));
  await until(() => $('edit-form').querySelector('.form-error').textContent, 'edit error');
  assert.match($('edit-form').querySelector('.form-error').textContent, /أدخل المبلغ المدفوع/);
  click(document.querySelector('[data-dialog="modal-edit"]'));
  assert.equal($('modal-edit').open, false);
});

test('renewal starts after the current period, can carry sessions and carries the debt', async () => {
  click(action('يوسف علي', 'renew'));
  assert.equal($('renew-start-date').value, addDays(today(), 35), 'renewal continues after the running subscription');
  assert.equal($('renew-end-date').value, addDays(today(), 65));
  change('renew-start-date', today());
  assert.equal($('renew-end-date').value, addDays(today(), 30));
  assert.equal($('renew-carry-row').hidden, false);
  $('renew-carry').checked = true;
  input('renew-paid', '0');
  assert.equal($('renew-remaining').value, '3050');
  submit($('renew-form'));
  await saved(() => !$('modal-renew').open && /المتبقي 9 \/ 9/.test(card('يوسف علي').textContent), 'renewal');
  assert.match(card('يوسف علي').textContent, /مستحق ٣٬٠٥٠/);
  assert.deepEqual(fake.db.subscriptions.map(s => s.status), ['renewed', 'active'], 'previous subscription kept as history');
});

test('expenses can be added and deleted', async () => {
  click(document.querySelector('[data-onclick="openExpenses"]'));
  $('expense-title').value = 'كهرباء';
  $('expense-amount').value = '200';
  submit($('expense-form'));
  await saved(() => document.querySelector('[data-expense-delete]'), 'expense added');
  assert.match($('net-profit').textContent, /٨٥٠/);
  click(document.querySelector('[data-expense-delete]'));
  await answerAsk();
  await saved(() => !document.querySelector('[data-expense-delete]'), 'expense deleted');
  click(document.querySelector('[data-dialog="modal-expense"]'));
});

test('member history lists payments, attendance and the subscription periods', async () => {
  click(action('يوسف علي', 'history'));
  await until(() => $('modal-history').open, 'history');
  assert.match($('history-summary').textContent, /حضور مسجل 1/);
  assert.match($('history-list').textContent, /الاشتراك الحالي/);
  assert.match($('history-list').textContent, /اشتراك سابق/);
  assert.ok($('history-list').children.length >= 6);
  click(document.querySelector('[data-dialog="modal-history"]'));
});

test('filters, search and monthly report', async () => {
  click(document.querySelector('[data-filter="debts"]'));
  assert.equal(document.querySelector('[data-filter="debts"]').getAttribute('aria-pressed'), 'true');
  assert.ok(document.querySelector('#list-debts .member-gold-card'));
  click(document.querySelector('[data-filter="all"]'));
  input('search-input', '٠١٠١');
  assert.ok(card('يوسف علي'), 'search by Arabic digits');
  input('search-input', 'لا يوجد');
  assert.equal(card('يوسف علي'), undefined);
  input('search-input', '');
  click(document.querySelector('[data-report]'));
  await until(() => $('finance-report').open, 'report');
  assert.match($('report-income').textContent, /١٬٠٥٠/);
  assert.equal($('report-attendance').textContent, '١');
  $('finance-report').close();
});

test('WhatsApp opens an international wa.me link with the ready messages', () => {
  click(action('يوسف علي', 'whatsapp'));
  assert.match(opened.at(-1), /^https:\/\/wa\.me\/201012345678\?text=/);
  assert.match(lastMessage(), /يوسف علي/);
  globalThis.QRCode = class { constructor(box) { box.append(document.createElement('canvas')); } };
  globalThis.QRCode.CorrectLevel = {M: 0};
  click(action('يوسف علي', 'qr'));
  assert.equal($('modal-qr').open, true);
  click(document.querySelector('[data-onclick="sendQrWhatsApp"]'));
  assert.match(lastMessage(), /ACC-\d+/);
  $('modal-qr').close();
  click(action('يوسف علي', 'alert'));
  assert.match(lastMessage(), /تجديد/);
});

test('member accounts: link an e-mail, create + activate from the dashboard, unlink', async () => {
  // A second member to create an account for (and later to match a sign-up by phone).
  await fake.client.rpc('admin_add_member', {p: {name: 'سامي فؤاد', phone: '01077788899', package_type: 'p8', start_date: today(),
    end_date: addDays(today(), 30), total_sessions: 8, price: 2800, paid: 2800}});
  await ui.refreshData();
  await until(() => card('سامي فؤاد'), 'second member');
  const mode = value => { const radio = document.querySelector(`input[name="account-mode"][value="${value}"]`); radio.checked = true; radio.dispatchEvent(new window.Event('change', {bubbles: true})); };
  click(action('يوسف علي', 'link'));
  assert.equal($('modal-account').open, true);
  assert.equal($('account-linked').hidden, true);
  assert.match($('account-new-password').value, /^\S{10}$/, 'a temporary password is suggested');
  mode('email');
  assert.equal($('account-mode-email').hidden, false);
  assert.equal($('account-mode-create').hidden, true);
  $('account-link-email').value = 'nobody@elasal.test';
  submit($('account-form'));
  await until(() => /لا يوجد حساب بهذا البريد/.test($('account-form').querySelector('.form-error').textContent), 'unknown account error');
  $('account-link-email').value = 'Member@Elasal.test';
  submit($('account-form'));
  await saved(() => /حساب مفعّل/.test(card('يوسف علي').textContent), 'linked');
  assert.equal($('modal-account').open, false);
  assert.ok(fake.db.members[0].user_id);
  click(action('يوسف علي', 'whatsapp'));
  assert.match(decodeURIComponent(opened.at(-1)), /account\.html/, 'message links to the member page');

  // Create the login of another member without leaving the dashboard: the admin stays signed in.
  const other = [...document.querySelectorAll('#list-active .member-gold-card h3, #list-expired .member-gold-card h3')].map(h => h.textContent).find(n => n !== 'يوسف علي');
  click(action(other, 'link'));
  mode('create');
  $('account-new-email').value = 'new.boxer@elasal.test';
  $('account-new-password').value = 'short';
  submit($('account-form'));
  await until(() => /8 أحرف/.test($('account-form').querySelector('.form-error').textContent), 'password length');
  $('account-new-password').value = 'Temp-pass-123';
  submit($('account-form'));
  await until(() => $('ask-dialog').open && /إرسال بيانات الدخول/.test($('ask-title').textContent), 'offer to send the login on WhatsApp');
  const before = opened.length;
  submit($('ask-form'));
  await until(() => opened.length > before, 'whatsapp opened');
  const invite = decodeURIComponent(opened.at(-1));
  assert.match(invite, /account\.html/);
  assert.match(invite, /new\.boxer@elasal\.test/);
  assert.match(invite, /Temp-pass-123/);
  const created = fake.db.users.find(u => u.email === 'new.boxer@elasal.test');
  assert.ok(created, 'auth user created');
  assert.equal(fake.db.members.find(m => m.name === other).user_id, created.id);
  assert.equal(fake.getSession().user.email, 'admin@elasal.test', 'admin session untouched');
  assert.equal(fake.db.account_requests.find(r => r.user_id === created.id).status, 'approved');

  // The dialog of a linked member shows the e-mail and can unlink it.
  click(action(other, 'link'));
  assert.equal($('account-linked').hidden, false);
  assert.equal($('account-linked-email').textContent, 'new.boxer@elasal.test');
  click(document.querySelector('[data-onclick="unlinkAccount"]'));
  await answerAsk();
  await saved(() => !/حساب مفعّل/.test(card(other).textContent), 'unlinked');
  assert.equal(fake.db.members.find(m => m.name === other).user_id, null);
});

test('requests from the member page: approve / reject attendance and activate a sign-up', async () => {
  // A visitor registers from «اشتراكي» (a separate client, like another phone).
  const phone = fake.lib.createClient('', '', {auth: {persistSession: false}});
  const member = fake.db.members.find(m => m.name === 'يوسف علي');
  const target = fake.db.members.find(m => m.name !== 'يوسف علي' && !m.user_id);
  await phone.auth.signUp({email: 'signup@elasal.test', password: 'password 123', options: {data: {name: target.name, phone: target.phone}}});
  // Two attendance requests from the linked member's phone (added directly: the admin's session stays active).
  const sub = fake.db.subscriptions.find(s => s.member_id === member.id && s.status === 'active');
  const remaining = sub.remaining_sessions;
  fake.db.checkin_requests.push({id: ++fake.seq.checkin_requests, member_id: member.id, requested_at: new Date(Date.now() - 600_000).toISOString(), status: 'pending', decided_at: null, attendance_id: null, reason: ''});
  await ui.refreshData();
  await until(() => !$('requests-panel').hidden, 'requests panel');
  // 1 attendance + the new sign-up + the account unlinked in the previous test (it went back to the list).
  assert.equal($('requests-count').textContent, '3');
  assert.equal($('account-requests').children.length, 2);
  assert.match($('checkin-requests').textContent, /يوسف علي/);
  assert.match(card('يوسف علي').textContent, /طلب حضور معلّق/);
  assert.match($('account-requests').textContent, new RegExp(`يطابق رقم ${target.name}`));

  click(document.querySelector('[data-checkin-reject]'));
  await answerAsk({reason: 'لم يحضر'});
  await saved(() => $('checkin-requests-box').hidden, 'rejected');
  assert.equal(fake.db.checkin_requests[0].status, 'rejected');
  assert.equal(fake.db.checkin_requests[0].reason, 'لم يحضر');
  assert.equal(sub.remaining_sessions, remaining, 'no session taken on rejection');

  fake.db.checkin_requests.push({id: ++fake.seq.checkin_requests, member_id: member.id, requested_at: new Date().toISOString(), status: 'pending', decided_at: null, attendance_id: null, reason: ''});
  await ui.refreshData();
  await until(() => !$('checkin-requests-box').hidden, 'second request');
  click(document.querySelector('[data-checkin-approve]'));
  await saved(() => $('checkin-requests-box').hidden, 'approved');
  assert.equal(sub.remaining_sessions, remaining - 1, 'one session taken on approval');
  assert.equal(fake.db.checkin_requests.at(-1).status, 'approved');

  const signupId = fake.db.users.find(u => u.email === 'signup@elasal.test').id;
  click(document.querySelector(`[data-account-activate="${signupId}"]`));
  assert.equal($('modal-activate').open, true);
  assert.equal($('activate-options').querySelector('input:checked')?.value, String(target.id), 'the member with the same phone is preselected');
  submit($('activate-form'));
  await saved(() => $('account-requests').children.length === 1, 'activated');
  assert.equal(target.user_id, signupId);
  // Reject the remaining (unlinked) account; the panel disappears when nothing is waiting.
  click(document.querySelector('[data-account-reject]'));
  await answerAsk();
  await saved(() => $('requests-panel').hidden, 'nothing waiting');
  assert.equal(fake.db.account_requests.find(r => r.email === 'new.boxer@elasal.test').status, 'rejected');
  // Leave the data as the following tests expect it.
  await fake.client.rpc('admin_delete_member', {p_member_id: target.id});
  await ui.refreshData();
});

test('encrypted export round-trips and re-uploading the same file adds nothing', async () => {
  assert.equal($('backup-reminder').hidden, false, 'reminder shown before first export');
  click(document.querySelector('#backup-reminder [data-onclick="exportData"]'));
  await answerAsk({password: 'short', confirm: 'short'});
  await tick();
  assert.match($('ask-error').textContent, /12 حرفًا/);
  $('ask-password').value = 'backup password 1';
  $('ask-confirm').value = 'backup password 1';
  submit($('ask-form'));
  await until(() => $('backup-reminder').hidden, 'reminder hidden after export', 20_000);
  const file = JSON.parse(await downloads.at(-1).text());
  assert.equal(file.format, 'elasal-encrypted-backup');
  assert.equal(file.version, 2);
  const restored = await decryptBackup(file, async () => 'backup password 1');
  const state = normalize(restored.state);
  assert.equal(state.members[0].name, 'يوسف علي');

  click(document.querySelector('[data-onclick="openBackups"]'));
  await chooseFile(file);
  await answerAsk({password: 'backup password 1'});
  await until(() => /^رفع /.test($('ask-message').textContent) && $('ask-dialog').open, 'upload confirmation', 20_000);
  submit($('ask-form'));
  await until(() => /تم الرفع: 0 مشترك جديد/.test($('backup-result').textContent), 'idempotent upload', 20_000);
  assert.equal($('total-members').textContent, '1');

  click(document.querySelector('[data-onclick="exportMembers"]'));
  assert.match(await downloads.at(-1).text(), /يوسف علي/);
});

test('old backup files (plain v1 and encrypted) upload into the database', async () => {
  const legacy = {members: [{id: 1700000000000001, name: 'عضو قديم', phone: '01234567890', startDate: today(), packageType: 'g1',
    totalPrice: 1200, paid: 1200, totalSessions: 8, remainingSessions: 6, validityDays: 30}], expenses: [{id: 9, title: 'إيجار', amount: 100, date: '1/2/2024'}]};
  await chooseFile(legacy);
  await until(() => $('ask-dialog').open, 'confirmation');
  assert.match($('ask-message').textContent, /1 مشترك/);
  submit($('ask-form'));
  await until(() => /تم الرفع: 1 مشترك جديد/.test($('backup-result').textContent), 'legacy upload', 20_000);
  assert.ok(card('عضو قديم'), 'legacy member visible with its old code');
  assert.match(card('عضو قديم').textContent, /1700000000000001/);
  assert.equal(fake.db.payments.find(p => p.member_id === 1700000000000001).kind, 'opening', 'v1 payments are synthesized');

  const encrypted = await encryptBackup({state: {schemaVersion: 2, members: [], expenses: [{id: 10, title: 'صيانة', amount: 50, date: today()}],
    payments: [], audit: [], managerPhoto: '', adminWhatsApp: ''}, archive: []}, 'old dashboard password');
  await chooseFile(encrypted);
  await answerAsk({password: 'wrong password'});
  await until(() => /غير صحيحة/.test($('ask-message').textContent), 'retry after wrong password', 20_000);
  $('ask-password').value = 'old dashboard password';
  submit($('ask-form'));
  await until(() => $('ask-dialog').open && /رفع/.test($('ask-message').textContent), 'confirmation', 20_000);
  submit($('ask-form'));
  await until(() => /1 مصروف/.test($('backup-result').textContent), 'encrypted upload', 20_000);
  closeAll();
});
function closeAll() { for (const d of document.querySelectorAll('dialog[open]')) d.close(); }

test('settings validate the WhatsApp number and save the lock time', async () => {
  click(document.querySelector('[data-onclick="openSettings"]'));
  $('admin-whatsapp').value = 'abc';
  submit($('settings-form'));
  await until(() => $('settings-form').querySelector('.form-error').textContent, 'settings error');
  $('admin-whatsapp').value = '01000000000';
  $('lock-minutes').value = '30';
  submit($('settings-form'));
  await saved(() => !$('modal-settings').open, 'settings saved');
  assert.equal(localStorage.getItem('elasal_lock_minutes'), '30');
  assert.equal(fake.db.settings[0].admin_whatsapp, '01000000000');
});

test('change account password verifies the current one', async () => {
  click(document.querySelector('[data-password]'));
  $('current-password').value = 'not it';
  $('new-password').value = 'a brand new password';
  $('new-password-confirm').value = 'a brand new password';
  submit($('password-change-form'));
  await until(() => /الحالية غير صحيحة/.test($('password-feedback').textContent), 'wrong current password');
  $('current-password').value = 'admin password 123';
  submit($('password-change-form'));
  await until(() => !$('password-dialog').open, 'password changed');
  assert.equal(fake.db.users[0].password, 'a brand new password');
});

test('delete member asks for confirmation', async () => {
  click(action('يوسف علي', 'delete'));
  await answerAsk();
  await saved(() => $('total-members').textContent === '1', 'deleted');
  assert.ok(fake.db.payments.some(p => p.member_id === null), 'payments of deleted members stay in the accounts');
  assert.ok(ui);
});

test('temporary passwords are random, readable and always meet the 8-character minimum', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = temporaryPassword();
    assert.equal(p.length, 10);
    assert.match(p, /^[A-Za-z2-9]+$/, 'no look-alike characters (0/O, 1/l/I)');
    assert.doesNotMatch(p, /[01OIl]/);
    assert.match(p, /[A-Z]/);
    assert.match(p, /[0-9]/);
    seen.add(p);
  }
  assert.ok(seen.size > 195, 'passwords do not repeat');
  assert.ok(temporaryPassword(8).length === 8);
});

test('placeholder icons from the old dashboard count as "no photo"', () => {
  assert.equal(realPhoto('https://cdn-icons-png.flaticon.com/512/149/149071.png'), '');
  assert.equal(realPhoto('https://www.flaticon.com/free-icon/user_149071'), '');
  assert.equal(realPhoto(''), '');
  assert.equal(realPhoto(null), '');
  assert.equal(realPhoto('data:image/webp;base64,AAAA'), 'data:image/webp;base64,AAAA');
  assert.equal(realPhoto('https://prnwlfzwoqpozwddpmxo.supabase.co/storage/v1/object/public/site-media/2026/a.webp'),
    'https://prnwlfzwoqpozwddpmxo.supabase.co/storage/v1/object/public/site-media/2026/a.webp');
});

test('site images: upload returns a usable URL; nothing is stored twice; removing ignores foreign URLs', async () => {
  const url = await siteContent.upload(new Blob([new Uint8Array([1, 2, 3])], {type: 'image/webp'}), 'My Photo.JPG');
  assert.equal(url, 'data:image/webp;base64,AQID');
  const upload = fake.calls.findLast(c => c.upload);
  assert.match(upload.upload, /^site-media\/\d{4}\/[a-z0-9]+-[a-z0-9]{1,4}-my-photo\.webp$/);
  assert.equal(fake.db.media, undefined);
  await siteContent.remove([url, 'https://example.com/x.webp', null]);
});

test('site manager: publish a video topic, hide/reorder it, validate settings and edit a gallery caption', async () => {
  const contentJson = readFileSync(new URL('../assets/content.json', import.meta.url), 'utf8');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('assets/content.json') ? new Response(contentJson) : originalFetch(url);
  const builtIn = JSON.parse(contentJson);
  try {
    click(document.querySelector('[data-site-admin]'));
    await until(() => document.querySelector('#site-body .site-list'), 'topics list');
    assert.equal($('modal-site').open, true);
    assert.equal(document.querySelectorAll('#site-body .site-row').length, builtIn.posts.length, 'built-in topics are shown until the first save');
    assert.match($('site-body').textContent, /أول 10 مواضيع/);

    // New topic: validation, then a YouTube link.
    click(document.querySelector('[data-site-new]'));
    submit($('site-post-form'));
    assert.match($('sp-error').textContent, /اختر صورة/);
    const kind = document.querySelector('input[name="kind"][value="video"]');
    kind.checked = true;
    kind.dispatchEvent(new window.Event('change', {bubbles: true}));
    assert.equal(document.querySelector('.site-kind[data-kind="video"]').hidden, false);
    input('sp-video', 'https://youtu.be/dQw4w9WgXcQ');
    assert.match($('sp-video-preview').textContent, /يوتيوب/);
    $('sp-title').value = 'تمرين جديد: الجاب المزدوج';
    input('sp-body', '## الخطوات\n- خطوة <b>');
    assert.equal($('sp-body-preview').innerHTML, '<h3>الخطوات</h3>\n<ul><li>خطوة &lt;b&gt;</li></ul>');
    submit($('site-post-form'));
    await until(() => fake.db.site_content.some(r => r.key === 'posts'), 'posts saved');
    const posts = () => fake.db.site_content.find(r => r.key === 'posts').value;
    assert.equal(posts().length, builtIn.posts.length + 1);
    assert.deepEqual([posts()[0].title, posts()[0].video], ['تمرين جديد: الجاب المزدوج', 'https://youtu.be/dQw4w9WgXcQ']);
    await until(() => document.querySelector('#site-body .site-list'), 'back to the list');

    // Hide, then move down.
    click(document.querySelector('[data-site-toggle="posts"][data-index="0"]'));
    await until(() => posts()[0].published === false, 'hidden');
    await tick(30);
    click(document.querySelector('[data-site-move="posts"][data-index="0"][data-dir="1"]'));
    await until(() => posts()[1].title === 'تمرين جديد: الجاب المزدوج', 'moved');
    await tick(30);

    // Settings: an invalid phone is rejected; a valid one is saved with the socials.
    click(document.querySelector('[data-site-tab="settings"]'));
    $('ss-phone').value = '123';
    submit($('site-settings-form'));
    assert.match($('ss-error').textContent, /رقم الهاتف غير صحيح/);
    $('ss-phone').value = '0100 496 9332';
    $('ss-youtube').value = 'http://youtube.com/x';
    submit($('site-settings-form'));
    assert.match($('ss-error').textContent, /يوتيوب يجب أن يبدأ/);
    $('ss-youtube').value = 'https://youtube.com/@elasal';
    submit($('site-settings-form'));
    await until(() => fake.db.site_content.some(r => r.key === 'settings'), 'settings saved');
    const settings = fake.db.site_content.find(r => r.key === 'settings').value;
    assert.deepEqual([settings.phone, settings.socials.youtube], ['01004969332', 'https://youtube.com/@elasal']);
    await tick(30);

    // Gallery caption edits are saved automatically.
    click(document.querySelector('[data-site-tab="gallery"]'));
    change('sg-caption-0', 'الكابتن مع الأبطال');
    await until(() => fake.db.site_content.find(r => r.key === 'gallery')?.value[0].caption === 'الكابتن مع الأبطال', 'caption saved', 3000);
    assert.equal(fake.db.site_content.find(r => r.key === 'gallery').value.length, builtIn.gallery.length);
  } finally {
    globalThis.fetch = originalFetch;
    $('modal-site').close();
  }
});
