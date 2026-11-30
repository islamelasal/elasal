// The earlier draft (branch feat/supabase-secure-data) used the same Supabase project and created tables
// with the same names but different columns. supabase/schema.sql must upgrade such a project in place:
// rename the draft tables to legacy_*, create the new ones and copy the data. Run with: npm run test:sql
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const [schema, stub, draft] = await Promise.all([read('supabase/schema.sql'), read('tests/sql/supabase-stub.sql'), read('tests/sql/fixtures/draft-schema.sql')]);
const port = 55000 + Math.floor(Math.random() * 900);
let server, dir, db, admin, member;
const day = offset => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const M1 = 1732600000000123, M2 = 1732600000000456, GONE = 1732600000000999;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'elasal-pg-legacy-'));
  server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'), user: 'postgres', password: 'postgres', port, persistent: false, onLog: () => {},
    initdbFlags: ['--lc-messages=C', '--encoding=UTF8', '--locale=C.UTF-8']
  });
  await server.initialise();
  await server.start();
  db = new pg.Client({host: '127.0.0.1', port, user: 'postgres', password: 'postgres', database: 'postgres'});
  await db.connect();
  await db.query(stub);
  await db.query(draft);
  admin = (await db.query(`insert into auth.users (email) values ('admin@example.com') returning id`)).rows[0].id;
  member = (await db.query(`insert into auth.users (email) values ('m1@example.com') returning id`)).rows[0].id;
  await db.query(`insert into public.user_roles values ($1, 'admin'), ($2, 'member')`, [admin, member]);
  await db.query(`update public.academy_settings set admin_whatsapp = '01004969332'`);
  await db.query(`insert into public.members (id, name, phone, photo, auth_user_id) values
    ($1, 'يوسف', '01012345678', '', $3), ($2, 'كريم', '٠١١١٢٣٤٥٦٧٨', 'https://example.com/x.webp', null)`, [M1, M2, member]);
  await db.query(`insert into public.subscriptions (member_id, start_date, end_date, package_type, total_price, debt_carried, paid, total_sessions, remaining_sessions, is_current) values
    ($1, $3, $4, 'p8', 2800, 0, 2800, 8, 0, false),
    ($1, $4, $5, 'p12', 3800, 0, 3000, 12, 10, true),
    ($2, $4, $5, 'g1', 1200, 0, 1200, 8, 8, true)`, [M1, M2, day(-60), day(-5), day(40)]);
  await db.query(`insert into public.payments (id, member_id, amount, paid_on, kind) values
    (1, $1, 2800, $3, 'subscription'), (2, $1, 3000, $4, 'renewal'), (3, $2, 1200, $4, 'subscription'), (4, $5, 500, $3, 'subscription')`,
  [M1, M2, day(-60), day(-5), GONE]);
  await db.query(`insert into public.expenses (id, title, amount, expense_date, legacy_date) values (10, 'كهرباء', 350, $1, null), (11, 'قديم', 100, null, '٣/٢/٢٠٢٥')`, [day(-3)]);
  await db.query(`insert into public.academy_audit (id, action, subject, occurred_at) values
    ('a1', 'تسجيل حضور', $1, now() - interval '2 days'), ('a2', 'تسجيل حضور', $1, now() - interval '1 day'), ('a3', 'إضافة مشترك', $2, now())`, [String(M1), String(M2)]);
  await db.query(schema);
});

after(async () => {
  await db?.end();
  await server?.stop();
  if (dir) await rm(dir, {recursive: true, force: true});
});

const all = async (sql, params) => (await db.query(sql, params)).rows;

test('draft tables are kept as legacy_* and the new tables are created next to them', async () => {
  const tables = (await all(`select tablename from pg_tables where schemaname = 'public' order by 1`)).map(r => r.tablename);
  for (const t of ['legacy_members', 'legacy_subscriptions', 'legacy_payments', 'legacy_expenses', 'members', 'subscriptions', 'payments', 'expenses', 'attendance', 'audit_log', 'settings'])
    assert.ok(tables.includes(t), t);
  assert.equal((await all('select count(*)::int as n from public.legacy_members'))[0].n, 2, 'legacy data is untouched');
  const old = await all(`select proname from pg_proc where proname in ('admin_write_academy_state', 'admin_academy_state', 'admin_link_academy_member')`);
  assert.deepEqual(old, [], 'draft functions that would write into the new tables are removed');
});

test('members, subscriptions, payments, expenses, audit and settings are copied', async () => {
  const members = await all('select id::text, name, phone, photo, user_id from public.members order by id');
  assert.deepEqual(members, [
    {id: String(M1), name: 'يوسف', phone: '01012345678', photo: '', user_id: member},
    {id: String(M2), name: 'كريم', phone: '01112345678', photo: '', user_id: null}
  ]);
  const subs = await all('select member_id::text, package_type, status, remaining::float, remaining_sessions from public.subscriptions order by member_id, start_date');
  assert.deepEqual(subs.map(s => [s.package_type, s.status]), [['p8', 'renewed'], ['p12', 'active'], ['g1', 'active']]);
  assert.equal(subs[1].remaining, 800);
  const payments = await all('select id::int, member_id::text, subscription_id is not null as linked from public.payments order by id');
  assert.equal(payments.length, 4);
  assert.equal(payments[3].member_id, null, 'payments of deleted members stay in the accounts');
  const expenses = await all('select id::int, spent_on is null as undated, original_date from public.expenses order by id');
  assert.deepEqual(expenses, [{id: 10, undated: false, original_date: null}, {id: 11, undated: true, original_date: '٣/٢/٢٠٢٥'}]);
  assert.equal((await all('select count(*)::int as n from public.audit_log'))[0].n, 3);
  assert.equal((await all('select count(*)::int as n from public.attendance where member_id = $1', [M1]))[0].n, 2, 'attendance rebuilt from the audit');
  assert.equal((await all('select admin_whatsapp from public.settings'))[0].admin_whatsapp, '01004969332');
});

test('running the schema again does not copy twice, and the new functions work for the old accounts', async () => {
  await db.query(schema);
  assert.equal((await all('select count(*)::int as n from public.subscriptions'))[0].n, 3);
  assert.equal((await all('select count(*)::int as n from public.attendance'))[0].n, 2);
  await db.query('begin');
  await db.query('set local role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin]);
  const {rows: [{admin_attend}]} = await db.query('select public.admin_attend($1)', [M1]);
  assert.equal(admin_attend, 9);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [member]);
  const {rows: [{my_role}]} = await db.query('select public.my_role()');
  assert.equal(my_role, 'member');
  const visible = await db.query('select id::text from public.members');
  assert.deepEqual(visible.rows, [{id: String(M1)}], 'a linked member still sees only their own row');
  await assert.rejects(db.query('select * from public.legacy_members'), /permission denied/);
  await db.query('rollback');
});
