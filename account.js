// Member portal (account.html): a signed-in member sees only their own subscription data and can ask to record
// today's attendance (the admin approves it from the dashboard). New visitors can register; the admin activates
// the account by linking it to their membership. Row Level Security in Supabase enforces all of this on the
// server; this file only displays what the API returns.
import {auth, friendlyError, loadPortal, portal, supabase} from './db.js?v=7';
import {EXPIRING_DAYS, EXPIRING_SESSIONS, addDays, daysBetween, packageById, today, whatsappDigits} from './model.js?v=7';
import {PAYMENT_LABELS} from './finance.js?v=7';

if (window.top !== window.self && !document.querySelector('meta[name="elasal-dev-allow-framing"]')) {
  document.body.replaceChildren(Object.assign(document.createElement('p'), {textContent: 'افتح هذه الصفحة مباشرة من موقع الأكاديمية.'}));
  try { window.top.location.href = window.location.href; } catch {}
  throw Error('Member portal refused to run inside a frame.');
}

// Public academy WhatsApp (same as src/site-data.mjs PHONE.wa) used when the admin has not set one.
export const ACADEMY_WHATSAPP = '201004969332';
const POLL_MS = 30_000;          // while a request waits for the admin
const HEAT_DAYS = 35;            // five weeks in the attendance strip
const $ = id => document.getElementById(id);
const money = n => Number(n).toLocaleString('ar-EG', {maximumFractionDigits: 2}) + ' ج.م';
const number = n => Number(n).toLocaleString('ar-EG');
const cairo = {timeZone: 'Africa/Cairo'};
const fullTime = new Intl.DateTimeFormat('ar-EG', {...cairo, dateStyle: 'full', timeStyle: 'short', hour12: true});
const clock = new Intl.DateTimeFormat('ar-EG', {...cairo, hour: 'numeric', minute: '2-digit', hour12: true});
const weekday = new Intl.DateTimeFormat('ar-EG', {...cairo, weekday: 'long'});
const dayMonth = new Intl.DateTimeFormat('ar-EG', {...cairo, day: 'numeric', month: 'long'});
// Calendar dates (YYYY-MM-DD) are formatted at noon UTC so no timezone can move them to another day.
const longDate = new Intl.DateTimeFormat('ar-EG', {timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric'});
const shortDate = new Intl.DateTimeFormat('ar-EG', {timeZone: 'UTC', day: 'numeric', month: 'short'});
export const formatDate = iso => iso ? longDate.format(new Date(iso + 'T12:00:00Z')) : '—';
const STATUS_LABELS = {active: 'الحالي', renewed: 'منتهٍ (تم التجديد)', cancelled: 'ملغى'};
const REQUEST_LABELS = {pending: 'بانتظار الموافقة', approved: 'تم الاعتماد', rejected: 'مرفوض', cancelled: 'ألغيته'};
let recovering = /type=recovery/.test(location.hash);
let current = null, pollTimer = null;

// ---- Theme: members follow the day/night choice they made on the public site -------------

const THEME_KEY = 'elasal-site-theme';
function applyTheme(light) {
  document.body.dataset.theme = light ? 'light' : 'black';
  const button = $('portal-theme');
  const label = light ? 'الوضع الليلي' : 'الوضع النهاري';
  button.setAttribute('aria-label', label);
  button.title = label;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f4efe7' : '#111011');
}
applyTheme(localStorage.getItem(THEME_KEY) === 'light');
$('portal-theme').addEventListener('click', () => {
  const light = document.body.dataset.theme !== 'light';
  try { localStorage.setItem(THEME_KEY, light ? 'light' : 'dark'); } catch {}
  applyTheme(light);
});

// ---- Helpers ---------------------------------------------------------------

function setStatus(message) { $('account-status').textContent = message; }
function formError(form, message = '') { form.querySelector('.form-error').textContent = message; }
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
const validEmail = email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export const initials = name => String(name || '').trim().split(/\s+/).slice(0, 2).map(word => word[0] || '').join('') || '؟';
const waLink = (digits, text) => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
const cairoDay = iso => today(new Date(iso));

// ---- Views -----------------------------------------------------------------

function stopPolling() { clearInterval(pollTimer); pollTimer = null; }
function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => { if (!document.hidden) openPortal({quiet: true}).catch(() => {}); }, POLL_MS);
}

