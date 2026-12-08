// Supabase data layer shared by the admin dashboard (app.js) and the member portal (account.js).
// supabase-js is vendored in assets/vendor/supabase.js (the strict CSP blocks CDNs) and exposes `window.supabase`.
// All business writes go through the admin_* SQL functions in supabase/schema.sql (atomic + audited);
// Row Level Security decides what each signed-in user can read.
import {SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL} from './supabase-config.js?v=7';

const PAGE = 1000;            // PostgREST returns at most 1000 rows per request on Supabase.
export const AUDIT_WINDOW = 5000;
let client = null;

// Demo mode (admin.html?demo / account.html?demo): the pages run against an in-browser copy of the database
// (demo-supabase.js) with demo accounts and sample data, so the dashboard can be tried before Supabase is set up.
// Nothing is sent to the real project in this mode; the data stays in this browser's localStorage.
export const isDemo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');
const demo = isDemo ? await import('./demo-supabase.js?v=7') : null;
if (demo) demo.installDemoUi();

export function supabase() {
  if (client) return client;
  const lib = demo ? demo.demoLibrary() : globalThis.supabase;
  if (!lib?.createClient) throw Error('تعذر تحميل مكتبة الاتصال بقاعدة البيانات؛ أعد تحميل الصفحة.');
  client = lib.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'elasal-auth'}
  });
  return client;
}

// ---- Errors ----------------------------------------------------------------

