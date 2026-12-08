// Runs supabase/schema.sql against a throw-away local PostgreSQL (embedded-postgres) and checks
// the Row Level Security rules and admin RPC functions end to end.
// Run with: npm run test:sql
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import {ACTIONS, normalize} from '../../model.js';

const root = new URL('../../', import.meta.url);
const schema = await readFile(new URL('supabase/schema.sql', root), 'utf8');
const stub = await readFile(new URL('tests/sql/supabase-stub.sql', root), 'utf8');
const firstAdmin = await readFile(new URL('supabase/create-first-admin.sql', root), 'utf8');
// The script as the owner runs it after typing the admin's e-mail (step 4 of SUPABASE.ar.md).
const promote = email => firstAdmin.replace("administrator_email text := 'admin@example.com';", `administrator_email text := '${email}';`);
const port = 54000 + Math.floor(Math.random() * 900);
let server, dir, db;
const users = {};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'elasal-pg-'));
  server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'), user: 'postgres', password: 'postgres', port, persistent: false, onLog: () => {},
    initdbFlags: ['--lc-messages=C', '--encoding=UTF8', '--locale=C.UTF-8']
  });
  await server.initialise();
  await server.start();
  db = new pg.Client({host: '127.0.0.1', port, user: 'postgres', password: 'postgres', database: 'postgres'});
  await db.connect();
  await db.query(stub);
  await db.query(schema);
  for (const name of ['admin', 'member1', 'member2', 'stranger']) {
    users[name] = (await db.query('insert into auth.users (email) values ($1) returning id', [name === 'admin' ? 'owner@elasal.test' : name + '@example.com'])).rows[0].id;
  }
  // supabase/create-first-admin.sql, exactly as SUPABASE.ar.md tells the owner to run it (different case and spaces on purpose).
  await db.query(promote('  Owner@Elasal.TEST '));
});

after(async () => {
  await db?.end();
  await server?.stop();
  if (dir) await rm(dir, {recursive: true, force: true});
});

// Runs `sql` as an API role (anon / authenticated user) inside a transaction, like PostgREST does.
async function as(who, sql, params = []) {
  await db.query('begin');
  try {
    if (who === 'anon') await db.query('set local role anon');
    else {
      await db.query('set local role authenticated');
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [users[who]]);
    }
    const result = await db.query(sql, params);
    await db.query('commit');
    return result;
  } catch (e) {
    await db.query('rollback');
    throw e;
  }
}
const rows = async (...args) => (await as(...args)).rows;
const rpc = async (who, sql, params) => Object.values((await rows(who, 'select ' + sql, params))[0])[0];
const day = offset => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const pkg = (extra = {}) => ({package_type: 'p8', start_date: day(0), end_date: day(30), total_sessions: 8, price: 2800, ...extra});
let memberA, memberB;

test('schema is idempotent (running it twice keeps working)', async () => {
  await db.query(schema);
  const {rows: [{count}]} = await db.query('select count(*)::int from public.settings');
  assert.equal(count, 1);
});

test('visitors (anon) cannot read or call anything', async () => {
  for (const table of ['members', 'subscriptions', 'payments', 'attendance', 'expenses', 'settings', 'user_roles', 'audit_log', 'member_overview', 'member_notes']) {
    await assert.rejects(as('anon', `select * from public.${table}`), /permission denied/, table);
  }
  await assert.rejects(as('anon', `select public.admin_add_member('{}'::jsonb)`), /permission denied/);
  await assert.rejects(as('anon', 'select public.my_role()'), /permission denied/);
});

