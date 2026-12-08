import {
  PACKAGES, addDays, daysBetween, emptyState, expired, expiresSoon, expiryDate, normalize, normalizeDigits,
  normalizePhone, packageById, parseNumber, piasters, today, whatsappDigits
} from './model.js?v=7';
import {api, auth, friendlyError, isDemo, loadOlderAudit, loadRequests, loadState, memberAttendance, memberSubscriptions} from './db.js?v=7';
import {attendanceLogMessage, attendanceMessage, dateParts, debtMessage, qrMessage, renewalMessage, summaryMessage} from './messages.js?v=7';
import {decryptBackup, encryptBackup, validateBackupPassword} from './backup.js?v=7';
import {downloadFile, memberHistory, membersCsvRows, openReport, toCsv} from './finance.js?v=7';

// GitHub Pages cannot send X-Frame-Options / frame-ancestors, so refuse to run inside a frame (clickjacking).
// Only the local dev server (ALLOW_FRAMING=1) adds the meta tag that permits iframe previews.
if (window.top !== window.self && !document.querySelector('meta[name="elasal-dev-allow-framing"]')) {
  const notice = document.createElement('p');
  notice.textContent = 'لا يمكن فتح لوحة الإدارة داخل إطار. افتحها مباشرة من موقع الأكاديمية.';
  document.body.replaceChildren(notice);
  try { window.top.location.href = window.location.href; } catch {}
  throw Error('Admin dashboard refused to run inside a frame.');
}

const PREFS = {theme: 'elasal_theme', lock: 'elasal_lock_minutes', lastExport: 'elasal_last_export', attendWhatsApp: 'elasal_attend_whatsapp'};
const THEMES = ['black', 'future', 'blue', 'red', 'green', 'light'];
const BACKUP_REMINDER_DAYS = 30;
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const money = n => Number(n).toLocaleString('ar-EG', {maximumFractionDigits: 2}) + ' ج.م';
const photo = value => value || './assets/avatar.svg';
// Members without a photo get their initials on a colour picked from their id (no inline styles: CSP).
const initials = name => String(name || '').trim().split(/\s+/).slice(0, 2).map(word => word[0] || '').join('') || '؟';
// Generic placeholder icons from the old local dashboard (e.g. flaticon) count as "no photo".
export const realPhoto = value => typeof value === 'string' && value !== '' && !/(^|\/\/)([\w-]+\.)*(flaticon\.com|cdn-icons-png)|\/avatar\.svg$/i.test(value) ? value : '';
const avatar = m => realPhoto(m.photo)
  ? `<img src="${esc(realPhoto(m.photo))}" class="member-gold-avatar" alt="">`
  : `<span class="member-gold-avatar member-initials avatar-tone-${m.id % 6}" aria-hidden="true">${esc(initials(m.name))}</span>`;
const packageLabel = type => packageById(type)?.label ?? 'باقة مخصصة';
const displayTime = new Intl.DateTimeFormat('ar-EG', {timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short', hour12: true});
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('elasal-admin') : null;

let state = emptyState(), unlocked = false, busy = false, userEmail = '';
let currentFilter = 'all', activeQrMember = null, editOriginal = null, attendanceView = null;
let lockTimer, toastTimer;

// ---- Feedback ------------------------------------------------------------

function status(message, isError = false) {
  $('operation-status').textContent = message;
  $('operation-status').dataset.error = String(isError);
}
function notify(message, isError = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.dataset.error = String(isError);
  // Shown as a popover so it stays above open modal dialogs.
  try { toast.hidePopover?.(); toast.showPopover?.(); } catch {}
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { try { toast.hidePopover?.(); } catch {} toast.textContent = ''; }, isError ? 7000 : 3500);
}
function error(e) {
  const message = friendlyError(e).message || 'تعذر إتمام العملية';
  status(message, true);
  notify(message, true);
}

// ---- Dialogs -------------------------------------------------------------

function openDialog(id) {
  const dialog = $(id);
  for (const box of dialog.querySelectorAll('.form-error')) box.textContent = '';
  if (!dialog.open) dialog.showModal();
}
function closeDialog(id) {
  const dialog = $(id);
  if (dialog?.open) dialog.close();
}
async function withForm(form, work) {
  const errorBox = form.querySelector('.form-error');
  const button = form.querySelector('[type=submit]');
  errorBox.textContent = '';
  button.disabled = true;
  try { await work(); } catch (e) { errorBox.textContent = friendlyError(e).message || 'تعذر إتمام العملية'; }
  finally { button.disabled = false; }
}

// Promise-based replacement for prompt()/confirm(): resolves to the validated values, or null when cancelled.
function ask({title, message = '', fields = [], submitLabel = 'تأكيد', danger = false, validate}) {
  return new Promise(resolve => {
    const dialog = $('ask-dialog'), form = $('ask-form'), box = $('ask-fields');
    $('ask-title').textContent = title;
    $('ask-message').textContent = message;
    $('ask-error').textContent = '';
    box.replaceChildren();
    for (const field of fields) {
      const group = document.createElement('div');
      group.className = 'form-gold-group';
      const label = document.createElement('label');
      label.htmlFor = 'ask-' + field.name;
      label.textContent = field.label;
      const input = document.createElement('input');
      Object.assign(input, {id: 'ask-' + field.name, name: field.name, type: field.type || 'text', autocomplete: field.autocomplete || 'off'});
      if (field.type === 'checkbox') {
        group.className = 'check-row';
        input.checked = Boolean(field.value);
        label.prepend(input, ' ');
        group.append(label);
        box.append(group);
        continue;
      }
      if (field.inputMode) input.inputMode = field.inputMode;
      if (field.value != null) input.value = field.value;
      if (field.dir) input.dir = field.dir;
      group.append(label, input);
      box.append(group);
    }
    $('ask-submit').textContent = submitLabel;
    $('ask-submit').classList.toggle('danger-submit', danger);
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      form.onsubmit = null;
      $('ask-cancel').onclick = null;
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      box.replaceChildren();
      resolve(value);
    };
    form.onsubmit = event => {
      event.preventDefault();
      const values = Object.fromEntries(fields.map(field => [field.name, field.type === 'checkbox' ? $('ask-' + field.name).checked : $('ask-' + field.name).value]));
      try { finish(validate ? validate(values) : values); }
      catch (e) { $('ask-error').textContent = e.message; }
    };
    $('ask-cancel').onclick = () => finish(null);
    dialog.onclose = () => finish(null);
    dialog.showModal();
    (box.querySelector('input:not([type="checkbox"])') || $('ask-submit')).focus();
  });
}
const confirmAction = async (title, message, submitLabel = 'تأكيد', danger = false) =>
  (await ask({title, message, submitLabel, danger})) !== null;

function askBackupPassword(retry = false) {
  return ask({
    title: 'كلمة مرور ملف النسخة',
    message: retry ? 'كلمة المرور غير صحيحة. أعد المحاولة بكلمة المرور التي كانت مستخدمة عند تنزيل الملف.'
      : 'أدخل كلمة المرور التي كانت مستخدمة عند تنزيل هذا الملف (كلمة مرور اللوحة القديمة أو كلمة مرور النسخة).',
    fields: [{name: 'password', label: 'كلمة مرور الملف', type: 'password'}],
    submitLabel: 'فتح النسخة',
    validate: ({password}) => { if (!password) throw Error('أدخل كلمة المرور.'); return password; }
  });
}

// ---- Validation helpers --------------------------------------------------

function requireText(value, label, max = 100) {
  const textValue = String(value ?? '').trim();
  if (!textValue) throw Error(`${label} مطلوب.`);
  if (textValue.length > max) throw Error(`${label} يجب ألا يتجاوز ${max} حرفًا.`);
  return textValue;
}
function requirePhone(value, label = 'رقم الهاتف', optional = false) {
  const phone = normalizePhone(value);
  if (!phone && optional) return '';
  if (!/^[+\d ()-]{7,25}$/.test(phone)) throw Error(`${label} غير صالح؛ مثال: 01012345678`);
  return phone;
}
function requireDate(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw Error(`اختر ${label}.`);
  return value;
}
function requireEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw Error('أدخل بريدًا إلكترونيًا صحيحًا.');
  return email;
}
function memberIn(s, id) {
  const member = s.members.find(m => m.id === id);
  if (!member) throw Error('المشترك غير موجود؛ ربما حُذف من جهاز آخر. حدّث البيانات.');
  return member;
}
const unusedSessions = m => expired(m) ? 0 : m.remainingSessions;

// ---- Session -------------------------------------------------------------