function selectTab(name) {
  for (const tab of document.querySelectorAll('[data-auth-tab]')) {
    const on = tab.dataset.authTab === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  $('account-login').hidden = name !== 'login';
  $('account-register').hidden = name !== 'register';
  $('reset-box').hidden = name !== 'login';
}

function showAuth(message, view = 'login') {
  stopPolling();
  current = null;
  $('portal-view').hidden = true;
  $('auth-view').hidden = false;
  const signedOut = view === 'login' || view === 'register';
  $('auth-tabs').hidden = !signedOut;
  if (signedOut) selectTab(view);
  else {
    $('account-login').hidden = true;
    $('account-register').hidden = true;
    $('reset-box').hidden = true;
  }
  $('new-password-form').hidden = view !== 'recovery';
  $('account-other').hidden = view !== 'other';
  $('account-pending').hidden = view !== 'pending';
  document.querySelector('.demo-try')?.toggleAttribute('data-off', !signedOut);
  setStatus(message);
  if (view === 'login' && location.hash === '#reset') $('reset-box').open = true;
}

function showPending(data, role) {
  const rejected = role === 'rejected' || data.request?.status === 'rejected';
  showAuth(rejected
    ? `لم تعتمد الإدارة طلب الحساب ${data.email}. تواصل معها لمراجعة بياناتك.`
    : `حسابك ${data.email} بانتظار تفعيل الإدارة.`, 'pending');
  $('pending-email').textContent = data.email;
  $('pending-review').className = rejected ? 'is-rejected' : 'is-current';
  $('pending-note').textContent = rejected
    ? 'لم يُعتمد الطلب؛ ربما لم تتطابق البيانات مع سجل الأكاديمية.'
    : 'تراجع الإدارة طلبك وتربطه باشتراكك. ستظهر بياناتك هنا بعد التفعيل مباشرة.';
  const name = data.request?.name || '';
  $('pending-whatsapp').href = waLink(whatsappDigits(data.contact) || ACADEMY_WHATSAPP,
    `مرحبًا، سجلت حساب على صفحة «اشتراكي» بالبريد ${data.email}${name ? ` باسم ${name}` : ''}، ممكن تفعيل الحساب؟`);
  if (!rejected) startPolling();
}

// Subscription status as the academy counts it: expired on the end date or when sessions run out.
export function subscriptionState(s, now = today()) {
  if (!s) return {key: 'none', label: 'لا يوجد اشتراك'};
  if (s.status !== 'active') return {key: 'expired', label: 'منتهي'};
  if (now >= s.end_date) return {key: 'expired', label: 'منتهي'};
  if (s.remaining_sessions <= 0) return {key: 'expired', label: 'انتهت الحصص'};
  if (daysBetween(now, s.end_date) <= EXPIRING_DAYS || s.remaining_sessions <= EXPIRING_SESSIONS) return {key: 'soon', label: 'قرب الانتهاء'};
  return {key: 'active', label: 'نشط'};
}

// What the check-in card shows: ready / pending / done (already today) / blocked (no valid subscription).
export function checkinState({subscriptions = [], attendance = [], checkins = []}, now = today()) {
  const pending = checkins.find(r => r.status === 'pending');
  if (pending) return {key: 'pending', request: pending};
  const visit = attendance.find(a => cairoDay(a.attended_at) === now);
  if (visit) return {key: 'done', visit};
  const active = subscriptions.find(s => s.status === 'active');
  const state = subscriptionState(active, now);
  if (!active) return {key: 'blocked', reason: 'لا يوجد اشتراك فعّال؛ تواصل مع الإدارة للتجديد.'};
  if (state.key === 'expired') return {key: 'blocked', reason: state.label === 'انتهت الحصص'
    ? 'خلصت حصص اشتراكك؛ جدّد الاشتراك لتسجيل حضور جديد.' : 'اشتراكك منتهٍ؛ جدّد الاشتراك لتسجيل حضور جديد.'};
  const last = checkins[0];
  return {key: 'ready', rejected: last?.status === 'rejected' && cairoDay(last.decided_at || last.requested_at) === now ? last : null};
}

function renderCheckin(data) {
  const state = checkinState(data);
  const card = $('portal-checkin');
  card.dataset.state = state.key;
  $('checkin-error').textContent = '';
  const button = $('checkin-btn'), cancel = $('checkin-cancel');
  button.hidden = state.key !== 'ready';
  cancel.hidden = state.key !== 'pending';
  if (state.key === 'pending') {
    $('checkin-title').textContent = 'طلب الحضور بانتظار موافقة الإدارة';
    $('checkin-note').textContent = `أرسلت الطلب الساعة ${clock.format(new Date(state.request.requested_at))}. تُخصم الحصة بعد اعتماد الكابتن.`;
  } else if (state.key === 'done') {
    $('checkin-title').textContent = 'تم تسجيل حضورك اليوم';
    $('checkin-note').textContent = `اعتُمد الحضور الساعة ${clock.format(new Date(state.visit.attended_at))}. تمرين موفق يا بطل!`;
  } else if (state.key === 'blocked') {
    $('checkin-title').textContent = 'تسجيل الحضور غير متاح';
    $('checkin-note').textContent = state.reason;
  } else {
    $('checkin-title').textContent = 'تسجيل حضور اليوم';
    $('checkin-note').textContent = state.rejected
      ? `رفضت الإدارة طلبك السابق${state.rejected.reason ? `: «${state.rejected.reason}»` : ''}. يمكنك إرسال طلب جديد عند وصولك.`
      : 'وصلت الصالة؟ اضغط الزر وتعتمد الإدارة حضورك، وبعدها تُخصم الحصة من رصيدك.';
  }
  if (state.key === 'pending') startPolling(); else stopPolling();
}

function renderHeat(attendance, now = today()) {
  const days = new Set(attendance.map(a => cairoDay(a.attended_at)));
  const list = $('portal-heat');
  list.replaceChildren();
  // Start on a Saturday (the Egyptian week) so the columns are weekdays.
  const offset = (new Date(now + 'T12:00:00Z').getUTCDay() + 1) % 7;
  const first = addDays(now, -(HEAT_DAYS - 7 + offset));
  for (let i = 0; i < HEAT_DAYS; i++) {
    const day = addDays(first, i);
    const li = el('li');
    if (day > now) li.className = 'is-future';
    else {
      const on = days.has(day);
      li.className = (on ? 'on' : '') + (day === now ? ' today' : '');
      li.title = `${formatDate(day)}${on ? ' — حضور' : ''}`;
      li.setAttribute('aria-label', li.title);
    }
    list.append(li);
  }
}

function renderPortal(data, role) {
  const {member, subscriptions, payments, attendance} = data;
  data.checkins ??= [];
  current = data;
  $('auth-view').hidden = true;
  $('portal-view').hidden = false;
  $('portal-admin-link').hidden = role !== 'admin';
  $('portal-name').textContent = member.name;
  $('portal-hello').textContent = `أهلًا يا ${member.name.split(/\s+/)[0]}`;
  $('portal-meta').textContent = `كود العضوية ${member.id} · ${data.email}`;

  const avatar = $('portal-photo');
  avatar.replaceChildren();
  avatar.className = 'mp-avatar';
  if (member.photo && !/flaticon\.com|cdn-icons-png|\/avatar\.svg$/i.test(member.photo)) {
    const img = el('img');
    Object.assign(img, {src: member.photo, alt: '', width: 96, height: 96});
    avatar.append(img);
  } else {
    avatar.classList.add('member-initials', `avatar-tone-${member.id % 6}`);
    avatar.textContent = initials(member.name);
  }
  const digits = whatsappDigits(data.contact) || ACADEMY_WHATSAPP;
  $('portal-whatsapp').href = waLink(digits, `مرحبًا، أنا ${member.name} (كود ${member.id}) وأريد الاستفسار عن اشتراكي.`);

  const sub = subscriptions.find(s => s.status === 'active') ?? subscriptions[0];
  const now = today();
  const state = subscriptionState(sub, now);
  const badge = $('portal-state');
  badge.textContent = state.label;
  badge.dataset.state = state.key;
  $('portal-empty').hidden = Boolean(sub);
  $('portal-current').hidden = !sub;
  const ring = $('portal-ring');
  if (sub) {
    $('portal-package').textContent = `${packageById(sub.package_type)?.label ?? 'باقة مخصصة'} · ${number(sub.total_sessions)} حصة لمدة ${number(sub.validity_days)} يوم` +
      (sub.carried_sessions > 0 ? ` (منها ${number(sub.carried_sessions)} حصة مرحّلة)` : '');
    $('portal-start').dateTime = sub.start_date;
    $('portal-start').textContent = formatDate(sub.start_date);
    const lastDay = addDays(sub.end_date, -1);
    $('portal-end').dateTime = lastDay;
    $('portal-end').textContent = formatDate(lastDay);
    const left = Math.max(0, daysBetween(now, sub.end_date));
    $('portal-days').textContent = number(left);
    $('portal-due').textContent = money(sub.remaining);
    $('portal-due').parentElement.dataset.owed = String(Number(sub.remaining) > 0);
    const attended = sub.total_sessions - sub.remaining_sessions;
    $('portal-attended').textContent = `حضرت ${number(attended)} من ${number(sub.total_sessions)} حصة`;
    $('portal-valid-until').textContent = left > 0 ? `باقي ${number(left)} يوم على نهاية الاشتراك` : 'انتهت مدة الاشتراك';
    $('portal-progress').setAttribute('aria-valuemax', String(sub.total_sessions));
    $('portal-progress').setAttribute('aria-valuenow', String(attended));
    $('portal-progress-fill').style.width = Math.round(attended / sub.total_sessions * 100) + '%';
    $('portal-sessions').textContent = number(sub.remaining_sessions);
    $('portal-sessions-of').textContent = `من ${number(sub.total_sessions)} حصة متبقية`;
    ring.style.setProperty('--p', String(Math.round(sub.remaining_sessions / sub.total_sessions * 100)));
    ring.setAttribute('aria-label', `الحصص المتبقية ${sub.remaining_sessions} من ${sub.total_sessions}`);
    ring.dataset.state = state.key;
  } else {
    $('portal-sessions').textContent = '٠';
    $('portal-sessions-of').textContent = 'لا يوجد اشتراك';
    ring.style.setProperty('--p', '0');
    ring.dataset.state = 'expired';
  }
  renderCheckin(data);

  // Payments
  const paymentRows = $('portal-payments');
  paymentRows.replaceChildren();
  for (const p of payments) {
    const li = el('li', 'mp-row');
    const text = el('div', 'mp-row-text');
    text.append(el('strong', '', PAYMENT_LABELS[p.kind] || p.kind));
    const when = el('time', '', formatDate(p.paid_on));
    when.dateTime = p.paid_on;
    text.append(when);
    li.append(text, el('span', 'mp-amount' + (Number(p.amount) < 0 ? ' is-negative' : ''), money(p.amount)));
    paymentRows.append(li);
  }
  const total = payments.reduce((sum, p) => sum + Number(p.amount), 0);
  $('portal-paid-total').textContent = payments.length ? `إجمالي المدفوع ${money(total)}` : '';
  $('portal-payments-empty').hidden = payments.length > 0;

  // Attendance
  renderHeat(attendance, now);
  const list = $('portal-attendance');
  list.replaceChildren();
  for (const a of attendance) {
    const date = new Date(a.attended_at);
    const li = el('li', 'mp-visit');
    const time = el('time');
    time.dateTime = a.attended_at;
    time.title = fullTime.format(date);
    time.append(el('strong', '', weekday.format(date)), el('span', '', dayMonth.format(date)));
    li.append(time, el('span', 'mp-visit-clock', clock.format(date)));
    list.append(li);
  }
  $('portal-attendance-count').textContent = number(attendance.length);
  $('portal-attendance-empty').hidden = attendance.length > 0;

  // Attendance requests (latest decisions)
  const requests = $('portal-checkins');
  requests.replaceChildren();
  for (const r of data.checkins.slice(0, 8)) {
    const li = el('li', 'mp-row');
    const text = el('div', 'mp-row-text');
    const when = el('time', '', fullTime.format(new Date(r.requested_at)));
    when.dateTime = r.requested_at;
    text.append(el('strong', '', REQUEST_LABELS[r.status] || r.status), when);
    if (r.reason) text.append(el('small', '', r.reason));
    li.append(text, el('span', `mp-chip is-${r.status}`, REQUEST_LABELS[r.status] || r.status));
    requests.append(li);
  }
  $('mp-requests').hidden = data.checkins.length === 0;

  // Subscription history
  const subs = $('portal-subscriptions');
  subs.replaceChildren();
  for (const s of subscriptions) {
    const li = el('li', 'mp-sub-item' + (s.status === 'active' ? ' is-active' : ''));
    const head = el('div', 'mp-sub-head');
    head.append(el('strong', '', packageById(s.package_type)?.label ?? 'باقة مخصصة'),
      el('span', 'mp-chip is-' + (s.status === 'active' ? subscriptionState(s, now).key : 'closed'),
        s.status === 'active' ? subscriptionState(s, now).label : STATUS_LABELS[s.status] || s.status));
    const meta = el('p', 'mp-sub-meta',
      `${shortDate.format(new Date(s.start_date + 'T12:00:00Z'))} ← ${shortDate.format(new Date(addDays(s.end_date, -1) + 'T12:00:00Z'))}`);
    const facts = el('p', 'mp-sub-facts', `${number(s.remaining_sessions)} / ${number(s.total_sessions)} حصة · ${money(s.price)}`);
    li.append(head, meta, facts);
    subs.append(li);
  }
}

async function openPortal({quiet = false} = {}) {
  if (!quiet) setStatus('جارٍ تحميل بيانات اشتراكك…');
  const [role, data] = await Promise.all([auth.role().catch(() => 'none'), loadPortal()]);
  if (!data) { showAuth('سجّل الدخول لمتابعة اشتراكك'); return; }
  if (data.member) { renderPortal(data, role); return; }
  if (role === 'admin') {
    showAuth(`أنت مسجّل بحساب الإدارة (${data.email}). هذه الصفحة مخصصة للمشتركين.`, 'other');
    $('account-admin-link').hidden = false;
    return;
  }
  showPending(data, role);
}

// ---- Actions -----------------------------------------------------------------

for (const tab of document.querySelectorAll('[data-auth-tab]')) {
  tab.addEventListener('click', () => { selectTab(tab.dataset.authTab); setStatus(tab.dataset.authTab === 'register' ? 'أنشئ حسابك وانتظر تفعيل الإدارة' : 'سجّل الدخول لمتابعة اشتراكك'); });
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = tab.dataset.authTab === 'login' ? 'register' : 'login';
    selectTab(next);
    document.querySelector(`[data-auth-tab="${next}"]`).focus();
  });
}