test('admin manages members, subscriptions, payments and attendance through RPCs', async () => {
  assert.equal(await rpc('admin', 'public.my_role()'), 'admin');
  memberA = Number(await rpc('admin', 'public.admin_add_member($1)', [{name: 'يوسف', phone: '01012345678', notes: 'إصابة بالكتف', ...pkg(), paid: 1000}]));
  memberB = Number(await rpc('admin', 'public.admin_add_member($1)', [{name: 'كريم', phone: '01112345678', ...pkg({package_type: 'g1', total_sessions: 8, price: 1200})}]));
  let [a] = await rows('admin', 'select * from public.member_overview where id = $1', [memberA]);
  assert.equal(a.notes, 'إصابة بالكتف');
  assert.equal(Number(a.remaining), 1800);
  assert.equal(a.validity_days, 30);
  assert.equal(a.state, 'active');

  assert.equal(await rpc('admin', 'public.admin_attend($1)', [memberA]), 7);
  await as('admin', 'select public.admin_settle($1, 800)', [memberA]);
  await as('admin', 'select public.admin_update_member($1, $2)', [memberA, {name: 'يوسف العسال', phone: '01012345678', notes: 'تم', ...pkg({package_type: 'p12', end_date: day(45), total_sessions: 12, price: 3800}), paid: 2000}]);
  [a] = await rows('admin', 'select * from public.member_overview where id = $1', [memberA]);
  assert.equal(a.name, 'يوسف العسال');
  assert.equal(a.total_sessions, 12);
  assert.equal(a.remaining_sessions, 11, 'attended sessions are preserved on edit');
  assert.equal(Number(a.remaining), 1800);

  const sub = Number(await rpc('admin', 'public.admin_renew($1, $2)', [memberA, {...pkg({start_date: day(1), end_date: day(31)}), paid: 500, carry_sessions: true}]));
  [a] = await rows('admin', 'select * from public.member_overview where id = $1', [memberA]);
  assert.equal(Number(a.subscription_id), sub);
  assert.equal(a.total_sessions, 8 + 11);
  assert.equal(a.carried_sessions, 11);
  assert.equal(Number(a.debt_carried), 1800);
  assert.equal(Number(a.remaining), 1800 + 2800 - 500);
  const history = await rows('admin', 'select status from public.subscriptions where member_id = $1 order by id', [memberA]);
  assert.deepEqual(history.map(r => r.status), ['renewed', 'active'], 'renewal keeps the previous subscription as history');

  await as('admin', 'select public.admin_correct_sessions($1, 3)', [memberA]);
  const payments = await rows('admin', 'select kind, amount::float as amount from public.payments where member_id = $1 order by id', [memberA]);
  assert.deepEqual(payments, [
    {kind: 'subscription', amount: 1000}, {kind: 'settlement', amount: 800}, {kind: 'adjustment', amount: 200}, {kind: 'renewal', amount: 500}
  ]);
  const attendance = await rows('admin', 'select count(*)::int as n from public.attendance where member_id = $1', [memberA]);
  assert.equal(attendance[0].n, 1);

  const expense = Number(await rpc('admin', 'public.admin_add_expense($1, $2, $3)', ['كهرباء', 350, day(0)]));
  await as('admin', `select public.admin_save_settings('01000000000', null)`);
  const audit = await rows('admin', 'select action from public.audit_log order by at');
  for (const action of audit.map(r => r.action)) assert.ok(Object.values(ACTIONS).includes(action), 'audit label matches model.js: ' + action);
  assert.ok(audit.some(r => r.action === ACTIONS.attend));
  await as('admin', 'select public.admin_delete_expense($1)', [expense]);
});

test('server-side validation rejects bad subscriptions and impossible operations', async () => {
  await assert.rejects(as('admin', 'select public.admin_add_member($1)', [{name: 'x', phone: '0101234567', ...pkg({end_date: day(0)})}]), /تاريخ النهاية يجب أن يكون بعد تاريخ البداية/);
  await assert.rejects(as('admin', 'select public.admin_add_member($1)', [{name: 'x', phone: '0101234567', ...pkg(), paid: 999999}]), /أكبر من سعر الباقة/);
  await assert.rejects(as('admin', 'select public.admin_add_member($1)', [{name: '', phone: '0101234567', ...pkg()}]), /اسم المشترك مطلوب/);
  await assert.rejects(as('admin', 'select public.admin_add_member($1)', [{name: 'x', phone: 'abc', ...pkg()}]), /رقم الهاتف غير صالح/);
  await assert.rejects(as('admin', 'select public.admin_settle($1, 999999)', [memberB]), /المبلغ المقبوض/);
  await assert.rejects(as('admin', 'select public.admin_correct_sessions($1, 99)', [memberB]), /عدد الحصص المتبقية/);
  // Expired subscription: attendance is refused.
  await db.query(`update public.subscriptions set start_date = $2, end_date = $3 where member_id = $1 and status = 'active'`, [memberB, day(-40), day(-10)]);
  await assert.rejects(as('admin', 'select public.admin_attend($1)', [memberB]), /الاشتراك منتهٍ/);
  const [b] = await rows('admin', 'select state from public.member_overview where id = $1', [memberB]);
  assert.equal(b.state, 'expired');
  await assert.rejects(db.query(`update public.subscriptions set remaining_sessions = -1 where member_id = $1`, [memberB]), /subscriptions_sessions_valid/);
});