function lockMinutes() {
  const value = Number(localStorage.getItem(PREFS.lock));
  return [5, 15, 30, 60].includes(value) ? value : 15;
}
function enter() {
  $('entry-screen').hidden = true;
  $('app').hidden = false;
  $('manager-img').src = photo(state.managerPhoto);
  $('start-date').value = today();
  packageChanged('');
  render();
  resetLockTimer();
  updateStorageStatus();
  window.scrollTo(0, 0);
}
function showLogin(message = 'سجّل الدخول بحساب الإدارة') {
  $('entry-status').textContent = message;
  $('role-notice').hidden = true;
  $('login-form').hidden = false;
  ($('admin-email').value ? $('admin-password') : $('admin-email')).focus();
}
// Routes a signed-in user: admins open the dashboard, members are sent to their own page.
async function routeSession(session) {
  userEmail = session.user?.email || '';
  const role = await auth.role();
  if (role === 'admin') {
    $('entry-status').textContent = 'جارٍ تحميل البيانات…';
    state = await loadAll();
    unlocked = true;
    $('login-form').reset();
    enter();
    return;
  }
  $('login-form').hidden = true;
  $('role-notice').hidden = false;
  $('role-account-link').hidden = !['member', 'pending', 'rejected'].includes(role);
  $('entry-status').textContent = role === 'member'
    ? `الحساب ${userEmail} حساب مشترك وليس حساب إدارة. يمكنك متابعة اشتراكك من صفحة «اشتراكي».`
    : role === 'pending' || role === 'rejected'
      ? `الحساب ${userEmail} حساب مشترك ينتظر تفعيل الإدارة، وليس حساب إدارة. تابع حالته من صفحة «اشتراكي».`
      : `الحساب ${userEmail} لا يملك صلاحية الإدارة بعد. اطلب من مسؤول الأكاديمية منحه الصلاحية (راجع SUPABASE.ar.md).`;
}
async function initApp() {
  fillPackageSelects();
  changeTheme(localStorage.getItem(PREFS.theme) || 'black');
  let session = null;
  try { session = await auth.session(); }
  catch (e) { showLogin(friendlyError(e).message); return; }
  if (!session) { showLogin(); return; }
  try { await routeSession(session); }
  catch (e) { showLogin(friendlyError(e).message); }
}
async function login() {
  const button = $('unlock-submit');
  button.disabled = true;
  $('entry-status').textContent = 'جارٍ تسجيل الدخول…';
  try {
    const email = requireEmail($('admin-email').value);
    if (!$('admin-password').value) throw Error('أدخل كلمة المرور.');
    const session = await auth.signIn(email, $('admin-password').value);
    $('admin-password').value = '';
    await routeSession(session);
  } catch (e) {
    $('entry-status').textContent = friendlyError(e).message;
  } finally {
    button.disabled = false;
  }
}
async function logout() {
  if (busy) { resetLockTimer(); return; }
  await auth.signOut();
  location.reload();
}
function resetLockTimer() {
  if (!unlocked) return;
  clearTimeout(lockTimer);
  lockTimer = setTimeout(logout, lockMinutes() * 60_000);
}
async function refreshData(silent = false) {
  if (busy || !unlocked) return;
  try {
    state = await loadAll();
    render();
    $('manager-img').src = photo(state.managerPhoto);
    status(silent ? 'تم تحديث البيانات تلقائيًا' : 'تم تحميل أحدث بيانات من قاعدة البيانات');
  } catch (e) { error(e); }
}

// Members + money (loadState) and the requests waiting for the admin (loadRequests) in one go.
const NO_REQUESTS = {accounts: [], checkins: [], emails: {}};
async function loadAll() {
  const [next, requests] = await Promise.all([loadState(), loadRequests().catch(() => NO_REQUESTS)]);
  next.requests = requests;
  return next;
}
// Lightweight check for new requests between the full refreshes (members send them from their phones).
async function pollRequests() {
  if (!unlocked || busy || document.visibilityState === 'hidden') return;
  try {
    const before = new Set((state.requests?.checkins ?? []).map(r => r.id));
    const beforeAccounts = new Set((state.requests?.accounts ?? []).map(r => r.userId));
    const requests = await loadRequests();
    if (busy) return;
    const fresh = requests.checkins.filter(r => !before.has(r.id));
    const freshAccounts = requests.accounts.filter(r => !beforeAccounts.has(r.userId));
    const changed = fresh.length || freshAccounts.length || requests.checkins.length !== before.size || requests.accounts.length !== beforeAccounts.size;
    state.requests = requests;
    if (!changed) return;
    renderRequests();
    if (fresh.length) {
      const names = fresh.map(r => state.members.find(m => m.id === r.memberId)?.name).filter(Boolean);
      notify(fresh.length === 1 && names[0] ? `طلب حضور جديد من ${names[0]}` : `${fresh.length} طلبات حضور جديدة`);
    } else if (freshAccounts.length) notify(`طلب حساب جديد من ${freshAccounts[0].name || freshAccounts[0].email}`);
  } catch {}
}

// ---- Saving --------------------------------------------------------------

// Runs one server operation, then reloads the data so every screen reflects the database.
async function save(work) {
  if (busy || !unlocked) throw Error('انتظر انتهاء الحفظ الحالي.');
  busy = true;
  $('app').dataset.busy = 'true';
  status('جارٍ الحفظ');
  try {
    const result = await work();
    state = await loadAll();
    render();
    $('manager-img').src = photo(state.managerPhoto);
    status('تم الحفظ في قاعدة البيانات');
    channel?.postMessage({type: 'changed'});
    return result;
  } catch (e) {
    throw friendlyError(e);
  } finally {
    busy = false;
    $('app').dataset.busy = 'false';
  }
}
async function savePassword(event) {
  event.preventDefault();
  if (busy || !unlocked) return;
  const form = event.currentTarget;
  const button = form.querySelector('[type=submit]');
  $('password-feedback').textContent = '';
  const next = $('new-password').value;
  if (next.length < 12) { $('password-feedback').textContent = 'كلمة المرور الجديدة 12 حرفًا على الأقل.'; return; }
  if (next !== $('new-password-confirm').value) { $('password-feedback').textContent = 'كلمتا المرور الجديدتان مختلفتان.'; return; }
  busy = true;
  button.disabled = true;
  $('password-feedback').textContent = 'جارٍ تغيير كلمة المرور…';
  try {
    await auth.changePassword($('current-password').value, next);
    form.reset();
    $('password-dialog').close();
    notify('تم تغيير كلمة مرور حسابك.');
  } catch (e) {
    $('password-feedback').textContent = friendlyError(e).message;
  } finally {
    busy = false;
    button.disabled = false;
  }
}

// ---- Preferences and status ----------------------------------------------

function changeTheme(name) {
  const theme = THEMES.includes(name) ? name : 'black';
  document.body.dataset.theme = theme;
  $('brand-theme').value = theme;
  localStorage.setItem(PREFS.theme, theme);
}
function lastExportDate() {
  const value = localStorage.getItem(PREFS.lastExport);
  return value && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
}
function markExported() {
  localStorage.setItem(PREFS.lastExport, new Date().toISOString());
  updateStorageStatus();
}
function updateStorageStatus() {
  $('storage-status').textContent = (isDemo ? 'وضع تجريبي (بيانات في هذا المتصفح)' : 'متصل بقاعدة البيانات') + (userEmail ? ' · ' + userEmail : '');
  const last = lastExportDate();
  const ageDays = last ? Math.floor((Date.now() - last) / 86_400_000) : Infinity;
  const hasData = state.members.length || state.expenses.length;
  const reminder = $('backup-reminder');
  reminder.hidden = !hasData || ageDays < BACKUP_REMINDER_DAYS;
  $('backup-reminder-text').textContent = last
    ? `آخر نسخة احتياطية منزّلة من هذا الجهاز منذ ${ageDays.toLocaleString('ar-EG')} يوم. البيانات محفوظة في قاعدة البيانات، ونسخة شهرية خارجها احتياط إضافي.`
    : 'البيانات محفوظة في قاعدة البيانات. للاحتياط نزّل نسخة مشفّرة واحفظها خارج المتصفح مرة كل شهر.';
}
function updateMeter() {
  $('meter-data').textContent = `${state.members.length.toLocaleString('ar-EG')} مشترك · ${state.payments.length.toLocaleString('ar-EG')} دفعة · ${state.expenses.length.toLocaleString('ar-EG')} مصروف`;
  const last = lastExportDate();
  $('meter-export').textContent = last ? displayTime.format(last) : 'لم تُنزَّل نسخة بعد';
  $('meter-account').textContent = userEmail || '—';
}

// ---- Packages and forms --------------------------------------------------