const arabic = /[\u0600-\u06FF]/;
export function friendlyError(error) {
  if (error?.friendly) return error;
  const message = String(error?.message || error?.error_description || error || '');
  const code = String(error?.code || '');
  const status = Number(error?.status || 0);
  let text;
  if (arabic.test(message)) text = message;                               // raised by our SQL functions
  else if (/invalid login credentials/i.test(message)) text = 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  else if (/email not confirmed/i.test(message)) text = 'لم يتم تأكيد البريد الإلكتروني لهذا الحساب بعد.';
  else if (/signups? not allowed|signup.*disabled/i.test(message)) text = 'إنشاء الحسابات الجديدة متوقف في إعدادات Supabase؛ فعّل «Allow new users to sign up» (راجع SUPABASE.ar.md).';
  else if (/user already registered|already been registered/i.test(message)) text = 'هذا البريد مسجل من قبل؛ سجّل الدخول أو استخدم «نسيت كلمة المرور؟».';
  else if (/unable to validate email|invalid format|email address .* is invalid/i.test(message)) text = 'البريد الإلكتروني غير صالح.';
  else if (status === 429 || /rate limit|too many/i.test(message)) text = 'محاولات كثيرة؛ انتظر قليلًا ثم أعد المحاولة.';
  else if (/password should be|weak password/i.test(message)) text = 'كلمة المرور ضعيفة أو قصيرة؛ اختر كلمة أطول.';
  else if (/same.*password|different from the old/i.test(message)) text = 'كلمة المرور الجديدة يجب أن تختلف عن الحالية.';
  else if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired|session.*missing|not authenticated/i.test(message)) text = 'انتهت الجلسة؛ سجّل الدخول من جديد.';
  else if (code === 'PGRST202' || code === '42P01' || code === '42883' || /could not find the (function|table)|schema cache/i.test(message)) {
    text = 'قاعدة البيانات غير مهيأة بعد؛ شغّل ملف supabase/schema.sql في SQL Editor (راجع SUPABASE.ar.md).';
  } else if (code === '42501' || /permission denied|row-level security/i.test(message)) text = 'لا تملك صلاحية لهذه العملية.';
  else if (code === '23505') text = 'هذه البيانات مسجلة من قبل.';
  else if (code === '23514' || code === '22023' || code === '22P02' || code === '22007' || code === '22008') text = 'بيانات غير صالحة؛ راجع القيم المدخلة.';
  else if (error instanceof TypeError || /failed to fetch|networkerror|load failed|fetch/i.test(message)) text = 'تعذر الاتصال بقاعدة البيانات. تحقّق من الإنترنت ثم أعد المحاولة.';
  else text = message || 'تعذر إتمام العملية';
  const result = new Error(text);
  result.friendly = true;
  result.code = code;
  result.cause = error;
  return result;
}
function check({data, error}) {
  if (error) throw friendlyError(error);
  return data;
}
async function call(promise) {
  try { return check(await promise); }
  catch (e) { throw friendlyError(e); }
}
async function selectAll(build, limit = Infinity) {
  const rows = [];
  for (let from = 0; from < limit; from += PAGE) {
    const page = await call(build().range(from, Math.min(from + PAGE, limit) - 1));
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}
const rpc = (name, args) => call(supabase().rpc(name, args));

// ---- Auth ------------------------------------------------------------------

export const auth = {
  async session() {
    return call(supabase().auth.getSession()).then(data => data?.session ?? null);
  },
  async signIn(email, password) {
    const data = await call(supabase().auth.signInWithPassword({email: String(email).trim(), password}));
    return data.session;
  },
  async signOut() {
    try { await supabase().auth.signOut(); } catch {}
  },
  role: () => rpc('my_role'),
  async changePassword(currentPassword, newPassword) {
    const session = await auth.session();
    if (!session?.user?.email) throw Error('انتهت الجلسة؛ سجّل الدخول من جديد.');
    try { await auth.signIn(session.user.email, currentPassword); }
    catch { throw Error('كلمة المرور الحالية غير صحيحة.'); }
    await call(supabase().auth.updateUser({password: newPassword}));
  },
  async setPassword(newPassword) {
    await call(supabase().auth.updateUser({password: newPassword}));
  },
  // Self sign-up from «اشتراكي»: the account waits for the admin's activation (public.account_requests).
  async signUp({email, password, name = '', phone = ''}, redirectTo) {
    const data = await call(supabase().auth.signUp({email: String(email).trim(), password,
      options: {data: {name: String(name).trim(), phone: String(phone).trim()}, emailRedirectTo: redirectTo}}));
    if (data?.user && Array.isArray(data.user.identities) && !data.user.identities.length) {
      throw friendlyError({message: 'هذا البريد مسجل من قبل؛ سجّل الدخول أو استخدم «نسيت كلمة المرور؟».'});
    }
    return {session: data?.session ?? null, needsConfirmation: !data?.session};
  },
  async requestReset(email, redirectTo) {
    await call(supabase().auth.resetPasswordForEmail(String(email).trim(), {redirectTo}));
  },
  onChange(callback) {
    return supabase().auth.onAuthStateChange((event, session) => callback(event, session));
  }
};

// ---- Mapping between database rows and the dashboard's in-memory state ------

const num = value => value == null ? 0 : Number(value);
export function memberFromRow(r) {
  const hasSubscription = r.subscription_id != null;
  return {
    id: Number(r.id), name: r.name, phone: r.phone, photo: r.photo || '', notes: r.notes || '',
    userId: r.user_id || null, subscriptionId: hasSubscription ? Number(r.subscription_id) : null,
    packageType: r.package_type || 'custom', startDate: r.start_date || r.created_at?.slice(0, 10),
    endDate: r.end_date || null, validityDays: hasSubscription ? num(r.validity_days) : 1,
    totalSessions: hasSubscription ? num(r.total_sessions) : 1, remainingSessions: num(r.remaining_sessions),
    carriedSessions: num(r.carried_sessions), totalPrice: num(r.price), debtCarried: num(r.debt_carried),
    paid: num(r.paid), remaining: num(r.remaining), lastAttendedAt: r.last_attended_at || null
  };
}
const paymentFromRow = r => ({id: Number(r.id), memberId: r.member_id == null ? null : Number(r.member_id), amount: num(r.amount), date: r.paid_on, kind: r.kind});
const expenseFromRow = r => ({id: Number(r.id), title: r.title, amount: num(r.amount), date: r.spent_on || r.original_date || ''});
const auditFromRow = r => ({id: r.id, action: r.action, subject: r.subject || '', at: r.at});

// Requests waiting for the admin: new accounts to activate and attendance from the member page.
// Older databases without these tables simply return empty lists.
export async function loadRequests() {
  const db = supabase();
  const quiet = promise => call(promise).catch(e => {
    if (/غير مهيأة/.test(e.message)) return [];
    throw e;
  });
  const [accounts, checkins] = await Promise.all([
    quiet(db.from('account_requests').select('user_id,email,name,phone,status,member_id,created_at').order('created_at').limit(5000)),
    quiet(db.from('checkin_requests').select('id,member_id,requested_at,status').eq('status', 'pending').order('requested_at').limit(500))
  ]);
  const emails = {};
  for (const r of accounts) if (r.status === 'approved' && r.member_id != null) emails[Number(r.member_id)] = r.email || '';
  return {
    accounts: accounts.filter(r => r.status === 'pending')
      .map(r => ({userId: r.user_id, email: r.email || '', name: r.name || '', phone: r.phone || '', at: r.created_at})),
    checkins: checkins.map(r => ({id: Number(r.id), memberId: Number(r.member_id), at: r.requested_at})),
    emails
  };
}

export async function loadState() {
  const db = supabase();
  const [members, payments, expenses, audit, settings] = await Promise.all([
    selectAll(() => db.from('member_overview').select('*').order('created_at', {ascending: false}).order('id', {ascending: false})),
    selectAll(() => db.from('payments').select('id,member_id,amount,paid_on,kind').order('id')),
    selectAll(() => db.from('expenses').select('id,title,amount,spent_on,original_date').order('id', {ascending: false})),
    selectAll(() => db.from('audit_log').select('id,action,subject,at').order('at', {ascending: false}).order('id'), AUDIT_WINDOW),
    call(db.from('settings').select('admin_whatsapp,manager_photo').eq('id', 1).maybeSingle())
  ]);
  return {
    schemaVersion: 2,
    members: members.map(memberFromRow),
    payments: payments.map(paymentFromRow),
    expenses: expenses.map(expenseFromRow),
    audit: audit.map(auditFromRow).reverse(),
    adminWhatsApp: settings?.admin_whatsapp || '',
    managerPhoto: settings?.manager_photo || '',
    auditComplete: audit.length < AUDIT_WINDOW
  };
}

// Audit entries older than the loaded window (used by monthly reports and member history).
export async function loadOlderAudit(beforeIso) {
  if (!beforeIso) return [];
  const rows = await selectAll(() => supabase().from('audit_log').select('id,action,subject,at').lt('at', beforeIso).order('at'));
  return rows.map(auditFromRow);
}

export async function memberSubscriptions(memberId) {
  return call(supabase().from('subscriptions')
    .select('id,package_type,start_date,end_date,total_sessions,remaining_sessions,carried_sessions,price,debt_carried,paid,remaining,status,created_at')
    .eq('member_id', memberId).order('start_date', {ascending: false}).order('id', {ascending: false}));
}

// Attendance of one member, newest first (the dashboard's attendance log).
export async function memberAttendance(memberId) {
  return call(supabase().from('attendance').select('id,subscription_id,attended_at')
    .eq('member_id', memberId).order('attended_at', {ascending: false}).limit(1000));
}

// ---- Admin operations (each one is a single transaction on the server) ---------

export const api = {
  addMember: p => rpc('admin_add_member', {p}),
  updateMember: (id, p) => rpc('admin_update_member', {p_member_id: id, p}),
  renew: (id, p) => rpc('admin_renew', {p_member_id: id, p}),
  attend: id => rpc('admin_attend', {p_member_id: id}),
  deleteAttendance: attendanceId => rpc('admin_delete_attendance', {p_attendance_id: attendanceId}),
  correctSessions: (id, remaining) => rpc('admin_correct_sessions', {p_member_id: id, p_remaining: remaining}),
  settle: (id, amount) => rpc('admin_settle', {p_member_id: id, p_amount: amount}),
  deleteMember: id => rpc('admin_delete_member', {p_member_id: id}),
  addExpense: (title, amount, date) => rpc('admin_add_expense', {p_title: title, p_amount: amount, p_date: date}),
  deleteExpense: id => rpc('admin_delete_expense', {p_id: id}),
  saveSettings: ({whatsapp = null, photo = null}) => rpc('admin_save_settings', {p_admin_whatsapp: whatsapp, p_manager_photo: photo}),
  linkMember: (id, email) => rpc('admin_link_member', {p_member_id: id, p_email: email}),
  activateAccount: (userId, memberId) => rpc('admin_activate_account', {p_user_id: userId, p_member_id: memberId}),
  rejectAccount: userId => rpc('admin_reject_account', {p_user_id: userId}),
  reviewCheckin: (requestId, approve, reason = '') => rpc('admin_review_checkin', {p_request_id: requestId, p_approve: approve, p_reason: reason}),

  // Creates the member's login (e-mail + password) and activates it in one step, without leaving the dashboard.
  // The sign-up runs on a separate, non-persistent client so the admin stays signed in.
  async createAccount(memberId, email, password) {
    email = String(email).trim().toLowerCase();
    const lib = demo ? demo.demoLibrary() : globalThis.supabase;
    const provisioner = lib.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'elasal-provision'}
    });
    const data = await call(provisioner.auth.signUp({email, password, options: {data: {name: ''}}}));
    const user = data?.user;
    // Existing e-mail (Supabase hides it behind a user without identities): link that account instead.
    if (!user || (Array.isArray(user.identities) && !user.identities.length)) {
      await rpc('admin_link_member', {p_member_id: memberId, p_email: email});
      return {existing: true};
    }
    await rpc('admin_activate_account', {p_user_id: user.id, p_member_id: memberId});
    return {existing: false, needsConfirmation: !data.session};
  },

  // Uploads a normalized backup state in chunks (idempotent: existing ids are skipped).
  async importState(state, {replace = false, onProgress = () => {}} = {}) {
    const chunks = [];
    const split = (key, size) => { for (let i = 0; i < state[key].length; i += size) chunks.push({[key]: state[key].slice(i, i + size)}); };
    split('members', 100);
    split('expenses', 2000);
    split('payments', 2000);
    split('audit', 2000);
    chunks.push({adminWhatsApp: state.adminWhatsApp || '', managerPhoto: state.managerPhoto || ''});
    const totals = {members: 0, expenses: 0, payments: 0, audit: 0, attendance: 0};
    for (const [index, chunk] of chunks.entries()) {
      onProgress(index, chunks.length);
      const result = await rpc('admin_import_backup', {p: chunk, p_replace: replace && index === 0});
      for (const key of Object.keys(totals)) totals[key] += Number(result?.[key] || 0);
    }
    onProgress(chunks.length, chunks.length);
    return totals;
  }
};