test('a member sees only their own subscription data', async () => {
  await assert.rejects(as('admin', `select public.admin_link_member($1, 'nobody@example.com')`, [memberA]), /لا يوجد حساب بهذا البريد/);
  await as('admin', `select public.admin_link_member($1, 'Member1@Example.com')`, [memberA]);
  await assert.rejects(as('admin', `select public.admin_link_member($1, 'member1@example.com')`, [memberB]), /مربوط بمشترك آخر/);

  assert.equal(await rpc('member1', 'public.my_role()'), 'member');
  const overview = await rows('member1', 'select id, notes from public.member_overview');
  assert.deepEqual(overview.map(r => Number(r.id)), [memberA]);
  assert.equal(overview[0].notes, '', 'private admin notes are hidden from the member');
  const subs = await rows('member1', 'select member_id from public.subscriptions');
  assert.ok(subs.length === 2 && subs.every(r => Number(r.member_id) === memberA));
  const pays = await rows('member1', 'select member_id from public.payments');
  assert.ok(pays.length > 0 && pays.every(r => Number(r.member_id) === memberA));
  assert.equal((await rows('member1', 'select * from public.attendance')).length, 1);
  for (const table of ['settings', 'expenses', 'audit_log', 'member_notes']) {
    assert.equal((await rows('member1', `select * from public.${table}`)).length, 0, table);
  }
  assert.equal(await rpc('member1', 'public.portal_contact()'), '01000000000');

  // Read-only: updates silently match nothing, inserts violate RLS, admin RPCs refuse.
  assert.equal((await as('member1', 'update public.subscriptions set remaining_sessions = 99')).rowCount, 0);
  assert.equal((await as('member1', `update public.members set name = 'x'`)).rowCount, 0);
  await assert.rejects(as('member1', `insert into public.user_roles (user_id, role) values ($1, 'admin')
    on conflict (user_id) do update set role = 'admin'`, [users.member1]), /row-level security/);
  await assert.rejects(as('member1', 'select public.admin_attend($1)', [memberA]), /متاحة للإدارة فقط/);
  await assert.rejects(as('member1', `insert into public.audit_log (action) values ('x')`), /row-level security/);

  // A signed-in user that is neither admin nor linked sees nothing.
  assert.equal(await rpc('stranger', 'public.my_role()'), 'pending');
  for (const table of ['members', 'subscriptions', 'payments', 'attendance', 'member_overview']) {
    assert.equal((await rows('stranger', `select * from public.${table}`)).length, 0, table);
  }
  // A pending account may message the admin about its activation; an account with no request sees nothing.
  assert.equal(await rpc('stranger', 'public.portal_contact()'), '01000000000');
  await db.query('delete from public.account_requests where user_id = $1', [users.stranger]);
  assert.equal(await rpc('stranger', 'public.portal_contact()'), null);
  assert.equal(await rpc('stranger', 'public.my_role()'), 'none');
  await db.query('insert into public.account_requests (user_id, email) values ($1, $2)', [users.stranger, 'stranger@example.com']);
});

test('the last admin cannot be removed and the audit trail is append-only', async () => {
  await assert.rejects(as('admin', 'delete from public.user_roles where user_id = $1', [users.admin]), /آخر حساب إدارة/);
  await assert.rejects(as('admin', 'delete from public.audit_log'), /permission denied/);
});