$('account-login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('[type=submit]');
  formError(form);
  const email = $('account-email').value.trim();
  if (!validEmail(email)) { formError(form, 'أدخل بريدًا إلكترونيًا صحيحًا.'); return; }
  if (!$('account-password').value) { formError(form, 'أدخل كلمة المرور.'); return; }
  button.disabled = true;
  setStatus('جارٍ تسجيل الدخول…');
  try {
    await auth.signIn(email, $('account-password').value);
    $('account-password').value = '';
    await openPortal();
  } catch (e) {
    formError(form, friendlyError(e).message);
    setStatus('سجّل الدخول لمتابعة اشتراكك');
  } finally { button.disabled = false; }
});

$('account-register').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('[type=submit]');
  formError(form);
  const name = $('reg-name').value.trim().replace(/\s+/g, ' ');
  const phone = $('reg-phone').value.trim();
  const email = $('reg-email').value.trim();
  const password = $('reg-password').value;
  if (name.length < 3) { formError(form, 'اكتب اسمك بالكامل كما هو مسجل في الأكاديمية.'); return; }
  if (!whatsappDigits(phone)) { formError(form, 'أدخل رقم موبايل صحيح، مثل 01012345678.'); return; }
  if (!validEmail(email)) { formError(form, 'أدخل بريدًا إلكترونيًا صحيحًا.'); return; }
  if (password.length < 8) { formError(form, 'كلمة المرور 8 أحرف على الأقل.'); return; }
  if (password !== $('reg-password-confirm').value) { formError(form, 'كلمتا المرور مختلفتان.'); return; }
  button.disabled = true;
  setStatus('جارٍ إنشاء الحساب…');
  try {
    const result = await auth.signUp({email, password, name, phone}, location.origin + location.pathname);
    form.reset();
    if (result.needsConfirmation) {
      selectTab('login');
      $('account-email').value = email;
      setStatus(`أرسلنا رسالة تأكيد إلى ${email}. افتح الرابط الذي فيها، ثم سجّل الدخول لمتابعة طلب التفعيل.`);
      return;
    }
    await openPortal();
  } catch (e) {
    formError(form, friendlyError(e).message);
    setStatus('أنشئ حسابك وانتظر تفعيل الإدارة');
  } finally { button.disabled = false; }
});

