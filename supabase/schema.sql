-- =============================================================================
-- أكاديمية العسال للملاكمة — قاعدة بيانات Supabase
-- Elasal Boxing Academy — Supabase schema, Row Level Security and RPC functions.
--
-- How to run: Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- The script is idempotent: running it again upgrades functions/policies without losing data.
-- See SUPABASE.ar.md for the full Arabic setup guide (first admin, linking member accounts).
--
-- Access model
--   • anon (visitors)        : no access to any table or function. The public site is static HTML.
--   • authenticated member   : SELECT only their own member row, subscriptions, payments and attendance.
--   • admin (user_roles)     : full CRUD on everything through RLS + the admin_* RPC functions.
-- Business writes go through admin_* functions so every change is atomic, validated and audited.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- "Today" in the academy's timezone (subscriptions expire by Cairo calendar days).
create or replace function public.cairo_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Africa/Cairo')::date
$$;

-- ---------------------------------------------------------------------------
-- Upgrade from the earlier draft (branch feat/supabase-secure-data)
-- That draft used the same Supabase project and created members / subscriptions / payments / expenses
-- with different columns. If they exist, they are renamed to legacy_* (nothing is deleted) so the tables
-- below can be created; their data is copied over at the end of this file.
-- ---------------------------------------------------------------------------

do $$
declare t text; idx record;
begin
  foreach t in array array['members', 'subscriptions', 'payments', 'expenses'] loop
    continue when to_regclass('public.' || t) is null or to_regclass('public.legacy_' || t) is not null;
    continue when not exists (
      select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t
        and c.column_name = case t when 'members' then 'auth_user_id' when 'subscriptions' then 'is_current'
                                   when 'payments' then 'paid_on' else 'expense_date' end)
      or (t = 'payments' and exists (select 1 from information_schema.columns c
            where c.table_schema = 'public' and c.table_name = 'payments' and c.column_name = 'subscription_id'));
    -- Index names are schema-wide (members_pkey…), so rename them too.
    for idx in select indexname from pg_indexes where schemaname = 'public' and tablename = t loop
      execute format('alter index public.%I rename to %I', idx.indexname, left('legacy_' || idx.indexname, 63));
    end loop;
    execute format('alter table public.%I rename to %I', t, 'legacy_' || t);
    execute format('revoke all on public.%I from public, anon, authenticated', 'legacy_' || t);
    raise notice 'Renamed the earlier draft table public.% to public.legacy_% (its data is copied below).', t, t;
  end loop;
  -- The draft kept the whole public website in one row (id boolean, content jsonb); ours keeps one row per
  -- part (key/value). Its row is kept as legacy_site_content; the phone and branch addresses are copied below.
  if to_regclass('public.site_content') is not null and to_regclass('public.legacy_site_content') is null
     and exists (select 1 from information_schema.columns c
                 where c.table_schema = 'public' and c.table_name = 'site_content' and c.column_name = 'content')
     and not exists (select 1 from information_schema.columns c
                     where c.table_schema = 'public' and c.table_name = 'site_content' and c.column_name = 'key') then
    for idx in select indexname from pg_indexes where schemaname = 'public' and tablename = 'site_content' loop
      execute format('alter index public.%I rename to %I', idx.indexname, left('legacy_' || idx.indexname, 63));
    end loop;
    alter table public.site_content rename to legacy_site_content;
    drop policy if exists academy_public_site on public.legacy_site_content;   -- the backup is not public
    revoke all on public.legacy_site_content from public, anon, authenticated;
    raise notice 'Renamed the earlier draft table public.site_content to public.legacy_site_content.';
  end if;
  -- The draft's functions look tables up by name at run time, so they would now touch the new tables.
  drop function if exists public.admin_academy_state();
  drop function if exists public.admin_save_academy_backup(text);
  drop function if exists public.admin_write_academy_state(jsonb, bigint, boolean);
  drop function if exists public.admin_link_academy_member(bigint, text);
  if to_regclass('public.user_roles') is not null then
    drop policy if exists academy_admin_all on public.user_roles;
    drop policy if exists academy_role_self on public.user_roles;
    drop trigger if exists academy_data_revision on public.user_roles;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Roles / permissions. A user with role 'admin' manages everything.
-- Members do not need a row here: access to their own data comes from members.user_id.
create table if not exists public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'member' check (role in ('admin', 'member')),
  created_at timestamptz not null default now()
);
alter table public.user_roles add column if not exists created_at timestamptz not null default now();