test('old backups import idempotently, keep their ids and rebuild attendance', async () => {
  const legacy = normalize({
    schemaVersion: 2,
    members: [{id: 1712345678901234, name: 'عضو قديم', phone: '01234567890', startDate: day(-5), packageType: 'g3',
      totalPrice: 3000, debtCarried: 0, paid: 2000, totalSessions: 24, remainingSessions: 20, validityDays: 90, notes: 'قديم'}],
    expenses: [{id: 55, title: 'إيجار', amount: 4000, date: day(-3)}, {id: 56, title: 'قديم', amount: 10, date: 'غير معروف'}],
    payments: [{id: 77, memberId: 1712345678901234, amount: 2000, date: day(-5), kind: 'subscription'},
      {id: 78, memberId: 999, amount: 300, date: day(-5), kind: 'settlement'}],
    audit: [{id: 'a1', action: ACTIONS.attend, subject: '1712345678901234', at: new Date().toISOString()},
      {id: 'a2', action: ACTIONS.addMember, subject: '1712345678901234', at: new Date().toISOString()}],
    adminWhatsApp: '01099999999', managerPhoto: ''
  });
  const first = await rpc('admin', 'public.admin_import_backup($1, false)', [legacy]);
  assert.deepEqual(first, {members: 1, expenses: 2, payments: 2, audit: 2, attendance: 1});
  const again = await rpc('admin', 'public.admin_import_backup($1, false)', [legacy]);
  assert.deepEqual(again, {members: 0, expenses: 0, payments: 0, audit: 0, attendance: 0});
  const [m] = await rows('admin', 'select * from public.member_overview where id = 1712345678901234');
  assert.equal(m.notes, 'قديم');
  assert.equal(m.validity_days, 90);
  assert.equal(Number(m.remaining), 1000);
  const orphan = await rows('admin', 'select member_id from public.payments where id = 78');
  assert.equal(orphan[0].member_id, null, 'payments of deleted members stay in the accounts');
  const undated = await rows('admin', 'select spent_on, original_date from public.expenses where id = 56');
  assert.deepEqual(undated[0], {spent_on: null, original_date: 'غير معروف'});
  // New members created after an import still get fresh ids.
  const fresh = Number(await rpc('admin', 'public.admin_add_member($1)', [{name: 'جديد', phone: '01012345670', ...pkg()}]));
  assert.ok(fresh > 0 && fresh !== 1712345678901234);
  // Replace mode wipes business data but never the audit trail.
  const replaced = await rpc('admin', 'public.admin_import_backup($1, true)', [{...legacy, audit: []}]);
  assert.equal(replaced.members, 1);
  assert.equal((await rows('admin', 'select id from public.members')).length, 1);
  assert.ok((await rows('admin', 'select id from public.audit_log')).length > 5);
  assert.equal((await rows('stranger', 'select id from public.members')).length, 0);
});

test('a member whose subscription was cancelled can still be renewed', async () => {
  const id = Number(await rpc('admin', 'public.admin_add_member($1)', [{name: 'سامح', phone: '01212345678', ...pkg(), paid: 2800}]));
  await db.query(`update public.subscriptions set status = 'cancelled', closed_at = now() where member_id = $1`, [id]);
  await assert.rejects(as('admin', 'select public.admin_attend($1)', [id]));
  await assert.rejects(as('admin', 'select public.admin_renew($1, $2)', [id, {...pkg(), paid: 3000}]), /أكبر من المستحق/);
  await as('admin', 'select public.admin_renew($1, $2)', [id, {...pkg(), paid: 2800, carry_sessions: true}]);
  const [m] = await rows('admin', 'select state, total_sessions, carried_sessions, debt_carried::float as debt from public.member_overview where id = $1', [id]);
  assert.deepEqual({...m}, {state: 'active', total_sessions: 8, carried_sessions: 0, debt: 0});
  assert.equal(await rpc('admin', 'public.admin_attend($1)', [id]), 7);
});