function fillPackageSelects() {
  const groups = {private: 'باقات البرايفت (Private)', group: 'باقات الجروب (Group)'};
  for (const select of document.querySelectorAll('.package-select')) {
    select.replaceChildren();
    for (const [key, label] of Object.entries(groups)) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const p of PACKAGES.filter(item => item.group === key)) group.append(new Option(`${p.label} (${p.price} ج.م)`, p.id));
      select.append(group);
    }
    const custom = document.createElement('optgroup');
    custom.label = 'الباقات المخصصة';
    custom.append(new Option('باقة مخصصة (حدد الحصص والسعر والمدة)', 'custom'));
    select.append(custom);
  }
}
function readPackage(prefix) {
  const type = $(prefix + 'package').value;
  if (type === 'custom') return {
    packageType: 'custom',
    totalSessions: parseNumber($(prefix + 'custom-sessions').value, 'عدد الحصص', {min: 1, max: 1000, integer: true}),
    totalPrice: parseNumber($(prefix + 'custom-price').value, 'سعر الباقة', {min: 0}),
    validityDays: parseNumber($(prefix + 'custom-days').value, 'مدة الصلاحية', {min: 1, max: 3650, integer: true})
  };
  const preset = packageById(type);
  // Editing keeps the member's recorded price/sessions/validity unless the package changes
  // or the admin explicitly applies the current list price.
  if (prefix === 'edit-' && editOriginal?.packageType === type && !$('edit-apply-current').checked) {
    return {packageType: type, totalPrice: editOriginal.totalPrice, totalSessions: editOriginal.totalSessions, validityDays: editOriginal.validityDays};
  }
  return {packageType: type, totalPrice: preset.price, totalSessions: preset.sessions, validityDays: preset.days};
}
// Start/end dates of the subscription. The end date follows the package length but can be adjusted by hand.
function syncEndDate(prefix = '') {
  const start = $(prefix + 'start-date').value;
  let days;
  try { days = readPackage(prefix).validityDays; } catch { return; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) $(prefix + 'end-date').value = addDays(start, days);
  updateDuration(prefix);
}
function updateDuration(prefix = '') {
  const start = $(prefix + 'start-date').value, end = $(prefix + 'end-date').value;
  const days = /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) ? daysBetween(start, end) : NaN;
  $(prefix + 'duration').textContent = days > 0
    ? `مدة الاشتراك ${days.toLocaleString('ar-EG')} يوم · صالح حتى نهاية يوم ${addDays(end, -1)}`
    : 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية.';
}
function readPeriod(prefix) {
  const startDate = requireDate($(prefix + 'start-date').value, 'تاريخ البداية');
  const endDate = requireDate($(prefix + 'end-date').value, 'تاريخ النهاية');
  const days = daysBetween(startDate, endDate);
  if (days <= 0) throw Error('تاريخ النهاية يجب أن يكون بعد تاريخ البداية.');
  if (days > 3650) throw Error('مدة الاشتراك لا تتجاوز 3650 يومًا.');
  return {startDate, endDate, validityDays: days};
}
const subscriptionPayload = (pkg, period, totalSessions = pkg.totalSessions) => ({
  package_type: pkg.packageType, start_date: period.startDate, end_date: period.endDate,
  total_sessions: totalSessions, price: pkg.totalPrice
});
function carriedFor(prefix) {
  if (prefix === 'edit-') return editOriginal?.debtCarried ?? 0;
  if (prefix === 'renew-') return state.members.find(m => m.id === Number($('renew-id').value))?.remaining ?? 0;
  return 0;
}
function packageChanged(prefix = '') {
  const type = $(prefix + 'package').value;
  $(prefix + 'custom-pkg-box').hidden = type !== 'custom';
  if (prefix === 'edit-') {
    const preset = packageById(type), original = editOriginal;
    const differs = Boolean(preset && original?.packageType === type &&
      (original.totalPrice !== preset.price || original.totalSessions !== preset.sessions || original.validityDays !== preset.days));
    $('edit-current-price-box').hidden = !differs;
    if (differs) {
      $('edit-current-price-text').textContent = `المسجل لهذا المشترك ${money(original.totalPrice)} (${original.totalSessions} حصة / ${original.validityDays} يوم)، والسعر الحالي للباقة ${money(preset.price)} (${preset.sessions} حصة / ${preset.days} يوم). يبقى المسجل ما لم تختر التطبيق.`;
    } else $('edit-apply-current').checked = false;
  }
  if (prefix === 'renew-') updateRenewCarry();
  try { $(prefix + 'price').value = readPackage(prefix).totalPrice; } catch { $(prefix + 'price').value = ''; }
  syncEndDate(prefix);
  calcRemaining(prefix);
}
function calcRemaining(prefix = '') {
  const price = Number($(prefix + 'price').value || 0);
  let paid;
  try { paid = parseNumber($(prefix + 'paid').value, 'المدفوع', {min: 0, fallback: 0}); } catch { paid = NaN; }
  const value = (piasters(carriedFor(prefix)) + piasters(price) - piasters(paid)) / 100;
  $(prefix + 'remaining').value = Number.isFinite(value) ? value : '';
}
async function compressPhoto(file) {
  if (!file) return '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw Error('اختر صورة JPG أو PNG أو WebP أصغر من 8 MB');
  const bitmap = await createImageBitmap(file);
  try {
    // Largest sharp version that still fits the database limit (40,000 characters): try 400px first.
    for (const [size, quality] of [[400, .82], [320, .8], [256, .75], [200, .72], [160, .7]]) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#111214';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= 39_000) return data;
    }
    throw Error('الصورة أكبر من الحد بعد الضغط');
  } finally { bitmap.close(); }
}
function dataBlob(value) {
  const [header, encoded] = value.split(',');
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new Blob([bytes], {type: header.slice(5).split(';')[0]});
}

// ---- Members -------------------------------------------------------------

function openAddMember() {
  $('add-form').reset();
  $('photo-preview').src = photo('');
  $('start-date').value = today();
  packageChanged('');
  openDialog('modal-add');
  $('name').focus();
}
async function addMember() {
  const form = $('add-form');
  await withForm(form, async () => {
    const pkg = readPackage('');
    const period = readPeriod('');
    const paid = parseNumber($('paid').value, 'المبلغ المدفوع', {min: 0, fallback: 0});
    if (piasters(paid) > piasters(pkg.totalPrice)) throw Error('المبلغ المدفوع أكبر من سعر الباقة.');
    const name = requireText($('name').value, 'اسم المشترك'), phone = requirePhone($('phone').value);
    const payload = {
      name, phone, notes: $('notes').value.trim().slice(0, 500),
      photo: await compressPhoto($('photo').files[0]), ...subscriptionPayload(pkg, period), paid
    };
    const duplicate = state.members.find(m => whatsappDigits(m.phone) && whatsappDigits(m.phone) === whatsappDigits(phone));
    if (duplicate && !await confirmAction('رقم مسجل من قبل', `الرقم مسجل للمشترك «${duplicate.name}». هل تريد إضافة مشترك جديد بنفس الرقم؟`, 'إضافة على أي حال')) return;
    await save(() => api.addMember(payload));
    form.reset();
    closeDialog('modal-add');
    notify(`تمت إضافة ${name}`);
  });
}
function openEditModal(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  editOriginal = structuredClone(m);
  $('edit-form').reset();
  $('edit-id').value = id;
  $('edit-name').value = m.name;
  $('edit-phone').value = m.phone;
  $('edit-start-date').value = m.startDate;
  $('edit-notes').value = m.notes || '';
  $('edit-package').value = m.packageType;
  $('edit-custom-sessions').value = m.totalSessions;
  $('edit-custom-price').value = m.totalPrice;
  $('edit-custom-days').value = m.validityDays;
  $('edit-remove-photo').closest('label').hidden = !m.photo;
  $('edit-photo-preview').src = photo(realPhoto(m.photo));
  $('edit-paid').value = m.paid;
  packageChanged('edit-');
  $('edit-end-date').value = expiryDate(m);
  updateDuration('edit-');
  openDialog('modal-edit');
}
async function saveEditedMember() {
  await withForm($('edit-form'), async () => {
    const id = Number($('edit-id').value);
    const m = memberIn(state, id);
    const pkg = readPackage('edit-');
    const period = readPeriod('edit-');
    const paid = parseNumber($('edit-paid').value, 'المبلغ المدفوع', {min: 0});
    if (piasters(paid) > piasters(pkg.totalPrice) + piasters(m.debtCarried)) throw Error('المبلغ المدفوع أكبر من المستحق (سعر الباقة + المرحّل).');
    const payload = {
      name: requireText($('edit-name').value, 'اسم المشترك'), phone: requirePhone($('edit-phone').value),
      notes: $('edit-notes').value.trim().slice(0, 500), ...subscriptionPayload(pkg, period), paid
    };
    const image = await compressPhoto($('edit-photo').files[0]);
    if (image) payload.photo = image;
    else if ($('edit-remove-photo').checked) payload.photo = '';
    await save(() => api.updateMember(id, payload));
    closeDialog('modal-edit');
    editOriginal = null;
    notify('تم حفظ التعديلات');
  });
}
function updateRenewCarry() {
  const m = state.members.find(x => x.id === Number($('renew-id').value));
  const unused = m ? unusedSessions(m) : 0;
  $('renew-carry-row').hidden = unused <= 0;
  $('renew-carry-label').textContent = `ترحيل ${unused.toLocaleString('ar-EG')} حصة غير مستخدمة إلى الاشتراك الجديد`;
}
function openRenew(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  $('renew-form').reset();
  $('renew-id').value = id;
  $('renew-package').value = m.packageType;
  $('renew-custom-sessions').value = m.totalSessions;
  $('renew-custom-price').value = m.totalPrice;
  $('renew-custom-days').value = m.validityDays;
  // A renewal starts today, or right after the current subscription if it is still running.
  const end = expiryDate(m);
  $('renew-start-date').value = !expired(m) && end > today() ? end : today();
  const unused = unusedSessions(m);
  $('renew-summary').textContent = `${m.name} · الاشتراك الحالي ${m.startDate} ← ${end} · الحصص المتبقية ${m.remainingSessions} من ${m.totalSessions}` +
    (m.remaining > 0 ? ` · المستحق السابق ${money(m.remaining)} سيُرحّل إلى الاشتراك الجديد` : '') +
    (unused > 0 ? '. الحصص المتبقية تُلغى عند التجديد ما لم تختر ترحيلها.' : '.');
  packageChanged('renew-');
  openDialog('modal-renew');
}
async function saveRenewal() {
  await withForm($('renew-form'), async () => {
    const id = Number($('renew-id').value);
    const current = memberIn(state, id);
    const pkg = readPackage('renew-');
    const period = readPeriod('renew-');
    const paid = parseNumber($('renew-paid').value, 'المبلغ المقبوض', {min: 0, fallback: 0});
    if (piasters(paid) > piasters(current.remaining) + piasters(pkg.totalPrice)) throw Error('المبلغ المقبوض أكبر من المستحق (السعر + المستحق السابق).');
    const carry = !$('renew-carry-row').hidden && $('renew-carry').checked;
    if (pkg.totalSessions + (carry ? unusedSessions(current) : 0) > 1000) throw Error('إجمالي الحصص بعد الترحيل يتجاوز 1000.');
    await save(() => api.renew(id, {...subscriptionPayload(pkg, period), paid, carry_sessions: carry}));
    closeDialog('modal-renew');
    notify(`تم تجديد اشتراك ${current.name}`);
  });
}
async function attendSession(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  if (expired(m)) { notify(m.remainingSessions <= 0 ? 'لا توجد حصص متبقية؛ جدّد الاشتراك.' : 'الاشتراك منتهٍ؛ جدّد الاشتراك.', true); return; }
  const canSend = Boolean(whatsappDigits(m.phone));
  const answer = await ask({
    title: 'تسجيل حضور',
    message: `تسجيل حضور ${m.name} وخصم حصة؟ المتبقي بعد الخصم ${m.remainingSessions - 1} من ${m.totalSessions}.`,
    fields: canSend ? [{name: 'send', type: 'checkbox', label: 'إرسال تأكيد الحضور للمشترك على واتساب (اليوم والتاريخ والساعة والحصص المتبقية)',
      value: localStorage.getItem(PREFS.attendWhatsApp) !== 'off'}] : [],
    submitLabel: 'تسجيل الحضور'
  });
  if (answer === null) return;
  const send = canSend && answer.send;
  if (canSend) localStorage.setItem(PREFS.attendWhatsApp, send ? 'on' : 'off');
  // Opened while the click is still "fresh" so popup blockers allow it; filled in after the save succeeds.
  const win = send ? openBlankWindow() : undefined;
  try {
    await save(() => api.attend(id));
    notify(`تم تسجيل حضور ${m.name}`);
    if (send) await sendWhatsApp(m.phone, attendanceMessage(state.members.find(x => x.id === id) ?? m, new Date(), messageExtras(m)), win);
  } catch (e) { win?.close(); error(e); }
}
async function correctSessions(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  const value = await ask({
    title: 'تصحيح رصيد الحصص', message: `${m.name} · إجمالي الحصص ${m.totalSessions}`,
    fields: [{name: 'sessions', label: 'عدد الحصص المتبقية', value: m.remainingSessions, inputMode: 'numeric'}],
    submitLabel: 'حفظ الرصيد',
    validate: ({sessions}) => parseNumber(sessions, 'عدد الحصص المتبقية', {min: 0, max: m.totalSessions, integer: true})
  });
  if (value === null) return;
  try { await save(() => api.correctSessions(id, value)); } catch (e) { error(e); }
}
async function settle(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  const amount = await ask({
    title: 'تسجيل سداد', message: `${m.name} · المستحق ${money(m.remaining)}`,
    fields: [{name: 'amount', label: 'المبلغ المقبوض (ج.م)', value: m.remaining, inputMode: 'decimal'}],
    submitLabel: 'تسجيل السداد',
    validate: ({amount}) => parseNumber(amount, 'المبلغ المقبوض', {min: 0.01, max: m.remaining})
  });
  if (amount === null) return;
  try {
    await save(() => api.settle(id, amount));
    notify(`تم تسجيل سداد ${money(amount)}`);
  } catch (e) { error(e); }
}
async function deleteMember(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  if (!await confirmAction('حذف مشترك', `حذف ${m.name} واشتراكاته وسجل حضوره نهائيًا؟ ستبقى المقبوضات السابقة في الحسابات.`, 'حذف', true)) return;
  try { await save(() => api.deleteMember(id)); notify('تم حذف المشترك'); }
  catch (e) { error(e); }
}
// ---- Member accounts («اشتراكي») and requests from the member page ---------------