$('reset-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('[type=submit]');
  const email = $('reset-email').value.trim();
  formError(form);
  if (!validEmail(email)) { formError(form, 'أدخل بريدًا إلكترونيًا صحيحًا.'); return; }
  button.disabled = true;
  try {
    await auth.requestReset(email, location.origin + location.pathname);
    formError(form, 'إذا كان البريد مسجلًا ستصلك رسالة فيها رابط لتعيين كلمة مرور جديدة. افتح الرابط على هذا الجهاز.');
  } catch (e) { formError(form, friendlyError(e).message); }
  finally { button.disabled = false; }
});

$('new-password-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('[type=submit]');
  const password = $('new-account-password').value;
  formError(form);
  if (password.length < 8) { formError(form, 'كلمة المرور 8 أحرف على الأقل.'); return; }
  if (password !== $('new-account-password-confirm').value) { formError(form, 'كلمتا المرور مختلفتان.'); return; }
  button.disabled = true;
  try {
    await auth.setPassword(password);
    form.reset();
    recovering = false;
    history.replaceState(null, '', location.pathname);
    await openPortal();
  } catch (e) { formError(form, friendlyError(e).message); }
  finally { button.disabled = false; }
});

$('checkin-btn').addEventListener('click', async () => {
  const button = $('checkin-btn');
  button.disabled = true;
  $('checkin-error').textContent = '';
  try {
    await portal.requestCheckin();
    await openPortal({quiet: true});
  } catch (e) {
    $('checkin-error').textContent = friendlyError(e).message;
  } finally { button.disabled = false; }
});