test('a wrong attendance can be deleted: the session goes back and the view shows the last visit', async () => {
  const id = Number(await rpc('admin', 'public.admin_add_member($1)', [{name: 'حازم', phone: '01012121212', ...pkg(), paid: 2800}]));
  assert.equal((await rows('admin', 'select last_attended_at from public.member_overview where id = $1', [id]))[0].last_attended_at, null);
  assert.equal(await rpc('admin', 'public.admin_attend($1)', [id]), 7);
  assert.equal(await rpc('admin', 'public.admin_attend($1)', [id]), 6);
  const visits = await rows('admin', 'select id, attended_at from public.attendance where member_id = $1 order by attended_at desc, id desc', [id]);
  assert.equal(visits.length, 2);
  const [view] = await rows('admin', 'select last_attended_at, remaining_sessions from public.member_overview where id = $1', [id]);
  assert.equal(view.last_attended_at.toISOString(), visits[0].attended_at.toISOString());

  await assert.rejects(as('member1', 'select public.admin_delete_attendance($1)', [visits[0].id]), /متاحة للإدارة فقط/);
  await assert.rejects(as('anon', 'select public.admin_delete_attendance($1)', [visits[0].id]), /permission denied/);
  assert.equal(await rpc('admin', 'public.admin_delete_attendance($1)', [visits[0].id]), 7);
  await assert.rejects(as('admin', 'select public.admin_delete_attendance($1)', [visits[0].id]), /غير موجود/);
  assert.equal((await rows('admin', 'select count(*)::int as n from public.attendance where member_id = $1', [id]))[0].n, 1);
  assert.ok((await rows('admin', `select id from public.audit_log where action = $1 and subject = $2`, [ACTIONS.cancelAttendance, String(id)])).length === 1);

  // After a renewal the old visit belongs to the closed subscription: deleting it must not add a session to the new one.
  await as('admin', 'select public.admin_renew($1, $2)', [id, {...pkg(), paid: 2800}]);
  assert.equal(await rpc('admin', 'public.admin_delete_attendance($1)', [visits[1].id]), null);
  assert.equal((await rows('admin', 'select remaining_sessions from public.member_overview where id = $1', [id]))[0].remaining_sessions, 8);
});

test('website content: everyone can read it, only admins can change it, and URLs are validated', async () => {
  const posts = [{slug: 'warmup', title: 'الإحماء', body: 'شرح', image: 'assets/media/warmup.webp'},
    {slug: 'clip', title: 'فيديو', video: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}];
  assert.deepEqual(await rows('anon', 'select * from public.site_content'), []);
  await assert.rejects(as('anon', `select public.admin_save_content('posts', '[]'::jsonb)`), /permission denied/);
  await assert.rejects(as('member1', `select public.admin_save_content('posts', '[]'::jsonb)`), /متاحة للإدارة فقط/);
  await assert.rejects(as('admin', `insert into public.site_content (key, value) values ('posts', '[]')`), /permission denied/);
  await assert.rejects(as('anon', `update public.site_content set value = '[]'`), /permission denied/);

  await as('admin', 'select public.admin_save_content($1, $2)', ['posts', JSON.stringify(posts)]);
  await as('admin', 'select public.admin_save_content($1, $2)', ['settings', JSON.stringify({announcement: 'جروب جديد'})]);
  const [row] = await rows('anon', `select value from public.site_content where key = 'posts'`);
  assert.equal(row.value[1].video, posts[1].video);
  assert.equal((await rows('stranger', 'select key from public.site_content order by key')).map(r => r.key).join(), 'posts,settings');

  const bad = async (key, value, pattern) =>
    assert.rejects(as('admin', 'select public.admin_save_content($1, $2)', [key, JSON.stringify(value)]), pattern);
  await bad('posts', [{title: 'x', image: 'javascript:alert(1)'}], /رابط غير صالح/);
  await bad('posts', [{title: 'x', video: 'data:text/html,hi'}], /رابط غير صالح/);
  await bad('posts', [{title: 'بدون صورة'}], /يحتاج صورة أو رابط فيديو/);
  await bad('posts', [{title: '', image: 'assets/a.webp'}], /عنوان الموضوع مطلوب/);
  await bad('gallery', [{caption: 'x'}], /يحتاج صورة/);
  await bad('posts', {title: 'x'}, /غير صالحة/);
  await bad('settings', [], /غير صالحة/);
  await bad('members', [], /غير معروف/);
  assert.equal((await rows('admin', 'select count(*)::int as n from public.audit_log where action = $1', [ACTIONS.siteContent]))[0].n, 2);
});