const portalUrl = () => new URL('./account.html', location.href).href.replace(/[?#].*$/, '');
const sinceText = iso => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `منذ ${minutes.toLocaleString('ar-EG')} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `منذ ${hours.toLocaleString('ar-EG')} ساعة`;
  return displayTime.format(new Date(iso));
};
const phoneKey = value => normalizeDigits(String(value || '')).replace(/\D/g, '').slice(-10);
let accountMember = null, activateRequest = null, lastCreated = null;

// Readable temporary password without look-alike characters (crypto random).
export function temporaryPassword(length = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return 'E' + Array.from(bytes, b => alphabet[b % alphabet.length]).join('').slice(1, length - 1) + '7';
}

function renderRequests() {
  const requests = state.requests ?? NO_REQUESTS;
  const checkins = requests.checkins.filter(r => state.members.some(m => m.id === r.memberId));
  const accounts = requests.accounts;
  $('requests-panel').hidden = !checkins.length && !accounts.length;
  $('requests-count').textContent = checkins.length + accounts.length;
  $('checkin-requests-box').hidden = !checkins.length;
  $('account-requests-box').hidden = !accounts.length;
  $('checkin-requests-count').textContent = checkins.length;
  $('account-requests-count').textContent = accounts.length;
  $('approve-all-checkins').hidden = checkins.length < 2;
  const now = today();
  $('checkin-requests').innerHTML = checkins.map(r => {
    const m = state.members.find(x => x.id === r.memberId);
    const problem = expired(m, now) ? (m.remainingSessions <= 0 ? 'لا توجد حصص متبقية' : 'الاشتراك منتهٍ') : '';
    return `<li class="request-item${problem ? ' has-problem' : ''}">${avatar(m)}<div class="request-text"><strong>${esc(m.name)}</strong>` +
      `<span>طلب حضور ${esc(sinceText(r.at))} · ${esc(displayTime.format(new Date(r.at)))}</span>` +
      `<span class="${problem ? 'request-problem' : 'request-ok'}">${problem ? esc(problem) + ' — جدّد قبل الاعتماد' : `المتبقي بعد الاعتماد ${m.remainingSessions - 1} من ${m.totalSessions}`}</span></div>` +
      `<div class="request-actions"><button class="gold-action-btn approve" type="button" data-checkin-approve="${r.id}"${problem ? ' disabled' : ''}>اعتماد</button>` +
      `<button class="gold-action-btn" type="button" data-checkin-reject="${r.id}">رفض</button></div></li>`;
  }).join('');
  $('account-requests').innerHTML = accounts.map(r => {
    const match = state.members.find(m => !m.userId && r.phone && phoneKey(m.phone) === phoneKey(r.phone));
    return `<li class="request-item"><span class="member-gold-avatar member-initials avatar-tone-5" aria-hidden="true">${esc(initials(r.name || r.email))}</span>` +
      `<div class="request-text"><strong>${esc(r.name || 'بدون اسم')}</strong><span><bdi dir="ltr">${esc(r.email)}</bdi>${r.phone ? ` · <bdi dir="ltr">${esc(r.phone)}</bdi>` : ''}</span>` +
      `<span class="${match ? 'request-ok' : 'request-muted'}">${match ? `يطابق رقم ${esc(match.name)} (كود ${match.id})` : `سجّل ${esc(sinceText(r.at))}`}</span></div>` +
      `<div class="request-actions"><button class="gold-action-btn approve" type="button" data-account-activate="${esc(r.userId)}">تفعيل</button>` +
      `<button class="gold-action-btn" type="button" data-account-reject="${esc(r.userId)}">رفض</button></div></li>`;
  }).join('');
}

async function reviewCheckin(id, approve) {
  const request = state.requests?.checkins.find(r => r.id === id);
  const m = request && state.members.find(x => x.id === request.memberId);
  if (!m) { await refreshData(); return; }
  let reason = '';
  if (!approve) {
    const answer = await ask({
      title: 'رفض طلب الحضور', message: `رفض طلب ${m.name} (${displayTime.format(new Date(request.at))})؟ لن تُخصم حصة.`,
      fields: [{name: 'reason', label: 'السبب (يظهر للمشترك، اختياري)', value: ''}], submitLabel: 'رفض الطلب', danger: true,
      validate: ({reason}) => reason.trim().slice(0, 200)
    });
    if (answer === null) return;
    reason = answer;
  }
  try {
    await save(() => api.reviewCheckin(id, approve, reason));
    notify(approve ? `تم اعتماد حضور ${m.name}` : `تم رفض طلب ${m.name}`);
  } catch (e) { error(e); }
}
async function approveAllCheckins() {
  const now = today();
  const list = (state.requests?.checkins ?? []).filter(r => { const m = state.members.find(x => x.id === r.memberId); return m && !expired(m, now); });
  if (!list.length || busy) return;
  if (!await confirmAction('اعتماد كل طلبات الحضور', `اعتماد ${list.length} طلب حضور وخصم حصة من كل مشترك؟`, 'اعتماد الكل')) return;
  let done = 0;
  try {
    await save(async () => { for (const r of list) { await api.reviewCheckin(r.id, true); done++; } });
    notify(`تم اعتماد ${done} طلب حضور`);
  } catch (e) {
    error(e);
    if (done) await refreshData();
  }
}

// Account dialog of one member: create + activate, activate a sign-up request, link an e-mail, or unlink.
function accountMode() { return document.querySelector('input[name="account-mode"]:checked')?.value || 'create'; }
function accountModeChanged() {
  const mode = accountMode();
  for (const name of ['create', 'request', 'email']) $('account-mode-' + name).hidden = name !== mode;
  $('account-submit').textContent = {create: 'إنشاء الحساب وتفعيله', request: 'تفعيل الطلب المحدد', email: 'ربط الحساب وتفعيله'}[mode];
  $('account-form').querySelector('.form-error').textContent = '';
}
function requestOption(r, name, checked, hint = '') {
  return `<label class="account-request-option"><input type="radio" name="${name}" value="${esc(r.userId)}"${checked ? ' checked' : ''}>` +
    `<span><strong>${esc(r.name || 'بدون اسم')}</strong><small><bdi dir="ltr">${esc(r.email)}</bdi>${r.phone ? ` · <bdi dir="ltr">${esc(r.phone)}</bdi>` : ''}</small>` +
    (hint ? `<em>${esc(hint)}</em>` : '') + `</span></label>`;
}
function linkAccount(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  accountMember = m;
  const email = state.requests?.emails?.[m.id] || '';
  $('account-dialog-title').textContent = m.userId ? 'حساب المشترك' : 'تفعيل حساب للمشترك';
  $('account-member-avatar').innerHTML = avatar(m);
  $('account-member-name').textContent = m.name;
  $('account-member-meta').textContent = `كود ${m.id} · ${m.phone}`;
  $('account-linked').hidden = !m.userId;
  $('account-linked-email').textContent = email || 'حساب مربوط';
  $('account-form').reset();
  $('account-new-password').value = temporaryPassword();
  const requests = [...(state.requests?.accounts ?? [])]
    .sort((a, b) => Number(phoneKey(b.phone) === phoneKey(m.phone)) - Number(phoneKey(a.phone) === phoneKey(m.phone)));
  $('account-requests-badge').textContent = requests.length;
  $('account-request-options').innerHTML = requests.map((r, i) =>
    requestOption(r, 'account-request', i === 0, r.phone && phoneKey(r.phone) === phoneKey(m.phone) ? 'رقم الموبايل مطابق' : '')).join('');
  $('account-request-empty').hidden = requests.length > 0;
  const matched = requests[0] && phoneKey(requests[0].phone) === phoneKey(m.phone);
  document.querySelector(`input[name="account-mode"][value="${matched && !m.userId ? 'request' : 'create'}"]`).checked = true;
  accountModeChanged();
  openDialog('modal-account');
}
async function saveAccount() {
  const m = accountMember, form = $('account-form');
  if (!m) return;
  await withForm(form, async () => {
    const mode = accountMode();
    if (mode === 'create') {
      const email = requireEmail($('account-new-email').value);
      const password = $('account-new-password').value.trim();
      if (password.length < 8) throw Error('كلمة المرور 8 أحرف على الأقل.');
      const result = await save(() => api.createAccount(m.id, email, password));
      closeDialog('modal-account');
      if (result?.existing) { notify(`البريد ${email} له حساب بالفعل؛ تم ربطه بـ${m.name}. يدخل بكلمة المرور الخاصة به.`); return; }
      lastCreated = {memberId: m.id, email, password};
      notify(result?.needsConfirmation
        ? `تم إنشاء حساب ${m.name}. سيصل له بريد تأكيد قبل أول دخول (أو أوقف «Confirm email» في Supabase).`
        : `تم إنشاء حساب ${m.name} وتفعيله`);
      if (await confirmAction('إرسال بيانات الدخول', `إرسال رابط صفحة «اشتراكي» والبريد وكلمة المرور المؤقتة إلى ${m.name} على واتساب؟`, 'إرسال على واتساب')) {
        await sendAccountInvite();
      }
      return;
    }
    if (mode === 'request') {
      const userId = form.querySelector('input[name="account-request"]:checked')?.value;
      if (!userId) throw Error('اختر طلب التسجيل الذي يخص هذا المشترك.');
      await save(() => api.activateAccount(userId, m.id));
    } else {
      const email = requireEmail($('account-link-email').value);
      await save(() => api.linkMember(m.id, email));
    }
    closeDialog('modal-account');
    notify(`تم تفعيل حساب ${m.name}. يدخل من صفحة «اشتراكي».`);
  });
}
async function unlinkAccount() {
  const m = accountMember;
  if (!m?.userId) return;
  closeDialog('modal-account');
  if (!await confirmAction('إلغاء تفعيل الحساب', `إيقاف دخول ${m.name} إلى صفحة «اشتراكي»؟ يعود الحساب إلى قائمة الطلبات ويمكن تفعيله مرة أخرى.`, 'إلغاء التفعيل', true)) return;
  try {
    await save(() => api.linkMember(m.id, ''));
    notify('تم إلغاء تفعيل الحساب');
  } catch (e) { error(e); }
}
async function sendAccountInvite() {
  const m = state.members.find(x => x.id === (lastCreated?.memberId ?? accountMember?.id));
  if (!m) return;
  const email = lastCreated?.memberId === m.id ? lastCreated.email : state.requests?.emails?.[m.id] || '';
  const password = lastCreated?.memberId === m.id ? lastCreated.password : '';
  const text = `مرحبًا ${m.name.split(/\s+/)[0]} 👋\nتم تفعيل حسابك في أكاديمية العسال للملاكمة.\nتابع اشتراكك وسجّل حضورك من هنا:\n${portalUrl()}` +
    (email ? `\nالبريد: ${email}` : '') + (password ? `\nكلمة المرور المؤقتة: ${password}\n(غيّرها من «نسيت كلمة المرور؟» إن أردت)` : '');
  lastCreated = null;
  if (!whatsappDigits(m.phone)) { notify('رقم المشترك غير صالح لواتساب.', true); return; }
  await sendWhatsApp(m.phone, text);
}
function generateAccountPassword() { $('account-new-password').value = temporaryPassword(); }

// Activating a sign-up request from the requests panel: pick the member it belongs to.
function openActivate(userId) {
  const r = state.requests?.accounts.find(x => x.userId === userId);
  if (!r) return;
  activateRequest = r;
  $('activate-name').textContent = r.name || 'بدون اسم';
  $('activate-email').textContent = r.email;
  $('activate-phone').textContent = r.phone || 'بدون رقم';
  $('activate-search').value = '';
  renderActivateOptions();
  openDialog('modal-activate');
}
function renderActivateOptions() {
  const r = activateRequest;
  if (!r) return;
  const query = normalizeDigits($('activate-search').value).toLowerCase().trim();
  const score = m => (r.phone && phoneKey(m.phone) === phoneKey(r.phone) ? 4 : 0) + (r.name && m.name.trim() === r.name.trim() ? 2 : 0) + (m.userId ? -5 : 0);
  const list = state.members
    .filter(m => !query || m.name.toLowerCase().includes(query) || normalizeDigits(m.phone).includes(query) || String(m.id) === query)
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name, 'ar'))
    .slice(0, 30);
  const checked = $('activate-options').querySelector('input:checked')?.value;
  $('activate-options').innerHTML = list.length ? list.map((m, i) => {
    const hint = score(m) >= 4 ? 'رقم الموبايل مطابق' : score(m) >= 2 ? 'الاسم مطابق' : m.userId ? 'له حساب مفعّل بالفعل (سيُستبدل)' : '';
    const on = checked ? String(m.id) === checked : i === 0 && score(m) > 0;
    return `<label class="account-request-option"><input type="radio" name="activate-member" value="${m.id}"${on ? ' checked' : ''}>${avatar(m)}` +
      `<span><strong>${esc(m.name)}</strong><small>كود ${m.id} · <bdi dir="ltr">${esc(m.phone)}</bdi></small>${hint ? `<em>${esc(hint)}</em>` : ''}</span></label>`;
  }).join('') : '<p class="muted">لا يوجد مشترك بهذا البحث. سجّله أولًا من «تسجيل مشترك جديد».</p>';
}
async function saveActivation() {
  const r = activateRequest, form = $('activate-form');
  if (!r) return;
  await withForm(form, async () => {
    const id = Number(form.querySelector('input[name="activate-member"]:checked')?.value);
    const m = state.members.find(x => x.id === id);
    if (!m) throw Error('اختر المشترك الذي يخصه هذا الحساب.');
    await save(() => api.activateAccount(r.userId, m.id));
    closeDialog('modal-activate');
    accountMember = m;
    notify(`تم تفعيل حساب ${m.name}`);
  });
}
async function rejectAccount(userId) {
  const r = state.requests?.accounts.find(x => x.userId === userId);
  if (!r) return;
  if (!await confirmAction('رفض طلب الحساب', `رفض طلب ${r.name || r.email}؟ لن يتمكن من رؤية أي بيانات، ويمكنك تفعيله لاحقًا من بطاقة المشترك.`, 'رفض الطلب', true)) return;
  try {
    await save(() => api.rejectAccount(userId));
    notify('تم رفض الطلب');
  } catch (e) { error(e); }
}

async function auditArchive() {
  if (state.auditComplete || !state.audit.length) return [];
  return loadOlderAudit(state.audit[0].at);
}
async function openHistory(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  let archived = [], subscriptions = [];
  try { [archived, subscriptions] = await Promise.all([auditArchive(), memberSubscriptions(id)]); } catch (e) { error(e); }
  const {rows, attendance} = memberHistory(state, id, archived);
  for (const s of subscriptions) {
    const label = `${s.status === 'active' ? 'الاشتراك الحالي' : 'اشتراك سابق'}: ${packageLabel(s.package_type)} · ${s.start_date} ← ${s.end_date} · ${s.total_sessions} حصة`;
    rows.push({at: s.start_date, label, amount: Number(s.price), kind: 'subscription'});
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  $('history-title').textContent = 'سجل ' + m.name;
  $('history-summary').textContent = `الكود ${m.id} · ${m.phone} · البداية ${m.startDate} · النهاية ${expiryDate(m)} · حضور مسجل ${attendance} · المدفوع ${money(m.paid)} · المتبقي ${money(m.remaining)}` +
    (m.userId ? ' · له حساب على صفحة «اشتراكي»' : '');
  $('history-notes').hidden = !m.notes;
  $('history-notes').textContent = m.notes ? 'ملاحظات: ' + m.notes : '';
  const list = $('history-list');
  list.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement('tr');
    const when = row.at.length > 10 ? displayTime.format(new Date(row.at)) : row.at;
    for (const value of [when, row.label, row.amount == null ? '—' : money(row.amount)]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    list.append(tr);
  }
  $('history-empty').hidden = rows.length > 0;
  openDialog('modal-history');
}
function viewLargeImage(src) {
  $('large-view-img').src = src;
  openDialog('modal-img-viewer');
}
function openQrModal(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  if (typeof QRCode === 'undefined') { notify('تعذر تحميل مكتبة QR؛ أعد تحميل الصفحة.', true); return; }
  activeQrMember = m;
  $('qr-member-name').textContent = m.name;
  $('qrcode-container').replaceChildren();
  new QRCode($('qrcode-container'), {text: 'ELASAL-MEMBER:' + m.id, width: 180, height: 180, colorDark: '#111214', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M});
  openDialog('modal-qr');
}
function viewQrImage() {
  const canvas = $('qrcode-container').querySelector('canvas');
  if (canvas) viewLargeImage(canvas.toDataURL('image/png'));
}
// ---- WhatsApp ------------------------------------------------------------

const messageExtras = m => ({
  portal: m.userId ? new URL('./account.html', location.href).href.replace(/\?.*$/, '') : '',
  contact: state.adminWhatsApp || ''
});
function openBlankWindow() {
  try {
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    return win || null;
  } catch { return null; }
}
// Opens WhatsApp with a ready message. `win`: undefined → open a new tab now (direct click);
// a Window → the tab opened earlier during the click (see attendSession); null → that tab was blocked.
async function sendWhatsApp(phone, message, win) {
  const digits = whatsappDigits(phone);
  if (!digits) { win?.close(); notify('رقم واتساب غير صالح؛ عدّل رقم المشترك.', true); return; }
  const url = 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
  if (win === undefined) { window.open(url, '_blank', 'noopener,noreferrer'); return; }
  if (win && !win.closed) { win.location.href = url; return; }
  // The browser blocked the new tab: ask for one more click (a fresh user gesture).
  if (await confirmAction('إرسال على واتساب', 'المتصفح منع فتح واتساب تلقائيًا. اضغط «فتح واتساب» لإرسال الرسالة.', 'فتح واتساب')) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
function whatsapp(id, kind = 'summary') {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  const extra = messageExtras(m);
  const message = kind === 'debt' ? debtMessage(m, extra) : kind === 'alert' ? renewalMessage(m, extra)
    : kind === 'qr' ? qrMessage(m, extra) : summaryMessage(m, extra);
  return sendWhatsApp(m.phone, message);
}

// ---- Attendance log (day, date and time of every session) ----------------------

async function openAttendance(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  let rows = [];
  try { rows = await memberAttendance(id); } catch (e) { error(e); return; }
  attendanceView = {id, rows: rows.filter(r => m.subscriptionId != null && Number(r.subscription_id) === m.subscriptionId), older: 0};
  attendanceView.older = rows.length - attendanceView.rows.length;
  renderAttendance();
  openDialog('modal-attendance');
}
function renderAttendance() {
  const m = state.members.find(x => x.id === attendanceView?.id);
  if (!m) { closeDialog('modal-attendance'); return; }
  const {rows, older} = attendanceView;
  $('attendance-title').textContent = 'سجل حضور: ' + m.name;
  $('attendance-total').textContent = m.totalSessions;
  $('attendance-done').textContent = m.totalSessions - m.remainingSessions;
  $('attendance-left').textContent = m.remainingSessions;
  $('attendance-period').textContent = `الاشتراك الحالي: من ${m.startDate} إلى ${expiryDate(m)}` +
    (older ? ` · ${older} حضور في اشتراكات سابقة (يظهر في «السجل الكامل»)` : '');
  const list = $('attendance-list');
  list.replaceChildren();
  rows.forEach((row, index) => {
    const {day, date, time} = dateParts(row.attended_at);
    const tr = document.createElement('tr');
    for (const [value, ltr] of [['#' + (rows.length - index)], [day], [date, true], [time, true]]) {
      const td = document.createElement('td');
      td.textContent = value;
      if (ltr) td.dir = 'ltr';
      tr.append(td);
    }
    const action = document.createElement('td');
    const remove = document.createElement('button');
    Object.assign(remove, {type: 'button', className: 'del-log-btn', textContent: 'حذف'});
    remove.dataset.attendanceDelete = row.id;
    remove.setAttribute('aria-label', `حذف حضور ${day} ${date} وإرجاع الحصة`);
    action.append(remove);
    tr.append(action);
    list.append(tr);
  });
  $('attendance-empty').hidden = rows.length > 0;
}
async function deleteAttendanceEntry(attendanceId) {
  const m = state.members.find(x => x.id === attendanceView?.id);
  const row = attendanceView?.rows.find(r => Number(r.id) === attendanceId);
  if (!m || !row) return;
  const {day, date, time} = dateParts(row.attended_at);
  if (!await confirmAction('حذف تسجيل حضور', `حذف حضور ${m.name} يوم ${day} ${date} الساعة ${time} وإرجاع الحصة لرصيد المشترك؟`, 'حذف وإرجاع الحصة', true)) return;
  try {
    await save(() => api.deleteAttendance(attendanceId));
    notify('تم حذف تسجيل الحضور وإرجاع الحصة');
    await openAttendance(m.id);
  } catch (e) { error(e); }
}
function sendAttendanceLog() {
  const m = state.members.find(x => x.id === attendanceView?.id);
  if (m) return sendWhatsApp(m.phone, attendanceLogMessage(m, attendanceView.rows, messageExtras(m)));
}

// ---- Rendering -----------------------------------------------------------

function lastVisit(iso) {
  const {day, date, time} = dateParts(iso);
  return `${day} ${date.slice(5).split('-').reverse().join('/')} · ${time}`;
}
function memberCard(m, now) {
  const category = expired(m, now) ? 'expired' : 'active', debt = m.remaining > 0, soon = expiresSoon(m, now);
  const attended = m.totalSessions - m.remainingSessions;
  const button = (action, label) => `<button class="gold-action-btn" type="button" data-action="${action}" data-id="${m.id}">${label}</button>`;
  const badges = `<span class="gold-status-badge ${category === 'active' ? 'badge-active' : 'badge-expired'}">${category === 'active' ? 'نشط' : 'منتهي'}</span>` +
    (soon ? '<span class="gold-status-badge badge-soon">قرب الانتهاء</span>' : '') +
    `<span class="gold-status-badge badge-neutral">المتبقي ${m.remainingSessions} / ${m.totalSessions}</span>` +
    (debt ? `<span class="gold-status-badge badge-debt">مستحق ${esc(money(m.remaining))}</span>` : '') +
    (m.userId ? '<span class="gold-status-badge badge-neutral">له حساب</span>' : '') +
    (m.lastAttendedAt ? `<span class="gold-status-badge badge-last">آخر حضور: ${esc(lastVisit(m.lastAttendedAt))}</span>` : '') +
    (m.userId ? '<span class="gold-status-badge badge-account">حساب مفعّل</span>' : '') +
    (state.requests?.checkins.some(r => r.memberId === m.id) ? '<span class="gold-status-badge badge-request">طلب حضور معلّق</span>' : '');
  return `<article class="member-gold-card"><div class="member-gold-top">` +
    `<button type="button" class="avatar-btn" data-action="photo" data-id="${m.id}" aria-label="${realPhoto(m.photo) ? 'عرض صورة ' + esc(m.name) : 'إضافة صورة لـ' + esc(m.name)}">${avatar(m)}</button>` +
    `<div class="member-gold-info"><h3>${esc(m.name)}</h3><p><bdi dir="ltr">${esc(m.phone)}</bdi> · كود ${m.id}</p><div class="tags-gold-row">${badges}</div></div></div>` +
    (m.notes ? `<p class="member-notes">${esc(m.notes)}</p>` : '') +
    `<div class="progress-gold-container"><div class="progress-gold-meta"><span>حضر ${attended} حصة</span><span>البداية ${m.startDate} | النهاية ${expiryDate(m)}</span></div>` +
    `<div class="progress-gold-line" role="progressbar" aria-label="الحصص المستخدمة" aria-valuemin="0" aria-valuemax="${m.totalSessions}" aria-valuenow="${attended}"><div class="progress-gold-fill" data-progress="${Math.round(attended / m.totalSessions * 100)}"></div></div></div>` +
    `<div class="card-gold-actions">${button('attend', 'حضور')}${button('attendance', `سجل الحضور (${attended})`)}${button('whatsapp', 'واتساب')}${button('renew', 'تجديد')}${debt ? button('settle', 'سداد مبلغ') : ''}` +
    `<details class="more-actions"><summary class="gold-action-btn">المزيد</summary><div class="more-actions-menu">` +
    `${button('history', 'السجل الكامل')}${button('alert', 'تنبيه تجديد')}${debt ? button('debt', 'مطالبة بالمستحق') : ''}${button('qr', 'كود QR')}${button('edit', 'تعديل')}${button('link', m.userId ? 'حساب المشترك' : 'تفعيل حساب')}${button('correct', 'تصحيح الحصص')}${button('delete', 'حذف')}` +
    `</div></details></div></article>`;
}
function render() {
  const now = today();
  const query = normalizeDigits($('search-input').value).toLowerCase();
  const counts = {active: 0, expired: 0, debts: 0, expiring: 0};
  const containers = {active: $('list-active'), expired: $('list-expired'), debts: $('list-debts')};
  const html = {active: [], expired: [], debts: []};
  for (const m of state.members) {
    const category = expired(m, now) ? 'expired' : 'active', debt = m.remaining > 0, soon = expiresSoon(m, now);
    counts[category]++;
    if (debt) counts.debts++;
    if (soon) counts.expiring++;
    if (query && !m.name.toLowerCase().includes(query) && !normalizeDigits(m.phone).includes(query) && !String(m.id).includes(query)) continue;
    if (currentFilter === 'active' && category !== 'active') continue;
    if (currentFilter === 'debts' && !debt) continue;
    if (currentFilter === 'expiring' && !soon) continue;
    const card = memberCard(m, now);
    html[category].push(card);
    if (debt) html.debts.push(card);
  }
  for (const [kind, container] of Object.entries(containers)) {
    container.innerHTML = html[kind].join('');
    for (const fill of container.querySelectorAll('[data-progress]')) fill.style.width = fill.dataset.progress + '%';
    if (!html[kind].length) {
      const empty = document.createElement('p');
      empty.className = 'empty-gold-notice';
      empty.textContent = query || currentFilter !== 'all' ? 'لا يوجد مشتركون يطابقون البحث أو التصفية.' : 'لا توجد سجلات في هذه القائمة.';
      container.append(empty);
    }
    $('count-' + kind).textContent = counts[kind];
  }
  $('count-expiring').textContent = counts.expiring;
  $('total-members').textContent = state.members.length;
  $('active-members').textContent = counts.active;
  const income = state.payments.reduce((n, p) => n + piasters(p.amount), 0);
  const spent = state.expenses.reduce((n, e) => n + piasters(e.amount), 0);
  $('total-income').textContent = money(income / 100);
  $('total-debts').textContent = money(state.members.reduce((n, m) => n + piasters(m.remaining), 0) / 100);
  $('net-profit').textContent = money((income - spent) / 100);
  if ($('modal-expense').open) renderExpenses();
  renderRequests();
  updateStorageStatus();
}
function setFilter(type, selected) {
  currentFilter = ['all', 'active', 'debts', 'expiring'].includes(type) ? type : 'all';
  for (const chip of document.querySelectorAll('.filter-chip')) {
    chip.classList.toggle('active', chip === selected);
    chip.setAttribute('aria-pressed', String(chip === selected));
  }
  if (currentFilter === 'debts') openAccordion('acc-debts');
  if (currentFilter === 'expiring' || currentFilter === 'active') openAccordion('acc-active');
  render();
}
function openAccordion(id) {
  const accordion = $(id);
  accordion.classList.add('open');
  accordion.querySelector('.accordion-gold-trigger').setAttribute('aria-expanded', 'true');
}
function toggleAccordion(id) {
  const accordion = $(id);
  const expanded = accordion.classList.toggle('open');
  accordion.querySelector('.accordion-gold-trigger').setAttribute('aria-expanded', String(expanded));
}

// ---- Expenses and settings -----------------------------------------------

function renderExpenses() {
  const list = $('expenses-list');
  list.replaceChildren();
  if (!state.expenses.length) { list.textContent = 'لا توجد مصروفات مسجلة'; return; }
  const month = today().slice(0, 7);
  const monthTotal = state.expenses.filter(e => String(e.date).startsWith(month)).reduce((n, e) => n + piasters(e.amount), 0);
  const summary = document.createElement('p');
  summary.className = 'muted';
  summary.textContent = `إجمالي مصروفات الشهر الحالي ${money(monthTotal / 100)}`;
  list.append(summary);
  const sorted = [...state.expenses].sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id);
  for (const e of sorted.slice(0, 300)) {
    const row = document.createElement('div');
    row.className = 'expense-row';
    const label = document.createElement('p');
    label.textContent = `${e.title} · ${e.date} · ${money(e.amount)}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'gold-action-btn';
    remove.dataset.expenseDelete = e.id;
    remove.textContent = 'حذف';
    remove.setAttribute('aria-label', `حذف مصروف ${e.title}`);
    row.append(label, remove);
    list.append(row);
  }
  if (sorted.length > 300) {
    const more = document.createElement('p');
    more.className = 'muted';
    more.textContent = `يُعرض أحدث 300 مصروف من ${sorted.length}. التفاصيل الكاملة في التقارير الشهرية.`;
    list.append(more);
  }
}
function openExpenses() {
  $('expense-form').reset();
  $('expense-date').value = today();
  renderExpenses();
  openDialog('modal-expense');
}
async function addExpense() {
  const form = $('expense-form');
  await withForm(form, async () => {
    const title = requireText($('expense-title').value, 'بند المصروف', 200);
    const amount = parseNumber($('expense-amount').value, 'مبلغ المصروف', {min: 0.01});
    const date = requireDate($('expense-date').value, 'تاريخ المصروف');
    await save(() => api.addExpense(title, amount, date));
    $('expense-title').value = '';
    $('expense-amount').value = '';
    renderExpenses();
    notify('تم تسجيل المصروف');
  });
}
async function deleteExpense(id) {
  const expense = state.expenses.find(e => e.id === id);
  if (!expense) return;
  if (!await confirmAction('حذف مصروف', `حذف «${expense.title}» بمبلغ ${money(expense.amount)} بتاريخ ${expense.date}؟`, 'حذف', true)) return;
  try {
    await save(() => api.deleteExpense(id));
    renderExpenses();
  } catch (e) { error(e); }
}
function openSettings() {
  $('admin-whatsapp').value = state.adminWhatsApp;
  $('lock-minutes').value = String(lockMinutes());
  openDialog('modal-settings');
}
async function saveSettings() {
  await withForm($('settings-form'), async () => {
    const number = requirePhone($('admin-whatsapp').value, 'رقم واتساب الإدارة', true);
    localStorage.setItem(PREFS.lock, $('lock-minutes').value);
    resetLockTimer();
    if (number !== state.adminWhatsApp) await save(() => api.saveSettings({whatsapp: number}));
    closeDialog('modal-settings');
    notify('تم حفظ الإعدادات');
  });
}
async function updateManagerPhoto(event) {
  try {
    const image = await compressPhoto(event.target.files[0]);
    if (image) await save(() => api.saveSettings({photo: image}));
  } catch (e) { error(e); }
  finally { event.target.value = ''; }
}
function exportMembers() {
  downloadFile(toCsv(membersCsvRows(state)), 'elasal-members-' + today() + '.csv', 'text/csv;charset=utf-8');
}

