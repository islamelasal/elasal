-- أكاديمية العسال: منح أول حساب صلاحية الإدارة (الخطوة 4 في SUPABASE.ar.md).
-- 1) شغّل supabase/schema.sql أولًا.  2) أنشئ الحساب من Authentication ← Users ← Add user.
-- 3) غيّر البريد في السطر التالي إلى بريد ذلك الحساب، ثم اضغط Run في SQL Editor (بحساب مالك المشروع).
-- يمكن تشغيله أكثر من مرة، ولإضافة مدير آخر غيّر البريد وشغّله مرة أخرى.
do $$
declare
  administrator_email text := 'admin@example.com';
  administrator_id uuid;
begin
  if lower(btrim(administrator_email)) = 'admin@example.com' then
    raise exception 'غيّر البريد admin@example.com في أول السكربت إلى بريد حساب الإدارة ثم شغّله مرة أخرى.';
  end if;
  if to_regclass('public.user_roles') is null then
    raise exception 'الجداول غير موجودة؛ شغّل ملف supabase/schema.sql أولًا.';
  end if;

  select id into strict administrator_id from auth.users where lower(email) = lower(btrim(administrator_email));

  if exists (select 1 from public.members where user_id = administrator_id) then
    raise exception 'هذا البريد مربوط بمشترك؛ ألغِ الربط من بطاقة المشترك أو استخدم بريدًا آخر للإدارة.';
  end if;

  insert into public.user_roles (user_id, role) values (administrator_id, 'admin')
  on conflict (user_id) do update set role = 'admin';
  -- Lets the admin sign in right away even if «Auto Confirm User» was not ticked.
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = administrator_id;

  raise notice 'تم: % أصبح مدير الأكاديمية. ادخل من admin.html بنفس البريد وكلمة المرور.', administrator_email;
exception
  when no_data_found then
    raise exception 'لا يوجد حساب بالبريد %؛ أنشئه أولًا من Authentication ← Users ← Add user.', administrator_email;
  when too_many_rows then
    raise exception 'يوجد أكثر من حساب بالبريد %؛ احذف المكرر من Authentication ← Users.', administrator_email;
end $$;

-- للتأكد من الصلاحيات الحالية:
select u.email, r.role from public.user_roles r join auth.users u on u.id = r.user_id order by r.role, u.email;