test('member accounts: sign-up requests wait for the admin, who activates or rejects them', async () => {
  // A visitor registers from «اشتراكي» (Supabase Auth inserts the user; the trigger files the request).
  const {rows: [{id: signup}]} = await db.query(`insert into auth.users (email, raw_user_meta_data) values ('new.boxer@example.com', $1) returning id`,
    [{name: ' لاعب جديد ', phone: '٠١٠٠٠٠٠٠٠٠٠'}]);
  users.signup = signup;
  const [request] = await rows('admin', 'select * from public.account_requests where user_id = $1', [signup]);
  assert.deepEqual([request.status, request.name, request.phone, request.email], ['pending', 'لاعب جديد', '01000000000', 'new.boxer@example.com']);
  assert.equal(await rpc('signup', 'public.my_role()'), 'pending');
  assert.deepEqual(await rows('signup', 'select id from public.members'), []);                     // nothing visible yet
  assert.equal((await rows('signup', 'select count(*)::int as n from public.account_requests'))[0].n, 1); // only their own request
  assert.equal((await rows('member1', 'select count(*)::int as n from public.account_requests where user_id <> $1', [users.member1]))[0].n, 0);
  await assert.rejects(as('signup', 'select public.member_request_checkin()'), /غير مفعّل/);
  await assert.rejects(as('signup', 'select public.admin_activate_account($1, $2)', [signup, 1]), /متاحة للإدارة فقط/);
  await assert.rejects(as('admin', 'select public.activate_member_account($1, $2)', [1, signup]), /permission denied/); // internal helper
  await assert.rejects(as('signup', `update public.account_requests set status = 'approved'`), /permission denied/);

  const id = await rpc('admin', 'public.admin_add_member($1)', [{name: 'لاعب جديد', phone: '01000000000', ...pkg(), paid: 0}]);
  await assert.rejects(as('admin', 'select public.admin_activate_account($1, $2)', [users.admin, id]), /حساب إدارة/);
  assert.equal(await rpc('admin', 'public.admin_activate_account($1, $2)', [signup, id]), signup);
  assert.equal(await rpc('signup', 'public.my_role()'), 'member');
  assert.equal((await rows('signup', 'select id from public.members'))[0].id, String(id));
  const [{status, member_id}] = await rows('admin', 'select status, member_id from public.account_requests where user_id = $1', [signup]);
  assert.deepEqual([status, member_id], ['approved', String(id)]);
  assert.ok((await db.query('select email_confirmed_at from auth.users where id = $1', [signup])).rows[0].email_confirmed_at, 'e-mail confirmed on activation');
  assert.ok((await rows('admin', 'select 1 from public.audit_log where action = $1 and subject = $2', [ACTIONS.activateAccount, String(id)])).length);
  await assert.rejects(as('admin', 'select public.admin_reject_account($1)', [signup]), /ألغِ الربط/);

  // Unlinking sends the account back to the review list; rejecting hides it.
  await as('admin', `select public.admin_link_member($1, '')`, [id]);
  assert.equal((await rows('admin', 'select status from public.account_requests where user_id = $1', [signup]))[0].status, 'pending');
  await as('admin', 'select public.admin_reject_account($1)', [signup]);
  assert.equal(await rpc('signup', 'public.my_role()'), 'rejected');
  // Linking by e-mail activates again.
  await as('admin', 'select public.admin_link_member($1, $2)', [id, 'NEW.boxer@example.com']);
  assert.equal(await rpc('signup', 'public.my_role()'), 'member');
  await assert.rejects(as('admin', 'select public.admin_link_member($1, $2)', [id, 'nobody@example.com']), /لا يوجد حساب/);
});