$('checkin-cancel').addEventListener('click', async () => {
  if (!confirm('إلغاء طلب تسجيل الحضور؟')) return;
  const button = $('checkin-cancel');
  button.disabled = true;
  try {
    await portal.cancelCheckin();
    await openPortal({quiet: true});
  } catch (e) {
    $('checkin-error').textContent = friendlyError(e).message;
  } finally { button.disabled = false; }
});

$('pending-refresh').addEventListener('click', async () => {
  const button = $('pending-refresh');
  button.disabled = true;
  try { await openPortal(); }
  catch (e) { setStatus(friendlyError(e).message); }
  finally { button.disabled = false; }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pollTimer) openPortal({quiet: true}).catch(() => {});
});

document.addEventListener('click', async event => {
  if (!event.target.closest('[data-account-logout]')) return;
  stopPolling();
  await auth.signOut();
  location.replace(location.pathname + location.search);
});

async function init() {
  try {
    // A password-recovery link signs the user in and fires PASSWORD_RECOVERY: ask for a new password.
    auth.onChange(event => {
      if (event === 'PASSWORD_RECOVERY') {
        recovering = true;
        showAuth('اختر كلمة مرور جديدة', 'recovery');
      }
    });
    supabase();
    const session = await auth.session();
    if (recovering && session) { showAuth('اختر كلمة مرور جديدة', 'recovery'); return; }
    if (!session) { showAuth('سجّل الدخول لمتابعة اشتراكك', location.hash === '#register' ? 'register' : 'login'); return; }
    await openPortal();
  } catch (e) {
    showAuth(friendlyError(e).message);
  }
}
init();