-- Single-row academy settings.
create table if not exists public.settings (
  id             smallint primary key default 1 check (id = 1),
  admin_whatsapp text not null default '' check (admin_whatsapp ~ '^([+0-9 ()-]{7,25})?$'),
  manager_photo  text not null default '' check (manager_photo = '' or (char_length(manager_photo) <= 40000
                   and manager_photo ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$')),
  updated_at     timestamptz not null default now(),
  updated_by     uuid default auth.uid()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

-- Members (people). The id doubles as the membership code; imported backups keep their old ids
-- so printed QR codes stay valid. user_id links the member to their login (optional).
create table if not exists public.members (
  id         bigint generated by default as identity primary key,
  name       text not null check (char_length(btrim(name)) between 1 and 100),
  phone      text not null check (phone ~ '^[+0-9 ()-]{7,25}$'),
  photo      text not null default '' check (photo = '' or (char_length(photo) <= 40000
               and photo ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$')),
  user_id    uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Private admin notes (injuries, level…) are kept apart so members never see them.
create table if not exists public.member_notes (
  member_id  bigint primary key references public.members (id) on delete cascade,
  notes      text not null default '' check (char_length(notes) <= 500),
  updated_at timestamptz not null default now()
);

-- Subscriptions: one row per package period. Exactly one 'active' row per member;
-- renewals close the previous row (status 'renewed') so the full history is kept.
-- start_date = first day, end_date = expiry date (the subscription is valid until the day before).
create table if not exists public.subscriptions (
  id                 bigint generated by default as identity primary key,
  member_id          bigint not null references public.members (id) on delete cascade,
  package_type       text not null check (package_type in ('p5','p8','p12','p24','g1','g3','g6','g12','custom')),
  start_date         date not null,
  end_date           date not null,
  validity_days      integer generated always as (end_date - start_date) stored,
  total_sessions     integer not null check (total_sessions between 1 and 1000),
  remaining_sessions integer not null,
  carried_sessions   integer not null default 0 check (carried_sessions >= 0),
  price              numeric(12,2) not null check (price between 0 and 10000000),
  debt_carried       numeric(12,2) not null default 0 check (debt_carried between 0 and 10000000),
  paid               numeric(12,2) not null default 0 check (paid >= 0),
  remaining          numeric(12,2) generated always as (price + debt_carried - paid) stored,
  status             text not null default 'active' check (status in ('active', 'renewed', 'cancelled')),
  created_at         timestamptz not null default now(),
  created_by         uuid default auth.uid(),
  closed_at          timestamptz,
  constraint subscriptions_dates_valid    check (end_date > start_date and end_date - start_date <= 3650),
  constraint subscriptions_sessions_valid check (remaining_sessions between 0 and total_sessions),
  constraint subscriptions_paid_within_due check (paid <= price + debt_carried)
);
create unique index if not exists subscriptions_one_active on public.subscriptions (member_id) where status = 'active';
create index if not exists subscriptions_member_idx on public.subscriptions (member_id, start_date desc);
create index if not exists subscriptions_end_idx on public.subscriptions (end_date) where status = 'active';

-- Money received (negative amounts are corrections). member_id survives as NULL if the member is deleted,
-- so past income stays in the accounts.
create table if not exists public.payments (
  id              bigint generated by default as identity primary key,
  member_id       bigint references public.members (id) on delete set null,
  subscription_id bigint references public.subscriptions (id) on delete set null,
  amount          numeric(12,2) not null check (amount <> 0 and abs(amount) <= 10000000),
  kind            text not null check (kind in ('opening', 'subscription', 'adjustment', 'renewal', 'settlement')),
  paid_on         date not null default public.cairo_today(),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid()
);
create index if not exists payments_member_idx on public.payments (member_id);
create index if not exists payments_date_idx on public.payments (paid_on);

-- One row per attended session.
create table if not exists public.attendance (
  id              bigint generated by default as identity primary key,
  member_id       bigint not null references public.members (id) on delete cascade,
  subscription_id bigint references public.subscriptions (id) on delete set null,
  attended_at     timestamptz not null default now(),
  created_by      uuid default auth.uid()
);
create index if not exists attendance_member_idx on public.attendance (member_id, attended_at desc);

create table if not exists public.expenses (
  id            bigint generated by default as identity primary key,
  title         text not null check (char_length(btrim(title)) between 1 and 200),
  amount        numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  spent_on      date,                        -- NULL only for imported legacy rows without a valid date
  original_date text check (char_length(original_date) <= 40),
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  constraint expenses_has_date check (spent_on is not null or original_date is not null)
);
create index if not exists expenses_date_idx on public.expenses (spent_on);

-- Append-only audit trail. Action labels match ACTIONS in model.js (reports count attendance from it).
create table if not exists public.audit_log (
  id      text primary key default gen_random_uuid()::text check (char_length(id) <= 50),
  action  text not null check (char_length(action) between 1 and 80),
  subject text not null default '' check (char_length(subject) <= 100),
  at      timestamptz not null default now(),
  actor   uuid default auth.uid()
);
create index if not exists audit_log_at_idx on public.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Role helpers (SECURITY DEFINER so policies can read user_roles without recursion)
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'admin')
$$;

create or replace function public.current_member_id()
returns bigint language sql stable security definer set search_path = '' as $$
  select id from public.members where user_id = auth.uid()
$$;

create or replace function public.require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'هذه العملية متاحة للإدارة فقط.' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists members_touch on public.members;
create trigger members_touch before update on public.members for each row execute function public.touch_updated_at();
drop trigger if exists member_notes_touch on public.member_notes;
create trigger member_notes_touch before update on public.member_notes for each row execute function public.touch_updated_at();
drop trigger if exists settings_touch on public.settings;
create trigger settings_touch before update on public.settings for each row execute function public.touch_updated_at();

-- Never leave the academy without an admin (blocks deleting/demoting the last one).
create or replace function public.keep_last_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin' or new.user_id <> old.user_id)
     and not exists (select 1 from public.user_roles where role = 'admin' and user_id <> old.user_id) then
    raise exception 'لا يمكن إزالة آخر حساب إدارة.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists user_roles_keep_admin on public.user_roles;
create trigger user_roles_keep_admin before update or delete on public.user_roles
  for each row execute function public.keep_last_admin();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.user_roles    enable row level security;
alter table public.settings      enable row level security;
alter table public.members       enable row level security;
alter table public.member_notes  enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments      enable row level security;
alter table public.attendance    enable row level security;
alter table public.expenses      enable row level security;
alter table public.audit_log     enable row level security;

-- user_roles: everyone signed in can read their own role; only admins manage roles.
drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists user_roles_admin_write on public.user_roles;
create policy user_roles_admin_write on public.user_roles for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Admin-only tables.
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists member_notes_admin on public.member_notes;
create policy member_notes_admin on public.member_notes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists expenses_admin on public.expenses;
create policy expenses_admin on public.expenses for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists audit_admin_select on public.audit_log;
create policy audit_admin_select on public.audit_log for select to authenticated using ((select public.is_admin()));
drop policy if exists audit_admin_insert on public.audit_log;
create policy audit_admin_insert on public.audit_log for insert to authenticated with check ((select public.is_admin()));

-- Member-owned tables: admins do everything, a member reads only their own rows.
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
drop policy if exists members_admin_write on public.members;
create policy members_admin_write on public.members for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists subscriptions_select on public.subscriptions;
create policy subscriptions_select on public.subscriptions for select to authenticated
  using ((select public.is_admin()) or member_id = (select public.current_member_id()));
drop policy if exists subscriptions_admin_write on public.subscriptions;
create policy subscriptions_admin_write on public.subscriptions for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated
  using ((select public.is_admin()) or member_id = (select public.current_member_id()));
drop policy if exists payments_admin_write on public.payments;
create policy payments_admin_write on public.payments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance for select to authenticated
  using ((select public.is_admin()) or member_id = (select public.current_member_id()));
drop policy if exists attendance_admin_write on public.attendance;
create policy attendance_admin_write on public.attendance for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Admin overview (security_invoker: the caller's RLS applies to every joined table)
-- ---------------------------------------------------------------------------

create or replace view public.member_overview with (security_invoker = true) as
select m.id, m.name, m.phone, m.photo, m.user_id, m.created_at,
       coalesce(n.notes, '') as notes,
       s.id as subscription_id, s.package_type, s.start_date, s.end_date, s.validity_days,
       s.total_sessions, s.remaining_sessions, s.carried_sessions, s.price, s.debt_carried, s.paid, s.remaining,
       case
         when s.id is null then 'none'
         when s.end_date <= public.cairo_today() then 'expired'
         when s.remaining_sessions <= 0 then 'exhausted'
         else 'active'
       end as state,
       (select max(a.attended_at) from public.attendance a where a.member_id = m.id) as last_attended_at
from public.members m
left join public.member_notes n on n.member_id = m.id
left join public.subscriptions s on s.member_id = m.id and s.status = 'active';

-- ---------------------------------------------------------------------------
-- Privileges: nothing for anon; authenticated goes through RLS.
-- ---------------------------------------------------------------------------

revoke all on public.user_roles, public.settings, public.members, public.member_notes, public.subscriptions,
  public.payments, public.attendance, public.expenses, public.audit_log, public.member_overview from anon, public;
grant select, insert, update, delete on public.user_roles, public.settings, public.members, public.member_notes,
  public.subscriptions, public.payments, public.attendance, public.expenses to authenticated;
grant select, insert on public.audit_log to authenticated;     -- append-only
revoke update, delete, truncate on public.audit_log from authenticated;
grant select on public.member_overview to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all sequences in schema public from anon;

-- ---------------------------------------------------------------------------
-- Internal validation helpers
-- ---------------------------------------------------------------------------

create or replace function public.audit(p_action text, p_subject text default '')
returns void language sql security invoker set search_path = '' as $$
  insert into public.audit_log (action, subject) values (p_action, left(coalesce(p_subject, ''), 100));
$$;

create or replace function public.clean_text(p_value text, p_label text, p_max integer, p_required boolean default true)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p_value, ''));
begin
  if p_required and v = '' then raise exception '% مطلوب.', p_label using errcode = '22023'; end if;
  if char_length(v) > p_max then raise exception '% يجب ألا يتجاوز % حرفًا.', p_label, p_max using errcode = '22023'; end if;
  return v;
end $$;

create or replace function public.clean_phone(p_value text, p_label text default 'رقم الهاتف', p_optional boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p_value, ''));
begin
  if v = '' and p_optional then return ''; end if;
  if v !~ '^[+0-9 ()-]{7,25}$' then raise exception '% غير صالح؛ مثال: 01012345678', p_label using errcode = '22023'; end if;
  return v;
end $$;

create or replace function public.clean_money(p_value jsonb, p_label text, p_min numeric default 0)
returns numeric language plpgsql immutable set search_path = '' as $$
declare v numeric;
begin
  begin
    v := round((p_value #>> '{}')::numeric, 2);
  exception when others then
    raise exception '% غير صالح.', p_label using errcode = '22023';
  end;
  if v is null or v < p_min or v > 10000000 then raise exception '% غير صالح.', p_label using errcode = '22023'; end if;
  return v;
end $$;

-- Validates a package payload {package_type, start_date, end_date, total_sessions, price}.
create or replace function public.clean_package(p jsonb)
returns table (package_type text, start_date date, end_date date, total_sessions integer, price numeric)
language plpgsql immutable set search_path = '' as $$
begin
  package_type := coalesce(p->>'package_type', '');
  if package_type not in ('p5','p8','p12','p24','g1','g3','g6','g12','custom') then
    raise exception 'باقة غير صالحة.' using errcode = '22023';
  end if;
  begin
    start_date := (p->>'start_date')::date;
    end_date := (p->>'end_date')::date;
  exception when others then
    raise exception 'تاريخ البداية أو النهاية غير صالح.' using errcode = '22023';
  end;
  if start_date is null or end_date is null then raise exception 'حدد تاريخ البداية وتاريخ النهاية.' using errcode = '22023'; end if;
  if end_date <= start_date then raise exception 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية.' using errcode = '22023'; end if;
  if end_date - start_date > 3650 then raise exception 'مدة الاشتراك لا تتجاوز 3650 يومًا.' using errcode = '22023'; end if;
  begin
    total_sessions := (p->>'total_sessions')::integer;
  exception when others then
    raise exception 'عدد الحصص غير صالح.' using errcode = '22023';
  end;
  if total_sessions is null or total_sessions < 1 or total_sessions > 1000 then
    raise exception 'عدد الحصص بين 1 و1000.' using errcode = '22023';
  end if;
  price := public.clean_money(p->'price', 'سعر الباقة');
  return next;
end $$;

create or replace function public.clean_photo(p_value text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p_value, '') = '' then return ''; end if;
  if char_length(p_value) > 40000 or p_value !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$' then
    raise exception 'الصورة غير صالحة أو كبيرة؛ أعد اختيارها لضغطها.' using errcode = '22023';
  end if;
  return p_value;
end $$;

create or replace function public.active_subscription(p_member_id bigint)
returns public.subscriptions language plpgsql security invoker set search_path = '' as $$
declare s public.subscriptions;
begin
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'المشترك غير موجود؛ ربما حُذف. حدّث البيانات.' using errcode = 'P0002';
  end if;
  select * into s from public.subscriptions where member_id = p_member_id and status = 'active' for update;
  if s.id is null then raise exception 'لا يوجد اشتراك فعّال لهذا المشترك.' using errcode = 'P0002'; end if;
  return s;
end $$;

-- ---------------------------------------------------------------------------
-- Admin RPC functions (SECURITY INVOKER: RLS still applies; require_admin gives a clear message)
-- ---------------------------------------------------------------------------

-- p: {name, phone, photo, notes, package_type, start_date, end_date, total_sessions, price, paid}
create or replace function public.admin_add_member(p jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  pkg record; v_paid numeric; v_member bigint; v_sub bigint;
begin
  perform public.require_admin();
  select * into pkg from public.clean_package(p);
  v_paid := public.clean_money(coalesce(p->'paid', '0'), 'المبلغ المدفوع');
  if v_paid > pkg.price then raise exception 'المبلغ المدفوع أكبر من سعر الباقة.' using errcode = '22023'; end if;
  insert into public.members (name, phone, photo)
  values (public.clean_text(p->>'name', 'اسم المشترك', 100), public.clean_phone(p->>'phone'), public.clean_photo(p->>'photo'))
  returning id into v_member;
  insert into public.member_notes (member_id, notes) values (v_member, public.clean_text(p->>'notes', 'الملاحظات', 500, false));
  insert into public.subscriptions (member_id, package_type, start_date, end_date, total_sessions, remaining_sessions, price, paid)
  values (v_member, pkg.package_type, pkg.start_date, pkg.end_date, pkg.total_sessions, pkg.total_sessions, pkg.price, v_paid)
  returning id into v_sub;
  if v_paid > 0 then
    insert into public.payments (member_id, subscription_id, amount, kind) values (v_member, v_sub, v_paid, 'subscription');
  end if;
  perform public.audit('إضافة مشترك', v_member::text);
  return v_member;
end $$;

-- p: {name, phone, notes, photo (omit = keep, '' = remove), package_type, start_date, end_date, total_sessions, price, paid}
-- Edits the current subscription in place; attended sessions are preserved, the paid delta is recorded as an adjustment.
create or replace function public.admin_update_member(p_member_id bigint, p jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  s public.subscriptions; pkg record; v_paid numeric; v_attended integer;
begin
  perform public.require_admin();
  s := public.active_subscription(p_member_id);
  select * into pkg from public.clean_package(p);
  v_paid := public.clean_money(p->'paid', 'المبلغ المدفوع');
  if v_paid > pkg.price + s.debt_carried then
    raise exception 'المبلغ المدفوع أكبر من المستحق (سعر الباقة + المرحّل).' using errcode = '22023';
  end if;
  update public.members set
    name = public.clean_text(p->>'name', 'اسم المشترك', 100),
    phone = public.clean_phone(p->>'phone'),
    photo = case when p ? 'photo' then public.clean_photo(p->>'photo') else photo end
  where id = p_member_id;
  insert into public.member_notes (member_id, notes) values (p_member_id, public.clean_text(p->>'notes', 'الملاحظات', 500, false))
  on conflict (member_id) do update set notes = excluded.notes;
  v_attended := s.total_sessions - s.remaining_sessions;
  update public.subscriptions set
    package_type = pkg.package_type, start_date = pkg.start_date, end_date = pkg.end_date,
    total_sessions = pkg.total_sessions, remaining_sessions = greatest(0, pkg.total_sessions - v_attended),
    price = pkg.price, paid = v_paid
  where id = s.id;
  if v_paid <> s.paid then
    insert into public.payments (member_id, subscription_id, amount, kind) values (p_member_id, s.id, v_paid - s.paid, 'adjustment');
  end if;
  perform public.audit('تعديل مشترك', p_member_id::text);
end $$;

-- p: {package_type, start_date, end_date, total_sessions, price, paid, carry_sessions}
-- Closes the current subscription (kept as history) and opens a new one. Unpaid balance is carried over.
create or replace function public.admin_renew(p_member_id bigint, p jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  s public.subscriptions; pkg record; v_paid numeric; v_carry integer := 0; v_total integer; v_sub bigint;
begin
  perform public.require_admin();
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'المشترك غير موجود؛ ربما حُذف. حدّث البيانات.' using errcode = 'P0002';
  end if;
  -- A member without an active subscription (e.g. cancelled by hand) can still be renewed.
  select * into s from public.subscriptions where member_id = p_member_id and status = 'active' for update;
  select * into pkg from public.clean_package(p);
  v_paid := public.clean_money(coalesce(p->'paid', '0'), 'المبلغ المقبوض');
  if v_paid > coalesce(s.remaining, 0) + pkg.price then
    raise exception 'المبلغ المقبوض أكبر من المستحق (السعر + المستحق السابق).' using errcode = '22023';
  end if;
  if s.id is not null and coalesce((p->>'carry_sessions')::boolean, false) and s.end_date > public.cairo_today() then
    v_carry := s.remaining_sessions;
  end if;
  v_total := pkg.total_sessions + v_carry;
  if v_total > 1000 then raise exception 'إجمالي الحصص بعد الترحيل يتجاوز 1000.' using errcode = '22023'; end if;
  update public.subscriptions set status = 'renewed', closed_at = now() where id = s.id;
  insert into public.subscriptions (member_id, package_type, start_date, end_date, total_sessions, remaining_sessions,
                                    carried_sessions, price, debt_carried, paid)
  values (p_member_id, pkg.package_type, pkg.start_date, pkg.end_date, v_total, v_total, v_carry, pkg.price,
          greatest(coalesce(s.remaining, 0), 0), v_paid)
  returning id into v_sub;
  if v_paid > 0 then
    insert into public.payments (member_id, subscription_id, amount, kind) values (p_member_id, v_sub, v_paid, 'renewal');
  end if;
  perform public.audit('تجديد اشتراك', p_member_id::text);
  return v_sub;
end $$;

-- Records one attended session. Returns the remaining sessions.
create or replace function public.admin_attend(p_member_id bigint)
returns integer language plpgsql security invoker set search_path = '' as $$
declare s public.subscriptions; v_att bigint;
begin
  perform public.require_admin();
  s := public.active_subscription(p_member_id);
  if s.end_date <= public.cairo_today() then raise exception 'الاشتراك منتهٍ؛ جدّد الاشتراك.' using errcode = '22023'; end if;
  if s.remaining_sessions <= 0 then raise exception 'لا توجد حصص متبقية؛ جدّد الاشتراك.' using errcode = '22023'; end if;
  update public.subscriptions set remaining_sessions = remaining_sessions - 1 where id = s.id;
  insert into public.attendance (member_id, subscription_id) values (p_member_id, s.id) returning id into v_att;
  -- A waiting request from the member page is fulfilled by this check-in.
  if to_regclass('public.checkin_requests') is not null then
    update public.checkin_requests set status = 'approved', decided_at = now(), decided_by = auth.uid(), attendance_id = v_att
    where member_id = p_member_id and status = 'pending';
  end if;
  perform public.audit('تسجيل حضور', p_member_id::text);
  return s.remaining_sessions - 1;
end $$;

-- Cancels one recorded session (recorded by mistake). The session goes back to the member's balance when it
-- belongs to the current subscription. Returns the remaining sessions of the current subscription (or NULL).
create or replace function public.admin_delete_attendance(p_attendance_id bigint)
returns integer language plpgsql security invoker set search_path = '' as $$
declare a public.attendance; s public.subscriptions;
begin
  perform public.require_admin();
  delete from public.attendance where id = p_attendance_id returning * into a;
  if a.id is null then raise exception 'سجل الحضور غير موجود؛ حدّث البيانات.' using errcode = 'P0002'; end if;
  select * into s from public.subscriptions where id = a.subscription_id and status = 'active' for update;
  if s.id is not null and s.remaining_sessions < s.total_sessions then
    update public.subscriptions set remaining_sessions = remaining_sessions + 1 where id = s.id returning * into s;
  end if;
  perform public.audit('إلغاء حضور', a.member_id::text);
  return s.remaining_sessions;
end $$;

create or replace function public.admin_correct_sessions(p_member_id bigint, p_remaining integer)
returns void language plpgsql security invoker set search_path = '' as $$
declare s public.subscriptions;
begin
  perform public.require_admin();
  s := public.active_subscription(p_member_id);
  if p_remaining is null or p_remaining < 0 or p_remaining > s.total_sessions then
    raise exception 'عدد الحصص المتبقية بين 0 و%.', s.total_sessions using errcode = '22023';
  end if;
  update public.subscriptions set remaining_sessions = p_remaining where id = s.id;
  perform public.audit('تصحيح رصيد الحصص', p_member_id::text);
end $$;

create or replace function public.admin_settle(p_member_id bigint, p_amount numeric)
returns void language plpgsql security invoker set search_path = '' as $$
declare s public.subscriptions; v numeric := round(p_amount, 2);
begin
  perform public.require_admin();
  s := public.active_subscription(p_member_id);
  if v is null or v <= 0 or v > s.remaining then
    raise exception 'المبلغ المقبوض يجب أن يكون بين 0.01 و%.', s.remaining using errcode = '22023';
  end if;
  update public.subscriptions set paid = paid + v where id = s.id;
  insert into public.payments (member_id, subscription_id, amount, kind) values (p_member_id, s.id, v, 'settlement');
  perform public.audit('تسجيل سداد', p_member_id::text);
end $$;

create or replace function public.admin_delete_member(p_member_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.require_admin();
  delete from public.members where id = p_member_id;
  if not found then raise exception 'المشترك غير موجود؛ ربما حُذف. حدّث البيانات.' using errcode = 'P0002'; end if;
  perform public.audit('حذف مشترك', p_member_id::text);
end $$;

create or replace function public.admin_add_expense(p_title text, p_amount numeric, p_date date)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare v_id bigint; v_title text := public.clean_text(p_title, 'بند المصروف', 200);
begin
  perform public.require_admin();
  if p_amount is null or p_amount < 0.01 or p_amount > 10000000 then raise exception 'مبلغ المصروف غير صالح.' using errcode = '22023'; end if;
  if p_date is null then raise exception 'اختر تاريخ المصروف.' using errcode = '22023'; end if;
  insert into public.expenses (title, amount, spent_on) values (v_title, round(p_amount, 2), p_date) returning id into v_id;
  perform public.audit('تسجيل مصروف', left(v_title, 100));
  return v_id;
end $$;

create or replace function public.admin_delete_expense(p_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_title text;
begin
  perform public.require_admin();
  delete from public.expenses where id = p_id returning title into v_title;
  if v_title is null then raise exception 'المصروف غير موجود؛ حدّث البيانات.' using errcode = 'P0002'; end if;
  perform public.audit('حذف مصروف', left(v_title, 100));
end $$;

-- Pass NULL to leave a field unchanged.
create or replace function public.admin_save_settings(p_admin_whatsapp text default null, p_manager_photo text default null)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform public.require_admin();
  insert into public.settings (id) values (1) on conflict (id) do nothing;
  if p_admin_whatsapp is not null then
    update public.settings set admin_whatsapp = public.clean_phone(p_admin_whatsapp, 'رقم واتساب الإدارة', true), updated_by = auth.uid() where id = 1;
    perform public.audit('تحديث الإعدادات', '');
  end if;
  if p_manager_photo is not null then
    update public.settings set manager_photo = public.clean_photo(p_manager_photo), updated_by = auth.uid() where id = 1;
    perform public.audit('تغيير صورة الإدارة', '');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Public website content (topics / gallery / site settings), edited from «إدارة الموقع» in the dashboard.
-- Readable by everyone (the public pages fetch it with the publishable key); written only through
-- admin_save_content(), which validates the shape and sizes and records the change in the audit log.
-- ---------------------------------------------------------------------------

create table if not exists public.site_content (
  key        text primary key constraint site_content_key_valid check (key in ('posts', 'gallery', 'settings')),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.site_content enable row level security;
drop policy if exists site_content_public_read on public.site_content;
create policy site_content_public_read on public.site_content for select to anon, authenticated using (true);
revoke all on public.site_content from public, anon, authenticated;
grant select on public.site_content to anon, authenticated;

create or replace function public.admin_save_content(p_key text, p_value jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_url text;
  v_at timestamptz := now();
  v_max integer := case p_key when 'posts' then 200 when 'gallery' then 400 else 0 end;
begin
  perform public.require_admin();
  if p_key not in ('posts', 'gallery', 'settings') then raise exception 'نوع محتوى غير معروف.' using errcode = '22023'; end if;
  if p_value is null then raise exception 'المحتوى فارغ.' using errcode = '22023'; end if;
  if pg_column_size(p_value) > 1500000 then raise exception 'المحتوى أكبر من الحد المسموح (1.5 MB)؛ استخدم رفع الصور بدل لصقها.' using errcode = '22023'; end if;
  if p_key = 'settings' then
    if jsonb_typeof(p_value) <> 'object' then raise exception 'إعدادات الموقع غير صالحة.' using errcode = '22023'; end if;
  else
    if jsonb_typeof(p_value) <> 'array' then raise exception 'قائمة المحتوى غير صالحة.' using errcode = '22023'; end if;
    if jsonb_array_length(p_value) > v_max then raise exception 'الحد الأقصى % عنصرًا.', v_max using errcode = '22023'; end if;
    for v_item in select * from jsonb_array_elements(p_value) loop
      if jsonb_typeof(v_item) <> 'object' then raise exception 'عنصر غير صالح في القائمة.' using errcode = '22023'; end if;
      if p_key = 'posts' then
        perform public.clean_text(v_item->>'title', 'عنوان الموضوع', 160);
        perform public.clean_text(v_item->>'body', 'شرح الموضوع', 20000, false);
        if coalesce(v_item->>'image', '') = '' and coalesce(v_item->>'video', '') = '' then
          raise exception 'الموضوع «%» يحتاج صورة أو رابط فيديو.', left(v_item->>'title', 60) using errcode = '22023';
        end if;
      else
        perform public.clean_text(v_item->>'caption', 'وصف الصورة', 200, false);
        if coalesce(v_item->>'image', '') = '' then raise exception 'كل عنصر في المعرض يحتاج صورة.' using errcode = '22023'; end if;
      end if;
      -- Only site files (assets/…) or https links; never javascript:/data: URLs in public content.
      foreach v_url in array array[v_item->>'image', v_item->>'thumb', v_item->>'video'] loop
        if coalesce(v_url, '') <> '' and v_url !~ '^(assets/[A-Za-z0-9._/-]+|https://[^\s"''<>]+)$' then
          raise exception 'رابط غير صالح: %', left(v_url, 80) using errcode = '22023';
        end if;
      end loop;
    end loop;
  end if;
  insert into public.site_content (key, value, updated_at, updated_by) values (p_key, p_value, v_at, auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.audit_log (action, subject)
  values ('تعديل محتوى الموقع', case p_key when 'posts' then 'المواضيع' when 'gallery' then 'معرض الصور' else 'إعدادات الموقع' end);
  return v_at;
end $$;

-- Public bucket for images uploaded from the dashboard (topics, gallery). Everyone can view the files
-- through their public URL; only admins can upload, replace or delete. Skipped when Storage is absent
-- (local tests), and safe to run again.
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('site-media', 'site-media', true, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  execute 'drop policy if exists site_media_admin_read on storage.objects';
  execute 'drop policy if exists site_media_admin_insert on storage.objects';
  execute 'drop policy if exists site_media_admin_update on storage.objects';
  execute 'drop policy if exists site_media_admin_delete on storage.objects';
  execute $p$create policy site_media_admin_read on storage.objects for select to authenticated
    using (bucket_id = 'site-media' and (select public.is_admin()))$p$;
  execute $p$create policy site_media_admin_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'site-media' and (select public.is_admin()))$p$;
  execute $p$create policy site_media_admin_update on storage.objects for update to authenticated
    using (bucket_id = 'site-media' and (select public.is_admin())) with check (bucket_id = 'site-media' and (select public.is_admin()))$p$;
  execute $p$create policy site_media_admin_delete on storage.objects for delete to authenticated
    using (bucket_id = 'site-media' and (select public.is_admin()))$p$;
end $$;

-- Links a member to an existing Supabase Auth user by email (NULL/'' unlinks).
-- SECURITY DEFINER because auth.users is not readable by API roles; guarded by require_admin().
create or replace function public.admin_link_member(p_member_id bigint, p_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform public.require_admin();
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'المشترك غير موجود؛ ربما حُذف. حدّث البيانات.' using errcode = 'P0002';
  end if;
  if v_email = '' then
    -- Unlink: the account loses access and returns to the review list.
    select user_id into v_user from public.members where id = p_member_id;
    update public.members set user_id = null where id = p_member_id;
    if v_user is not null and to_regclass('public.account_requests') is not null then
      update public.account_requests set status = 'pending', member_id = null where user_id = v_user;
    end if;
    perform public.audit('ربط حساب مشترك', p_member_id::text);
    return null;
  end if;
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is null then
    raise exception 'لا يوجد حساب بهذا البريد؛ استخدم «إنشاء حساب جديد» أو اطلب من المشترك التسجيل من صفحة «اشتراكي».' using errcode = 'P0002';
  end if;
  return public.activate_member_account(p_member_id, v_user);
end $$;

-- Imports (part of) a normalized backup state produced by model.js#normalize:
-- {members:[…], expenses:[…], payments:[…], audit:[…], adminWhatsApp, managerPhoto}.
-- Idempotent: rows whose id already exists are skipped, so a file can be uploaded again safely and
-- large backups can be sent in several chunks. p_replace = true wipes members/subscriptions/payments/
-- attendance/expenses first (the audit trail is never deleted).
create or replace function public.admin_import_backup(p jsonb, p_replace boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  m jsonb; v_members integer := 0; v_expenses integer := 0; v_payments integer := 0; v_audit integer := 0; v_attendance integer := 0;
  v_start date; v_days integer; v_sub bigint;
begin
  perform public.require_admin();
  if p_replace then
    delete from public.payments where true;
    delete from public.attendance where true;
    delete from public.subscriptions where true;
    delete from public.members where true;
    delete from public.expenses where true;
  end if;

  for m in select * from jsonb_array_elements(coalesce(p->'members', '[]'::jsonb)) loop
    if exists (select 1 from public.members where id = (m->>'id')::bigint) then continue; end if;
    insert into public.members (id, name, phone, photo)
    values ((m->>'id')::bigint, public.clean_text(m->>'name', 'اسم المشترك', 100), public.clean_phone(m->>'phone'), public.clean_photo(m->>'photo'));
    insert into public.member_notes (member_id, notes) values ((m->>'id')::bigint, left(coalesce(m->>'notes', ''), 500));
    v_start := (m->>'startDate')::date;
    v_days := least(greatest(coalesce((m->>'validityDays')::integer, 30), 1), 3650);
    insert into public.subscriptions (member_id, package_type, start_date, end_date, total_sessions, remaining_sessions,
                                      price, debt_carried, paid)
    values ((m->>'id')::bigint, coalesce(m->>'packageType', 'custom'), v_start, v_start + v_days,
            (m->>'totalSessions')::integer, (m->>'remainingSessions')::integer,
            (m->>'totalPrice')::numeric, coalesce((m->>'debtCarried')::numeric, 0), (m->>'paid')::numeric)
    returning id into v_sub;
    v_members := v_members + 1;
  end loop;

  with rows as (
    insert into public.expenses (id, title, amount, spent_on, original_date)
    select (e->>'id')::bigint, left(btrim(e->>'title'), 200), round((e->>'amount')::numeric, 2),
           case when e->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (e->>'date')::date end,
           case when e->>'date' !~ '^\d{4}-\d{2}-\d{2}$' then left(e->>'date', 40) end
    from jsonb_array_elements(coalesce(p->'expenses', '[]'::jsonb)) e
    on conflict (id) do nothing returning 1
  ) select count(*) into v_expenses from rows;

  with rows as (
    insert into public.payments (id, member_id, subscription_id, amount, kind, paid_on)
    select (x->>'id')::bigint, mem.id, sub.id, round((x->>'amount')::numeric, 2),
           case when x->>'kind' in ('opening','subscription','adjustment','renewal','settlement') then x->>'kind' else 'adjustment' end,
           (x->>'date')::date
    from jsonb_array_elements(coalesce(p->'payments', '[]'::jsonb)) x
    left join public.members mem on mem.id = (x->>'memberId')::bigint
    left join public.subscriptions sub on sub.member_id = mem.id and sub.status = 'active'
    where round((x->>'amount')::numeric, 2) <> 0
    on conflict (id) do nothing returning 1
  ) select count(*) into v_payments from rows;

  -- Audit entries; attendance rows are rebuilt from newly imported "تسجيل حضور" entries.
  with inserted as (
    insert into public.audit_log (id, action, subject, at)
    select left(a->>'id', 50), left(a->>'action', 80), left(coalesce(a->>'subject', ''), 100), (a->>'at')::timestamptz
    from jsonb_array_elements(coalesce(p->'audit', '[]'::jsonb)) a
    on conflict (id) do nothing returning action, subject, at
  ), counted as (
    select count(*) as n from inserted
  ), att as (
    insert into public.attendance (member_id, subscription_id, attended_at)
    select mem.id, sub.id, i.at
    from inserted i
    join public.members mem on i.subject ~ '^\d{1,18}$' and mem.id = i.subject::bigint
    left join public.subscriptions sub on sub.member_id = mem.id and sub.status = 'active' and i.at::date >= sub.start_date
    where i.action = 'تسجيل حضور'
    returning 1
  ) select (select n from counted), (select count(*) from att) into v_audit, v_attendance;

  if p ? 'adminWhatsApp' and coalesce(p->>'adminWhatsApp', '') <> '' then
    update public.settings set admin_whatsapp = public.clean_phone(p->>'adminWhatsApp', 'رقم واتساب الإدارة', true)
    where id = 1 and (p_replace or admin_whatsapp = '');
  end if;
  if p ? 'managerPhoto' and coalesce(p->>'managerPhoto', '') <> '' then
    update public.settings set manager_photo = public.clean_photo(p->>'managerPhoto') where id = 1 and (p_replace or manager_photo = '');
  end if;

  if v_members + v_expenses + v_payments + v_audit > 0 or p_replace then
    perform public.audit('استعادة نسخة احتياطية', '');
  end if;
  return jsonb_build_object('members', v_members, 'expenses', v_expenses, 'payments', v_payments,
                            'audit', v_audit, 'attendance', v_attendance);
end $$;

-- ---------------------------------------------------------------------------
-- Member accounts: sign-up requests + activation by the admin
-- ---------------------------------------------------------------------------
-- Every new Auth user gets a row here (trigger below). A member who registers from «اشتراكي» waits as 'pending'
-- until the admin links the account to their membership («تفعيل»); until then RLS shows them nothing.
-- Accounts the admin creates from the dashboard are activated in the same step.
create table if not exists public.account_requests (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  email       text not null default '' check (char_length(email) <= 320),
  name        text not null default '' check (char_length(name) <= 100),
  phone       text not null default '' check (char_length(phone) <= 25),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  member_id   bigint references public.members (id) on delete set null,
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);
create index if not exists account_requests_pending_idx on public.account_requests (created_at) where status = 'pending';
alter table public.account_requests enable row level security;
drop policy if exists account_requests_select on public.account_requests;
create policy account_requests_select on public.account_requests for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
revoke all on public.account_requests from public, anon, authenticated;
grant select on public.account_requests to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.account_requests (user_id, email, name, phone)
  values (new.id, left(coalesce(new.email, ''), 320), left(btrim(coalesce(meta->>'name', '')), 100),
          left(regexp_replace(translate(coalesce(meta->>'phone', ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9+]', '', 'g'), 25))
  on conflict (user_id) do nothing;
  return new;
exception when others then
  return new;                      -- never block a sign-up because of this bookkeeping
end $$;

do $$
begin
  if to_regclass('auth.users') is not null then
    execute 'drop trigger if exists elasal_on_auth_user_created on auth.users';
    execute 'create trigger elasal_on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user()';
    -- Users that existed before this table (e.g. created by hand) and are not linked or admins yet.
    insert into public.account_requests (user_id, email)
    select u.id, left(coalesce(u.email, ''), 320) from auth.users u
    where not exists (select 1 from public.members m where m.user_id = u.id)
      and not exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin')
    on conflict (user_id) do nothing;
    update public.account_requests a set status = 'approved', member_id = m.id
    from public.members m where m.user_id = a.user_id and a.status <> 'approved';
  end if;
end $$;

-- An admin account is never a sign-up waiting for activation: creating the first admin in Authentication fires
-- the trigger above, then the admin role is granted (supabase/create-first-admin.sql or by hand). Drop its
-- request as soon as the role is admin, and clean up projects where that already happened.
create or replace function public.drop_admin_account_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.account_requests where user_id = new.user_id;
  return new;
end $$;
revoke execute on function public.drop_admin_account_request() from public, anon, authenticated;
drop trigger if exists elasal_admin_no_request on public.user_roles;
create trigger elasal_admin_no_request after insert or update of role on public.user_roles
  for each row when (new.role = 'admin') execute function public.drop_admin_account_request();
delete from public.account_requests a using public.user_roles r where r.user_id = a.user_id and r.role = 'admin';

-- Confirms the e-mail of an account the admin activates, so the member can sign in right away even when
-- «Confirm email» is enabled in Supabase Auth. Ignored where the column or permission is not available.
create or replace function public.confirm_account_email(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  execute 'update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1' using p_user_id;
exception when others then
  null;
end $$;

-- Links an Auth account to a member (activation). Shared by the e-mail and the request paths.
create or replace function public.activate_member_account(p_member_id bigint, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'المشترك غير موجود؛ ربما حُذف. حدّث البيانات.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'الحساب غير موجود؛ ربما حُذف.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.user_roles where user_id = p_user and role = 'admin') then
    raise exception 'هذا حساب إدارة؛ استخدم بريدًا آخر للمشترك.' using errcode = '22023';
  end if;
  if exists (select 1 from public.members where user_id = p_user and id <> p_member_id) then
    raise exception 'هذا الحساب مربوط بمشترك آخر.' using errcode = '23505';
  end if;
  update public.members set user_id = p_user where id = p_member_id;
  insert into public.user_roles (user_id, role) values (p_user, 'member') on conflict (user_id) do nothing;
  insert into public.account_requests (user_id, email, status, member_id, reviewed_at, reviewed_by)
  select p_user, left(coalesce(u.email, ''), 320), 'approved', p_member_id, now(), auth.uid() from auth.users u where u.id = p_user
  on conflict (user_id) do update set status = 'approved', member_id = excluded.member_id, reviewed_at = now(), reviewed_by = auth.uid();
  -- An older account of the same member that is replaced goes back to the review list.
  update public.account_requests set status = 'pending', member_id = null
  where member_id = p_member_id and user_id <> p_user and status = 'approved';
  perform public.confirm_account_email(p_user);
  perform public.audit('تفعيل حساب مشترك', p_member_id::text);
  return p_user;
end $$;

-- Activates a sign-up request (or an account just created by the admin) for a member.
create or replace function public.admin_activate_account(p_user_id uuid, p_member_id bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return public.activate_member_account(p_member_id, p_user_id);
end $$;

create or replace function public.admin_reject_account(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if exists (select 1 from public.members where user_id = p_user_id) then
    raise exception 'الحساب مفعّل لمشترك؛ ألغِ الربط من بطاقة المشترك أولًا.' using errcode = '22023';
  end if;
  update public.account_requests set status = 'rejected', reviewed_at = now(), reviewed_by = auth.uid() where user_id = p_user_id;
  if not found then raise exception 'الطلب غير موجود؛ حدّث البيانات.' using errcode = 'P0002'; end if;
  perform public.audit('رفض طلب حساب', '');
end $$;

-- ---------------------------------------------------------------------------
-- Attendance requests from the member page (counted only after the admin approves)
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_requests (
  id            bigint generated by default as identity primary key,
  member_id     bigint not null references public.members (id) on delete cascade,
  requested_at  timestamptz not null default now(),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_at    timestamptz,
  decided_by    uuid,
  attendance_id bigint references public.attendance (id) on delete set null,
  reason        text not null default '' check (char_length(reason) <= 200)
);
create unique index if not exists checkin_requests_one_pending on public.checkin_requests (member_id) where status = 'pending';
create index if not exists checkin_requests_member_idx on public.checkin_requests (member_id, requested_at desc);
alter table public.checkin_requests enable row level security;
drop policy if exists checkin_requests_select on public.checkin_requests;
create policy checkin_requests_select on public.checkin_requests for select to authenticated
  using ((select public.is_admin()) or member_id = (select public.current_member_id()));
drop policy if exists checkin_requests_admin_update on public.checkin_requests;
create policy checkin_requests_admin_update on public.checkin_requests for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.checkin_requests from public, anon, authenticated;
grant select, update on public.checkin_requests to authenticated;     -- update: admins only (policy above)

-- The signed-in member asks to record today's session. Returns the pending request id.
create or replace function public.member_request_checkin()
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_member bigint := public.current_member_id(); s public.subscriptions; v_id bigint;
begin
  if v_member is null then raise exception 'حسابك غير مفعّل بعد؛ انتظر تفعيل الإدارة.' using errcode = '42501'; end if;
  select * into s from public.subscriptions where member_id = v_member and status = 'active';
  if s.id is null then raise exception 'لا يوجد اشتراك فعّال؛ تواصل مع الإدارة للتجديد.' using errcode = '22023'; end if;
  if s.end_date <= public.cairo_today() then raise exception 'اشتراكك منتهٍ؛ تواصل مع الإدارة للتجديد.' using errcode = '22023'; end if;
  if s.remaining_sessions <= 0 then raise exception 'لا توجد حصص متبقية؛ تواصل مع الإدارة للتجديد.' using errcode = '22023'; end if;
  select id into v_id from public.checkin_requests where member_id = v_member and status = 'pending';
  if v_id is not null then return v_id; end if;
  if exists (select 1 from public.attendance where member_id = v_member
             and (attended_at at time zone 'Africa/Cairo')::date = public.cairo_today()) then
    raise exception 'تم تسجيل حضورك اليوم بالفعل.' using errcode = '22023';
  end if;
  insert into public.checkin_requests (member_id) values (v_member) returning id into v_id;
  return v_id;
end $$;

create or replace function public.member_cancel_checkin()
returns void language plpgsql security definer set search_path = '' as $$
declare v_member bigint := public.current_member_id();
begin
  if v_member is null then raise exception 'حسابك غير مفعّل بعد.' using errcode = '42501'; end if;
  update public.checkin_requests set status = 'cancelled', decided_at = now() where member_id = v_member and status = 'pending';
end $$;

-- Approve (records the session at the time of the request) or reject a request.
-- Returns the remaining sessions after an approval, NULL after a rejection.
create or replace function public.admin_review_checkin(p_request_id bigint, p_approve boolean, p_reason text default '')
returns integer language plpgsql security invoker set search_path = '' as $$
declare r public.checkin_requests; s public.subscriptions; v_att bigint;
begin
  perform public.require_admin();
  select * into r from public.checkin_requests where id = p_request_id for update;
  if r.id is null then raise exception 'الطلب غير موجود؛ حدّث البيانات.' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'تمت مراجعة هذا الطلب من قبل؛ حدّث البيانات.' using errcode = '22023'; end if;
  if not coalesce(p_approve, false) then
    update public.checkin_requests set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
      reason = left(btrim(coalesce(p_reason, '')), 200) where id = r.id;
    perform public.audit('رفض طلب حضور', r.member_id::text);
    return null;
  end if;
  s := public.active_subscription(r.member_id);
  if s.end_date <= (r.requested_at at time zone 'Africa/Cairo')::date then raise exception 'الاشتراك منتهٍ؛ جدّد الاشتراك.' using errcode = '22023'; end if;
  if s.remaining_sessions <= 0 then raise exception 'لا توجد حصص متبقية؛ جدّد الاشتراك.' using errcode = '22023'; end if;
  update public.subscriptions set remaining_sessions = remaining_sessions - 1 where id = s.id;
  insert into public.attendance (member_id, subscription_id, attended_at) values (r.member_id, s.id, r.requested_at) returning id into v_att;
  update public.checkin_requests set status = 'approved', decided_at = now(), decided_by = auth.uid(), attendance_id = v_att where id = r.id;
  perform public.audit('تسجيل حضور', r.member_id::text);
  return s.remaining_sessions - 1;
end $$;

-- ---------------------------------------------------------------------------
-- Member portal helpers
-- ---------------------------------------------------------------------------

-- Returns the signed-in user's role ('admin' | 'member' | 'none'); used by the front end to route.
create or replace function public.my_role()
returns text language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then 'none'
    when public.is_admin() then 'admin'
    when exists (select 1 from public.members where user_id = auth.uid()) then 'member'
    when exists (select 1 from public.account_requests where user_id = auth.uid() and status = 'pending') then 'pending'
    when exists (select 1 from public.account_requests where user_id = auth.uid() and status = 'rejected') then 'rejected'
    else 'none'
  end
$$;

-- Academy contact number for the member portal (members cannot read the settings table).
create or replace function public.portal_contact()
returns text language sql stable security definer set search_path = '' as $$
  -- Members, admins and accounts waiting for activation (so they can message the admin about it).
  select case when public.current_member_id() is not null or public.is_admin()
                or exists (select 1 from public.account_requests where user_id = auth.uid())
              then (select admin_whatsapp from public.settings where id = 1) end
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: revoke the default PUBLIC execute, allow signed-in users only.
-- ---------------------------------------------------------------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'cairo_today','is_admin','current_member_id','require_admin','touch_updated_at','keep_last_admin','audit',
      'clean_text','clean_phone','clean_money','clean_package','clean_photo','active_subscription',
      'admin_add_member','admin_update_member','admin_renew','admin_attend','admin_delete_attendance','admin_correct_sessions','admin_settle',
      'admin_delete_member','admin_add_expense','admin_delete_expense','admin_save_settings','admin_link_member',
      'admin_import_backup','admin_save_content','my_role','portal_contact',
      'confirm_account_email','activate_member_account','admin_activate_account','admin_reject_account',
      'member_request_checkin','member_cancel_checkin','admin_review_checkin')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
-- Trigger functions are not callable through the API at all.
revoke execute on function public.touch_updated_at(), public.keep_last_admin() from authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
-- Internal helpers: only reachable through the admin functions above.
revoke execute on function public.confirm_account_email(uuid), public.activate_member_account(bigint, uuid) from authenticated;

-- ---------------------------------------------------------------------------
-- Copy data from the earlier draft's tables (runs once; the legacy_* tables are kept untouched as a backup
-- and can be dropped by hand after checking the dashboard).
-- ---------------------------------------------------------------------------

do $$
declare
  photo_ok constant text := '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$';
  phone_ok constant text := '^[+0-9 ()-]{7,25}$';
  n_members integer := 0; n_subs integer := 0; n_payments integer := 0; n_expenses integer := 0; n_audit integer := 0; n_att integer := 0;
begin
  if to_regclass('public.legacy_members') is not null
     and obj_description(to_regclass('public.legacy_members'), 'pg_class') is distinct from 'elasal: copied' then
    with rows as (
      insert into public.members (id, name, phone, photo, user_id)
      select l.id, left(btrim(l.name), 100),
             case when translate(btrim(l.phone), '٠١٢٣٤٥٦٧٨٩', '0123456789') ~ phone_ok
                  then translate(btrim(l.phone), '٠١٢٣٤٥٦٧٨٩', '0123456789') else '0000000' end,
             case when l.photo ~ photo_ok and char_length(l.photo) <= 40000 then l.photo else '' end,
             l.auth_user_id
      from public.legacy_members l
      on conflict do nothing returning id
    ) select count(*) into n_members from rows;
    insert into public.member_notes (member_id) select id from public.members on conflict do nothing;

    if to_regclass('public.legacy_subscriptions') is not null then
      with rows as (
        insert into public.subscriptions (member_id, package_type, start_date, end_date, total_sessions, remaining_sessions,
                                          price, debt_carried, paid, status, created_at, closed_at)
        select l.member_id, l.package_type, l.start_date, l.end_date, l.total_sessions, least(l.remaining_sessions, l.total_sessions),
               l.total_price, l.debt_carried, l.paid,
               case when l.is_current then 'active' else 'renewed' end, l.start_date::timestamptz,
               case when l.is_current then null else l.end_date::timestamptz end
        from public.legacy_subscriptions l
        join public.members m on m.id = l.member_id
        where not exists (select 1 from public.subscriptions s where s.member_id = l.member_id)
        order by l.member_id, l.is_current, l.start_date
        returning 1
      ) select count(*) into n_subs from rows;
    end if;

    if to_regclass('public.legacy_payments') is not null then
      with rows as (
        insert into public.payments (id, member_id, subscription_id, amount, kind, paid_on)
        select l.id, m.id, s.id, round(l.amount, 2),
               case when l.kind in ('opening','subscription','adjustment','renewal','settlement') then l.kind else 'adjustment' end,
               l.paid_on
        from public.legacy_payments l
        left join public.members m on m.id = l.member_id
        left join public.subscriptions s on s.member_id = m.id and s.status = 'active'
        where round(l.amount, 2) <> 0 and abs(l.amount) <= 10000000
        on conflict (id) do nothing returning 1
      ) select count(*) into n_payments from rows;
    end if;

    if to_regclass('public.legacy_expenses') is not null then
      with rows as (
        insert into public.expenses (id, title, amount, spent_on, original_date)
        select l.id, left(btrim(l.title), 200), l.amount, l.expense_date, case when l.expense_date is null then left(l.legacy_date, 40) end
        from public.legacy_expenses l
        on conflict (id) do nothing returning 1
      ) select count(*) into n_expenses from rows;
    end if;

    if to_regclass('public.academy_audit') is not null then
      with inserted as (
        insert into public.audit_log (id, action, subject, at)
        select left(a.id, 50), left(a.action, 80), left(a.subject, 100), a.occurred_at from public.academy_audit a
        on conflict (id) do nothing returning action, subject, at
      ), counted as (select count(*) as n from inserted
      ), att as (
        insert into public.attendance (member_id, subscription_id, attended_at)
        select m.id, s.id, i.at
        from inserted i
        join public.members m on i.subject ~ '^\d{1,18}$' and m.id = i.subject::bigint
        left join public.subscriptions s on s.member_id = m.id and s.status = 'active' and i.at::date >= s.start_date
        where i.action = 'تسجيل حضور'
        returning 1
      ) select (select n from counted), (select count(*) from att) into n_audit, n_att;
    end if;

    if to_regclass('public.academy_settings') is not null then
      update public.settings s set
        admin_whatsapp = case when s.admin_whatsapp = '' and a.admin_whatsapp ~ phone_ok then a.admin_whatsapp else s.admin_whatsapp end,
        manager_photo  = case when s.manager_photo = '' and a.manager_photo ~ photo_ok and char_length(a.manager_photo) <= 40000
                              then a.manager_photo else s.manager_photo end
      from public.academy_settings a where s.id = 1;
    end if;

    comment on table public.legacy_members is 'elasal: copied';
    raise notice 'Copied from the earlier draft: % members, % subscriptions, % payments, % expenses, % audit entries, % attendance rows.',
      n_members, n_subs, n_payments, n_expenses, n_audit, n_att;
  end if;
end $$;

-- The draft's website row: keep what the visitor sees and the admin may have changed there, i.e. the phone
-- number and the branch addresses (values equal to the draft's defaults are skipped, so the built-in content
-- stays in charge). Page wording is not copied: the pages were rewritten. Uploaded draft photos stay in the
-- «academy-media» bucket and in legacy_site_content; they can be added again from «إدارة الموقع» → معرض الصور.
do $$
declare
  c jsonb;
  v_phone text := '';
  v_branches jsonb := '[]';
  n_photos integer := 0;
  draft_streets constant jsonb := '{"district-7": "شارع ذاكر حسين، مدينة نصر", "district-8": "بجوار السراج مول، مدينة نصر"}';
  -- Same as SETTINGS.socials in src/content.mjs (tests/site.test.js keeps them in sync): a settings row
  -- replaces the built-in social links on the public pages, so it must carry them.
  default_socials constant jsonb := '{"facebook": "https://www.facebook.com/mohammed.el.assal", "instagram": "https://www.instagram.com/mohammed.el.assal/", "tiktok": "https://www.tiktok.com/@mohammed.el.assal", "youtube": ""}';
begin
  if to_regclass('public.legacy_site_content') is null
     or obj_description(to_regclass('public.legacy_site_content'), 'pg_class') is not distinct from 'elasal: copied' then
    return;
  end if;
  select l.content into c from public.legacy_site_content l limit 1;
  if jsonb_typeof(c) = 'object' then
    v_phone := regexp_replace(translate(coalesce(c #>> '{contact,phone}', ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g');
    v_phone := regexp_replace(v_phone, '^(0020|20)(1)', '0\2');
    if v_phone !~ '^01[0125][0-9]{8}$' or v_phone = '01004969332' then v_phone := ''; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', 'branch-' || right(b ->> 'id', 1), 'street', left(btrim(b ->> 'address'), 120), 'hours', '')
                              order by b ->> 'id'), '[]')
      into v_branches
      from jsonb_array_elements(case when jsonb_typeof(c -> 'branches') = 'array' then c -> 'branches' else '[]' end) b
      where b ->> 'id' in ('district-7', 'district-8')
        and btrim(coalesce(b ->> 'address', '')) <> ''
        and btrim(b ->> 'address') <> draft_streets ->> (b ->> 'id');
    select count(*) into n_photos
      from jsonb_array_elements(case when jsonb_typeof(c -> 'gallery') = 'array' then c -> 'gallery' else '[]' end) g
      where g ->> 'src' ~ '^https://';
    if (v_phone <> '' or jsonb_array_length(v_branches) > 0)
       and not exists (select 1 from public.site_content where key = 'settings') then
      insert into public.site_content (key, value) values ('settings', jsonb_build_object(
        'announcement', '', 'announcementLink', '', 'phone', v_phone, 'socials', default_socials, 'branches', v_branches));
      raise notice 'Copied the site phone/branch addresses from the earlier draft.';
    end if;
    if n_photos > 0 then
      raise notice '% uploaded draft photo(s) are kept in the academy-media bucket and public.legacy_site_content; add them again from «إدارة الموقع».', n_photos;
    end if;
  end if;
  comment on table public.legacy_site_content is 'elasal: copied';
end $$;