// ---- Public website content («إدارة الموقع») ----------------------------------
// Rows of public.site_content (posts / gallery / settings) and images in the public «site-media» bucket.

export const MEDIA_BUCKET = 'site-media';
export const MEDIA_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/`;

export const siteContent = {
  async load() {
    const rows = await call(supabase().from('site_content').select('key,value,updated_at'));
    return Object.fromEntries(rows.map(r => [r.key, {value: r.value, updatedAt: r.updated_at}]));
  },
  save: (key, value) => rpc('admin_save_content', {p_key: key, p_value: value}),
  // Uploads an already-compressed image Blob and returns its public URL.
  async upload(blob, name = 'image') {
    const ext = {'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg'}[blob.type] || 'webp';
    const safe = String(name).toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
    const path = `${new Date().getFullYear()}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}-${safe}.${ext}`;
    const bucket = supabase().storage.from(MEDIA_BUCKET);
    const {error} = await bucket.upload(path, blob, {contentType: blob.type, cacheControl: '31536000', upsert: false});
    if (error) {
      if (/bucket not found/i.test(error.message || '')) throw friendlyError({message: 'مخزن الصور غير مهيأ؛ شغّل ملف supabase/schema.sql مرة أخرى (راجع SUPABASE.ar.md).'});
      throw friendlyError(error);
    }
    return bucket.getPublicUrl(path).data.publicUrl;
  },
  // Deletes files of the bucket that are no longer used (best effort; ignores other URLs).
  async remove(urls) {
    const paths = urls.filter(url => typeof url === 'string' && url.startsWith(MEDIA_PREFIX)).map(url => decodeURIComponent(url.slice(MEDIA_PREFIX.length)));
    if (paths.length) await supabase().storage.from(MEDIA_BUCKET).remove(paths).catch(() => {});
  }
};

// ---- Member portal -----------------------------------------------------------

export async function loadPortal() {
  const db = supabase();
  const session = await auth.session();
  if (!session) return null;
  const member = await call(db.from('members').select('id,name,phone,photo').eq('user_id', session.user.id).maybeSingle());
  if (!member) {
    const [request, contact] = await Promise.all([
      call(db.from('account_requests').select('status,name,created_at').eq('user_id', session.user.id).maybeSingle()).catch(() => null),
      rpc('portal_contact').catch(() => '')
    ]);
    return {email: session.user.email, member: null, request: request || null, contact: contact || ''};
  }
  const [subscriptions, payments, attendance, checkins, contact] = await Promise.all([
    call(db.from('subscriptions').select('id,package_type,start_date,end_date,validity_days,total_sessions,remaining_sessions,carried_sessions,price,debt_carried,paid,remaining,status')
      .eq('member_id', member.id).order('start_date', {ascending: false}).order('id', {ascending: false})),
    call(db.from('payments').select('id,amount,paid_on,kind').eq('member_id', member.id).order('paid_on', {ascending: false}).order('id', {ascending: false}).limit(200)),
    call(db.from('attendance').select('id,attended_at').eq('member_id', member.id).order('attended_at', {ascending: false}).limit(200)),
    call(db.from('checkin_requests').select('id,requested_at,status,decided_at,reason').eq('member_id', member.id)
      .order('requested_at', {ascending: false}).limit(30)).catch(() => []),
    rpc('portal_contact').catch(() => '')
  ]);
  return {email: session.user.email, member: {...member, id: Number(member.id)}, subscriptions, payments, attendance,
    checkins: checkins.map(r => ({...r, id: Number(r.id)})), contact: contact || ''};
}

// The signed-in member's own attendance request (approved by the admin before it counts).
export const portal = {
  requestCheckin: () => rpc('member_request_checkin'),
  cancelCheckin: () => rpc('member_cancel_checkin')
};
