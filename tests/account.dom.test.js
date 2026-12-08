// Member portal (account.html + account.js) in jsdom against the in-memory Supabase fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {freshBrowser} from './setup.js';
import {createFakeSupabase} from './fake-supabase.js';
import {addDays, today} from '../model.js?v=7';

freshBrowser();
const fake = createFakeSupabase();
fake.addUser('admin@elasal.test', 'admin password 123', 'admin');
fake.addUser('member@elasal.test', 'member password', null);
// Registered from «حساب جديد» on another phone (a separate client), so it waits for the admin's activation.
await fake.lib.createClient('', '', {auth: {persistSession: false}}).auth.signUp({email: 'other@elasal.test', password: 'other password', options: {data: {name: 'زائر'}}});
globalThis.supabase = fake.lib;

// Seed data as the admin: two members, one linked to member@, with a renewal, a payment and attendance.
fake.setSession('admin@elasal.test');
const rpc = async (name, args) => { const {data, error} = await fake.client.rpc(name, args); if (error) throw Error(error.message); return data; };
const pkg = {package_type: 'p8', start_date: addDays(today(), -40), end_date: addDays(today(), -10), total_sessions: 8, price: 2800};
const mine = await rpc('admin_add_member', {p: {name: 'يوسف', phone: '01012345678', notes: 'ملاحظة خاصة بالإدارة', ...pkg, paid: 2800}});
const other = await rpc('admin_add_member', {p: {name: 'كريم', phone: '01112345678', ...pkg, paid: 0}});
await rpc('admin_renew', {p_member_id: mine, p: {package_type: 'g1', start_date: addDays(today(), -2), end_date: addDays(today(), 28), total_sessions: 8, price: 1200, paid: 700}});
await rpc('admin_attend', {p_member_id: mine});
await rpc('admin_link_member', {p_member_id: mine, p_email: 'member@elasal.test'});
await rpc('admin_save_settings', {p_admin_whatsapp: '01099999999'});
fake.setSession(null);

const html = readFileSync(new URL('../account.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const dom = new JSDOM(html, {url: 'https://elasal.github.io/academy/account.html', pretendToBeVisual: true});
const {window} = dom;
const {document} = window;
Object.assign(globalThis, {window, document, location: window.location, history: window.history, Event: window.Event});
// The portal polls while a request waits for the admin: such timers must not keep the test process alive.
for (const name of ['setTimeout', 'setInterval']) {
  const original = globalThis[name];
  globalThis[name] = (fn, ms, ...args) => { const t = original(fn, ms, ...args); if (ms >= 30_000) t.unref?.(); return t; };
}
window.confirm = () => true;
await import('../account.js?v=7');

const $ = id => document.getElementById(id);
const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 8000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw Error('Timed out waiting for: ' + label);
    await tick();
  }
}
const click = el => el.dispatchEvent(new window.MouseEvent('click', {bubbles: true, cancelable: true}));
const submit = form => form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));

test('visitors see only the sign-in form', async () => {
  await until(() => !$('account-login').hidden, 'login form');
  assert.equal($('portal-view').hidden, true);
  assert.equal(fake.calls.filter(c => c.from).length, 0, 'no data is requested before signing in');
});

test('an account that is not activated yet sees the activation steps, not data', async () => {
  $('account-email').value = 'other@elasal.test';
  $('account-password').value = 'other password';
  submit($('account-login'));
  await until(() => !$('account-pending').hidden, 'pending notice');
  assert.match($('account-status').textContent, /بانتظار تفعيل الإدارة/);
  assert.equal($('portal-view').hidden, true);
  assert.equal($('auth-tabs').hidden, true);
  assert.match($('pending-whatsapp').href, /^https:\/\/wa\.me\/201099999999\?text=/);
  assert.match(decodeURIComponent($('pending-whatsapp').href), /other@elasal\.test/);
  await fake.client.auth.signOut();
});