test('attendance requests from the member page count only after the admin approves', async () => {
  const id = Number((await rows('signup', 'select id from public.members'))[0].id);
  const before = (await rows('admin', 'select remaining_sessions from public.member_overview where id = $1', [id]))[0].remaining_sessions;
  const request = await rpc('signup', 'public.member_request_checkin()');
  assert.equal(await rpc('signup', 'public.member_request_checkin()'), request, 'one pending request at a time');
  assert.equal((await rows('admin', 'select remaining_sessions from public.member_overview where id = $1', [id]))[0].remaining_sessions, before);
  assert.equal((await rows('member1', 'select count(*)::int as n from public.checkin_requests'))[0].n, 0);   // others see nothing
  assert.equal((await as('signup', `update public.checkin_requests set status = 'approved'`)).rowCount, 0);  // RLS: admins only
  assert.equal((await rows('signup', 'select status from public.checkin_requests where id = $1', [request]))[0].status, 'pending');
  await assert.rejects(as('signup', 'select public.admin_review_checkin($1, true)', [request]), /متاحة للإدارة فقط/);

  // Rejected → nothing recorded; the member can ask again.
  assert.equal(await rpc('admin', 'public.admin_review_checkin($1, false, $2)', [request, 'لم يحضر']), null);
  assert.equal((await rows('signup', 'select status, reason from public.checkin_requests where id = $1', [request]))[0].reason, 'لم يحضر');
  const second = await rpc('signup', 'public.member_request_checkin()');
  assert.equal(await rpc('admin', 'public.admin_review_checkin($1, true)', [second]), before - 1);
  await assert.rejects(as('admin', 'select public.admin_review_checkin($1, true)', [second]), /تمت مراجعة/);
  const [visit] = await rows('signup', 'select attended_at from public.attendance where member_id = $1', [id]);
  const [{requested_at, attendance_id}] = await rows('signup', 'select requested_at, attendance_id from public.checkin_requests where id = $1', [second]);
  assert.equal(new Date(visit.attended_at).getTime(), new Date(requested_at).getTime(), 'the session keeps the time of the request');
  assert.ok(attendance_id);
  await assert.rejects(as('signup', 'select public.member_request_checkin()'), /اليوم بالفعل/);

  // A request is fulfilled automatically when the admin records attendance from the dashboard.
  await db.query(`update public.attendance set attended_at = attended_at - interval '1 day' where member_id = $1`, [id]);
  const third = await rpc('signup', 'public.member_request_checkin()');
  await as('admin', 'select public.admin_attend($1)', [id]);
  assert.equal((await rows('admin', 'select status from public.checkin_requests where id = $1', [third]))[0].status, 'approved');
  // Cancel by the member.
  await db.query(`update public.attendance set attended_at = attended_at - interval '2 day' where member_id = $1`, [id]);
  await rpc('signup', 'public.member_request_checkin()');
  await as('signup', 'select public.member_cancel_checkin()');
  assert.equal((await rows('signup', `select count(*)::int as n from public.checkin_requests where status = 'pending'`))[0].n, 0);
});

test('create-first-admin.sql: clear errors, confirms the e-mail, and the admin is never a pending sign-up', async () => {
  await assert.rejects(db.query(firstAdmin), /غيّر البريد admin@example.com/, 'the placeholder must be replaced');
  await assert.rejects(db.query(promote('nobody@example.com')), /لا يوجد حساب بالبريد nobody@example.com/);
  const {rows: [admin]} = await db.query(`select r.role, u.email_confirmed_at is not null as confirmed from public.user_roles r
    join auth.users u on u.id = r.user_id where u.id = $1`, [users.admin]);
  assert.deepEqual(admin, {role: 'admin', confirmed: true});

  // A second manager created in Authentication after the schema: the trigger files a sign-up request…
  const {rows: [{id}]} = await db.query(`insert into auth.users (email) values ('coach@example.com') returning id`);
  assert.equal((await db.query('select status from public.account_requests where user_id = $1', [id])).rows[0].status, 'pending');
  // …which disappears as soon as the script makes it an admin.
  await db.query(promote('coach@example.com'));
  assert.equal((await db.query('select count(*)::int as n from public.account_requests where user_id = $1', [id])).rows[0].n, 0);
  assert.equal((await db.query(`select count(*)::int as n from public.account_requests a join public.user_roles r
    on r.user_id = a.user_id where r.role = 'admin'`)).rows[0].n, 0, 'no admin is listed among the requests');
  await db.query('delete from auth.users where id = $1', [id]);
});
