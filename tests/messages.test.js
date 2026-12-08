// WhatsApp messages, legacy attendance import (old «نظام الإدارة الذكي» dashboard) and the demo database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ACTIONS, attendanceAudit, normalize} from '../model.js?v=7';
import {ACADEMY, attendanceLogMessage, attendanceMessage, dateParts, debtMessage, qrMessage, renewalMessage, summaryMessage} from '../messages.js?v=7';
import {DEMO_ACCOUNTS, createFakeSupabase, demoLibrary} from '../demo-supabase.js?v=7';

const m = {id: 7, name: 'يوسف', phone: '01012345678', startDate: '2026-11-01', validityDays: 30, totalSessions: 8, remainingSessions: 5, remaining: 1200};

test('dateParts gives the Arabic day, ISO date and 12-hour Cairo time', () => {
  assert.deepEqual(dateParts('2026-11-26T16:05:00Z'), {day: 'الخميس', date: '2026-11-26', time: '06:05 م'});
  assert.deepEqual(dateParts('2026-11-26T22:30:00Z'), {day: 'الجمعة', date: '2026-11-27', time: '12:30 ص'}, 'after midnight in Cairo');
});

test('attendance and renewal messages rotate wordings and always carry the essentials', () => {
  const when = new Date('2026-11-26T16:05:00Z');
  const texts = new Set();
  for (let variant = 0; variant < 5; variant++) {
    const text = attendanceMessage(m, when, {}, variant);
    texts.add(text);
    assert.ok(text.includes(ACADEMY));
    assert.ok(text.includes('يوسف') && text.includes('الخميس') && text.includes('2026-11-26') && text.includes('06:05 م'));
    assert.match(text, /\*5\*/, 'remaining sessions');
    const renewal = renewalMessage(m, {}, variant);
    assert.ok(renewal.includes('2026-12-01'), 'expiry date');
  }
  assert.equal(texts.size, 5);
  assert.ok(attendanceMessage(m, when, {portal: 'https://x/account.html', contact: '01004969332'}, 0).includes('https://x/account.html'));
});

test('debt, summary, QR and attendance-log messages', () => {
  assert.match(debtMessage(m), /1,200 ج\.م/);
  assert.match(summaryMessage(m), /2026-12-01/);
  assert.match(qrMessage(m), /ACC-7/);
  const log = attendanceLogMessage(m, [{attended_at: '2026-11-20T16:00:00Z'}, {attended_at: '2026-11-12T08:15:00Z'}]);
  assert.ok(log.indexOf('2026-11-12') < log.indexOf('2026-11-20'), 'oldest first in the message');
  assert.match(log, /1\. يوم \*الخميس\* \(2026-11-12\) — الساعة \*10:15 ص\*/);
  assert.match(attendanceLogMessage(m, []), /لا توجد مواعيد/);
});

test('legacy attendanceHistory becomes attendance entries (timestamp or date + Arabic time) without duplicates', () => {
  const raw = {attendanceHistory: [
    {id: 1732630000000, day: 'الثلاثاء', date: '2026-11-24', time: '07:30:12 م', timestamp: Date.parse('2026-11-24T17:30:12Z')},
    {id: 'b', date: '2026-11-20', time: '١٢:٠٥:٠٠ ص'},
    {id: 'b', date: '2026-11-20', time: '12:05:00 ص'},
    {id: 'c', date: 'not a date'}
  ]};
  const entries = attendanceAudit(raw, 9);
  assert.deepEqual(entries.map(e => [e.id, e.at]), [
    ['att-9-1732630000000', '2026-11-24T17:30:12.000Z'],
    ['att-9-b', '2026-11-19T22:05:00.000Z']
  ]);
  assert.ok(entries.every(e => e.action === ACTIONS.attend && e.subject === '9'));

  const legacy = {members: [{id: 9, name: 'كريم', phone: '01112345678', packageType: 'g1', totalPrice: 1200, paid: 1200,
    totalSessions: 8, remainingSessions: 7, validityDays: 30, startDate: '2026-11-01', photo: 'https://cdn.example/avatar.png', ...raw}]};
  const state = normalize(legacy);
  assert.equal(state.audit.filter(e => e.action === ACTIONS.attend).length, 2);
  // Re-normalizing an already converted state keeps the same ids (no duplicate attendance on re-import).
  assert.equal(normalize({...legacy, audit: state.audit}).audit.filter(e => e.action === ACTIONS.attend).length, 2);
});

test('the fake database deletes attendance like the SQL function', async () => {
  const fake = createFakeSupabase();
  fake.addUser('a@x.test', 'password1', 'admin');
  fake.setSession('a@x.test');
  const {client} = fake;
  const {data: id} = await client.rpc('admin_add_member', {p: {name: 'سامح', phone: '01012345678', package_type: 'p8', start_date: '2026-11-01', end_date: '2099-01-01', total_sessions: 8, price: 2800, paid: 0}});
  await client.rpc('admin_attend', {p_member_id: id});
  const [row] = fake.db.attendance;
  assert.ok((await client.from('member_overview').select('*')).data[0].last_attended_at);
  assert.deepEqual(await client.rpc('admin_delete_attendance', {p_attendance_id: row.id}), {data: 8, error: null});
  assert.match((await client.rpc('admin_delete_attendance', {p_attendance_id: row.id})).error.message, /غير موجود/);
});

test('demo mode seeds demo accounts and sample members, and keeps changes in localStorage', async () => {
  const store = new Map();
  globalThis.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
  try {
    const client = demoLibrary().createClient();
    assert.equal((await client.auth.getSession()).data.session, null, 'starts signed out');
    assert.ok((await client.auth.signInWithPassword({email: DEMO_ACCOUNTS.member.email, password: DEMO_ACCOUNTS.member.password})).data.session);
    assert.equal((await client.from('member_overview').select('*')).data.length, 1, 'the demo member sees only himself');
    await client.auth.signOut();
    await client.auth.signInWithPassword(DEMO_ACCOUNTS.admin);
    const members = (await client.from('member_overview').select('*')).data;
    assert.ok(members.length >= 5);
    assert.ok(members.some(r => Number(r.price) + Number(r.debt_carried) > Number(r.paid)), 'a member owes money');
    assert.ok(members.every(r => r.remaining_sessions >= 0));
    await client.rpc('admin_add_expense', {p_title: 'اختبار', p_amount: 10, p_date: '2026-11-26'});
    const saved = JSON.parse([...store.values()][0]);
    assert.ok(saved.db.expenses.some(e => e.title === 'اختبار'));
    assert.equal(saved.session.user.email, DEMO_ACCOUNTS.admin.email);
  } finally {
    delete globalThis.localStorage;
  }
});