test('a member signs in and sees only their own subscription', async () => {
  $('account-login').hidden = false;
  $('account-email').value = 'member@elasal.test';
  $('account-password').value = 'wrong';
  submit($('account-login'));
  await until(() => /غير صحيحة/.test($('account-login').querySelector('.form-error').textContent), 'bad password');
  $('account-password').value = 'member password';
  submit($('account-login'));
  await until(() => !$('portal-view').hidden, 'portal');
  assert.equal($('portal-name').textContent, 'يوسف');
  assert.match($('portal-meta').textContent, new RegExp(`كود العضوية ${mine}`));
  assert.equal($('portal-start').dateTime, addDays(today(), -2));
  assert.equal($('portal-end').dateTime, addDays(today(), 27), 'the last valid day (the day before the end date)');
  assert.match($('portal-start').textContent, /[٠-٩]+ [^\s]+ [٠-٩]{4}/, 'dates are written in Arabic');
  assert.equal($('portal-days').textContent, (28).toLocaleString('ar-EG'));
  assert.equal($('portal-sessions').textContent, '٧');
  assert.match($('portal-sessions-of').textContent, /من ٨/);
  assert.equal($('portal-ring').style.getPropertyValue('--p'), '88');
  assert.match($('portal-hello').textContent, /يوسف/);
  assert.equal($('portal-due').textContent, '٥٠٠ ج.م');
  assert.equal($('portal-state').textContent, 'نشط');
  assert.equal($('portal-progress-fill').style.width, '13%');
  assert.equal($('portal-subscriptions').children.length, 2, 'current and previous subscription');
  assert.match($('portal-subscriptions').textContent, /منتهٍ \(تم التجديد\)/);
  assert.equal($('portal-payments').children.length, 2);
  assert.equal($('portal-attendance').children.length, 1);
  assert.equal($('portal-heat').children.length, 35);
  assert.equal($('portal-heat').querySelectorAll('.on').length, 1, 'today\'s visit is marked in the strip');
  assert.equal($('portal-checkin').dataset.state, 'done', 'already attended today');
  assert.equal($('checkin-btn').hidden, true);
  assert.equal($('portal-photo').textContent, 'ي', 'initials when there is no photo');
  assert.match($('portal-whatsapp').href, /^https:\/\/wa\.me\/201099999999\?text=/);
  assert.equal($('portal-admin-link').hidden, true);
  const text = document.body.textContent;
  assert.doesNotMatch(text, /كريم/, 'other members are never shown');
  assert.doesNotMatch(text, /ملاحظة خاصة بالإدارة/, 'private admin notes are never shown');
  // The fake applies the same RLS rules as the SQL: the member cannot read other rows or call admin functions.
  const {data: rows} = await fake.client.from('member_overview').select('*');
  assert.deepEqual(rows.map(r => r.id), [mine]);
  assert.notEqual(rows[0].id, other);
  const {error} = await fake.client.rpc('admin_attend', {p_member_id: mine});
  assert.match(error.message, /للإدارة فقط/);
});

test('password recovery links ask for a new password', async () => {
  fake.emit('PASSWORD_RECOVERY');
  await until(() => !$('new-password-form').hidden && !$('auth-view').hidden, 'recovery form');
  $('new-account-password').value = 'short';
  $('new-account-password-confirm').value = 'short';
  submit($('new-password-form'));
  await until(() => /8 أحرف/.test($('new-password-form').querySelector('.form-error').textContent), 'length check');
  $('new-account-password').value = 'a new member password';
  $('new-account-password-confirm').value = 'a new member password';
  submit($('new-password-form'));
  await until(() => !$('portal-view').hidden, 'back to the portal');
  assert.equal(fake.db.users.find(u => u.email === 'member@elasal.test').password, 'a new member password');
});

test('forgot-password form sends a reset link back to this page', async () => {
  $('reset-email').value = 'member@elasal.test';
  submit($('reset-form'));
  await until(() => $('reset-form').querySelector('.form-error').textContent, 'reset request');
  const call = fake.calls.find(c => c.reset);
  assert.equal(call.options.redirectTo, 'https://elasal.github.io/academy/account.html');
  assert.match($('reset-form').querySelector('.form-error').textContent, /ستصلك رسالة/);
});

