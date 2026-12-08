// The earlier draft (branch feat/supabase-secure-data, later main 1bc75de) used the same Supabase project and
// created tables with the same names but different columns. supabase/schema.sql must upgrade such a project in place:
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
  // Minimal Supabase Storage (both schemas create a public bucket with admin-only write policies).
  await db.query(`create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean default false,
      file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text);
    alter table storage.objects enable row level security;`);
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
  // The draft's website row: phone and one branch address changed by the admin, one uploaded photo.
  await db.query(`insert into public.site_content (id, content) values (true, $1)`, [JSON.stringify({
    version: 1, copy: {navHome: 'الرئيسية'}, contact: {phone: '+20 111 222 3344', whatsapp: '+201112223344'},
    branches: [
      {id: 'district-7', name: 'الحي السابع', address: 'شارع ذاكر حسين، مدينة نصر'},
      {id: 'district-8', name: 'الحي الثامن', address: 'شارع إبراهيم الرفاعي، الدور الثاني'}
    ],
    gallery: [{id: 'coach', src: './assets/coach.webp'}, {id: 'up', src: 'https://prnwlfzwoqpozwddpmxo.supabase.co/storage/v1/object/public/academy-media/a.webp'}]
  })]);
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

test('the draft website row is kept as legacy_site_content; changed phone and branch address are copied', async () => {
  const columns = (await all(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'site_content' order by 1`)).map(r => r.column_name);
  assert.deepEqual(columns, ['key', 'updated_at', 'updated_by', 'value'], 'site_content has the new shape');
  assert.equal((await all('select count(*)::int as n from public.legacy_site_content'))[0].n, 1, 'the draft row is kept');
  const rows = await all('select key, value from public.site_content');
  assert.deepEqual(rows.map(r => r.key), ['settings'], 'only settings are written; topics and gallery keep the built-in content');
  const settings = rows[0].value;
  assert.equal(settings.phone, '01112223344', '+20 numbers become local');
  assert.deepEqual(settings.branches, [{id: 'branch-8', street: 'شارع إبراهيم الرفاعي، الدور الثاني', hours: ''}], 'unchanged draft defaults are skipped');
  const {SETTINGS} = await import('../../src/content.mjs');
  assert.deepEqual(settings.socials, SETTINGS.socials, 'the built-in social links stay on the public pages');
  const buckets = (await all('select id, public from storage.buckets order by id')).map(b => [b.id, b.public]);
  assert.deepEqual(buckets, [['academy-media', true], ['site-media', true]], 'the draft bucket (uploaded photos) is kept next to the new one');

  const can = async (role, table) => (await all(`select has_table_privilege($1, $2, 'select') as ok`, [role, table]))[0].ok;
  assert.equal(await can('anon', 'public.legacy_site_content'), false, 'the backup is not public');
  assert.equal(await can('authenticated', 'public.legacy_site_content'), false);
  await db.query('begin');
  await db.query('set local role anon');
  assert.equal((await db.query('select count(*)::int as n from public.site_content')).rows[0].n, 1, 'visitors read the new table');
  await db.query('rollback');

  await db.query('begin');
  await db.query('set local role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin]);
  await db.query(`select public.admin_save_content('posts', $1)`, [JSON.stringify([{slug: 't1', title: 'موضوع', image: 'assets/media/a.webp'}])]);
  assert.equal((await db.query(`select value->0->>'title' as t from public.site_content where key = 'posts'`)).rows[0].t, 'موضوع');
  await db.query('rollback');

  await db.query(schema);
  assert.equal((await all(`select count(*)::int as n from public.site_content where key = 'settings'`))[0].n, 1, 'not copied twice');
});
