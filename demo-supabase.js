// In-browser stand-in for supabase-js. It mimics the parts of the API the pages use (auth, rpc,
// from().select()… query builder) and implements the admin_* functions and the RLS rules of supabase/schema.sql
// closely enough to run the dashboard and the member portal end to end.
//  • Demo mode (admin.html?demo, account.html?demo): demoLibrary() seeds demo accounts + sample members and keeps
//    the data in this browser's localStorage. Nothing is sent to the real Supabase project.
//  • Tests: tests/fake-supabase.js re-exports createFakeSupabase() for the jsdom suites.
// The real SQL is tested separately against PostgreSQL in tests/sql/.
import {ACTIONS, addDays, daysBetween, today} from './model.js?v=7';

const round = n => Math.round(Number(n) * 100) / 100;
const fail = (message, code = 'P0001') => ({data: null, error: {message, code}});

export function createFakeSupabase({onChange = () => {}} = {}) {
  const db = {
    users: [], user_roles: [], settings: [{id: 1, admin_whatsapp: '', manager_photo: ''}], members: [], member_notes: [],
    subscriptions: [], payments: [], attendance: [], expenses: [], audit_log: [], site_content: [],
    account_requests: [], checkin_requests: []
  };
  const seq = {members: 0, subscriptions: 0, payments: 0, attendance: 0, expenses: 0, checkin_requests: 0};
  const next = table => ++seq[table];
  let session = null;
  const listeners = new Set();
  const calls = [];
  const uploads = new Map();
  const uid = () => session?.user.id ?? null;
  const isAdmin = () => db.user_roles.some(r => r.user_id === uid() && r.role === 'admin');
  const currentMember = () => db.members.find(m => m.user_id && m.user_id === uid())?.id ?? null;
  const audit = (action, subject = '') => db.audit_log.push({id: crypto.randomUUID(), action, subject: String(subject), at: new Date().toISOString(), actor: uid()});
  const active = id => db.subscriptions.find(s => s.member_id === id && s.status === 'active');
  const withRemaining = s => ({...s, validity_days: daysBetween(s.start_date, s.end_date), remaining: round(s.price + s.debt_carried - s.paid)});
  const emit = (event) => { for (const fn of listeners) fn(event, session); };

  function overview() {
    return db.members.map(m => {
      const s = active(m.id);
      const note = isAdmin() ? db.member_notes.find(n => n.member_id === m.id)?.notes ?? '' : '';
      const sub = s ? withRemaining(s) : null;
      const last = db.attendance.filter(a => a.member_id === m.id).reduce((max, a) => a.attended_at > max ? a.attended_at : max, '');
      return {
        last_attended_at: last || null,
        id: m.id, name: m.name, phone: m.phone, photo: m.photo, user_id: m.user_id, created_at: m.created_at, notes: note,
        subscription_id: sub?.id ?? null, package_type: sub?.package_type ?? null, start_date: sub?.start_date ?? null,
        end_date: sub?.end_date ?? null, validity_days: sub?.validity_days ?? null, total_sessions: sub?.total_sessions ?? null,
        remaining_sessions: sub?.remaining_sessions ?? null, carried_sessions: sub?.carried_sessions ?? null, price: sub?.price ?? null,
        debt_carried: sub?.debt_carried ?? null, paid: sub?.paid ?? null, remaining: sub?.remaining ?? null
      };
    });
  }
  // Row Level Security: admins see everything; members only their own rows; anon nothing.
  function visible(table) {
    if (table === 'site_content') return db.site_content;   // public read, like the SQL policy
    if (!uid()) return null;
    const own = currentMember();
    switch (table) {
      case 'member_overview': return overview().filter(r => isAdmin() || (r.user_id && r.user_id === uid()));
      case 'members': return db.members.filter(r => isAdmin() || r.user_id === uid());
      case 'subscriptions': return db.subscriptions.map(withRemaining).filter(r => isAdmin() || r.member_id === own);
      case 'payments': case 'attendance': return db[table].filter(r => isAdmin() || r.member_id === own);
      case 'user_roles': return db.user_roles.filter(r => isAdmin() || r.user_id === uid());
      case 'account_requests': return db.account_requests.filter(r => isAdmin() || r.user_id === uid());
      case 'checkin_requests': return db.checkin_requests.filter(r => isAdmin() || (own != null && r.member_id === own));
      default: return isAdmin() ? db[table] : [];
    }
  }

  class Query {
    constructor(table) { Object.assign(this, {table, filters: [], orders: [], from: 0, to: Infinity, single: false}); }
    select() { return this; }
    eq(column, value) { this.filters.push(r => r[column] === value); return this; }
    lt(column, value) { this.filters.push(r => r[column] < value); return this; }
    in(column, values) { this.filters.push(r => values.includes(r[column])); return this; }
    order(column, {ascending = true} = {}) { this.orders.push([column, ascending]); return this; }
    range(from, to) { this.from = from; this.to = to; return this; }
    limit(n) { this.to = this.from + n - 1; return this; }
    maybeSingle() { this.single = true; return this; }
    run() {
      calls.push({from: this.table});
      const rows = visible(this.table);
      if (rows === null) return {data: null, error: {message: 'permission denied for table ' + this.table, code: '42501'}};
      let result = rows.filter(r => this.filters.every(f => f(r))).map(r => ({...r}));
      result.sort((a, b) => {
        for (const [column, ascending] of this.orders) {
          if (a[column] === b[column]) continue;
          return (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      result = result.slice(this.from, this.to + 1);
      if (this.single) return result.length > 1 ? {data: null, error: {message: 'multiple rows', code: 'PGRST116'}} : {data: result[0] ?? null, error: null};
      return {data: result, error: null};
    }
    then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  }

  function cleanPackage(p) {
    if (!['p5', 'p8', 'p12', 'p24', 'g1', 'g3', 'g6', 'g12', 'custom'].includes(p.package_type)) throw Error('باقة غير صالحة.');
    if (!(p.end_date > p.start_date)) throw Error('تاريخ النهاية يجب أن يكون بعد تاريخ البداية.');
    if (!(p.total_sessions >= 1 && p.total_sessions <= 1000)) throw Error('عدد الحصص بين 1 و1000.');
    return {package_type: p.package_type, start_date: p.start_date, end_date: p.end_date, total_sessions: p.total_sessions, price: round(p.price)};
  }
  function requireMember(id) {
    const m = db.members.find(x => x.id === id);
    if (!m) throw Error('المشترك غير موجود؛ ربما حُذف. حدّث البيانات.');
    return m;
  }
  const cairoDay = iso => today(new Date(iso));
  // Mirrors public.handle_new_user(): every new Auth user gets a sign-up request.
  function fileRequest(user, meta = {}) {
    if (db.account_requests.some(r => r.user_id === user.id)) return;
    db.account_requests.push({user_id: user.id, email: user.email, name: String(meta.name ?? '').trim().slice(0, 100),
      phone: String(meta.phone ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^0-9+]/g, '').slice(0, 25),
      status: 'pending', member_id: null, created_at: new Date().toISOString(), reviewed_at: null});
  }
  function activate(memberId, userId) {
    requireMember(memberId);
    const user = db.users.find(u => u.id === userId);
    if (!user) throw Error('الحساب غير موجود؛ ربما حُذف.');
    if (db.user_roles.some(r => r.user_id === userId && r.role === 'admin')) throw Error('هذا حساب إدارة؛ استخدم بريدًا آخر للمشترك.');
    if (db.members.some(m => m.user_id === userId && m.id !== memberId)) throw Error('هذا الحساب مربوط بمشترك آخر.');
    db.members.find(m => m.id === memberId).user_id = userId;
    if (!db.user_roles.some(r => r.user_id === userId)) db.user_roles.push({user_id: userId, role: 'member'});
    fileRequest(user);
    Object.assign(db.account_requests.find(r => r.user_id === userId), {status: 'approved', member_id: memberId, reviewed_at: new Date().toISOString()});
    for (const r of db.account_requests) if (r.member_id === memberId && r.user_id !== userId && r.status === 'approved') Object.assign(r, {status: 'pending', member_id: null});
    user.confirmed = true;
    audit(ACTIONS.activateAccount, memberId);
    return userId;
  }
  function recordVisit(memberId, at) {
    const s = active(memberId);
    if (!s) throw Error('لا يوجد اشتراك فعّال لهذا المشترك.');
    if (s.end_date <= cairoDay(at)) throw Error('الاشتراك منتهٍ؛ جدّد الاشتراك.');
    if (s.remaining_sessions <= 0) throw Error('لا توجد حصص متبقية؛ جدّد الاشتراك.');
    s.remaining_sessions--;
    const visit = {id: next('attendance'), member_id: memberId, subscription_id: s.id, attended_at: at};
    db.attendance.push(visit);
    audit(ACTIONS.attend, memberId);
    return {visit, remaining: s.remaining_sessions};
  }
  function addPayment(member_id, subscription_id, amount, kind) {
    if (round(amount) !== 0) db.payments.push({id: next('payments'), member_id, subscription_id, amount: round(amount), kind, paid_on: today()});
  }

  const rpcs = {
    my_role: () => !uid() ? 'none' : isAdmin() ? 'admin' : currentMember() ? 'member'
      : db.account_requests.find(r => r.user_id === uid())?.status === 'pending' ? 'pending'
      : db.account_requests.find(r => r.user_id === uid())?.status === 'rejected' ? 'rejected' : 'none',
    member_request_checkin() {
      const id = currentMember();
      if (id == null) throw Error('حسابك غير مفعّل بعد؛ انتظر تفعيل الإدارة.');
      const s = active(id);
      if (!s) throw Error('لا يوجد اشتراك فعّال؛ تواصل مع الإدارة للتجديد.');
      if (s.end_date <= today()) throw Error('اشتراكك منتهٍ؛ تواصل مع الإدارة للتجديد.');
      if (s.remaining_sessions <= 0) throw Error('لا توجد حصص متبقية؛ تواصل مع الإدارة للتجديد.');
      const pending = db.checkin_requests.find(r => r.member_id === id && r.status === 'pending');
      if (pending) return pending.id;
      if (db.attendance.some(a => a.member_id === id && cairoDay(a.attended_at) === today())) throw Error('تم تسجيل حضورك اليوم بالفعل.');
      const request = {id: next('checkin_requests'), member_id: id, requested_at: new Date().toISOString(), status: 'pending',
        decided_at: null, attendance_id: null, reason: ''};
      db.checkin_requests.push(request);
      onChange();
      return request.id;
    },
    member_cancel_checkin() {
      const id = currentMember();
      if (id == null) throw Error('حسابك غير مفعّل بعد.');
      for (const r of db.checkin_requests) if (r.member_id === id && r.status === 'pending') Object.assign(r, {status: 'cancelled', decided_at: new Date().toISOString()});
      onChange();
    },
    admin_review_checkin({p_request_id, p_approve, p_reason = ''}) {
      const r = db.checkin_requests.find(x => x.id === p_request_id);
      if (!r) throw Error('الطلب غير موجود؛ حدّث البيانات.');
      if (r.status !== 'pending') throw Error('تمت مراجعة هذا الطلب من قبل؛ حدّث البيانات.');
      if (!p_approve) {
        Object.assign(r, {status: 'rejected', decided_at: new Date().toISOString(), reason: String(p_reason || '').trim().slice(0, 200)});
        audit(ACTIONS.rejectCheckin, r.member_id);
        return null;
      }
      const {visit, remaining} = recordVisit(r.member_id, r.requested_at);
      Object.assign(r, {status: 'approved', decided_at: new Date().toISOString(), attendance_id: visit.id});
      return remaining;
    },
    admin_activate_account: ({p_user_id, p_member_id}) => activate(p_member_id, p_user_id),
    admin_reject_account({p_user_id}) {
      if (db.members.some(m => m.user_id === p_user_id)) throw Error('الحساب مفعّل لمشترك؛ ألغِ الربط من بطاقة المشترك أولًا.');
      const r = db.account_requests.find(x => x.user_id === p_user_id);
      if (!r) throw Error('الطلب غير موجود؛ حدّث البيانات.');
      Object.assign(r, {status: 'rejected', reviewed_at: new Date().toISOString()});
      audit(ACTIONS.rejectAccount);
    },
    portal_contact: () => currentMember() || isAdmin() || db.account_requests.some(r => r.user_id === uid()) ? db.settings[0].admin_whatsapp : null,
    admin_save_content({p_key: key, p_value: value}) {
      if (!['posts', 'gallery', 'settings'].includes(key)) throw Error('نوع محتوى غير معروف.');
      if (key === 'settings' ? !value || typeof value !== 'object' || Array.isArray(value) : !Array.isArray(value)) throw Error('قائمة المحتوى غير صالحة.');
      for (const item of key === 'settings' ? [] : value) {
        if (key === 'posts' && !String(item.title ?? '').trim()) throw Error('عنوان الموضوع مطلوب.');
        if (key === 'posts' && !item.image && !item.video) throw Error(`الموضوع «${item.title}» يحتاج صورة أو رابط فيديو.`);
        if (key === 'gallery' && !item.image) throw Error('كل عنصر في المعرض يحتاج صورة.');
        // Demo mode keeps uploaded images inline (data:image/…) because there is no Storage bucket.
        for (const url of [item.image, item.thumb, item.video]) {
          if (url && !/^(assets\/[\w./-]+|https:\/\/[^\s"'<>]+|data:image\/(webp|jpeg|png);base64,[\w+/=]+)$/.test(url)) throw Error('رابط غير صالح: ' + String(url).slice(0, 80));
        }
      }
      const at = new Date().toISOString();
      const row = db.site_content.find(r => r.key === key);
      if (row) Object.assign(row, {value: structuredClone(value), updated_at: at});
      else db.site_content.push({key, value: structuredClone(value), updated_at: at});
      audit(ACTIONS.siteContent, {posts: 'المواضيع', gallery: 'معرض الصور', settings: 'إعدادات الموقع'}[key]);
      return at;
    },
    admin_add_member({p}) {
      const pkg = cleanPackage(p), paid = round(p.paid || 0);
      if (!p.name?.trim()) throw Error('اسم المشترك مطلوب.');
      if (paid > pkg.price) throw Error('المبلغ المدفوع أكبر من سعر الباقة.');
      const id = next('members');
      db.members.push({id, name: p.name.trim(), phone: p.phone, photo: p.photo || '', user_id: null, created_at: new Date(Date.now() + id).toISOString()});
      db.member_notes.push({member_id: id, notes: p.notes || ''});
      const sid = next('subscriptions');
      db.subscriptions.push({id: sid, member_id: id, ...pkg, remaining_sessions: pkg.total_sessions, carried_sessions: 0, debt_carried: 0, paid, status: 'active'});
      addPayment(id, sid, paid, 'subscription');
      audit(ACTIONS.addMember, id);
      return id;
    },
    admin_update_member({p_member_id: id, p}) {
      const m = requireMember(id), s = active(id), pkg = cleanPackage(p), paid = round(p.paid);
      if (paid > pkg.price + s.debt_carried) throw Error('المبلغ المدفوع أكبر من المستحق (سعر الباقة + المرحّل).');
      Object.assign(m, {name: p.name, phone: p.phone});
      if ('photo' in p) m.photo = p.photo;
      db.member_notes.find(n => n.member_id === id).notes = p.notes || '';
      const attended = s.total_sessions - s.remaining_sessions, delta = round(paid - s.paid);
      Object.assign(s, pkg, {remaining_sessions: Math.max(0, pkg.total_sessions - attended), paid});
      addPayment(id, s.id, delta, 'adjustment');
      audit(ACTIONS.editMember, id);
    },
    admin_renew({p_member_id: id, p}) {
      requireMember(id);
      const s = active(id), pkg = cleanPackage(p), paid = round(p.paid || 0);
      const previous = s ? withRemaining(s).remaining : 0;
      if (paid > previous + pkg.price) throw Error('المبلغ المقبوض أكبر من المستحق (السعر + المستحق السابق).');
      const carry = s && p.carry_sessions && s.end_date > today() ? s.remaining_sessions : 0;
      if (s) s.status = 'renewed';
      const sid = next('subscriptions');
      db.subscriptions.push({id: sid, member_id: id, ...pkg, total_sessions: pkg.total_sessions + carry, remaining_sessions: pkg.total_sessions + carry,
        carried_sessions: carry, debt_carried: Math.max(previous, 0), paid, status: 'active'});
      addPayment(id, sid, paid, 'renewal');
      audit(ACTIONS.renew, id);
      return sid;
    },
    admin_attend({p_member_id: id}) {
      requireMember(id);
      const {visit, remaining} = recordVisit(id, new Date().toISOString());
      for (const r of db.checkin_requests) {
        if (r.member_id === id && r.status === 'pending') Object.assign(r, {status: 'approved', decided_at: visit.attended_at, attendance_id: visit.id});
      }
      return remaining;
    },
    admin_delete_attendance({p_attendance_id}) {
      const a = db.attendance.find(x => x.id === p_attendance_id);
      if (!a) throw Error('سجل الحضور غير موجود؛ حدّث البيانات.');
      db.attendance = db.attendance.filter(x => x !== a);
      const s = db.subscriptions.find(x => x.id === a.subscription_id && x.status === 'active');
      if (s && s.remaining_sessions < s.total_sessions) s.remaining_sessions++;
      audit(ACTIONS.cancelAttendance, a.member_id);
      return s ? s.remaining_sessions : null;
    },
    admin_correct_sessions({p_member_id: id, p_remaining}) {
      const s = active(id);
      if (p_remaining < 0 || p_remaining > s.total_sessions) throw Error('عدد الحصص المتبقية غير صالح.');
      s.remaining_sessions = p_remaining;
      audit(ACTIONS.correct, id);
    },
    admin_settle({p_member_id: id, p_amount}) {
      const s = active(id), amount = round(p_amount);
      if (amount <= 0 || amount > withRemaining(s).remaining) throw Error('المبلغ المقبوض غير صالح.');
      s.paid = round(s.paid + amount);
      addPayment(id, s.id, amount, 'settlement');
      audit(ACTIONS.settle, id);
    },
    admin_delete_member({p_member_id: id}) {
      requireMember(id);
      db.members = db.members.filter(m => m.id !== id);
      db.checkin_requests = db.checkin_requests.filter(r => r.member_id !== id);
      for (const r of db.account_requests) if (r.member_id === id) r.member_id = null;
      db.subscriptions = db.subscriptions.filter(s => s.member_id !== id);
      db.attendance = db.attendance.filter(a => a.member_id !== id);
      for (const p of db.payments) if (p.member_id === id) Object.assign(p, {member_id: null, subscription_id: null});
      audit(ACTIONS.deleteMember, id);
    },
    admin_add_expense({p_title, p_amount, p_date}) {
      const id = next('expenses');
      db.expenses.push({id, title: p_title, amount: round(p_amount), spent_on: p_date, original_date: null});
      audit(ACTIONS.addExpense, p_title);
      return id;
    },
    admin_delete_expense({p_id}) {
      const e = db.expenses.find(x => x.id === p_id);
      if (!e) throw Error('المصروف غير موجود؛ حدّث البيانات.');
      db.expenses = db.expenses.filter(x => x.id !== p_id);
      audit(ACTIONS.deleteExpense, e.title);
    },
    admin_save_settings({p_admin_whatsapp, p_manager_photo}) {
      if (p_admin_whatsapp != null) { db.settings[0].admin_whatsapp = p_admin_whatsapp; audit(ACTIONS.settings); }
      if (p_manager_photo != null) { db.settings[0].manager_photo = p_manager_photo; audit(ACTIONS.managerPhoto); }
    },
    admin_link_member({p_member_id: id, p_email}) {
      const m = requireMember(id);
      const email = String(p_email ?? '').trim().toLowerCase();
      if (!email) {
        const old = m.user_id;
        m.user_id = null;
        const r = db.account_requests.find(x => x.user_id === old);
        if (r) Object.assign(r, {status: 'pending', member_id: null});
        audit(ACTIONS.linkAccount, id);
        return null;
      }
      const user = db.users.find(u => u.email === email);
      if (!user) throw Error('لا يوجد حساب بهذا البريد؛ استخدم «إنشاء حساب جديد» أو اطلب من المشترك التسجيل من صفحة «اشتراكي».');
      return activate(id, user.id);
    },
    admin_import_backup({p, p_replace}) {
      const totals = {members: 0, expenses: 0, payments: 0, audit: 0, attendance: 0};
      if (p_replace) Object.assign(db, {members: [], subscriptions: [], payments: [], attendance: [], expenses: []});
      for (const m of p.members ?? []) {
        if (db.members.some(x => x.id === m.id)) continue;
        db.members.push({id: m.id, name: m.name, phone: m.phone, photo: m.photo || '', user_id: null, created_at: new Date().toISOString()});
        db.member_notes.push({member_id: m.id, notes: m.notes || ''});
        db.subscriptions.push({id: next('subscriptions'), member_id: m.id, package_type: m.packageType, start_date: m.startDate,
          end_date: addDays(m.startDate, m.validityDays), total_sessions: m.totalSessions, remaining_sessions: m.remainingSessions,
          carried_sessions: 0, price: m.totalPrice, debt_carried: m.debtCarried || 0, paid: m.paid, status: 'active'});
        totals.members++;
      }
      for (const e of p.expenses ?? []) {
        if (db.expenses.some(x => x.id === e.id)) continue;
        const iso = /^\d{4}-\d{2}-\d{2}$/.test(e.date);
        db.expenses.push({id: e.id, title: e.title, amount: e.amount, spent_on: iso ? e.date : null, original_date: iso ? null : e.date});
        totals.expenses++;
      }
      for (const x of p.payments ?? []) {
        if (db.payments.some(y => y.id === x.id) || !x.amount) continue;
        const member = db.members.find(m => m.id === x.memberId);
        db.payments.push({id: x.id, member_id: member?.id ?? null, subscription_id: member ? active(member.id)?.id ?? null : null, amount: x.amount, kind: x.kind, paid_on: x.date});
        totals.payments++;
      }
      for (const a of p.audit ?? []) {
        if (db.audit_log.some(y => y.id === a.id)) continue;
        db.audit_log.push({...a});
        totals.audit++;
        const member = db.members.find(m => String(m.id) === a.subject);
        if (a.action === ACTIONS.attend && member) {
          db.attendance.push({id: next('attendance'), member_id: member.id, subscription_id: active(member.id)?.id ?? null, attended_at: a.at});
          totals.attendance++;
        }
      }
      if (p.adminWhatsApp && (p_replace || !db.settings[0].admin_whatsapp)) db.settings[0].admin_whatsapp = p.adminWhatsApp;
      if (p.managerPhoto && (p_replace || !db.settings[0].manager_photo)) db.settings[0].manager_photo = p.managerPhoto;
      if (totals.members + totals.expenses + totals.payments + totals.audit > 0 || p_replace) audit(ACTIONS.restore);
      return totals;
    }
  };

  // Mirrors supabase.auth.signUp with «Confirm email» turned off: the account is created and signed in.
  // An existing e-mail returns a user without identities (Supabase does this to avoid leaking accounts).
  function signUp({email, password, options = {}}, {isolated = false} = {}) {
    email = String(email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return {data: {user: null, session: null}, error: {message: 'Unable to validate email address: invalid format', status: 400}};
    if (String(password ?? '').length < 6) return {data: {user: null, session: null}, error: {message: 'Password should be at least 6 characters.', status: 422}};
    const existing = db.users.find(u => u.email === email);
    if (existing) return {data: {user: {id: crypto.randomUUID(), email, identities: []}, session: null}, error: null};
    const user = {id: crypto.randomUUID(), email, password, meta: options.data ?? {}};
    db.users.push(user);
    fileRequest(user, user.meta);
    const fresh = {access_token: 'token-' + user.id, user: {id: user.id, email}};
    if (!isolated) { session = fresh; emit('SIGNED_IN'); }
    onChange();
    return {data: {user: {id: user.id, email, identities: [{provider: 'email'}]}, session: fresh}, error: null};
  }
  // A second client created with persistSession:false (used by the dashboard to create member accounts):
  // signing up there must not replace the admin's session.
  const isolatedClient = {
    auth: {
      async signUp(args) { return signUp(args, {isolated: true}); },
      async signOut() { return {error: null}; },
      async getSession() { return {data: {session: null}, error: null}; }
    }
  };

  const client = {
    auth: {
      async signUp(args) { return signUp(args); },
      async getSession() { return {data: {session}, error: null}; },
      async getUser() { return {data: {user: session?.user ?? null}, error: null}; },
      async signInWithPassword({email, password}) {
        const user = db.users.find(u => u.email === String(email).toLowerCase() && u.password === password);
        if (!user) return {data: {session: null, user: null}, error: {message: 'Invalid login credentials', status: 400}};
        session = {access_token: 'token-' + user.id, user: {id: user.id, email: user.email}};
        onChange();
        emit('SIGNED_IN');
        return {data: {session, user: session.user}, error: null};
      },
      async signOut() { session = null; onChange(); emit('SIGNED_OUT'); return {error: null}; },
      async updateUser({password}) {
        if (!session) return {data: null, error: {message: 'Auth session missing!'}};
        if (String(password).length < 6) return {data: null, error: {message: 'Password should be at least 6 characters.'}};
        db.users.find(u => u.id === uid()).password = password;
        onChange();
        return {data: {user: session.user}, error: null};
      },
      async resetPasswordForEmail(email, options) { calls.push({reset: email, options}); return {data: {}, error: null}; },
      onAuthStateChange(fn) { listeners.add(fn); return {data: {subscription: {unsubscribe: () => listeners.delete(fn)}}}; }
    },
    from: table => new Query(table),
    // Storage stand-in: files are kept as data URLs (demo mode has no bucket).
    storage: {
      from: bucket => ({
        async upload(path, blob) {
          calls.push({upload: bucket + '/' + path});
          if (!isAdmin()) return {data: null, error: {message: 'new row violates row-level security policy', statusCode: '403'}};
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          // The data URL is kept only until the caller reads it back; it then lives inside the content that uses it,
          // so removing that content frees the space (nothing is stored twice in localStorage).
          uploads.set(path, `data:${blob.type || 'image/webp'};base64,${btoa(binary)}`);
          return {data: {path}, error: null};
        },
        getPublicUrl: path => { const publicUrl = uploads.get(path) ?? ''; uploads.delete(path); return {data: {publicUrl}}; },
        async remove(paths) { return {data: paths, error: null}; }
      })
    },
    async rpc(name, args = {}) {
      calls.push({rpc: name, args});
      if (!uid()) return fail('permission denied for function ' + name, '42501');
      if (name.startsWith('admin_') && !isAdmin()) return fail('هذه العملية متاحة للإدارة فقط.', '42501');
      if (!rpcs[name]) return fail('Could not find the function public.' + name, 'PGRST202');
      try {
        const data = rpcs[name](args) ?? null;
        if (name.startsWith('admin_')) onChange();
        return {data, error: null};
      } catch (e) { return fail(e.message, '22023'); }
    }
  };

  return {
    db, calls, client, seq,
    run: (name, args) => rpcs[name](args),
    getSession: () => session,
    restoreSession(saved) { session = saved?.user && db.users.some(u => u.id === saved.user.id) ? saved : null; },
    lib: {createClient: (url, key, options) => options?.auth?.persistSession === false ? isolatedClient : client},
    addUser(email, password, role) {
      const id = crypto.randomUUID();
      db.users.push({id, email, password});
      if (role) db.user_roles.push({user_id: id, role});
      return id;
    },
    emit,
    setSession(email) {
      const user = db.users.find(u => u.email === email);
      session = user ? {access_token: 't', user: {id: user.id, email}} : null;
    }
  };
}

// ---- Demo mode -------------------------------------------------------------------

export const DEMO_ACCOUNTS = {
  admin: {email: 'admin@elasal.demo', password: 'Elasal@2026'},
  member: {email: 'member@elasal.demo', password: 'Elasal@2026'}
};
const STORE = 'elasal-demo-db-v2';
let demoInstance = null;

// Fictional members in different situations (active, expiring soon, expired, owing money), relative to today.
function seedDemo(fake) {
  const adminId = fake.addUser(DEMO_ACCOUNTS.admin.email, DEMO_ACCOUNTS.admin.password, 'admin');
  const memberUser = fake.addUser(DEMO_ACCOUNTS.member.email, DEMO_ACCOUNTS.member.password, 'member');
  fake.restoreSession({access_token: 'seed', user: {id: adminId, email: DEMO_ACCOUNTS.admin.email}});
  const now = today();
  const at = (daysAgo, hour, minute) => new Date(Date.parse(addDays(now, -daysAgo) + `T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+02:00`)).toISOString();
  const people = [
    {name: 'يوسف أحمد', phone: '01012345678', type: 'p8', price: 2800, sessions: 8, days: 30, start: 12, paid: 2800, visits: [10, 7, 3], link: true},
    {name: 'كريم محمود', phone: '01123456789', type: 'g1', price: 1200, sessions: 8, days: 30, start: 26, paid: 800, visits: [24, 21, 17, 14, 10, 6]},
    {name: 'عمر خالد', phone: '01234567890', type: 'p12', price: 3800, sessions: 12, days: 45, start: 50, paid: 3800, visits: [48, 45, 41, 38, 34, 30, 27, 23, 20]},
    {name: 'زياد حسن', phone: '01098765432', type: 'custom', price: 1800, sessions: 10, days: 30, start: 3, paid: 1000, visits: [1]},
    {name: 'مازن علي', phone: '01555555555', type: 'g3', price: 3000, sessions: 24, days: 90, start: 30, paid: 3000, visits: [28, 26, 23, 21, 16, 12, 9, 2]},
    {name: 'آدم سمير', phone: '01011122233', type: 'p24', price: 8000, sessions: 24, days: 90, start: 60, paid: 5000,
      visits: [58, 55, 52, 49, 45, 42, 38, 35, 31, 28, 24, 21, 17, 14, 7, 4]}
  ];
  for (const [index, p] of people.entries()) {
    const startDate = addDays(now, -p.start);
    const id = fake.run('admin_add_member', {p: {name: p.name, phone: p.phone, photo: '', notes: index === 4 ? 'إصابة قديمة في الكتف — تمارين خفيفة للذراع اليسرى.' : '',
      package_type: p.type, start_date: startDate, end_date: addDays(startDate, p.days), total_sessions: p.sessions, price: p.price, paid: p.paid}});
    for (const payment of fake.db.payments) if (payment.member_id === id) payment.paid_on = startDate;
    const sub = fake.db.subscriptions.find(s => s.member_id === id);
    for (const [n, daysAgo] of p.visits.entries()) {
      const when = at(daysAgo, 17 + (n % 4), [0, 15, 30, 45][n % 4]);
      fake.db.attendance.push({id: ++fake.seq.attendance, member_id: id, subscription_id: sub.id, attended_at: when});
      fake.db.audit_log.push({id: crypto.randomUUID(), action: ACTIONS.attend, subject: String(id), at: when, actor: adminId});
      sub.remaining_sessions--;
    }
    if (p.link) fake.db.members.find(m => m.id === id).user_id = memberUser;
  }
  for (const [title, amount, daysAgo] of [['إيجار الصالة', 4000, 20], ['كهرباء ومياه', 650, 8], ['جوانتيات وأربطة جديدة', 1200, 5]]) {
    fake.run('admin_add_expense', {p_title: title, p_amount: amount, p_date: addDays(now, -daysAgo)});
  }
  fake.run('admin_save_settings', {p_admin_whatsapp: '01004969332', p_manager_photo: null});
  // Account + attendance requests so the dashboard's «طلبات بانتظار الموافقة» can be tried right away.
  const karim = fake.db.members.find(m => m.name === 'كريم محمود');
  const karimUser = fake.addUser('karim@elasal.demo', DEMO_ACCOUNTS.member.password, 'member');
  karim.user_id = karimUser;
  for (const [user, member] of [[memberUser, fake.db.members.find(m => m.user_id === memberUser).id], [karimUser, karim.id]]) {
    const email = fake.db.users.find(u => u.id === user).email;
    fake.db.account_requests.push({user_id: user, email, name: '', phone: '', status: 'approved', member_id: member, created_at: at(30, 12, 0), reviewed_at: at(30, 12, 5)});
  }
  fake.db.checkin_requests.push({id: ++fake.seq.checkin_requests, member_id: karim.id, requested_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    status: 'pending', decided_at: null, attendance_id: null, reason: ''});
  const newcomer = fake.addUser('saif@elasal.demo', DEMO_ACCOUNTS.member.password);
  fake.db.account_requests.push({user_id: newcomer, email: 'saif@elasal.demo', name: 'سيف إبراهيم', phone: '01066677788', status: 'pending',
    member_id: null, created_at: new Date(Date.now() - 3 * 3600_000).toISOString(), reviewed_at: null});
  fake.restoreSession(null);
}

function storage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

// supabase-js-like library for demo mode: one persistent fake shared by every page of this browser.
export function demoLibrary() {
  if (demoInstance) return demoInstance.lib;
  const store = storage();
  const save = () => {
    try {
      store?.setItem(STORE, JSON.stringify({db: demoInstance.db, seq: demoInstance.seq, session: demoInstance.getSession()}));
    } catch (e) {
      console.warn('Demo data could not be saved in this browser (storage full?).', e);
    }
  };
  demoInstance = createFakeSupabase({onChange: () => save()});
  let saved = null;
  try { saved = JSON.parse(store?.getItem(STORE) || 'null'); } catch {}
  if (saved?.db?.users?.length) {
    Object.assign(demoInstance.db, saved.db);
    demoInstance.db.site_content ??= [];
    delete demoInstance.db.media;   // older demo stores kept every upload twice
    demoInstance.db.account_requests ??= [];
    demoInstance.db.checkin_requests ??= [];
    demoInstance.seq.checkin_requests ??= 0;
    Object.assign(demoInstance.seq, saved.seq);
    demoInstance.restoreSession(saved.session);
  } else {
    seedDemo(demoInstance);
    save();
  }
  return demoInstance.lib;
}

export function resetDemo() {
  storage()?.removeItem(STORE);
}

// Demo banner, demo credentials next to the login forms, and ?demo kept on links between the pages.
export function installDemoUi(doc = globalThis.document) {
  if (!doc?.body || doc.querySelector('.demo-banner')) return;
  const el = (tag, props = {}, ...children) => {
    const node = doc.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  };
  const exit = el('a', {className: 'demo-exit', href: location.pathname.split('/').pop() || './', textContent: 'الخروج من الوضع التجريبي'});
  const reset = el('button', {type: 'button', className: 'demo-reset', textContent: 'إعادة ضبط البيانات التجريبية'});
  reset.addEventListener('click', () => {
    if (!confirm('مسح كل التعديلات في الوضع التجريبي والرجوع للبيانات التجريبية الأصلية؟')) return;
    resetDemo();
    location.reload();
  });
  doc.body.prepend(el('div', {className: 'demo-banner', role: 'note'},
    el('strong', {textContent: 'وضع تجريبي'}),
    el('span', {textContent: 'بيانات تجريبية محفوظة في هذا المتصفح فقط، ولا يتصل بقاعدة البيانات الحقيقية.'}),
    reset, exit));
  doc.body.classList.add('is-demo');
  for (const link of doc.querySelectorAll('.demo-try')) link.hidden = true;

  const forms = [
    {form: 'login-form', email: 'admin-email', password: 'admin-password', account: DEMO_ACCOUNTS.admin, label: 'حساب الإدارة التجريبي'},
    {form: 'account-login', email: 'account-email', password: 'account-password', account: DEMO_ACCOUNTS.member, label: 'حساب مشترك تجريبي'}
  ];
  for (const item of forms) {
    const form = doc.getElementById(item.form);
    if (!form) continue;
    const fill = el('button', {type: 'button', className: 'gold-tool-btn', textContent: 'تعبئة البيانات'});
    fill.addEventListener('click', () => {
      doc.getElementById(item.email).value = item.account.email;
      doc.getElementById(item.password).value = item.account.password;
      form.querySelector('[type="submit"]')?.focus();
    });
    const box = el('div', {className: 'demo-credentials'},
      el('p', {}, el('strong', {textContent: item.label + ': '}), el('bdi', {dir: 'ltr', textContent: item.account.email}),
        ' — كلمة المرور: ', el('bdi', {dir: 'ltr', textContent: item.account.password})),
      fill);
    form.prepend(box);
  }

  for (const link of doc.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (!/^(\.\/)?(admin|account)\.html/.test(href) || /[?&]demo\b/.test(href)) continue;
    const [path, hash = ''] = href.split('#');
    link.setAttribute('href', path + (path.includes('?') ? '&' : '?') + 'demo' + (hash ? '#' + hash : ''));
  }
}