test('a member asks to record attendance; it counts only after the admin approves', async () => {
  // Move today's visit to yesterday so a new request is allowed.
  for (const a of fake.db.attendance) a.attended_at = new Date(Date.now() - 86_400_000).toISOString();
  const {data: before} = await fake.client.from('subscriptions').select('*').eq('status', 'active').maybeSingle();
  // «تحقّق من التفعيل» re-runs the same loading as opening the page.
  click($('pending-refresh'));
  await until(() => !$('portal-view').hidden && $('portal-checkin').dataset.state === 'ready', 'check-in ready');
  click($('checkin-btn'));
  await until(() => $('portal-checkin').dataset.state === 'pending', 'pending request');
  assert.equal($('checkin-cancel').hidden, false);
  assert.match($('checkin-title').textContent, /بانتظار موافقة الإدارة/);
  assert.equal($('mp-requests').hidden, false);
  const {data: same} = await fake.client.from('subscriptions').select('*').eq('status', 'active').maybeSingle();
  assert.equal(same.remaining_sessions, before.remaining_sessions, 'no session is taken before approval');

  // The admin approves from the dashboard.
  const request = fake.db.checkin_requests.find(r => r.status === 'pending');
  const memberSession = fake.getSession();
  fake.setSession('admin@elasal.test');
  await fake.client.rpc('admin_review_checkin', {p_request_id: request.id, p_approve: true});
  fake.restoreSession(memberSession);
  click($('pending-refresh'));
  await until(() => $('portal-checkin').dataset.state === 'done', 'approved');
  const {data: after} = await fake.client.from('subscriptions').select('*').eq('status', 'active').maybeSingle();
  assert.equal(after.remaining_sessions, before.remaining_sessions - 1);
  assert.match($('checkin-title').textContent, /تم تسجيل حضورك اليوم/);
});

test('visitors register from «حساب جديد» and wait for the admin', async () => {
  await fake.client.auth.signOut();
  click($('pending-refresh'));
  await until(() => !$('auth-tabs').hidden, 'auth tabs');
  click($('tab-register'));
  assert.equal($('account-register').hidden, false);
  assert.equal($('account-login').hidden, true);
  assert.equal($('tab-register').getAttribute('aria-selected'), 'true');
  $('reg-name').value = 'لاعب جديد';
  $('reg-phone').value = '123';
  $('reg-email').value = 'new@elasal.test';
  $('reg-password').value = 'password 123';
  $('reg-password-confirm').value = 'password 123';
  submit($('account-register'));
  await until(() => /رقم موبايل صحيح/.test($('account-register').querySelector('.form-error').textContent), 'phone check');
  $('reg-phone').value = '01055566677';
  $('reg-password-confirm').value = 'different';
  submit($('account-register'));
  await until(() => /مختلفتان/.test($('account-register').querySelector('.form-error').textContent), 'confirm check');
  $('reg-password-confirm').value = 'password 123';
  submit($('account-register'));
  await until(() => !$('account-pending').hidden, 'pending after sign-up');
  const request = fake.db.account_requests.find(r => r.email === 'new@elasal.test');
  assert.deepEqual([request.status, request.name, request.phone], ['pending', 'لاعب جديد', '01055566677']);
  assert.equal($('pending-email').textContent, 'new@elasal.test');
  // Registering the same e-mail again is refused with a clear message.
  await fake.client.auth.signOut();
  click($('pending-refresh'));
  await until(() => !$('auth-tabs').hidden, 'signed out');
  click($('tab-register'));
  Object.assign($('reg-name'), {value: 'لاعب جديد'});
  $('reg-phone').value = '01055566677';
  $('reg-email').value = 'new@elasal.test';
  $('reg-password').value = 'password 123';
  $('reg-password-confirm').value = 'password 123';
  submit($('account-register'));
  await until(() => /مسجل من قبل/.test($('account-register').querySelector('.form-error').textContent), 'duplicate e-mail');
});