// ---- Backups: download, upload old files, migrate the old on-device vault ----

async function checksum(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const downloadJson = (value, name) => downloadFile(JSON.stringify(value, null, 2), name, 'application/json');
// The backup file keeps the old state shape so it can be uploaded again with «رفع نسخة».
function backupState() {
  const {auditComplete, ...rest} = state;
  return {...rest, members: state.members.map(m => ({
    id: m.id, name: m.name, phone: m.phone, photo: m.photo, notes: m.notes, startDate: m.startDate, packageType: m.packageType,
    totalPrice: m.totalPrice, debtCarried: m.debtCarried, paid: m.paid, remaining: m.remaining, totalSessions: m.totalSessions,
    remainingSessions: m.remainingSessions, validityDays: m.validityDays
  })),
  // Payments of deleted members keep a sentinel member id that never matches a real member,
  // so they stay in the accounts (as unlinked income) when the file is uploaded again.
  payments: state.payments.map(p => p.memberId == null ? {...p, memberId: Number.MAX_SAFE_INTEGER} : p),
  audit: state.audit.slice(-20_000)};
}
async function exportData() {
  const password = await ask({
    title: 'تنزيل نسخة مشفّرة',
    message: 'اختر كلمة مرور لتشفير ملف النسخة (12 حرفًا على الأقل). احفظها في مكان آمن؛ لا يمكن فتح الملف بدونها.',
    fields: [{name: 'password', label: 'كلمة مرور النسخة', type: 'password', autocomplete: 'new-password'},
      {name: 'confirm', label: 'تأكيد كلمة المرور', type: 'password', autocomplete: 'new-password'}],
    submitLabel: 'تنزيل',
    validate: ({password, confirm}) => {
      validateBackupPassword(password);
      if (password !== confirm) throw Error('كلمتا المرور مختلفتان.');
      return password;
    }
  });
  if (password === null) return;
  try {
    status('جارٍ تجهيز النسخة…');
    // The website content (topics, gallery, settings) travels in the same encrypted file.
    let site = null;
    try { site = await (await import('./site-admin.js?v=7')).exportSiteContent(); } catch {}
    downloadJson(await encryptBackup({state: backupState(), archive: [], ...(site && Object.keys(site).length ? {site} : {})}, password), 'elasal-backup-' + today() + '.json');
    markExported();
    if ($('modal-backups').open) updateMeter();
    status('تم تنزيل النسخة المشفّرة');
    notify('تم تنزيل النسخة المشفّرة. احفظ الملف خارج هذا المتصفح.');
  } catch (e) { error(e); }
}
// Prepares any old backup shape (plain v1, encrypted v1/v2, internal snapshot) and uploads it to Supabase.
async function uploadState(raw, sourceLabel) {
  if (raw.format === 'elasal-backup' && (!raw.checksum || await checksum(JSON.stringify(raw.state)) !== raw.checksum)) throw Error('فشل التحقق من سلامة ملف النسخة');
  const archive = Array.isArray(raw.archive) ? raw.archive : [];
  // Compress legacy inline photos before strict validation. Remote photos (e.g. placeholder icons) are discarded,
  // and a photo that cannot be compressed is dropped instead of failing the whole upload.
  const incoming = structuredClone(raw.state ?? raw);
  let droppedPhotos = 0;
  const shrink = async value => {
    if (typeof value !== 'string' || !value.startsWith('data:')) return typeof value === 'string' && /^https?:/.test(value) ? '' : value;
    if (value.length <= 40_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
    try { return await compressPhoto(dataBlob(value)); }
    catch { droppedPhotos++; return ''; }
  };
  for (const m of incoming.members ?? []) if (m && typeof m === 'object') m.photo = await shrink(m.photo);
  incoming.managerPhoto = await shrink(incoming.managerPhoto);
  if (archive.length && Array.isArray(incoming.audit)) incoming.audit = [...archive, ...incoming.audit].slice(-20_000);
  const validated = normalize(incoming);
  const replace = $('import-replace').checked;
  const attendanceCount = validated.audit.filter(entry => entry.id.startsWith('att-')).length;
  const summary = `${validated.members.length} مشترك و${validated.expenses.length} مصروف و${validated.payments.length} دفعة` +
    (attendanceCount ? ` و${attendanceCount} حضور مسجل` : '') + ` من ${sourceLabel}` +
    (droppedPhotos ? ` (تعذر ضغط ${droppedPhotos} صورة وستظهر بالصورة الافتراضية)` : '');
  const message = replace
    ? `سيتم حذف كل المشتركين والاشتراكات والمقبوضات والمصروفات الحالية في قاعدة البيانات ثم رفع ${summary}. سجل العمليات لا يُحذف.`
    : `رفع ${summary} إلى قاعدة البيانات. السجلات الموجودة بنفس المعرّف تُترك كما هي، فرفع الملف مرتين لا يكرر البيانات.`;
  if (!await confirmAction(replace ? 'استبدال البيانات' : 'رفع النسخة إلى قاعدة البيانات', message, replace ? 'حذف ورفع' : 'رفع', replace)) return;
  const totals = await save(() => api.importState(validated, {
    replace,
    onProgress: (done, total) => { $('backup-result').textContent = `جارٍ الرفع… ${Math.round(done / total * 100)}٪`; }
  }));
  $('import-replace').checked = false;
  let text = `تم الرفع: ${totals.members} مشترك جديد، ${totals.payments} دفعة، ${totals.expenses} مصروف، ${totals.attendance} حضور.`;
  if (raw.site && typeof raw.site === 'object' && await confirmAction('محتوى الموقع', 'النسخة تحتوي أيضًا على محتوى الموقع (المواضيع والمعرض والإعدادات). هل تريد استعادته؟', 'استعادة محتوى الموقع')) {
    try {
      const saved = await (await import('./site-admin.js?v=7')).restoreSiteContent(raw.site);
      if (saved.length) text += ' وتمت استعادة محتوى الموقع.';
    } catch (e) { error(e); }
  }
  $('backup-result').textContent = text;
  $('backup-result').dataset.error = 'false';
  if ($('modal-backups').open) updateMeter();
  notify(text);
}
async function importData(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 32 * 1024 * 1024) throw Error('حد ملف الاستيراد 32 MB؛ قلل الصور أولًا');
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { throw Error('الملف ليس نسخة احتياطية صالحة (JSON).'); }
    const decrypted = await decryptBackup(raw, askBackupPassword);
    if (decrypted !== null) await uploadState(decrypted, 'الملف');
  } catch (e) {
    $('backup-result').textContent = friendlyError(e).message;
    $('backup-result').dataset.error = 'true';
    error(e);
  } finally { event.target.value = ''; }
}
// Data saved by the old local-only dashboard lives in this browser's IndexedDB, encrypted with the old password.
async function hasLegacyVault() {
  try {
    if (!indexedDB.databases) return true;
    return (await indexedDB.databases()).some(db => db.name === 'elasal-backups-v2');
  } catch { return false; }
}
async function migrateDevice() {
  try {
    const storage = await import('./storage.js?v=7');
    if (!await storage.vaultExists()) throw Error('لا توجد بيانات من اللوحة القديمة على هذا المتصفح.');
    const password = await ask({
      title: 'نقل بيانات اللوحة القديمة',
      message: 'أدخل كلمة مرور اللوحة القديمة التي كانت تفتح البيانات على هذا الجهاز.',
      fields: [{name: 'password', label: 'كلمة مرور اللوحة القديمة', type: 'password', autocomplete: 'current-password'}],
      submitLabel: 'فتح البيانات',
      validate: ({password}) => { if (!password) throw Error('أدخل كلمة المرور.'); return password; }
    });
    if (password === null) return;
    const {state: local} = await storage.unlockVault(password);
    let archive = [];
    try { archive = await storage.readArchive(); } catch {}
    storage.lockVault();
    await uploadState({state: local, archive}, 'هذا الجهاز');
  } catch (e) {
    $('backup-result').textContent = friendlyError(e).message;
    $('backup-result').dataset.error = 'true';
    error(e);
  }
}
async function openBackups() {
  $('backup-result').textContent = '';
  $('backup-result').dataset.error = 'false';
  updateMeter();
  openDialog('modal-backups');
  $('migrate-device-btn').hidden = !await hasLegacyVault();
}

// ---- Global listeners ----------------------------------------------------

const memberActions = {
  attend: attendSession, whatsapp: id => whatsapp(id), alert: id => whatsapp(id, 'alert'), debt: id => whatsapp(id, 'debt'),
  settle, renew: openRenew, qr: openQrModal, edit: openEditModal, correct: correctSessions, delete: deleteMember,
  link: linkAccount, history: openHistory, attendance: openAttendance,
  photo: id => { const m = state.members.find(x => x.id === id); if (realPhoto(m?.photo)) viewLargeImage(m.photo); else if (m) openEditModal(id); }
};
document.addEventListener('click', async event => {
  if (event.target.matches?.('dialog[data-backdrop-close]')) { event.target.close(); return; }
  if (event.target.closest('[data-report]')) openReport(() => state, auditArchive).catch(error);
  if (event.target.closest('[data-site-admin]')) {
    import('./site-admin.js?v=7').then(m => m.openSiteManager({notify, error, confirmAction})).catch(error);
  }
  if (event.target.closest('[data-password]')) {
    $('password-feedback').textContent = '';
    $('password-dialog').showModal();
  }
  const actionButton = event.target.closest('[data-action]');
  if (actionButton) {
    actionButton.closest('details')?.removeAttribute('open');
    const handler = memberActions[actionButton.dataset.action];
    if (!busy && handler) await handler(Number(actionButton.dataset.id));
  }
  const attendanceButton = event.target.closest('[data-attendance-delete]');
  if (attendanceButton && !busy) await deleteAttendanceEntry(Number(attendanceButton.dataset.attendanceDelete));
  const approve = event.target.closest('[data-checkin-approve]');
  if (approve && !busy) await reviewCheckin(Number(approve.dataset.checkinApprove), true);
  const reject = event.target.closest('[data-checkin-reject]');
  if (reject && !busy) await reviewCheckin(Number(reject.dataset.checkinReject), false);
  const activate = event.target.closest('[data-account-activate]');
  if (activate && !busy) openActivate(activate.dataset.accountActivate);
  const rejectAcc = event.target.closest('[data-account-reject]');
  if (rejectAcc && !busy) await rejectAccount(rejectAcc.dataset.accountReject);
  const expenseButton = event.target.closest('[data-expense-delete]');
  if (expenseButton && !busy) await deleteExpense(Number(expenseButton.dataset.expenseDelete));
});
// Live preview of a chosen member photo before saving.
document.addEventListener('change', event => {
  const input = event.target.closest?.('input[type="file"][data-preview]');
  if (!input) return;
  const file = input.files[0], preview = $(input.dataset.preview);
  if (preview.dataset.url) URL.revokeObjectURL(preview.dataset.url);
  if (file && file.type.startsWith('image/')) preview.src = preview.dataset.url = URL.createObjectURL(file);
  if (input.id === 'edit-photo' && file) $('edit-remove-photo').checked = false;
});
document.addEventListener('toggle', event => {
  // Only one "more actions" menu open at a time.
  if (event.target.matches?.('.more-actions') && event.target.open) {
    for (const other of document.querySelectorAll('.more-actions[open]')) if (other !== event.target) other.removeAttribute('open');
  }
}, true);
$('password-change-form').addEventListener('submit', savePassword);
$('password-dismiss').addEventListener('click', () => {
  $('password-change-form').reset();
  $('password-dialog').close();
});
for (const name of ['pointerdown', 'keydown']) document.addEventListener(name, resetLockTimer);
window.addEventListener('offline', () => { if (unlocked) status('أنت غير متصل؛ لا يمكن الحفظ حتى يعود الاتصال.', true); });
window.addEventListener('online', () => { if (unlocked) refreshData(true); });
window.addEventListener('beforeunload', event => { if (busy) event.preventDefault(); });
// Pick up changes made from other devices.
setInterval(() => {
  if (unlocked && !busy && document.visibilityState !== 'hidden' && !document.querySelector('dialog[open]')) refreshData(true);
}, 120_000);
setInterval(pollRequests, 30_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollRequests(); });
if (channel) channel.onmessage = ({data}) => {
  if (!unlocked || data?.type !== 'changed') return;
  if (!busy && !document.querySelector('dialog[open]')) refreshData(true);
  else status('تغيّرت البيانات في تبويب آخر؛ اضغط «تحديث البيانات» بعد إغلاق النافذة.', true);
};

// Handlers referenced by data-on* attributes in admin.html (dispatched by events.js).
export const ui = {
  login, logout, render, exportData, importData, migrateDevice, exportMembers,
  refreshData: () => refreshData(), openAddMember, addMember, saveEditedMember, saveRenewal, saveSettings, addExpense,
  openExpenses, openSettings, openBackups, viewQrImage, updateManagerPhoto,
  changeTheme() { changeTheme(this.value); },
  viewManagerPhoto() { viewLargeImage($('manager-img').src); },
  setFilter() { setFilter(this.dataset.filter, this); },
  toggleAccordion() { toggleAccordion(this.dataset.target); },
  closeDialog() { closeDialog(this.dataset.dialog); },
  packageChanged() { packageChanged(this.dataset.prefix ?? ''); },
  calcRemaining() { calcRemaining(this.dataset.prefix ?? ''); },
  syncEndDate() { syncEndDate(this.dataset.prefix ?? ''); },
  updateDuration() { updateDuration(this.dataset.prefix ?? ''); },
  sendQrWhatsApp: () => activeQrMember && whatsapp(activeQrMember.id, 'qr'),
  sendAttendanceLog, approveAllCheckins, accountModeChanged, saveAccount, unlinkAccount, generateAccountPassword, saveActivation,
  renderActivateOptions,
  sendAccountInvite: () => { closeDialog('modal-account'); return sendAccountInvite(); }
};

initApp().catch(e => { $('entry-status').textContent = friendlyError(e).message; });
