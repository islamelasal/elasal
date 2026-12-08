// Shared validation and pure helpers for dashboard records and imported backups.
// Everything here is side-effect free so it can be unit tested in Node (see tests/).

export const MAX_BYTES = 12_000_000;
export const DAY = 86_400_000;
export const PHOTO_MAX_CHARS = 40_000;
export const LIMITS = {members: 3000, expenses: 100_000, payments: 100_000, audit: 20_000};
// The active state keeps the newest AUDIT_KEEP entries. When it grows past AUDIT_TRIGGER,
// older entries move to the encrypted archive store (see storage.js#archiveAudit).
export const AUDIT_KEEP = 4000;
export const AUDIT_TRIGGER = 5000;
export const EXPIRING_DAYS = 7;
export const EXPIRING_SESSIONS = 2;

// Single source of truth for packages; admin.html selects are generated from this list.
export const PACKAGES = [
  {id: 'p5', group: 'private', label: 'برايفت: 5 حصص / شهر', price: 2050, sessions: 5, days: 30},
  {id: 'p8', group: 'private', label: 'برايفت: 8 حصص / شهر', price: 2800, sessions: 8, days: 30},
  {id: 'p12', group: 'private', label: 'برايفت: 12 حصة / 45 يوم', price: 3800, sessions: 12, days: 45},
  {id: 'p24', group: 'private', label: 'برايفت: 24 حصة / 3 شهور', price: 8000, sessions: 24, days: 90},
  {id: 'g1', group: 'group', label: 'جروب: باقة شهرية / 8 حصص', price: 1200, sessions: 8, days: 30},
  {id: 'g3', group: 'group', label: 'جروب: باقة 3 شهور / 24 حصة', price: 3000, sessions: 24, days: 90},
  {id: 'g6', group: 'group', label: 'جروب: باقة 6 شهور / 48 حصة', price: 5200, sessions: 48, days: 180},
  {id: 'g12', group: 'group', label: 'جروب: باقة سنة كاملة / 96 حصة', price: 9100, sessions: 96, days: 365}
];
export const PACKAGE_IDS = [...PACKAGES.map(p => p.id), 'custom'];
export const packageById = id => PACKAGES.find(p => p.id === id);

// Audit action labels. Kept as constants so history and reports can match them reliably.
export const ACTIONS = {
  addMember: 'إضافة مشترك', editMember: 'تعديل مشترك', deleteMember: 'حذف مشترك',
  attend: 'تسجيل حضور', correct: 'تصحيح رصيد الحصص', renew: 'تجديد اشتراك', settle: 'تسجيل سداد',
  addExpense: 'تسجيل مصروف', deleteExpense: 'حذف مصروف', settings: 'تحديث الإعدادات',
  managerPhoto: 'تغيير صورة الإدارة', restore: 'استعادة نسخة احتياطية', linkAccount: 'ربط حساب مشترك',
  cancelAttendance: 'إلغاء حضور', siteContent: 'تعديل محتوى الموقع',
  activateAccount: 'تفعيل حساب مشترك', rejectAccount: 'رفض طلب حساب', rejectCheckin: 'رفض طلب حضور'
};

export const emptyState = () => ({schemaVersion: 2, members: [], expenses: [], payments: [], audit: [], managerPhoto: '', adminWhatsApp: ''});
export const piasters = value => Math.round(value * 100);

export function today(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit'}).format(date);
}
export function addDays(isoDate, days) {
  const d = new Date(isoDate + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
// Whole days from isoA to isoB (positive when isoB is later).
export const daysBetween = (isoA, isoB) => Math.round((Date.parse(isoB + 'T12:00:00Z') - Date.parse(isoA + 'T12:00:00Z')) / DAY);
export const expiryDate = member => addDays(member.startDate, member.validityDays);
export const expired = (m, now = today()) => now >= expiryDate(m) || m.remainingSessions <= 0;
export function daysLeft(m, now = today()) {
  return Math.round((Date.parse(expiryDate(m)) - Date.parse(now)) / DAY);
}
export const expiresSoon = (m, now = today()) => !expired(m, now) &&
  (daysLeft(m, now) <= EXPIRING_DAYS || m.remainingSessions <= EXPIRING_SESSIONS);

let lastUid = 0;
// Monotonic within a page session so two records created in the same millisecond never collide.
export function uid() {
  const candidate = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  lastUid = Math.max(candidate, lastUid + 1);
  return lastUid;
}

// Arabic-Indic (٠-٩) and Persian (۰-۹) digits → ASCII; strips direction marks; Arabic decimal mark → '.'.
export function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/٫/g, '.')
    .replace(/[٬,](?=\d{3}(\D|$))/g, '')
    .trim();
}
export const normalizePhone = value => normalizeDigits(value).replace(/\s+/g, ' ');

// Parses user-typed numbers (Arabic or English digits). Empty input is an error unless `fallback` is given.
export function parseNumber(raw, label, {min = 0, max = 10_000_000, integer = false, fallback} = {}) {
  const textValue = normalizeDigits(raw);
  if (textValue === '') {
    if (fallback !== undefined) return fallback;
    throw Error(`أدخل ${label}.`);
  }
  if (!/^-?\d+(\.\d+)?$/.test(textValue)) throw Error(`${label}: أدخل رقمًا صحيحًا.`);
  const value = Number(textValue);
  if (integer && !Number.isInteger(value)) throw Error(`${label}: يجب أن يكون عددًا صحيحًا.`);
  if (value < min || value > max) throw Error(`${label}: يجب أن يكون بين ${min} و${max}.`);
  return integer ? value : piasters(value) / 100;
}

function text(v, max, required = false, label = 'حقل نصي') {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim())) {
    throw Error(required && typeof v === 'string' && !v.trim() ? `${label} مطلوب.` : `${label} غير صالح أو يتجاوز ${max} حرفًا.`);
  }
  return v.trim();
}
function number(v, min, max, integer = false, label = 'قيمة رقمية') {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isSafeInteger(v))) throw Error(`${label} غير صالحة.`);
  return integer ? v : piasters(v) / 100;
}
function date(v, label = 'التاريخ') {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw Error(`${label} غير صالح.`);
  return v;
}
export function accountingDate(value) {
  let normalized = normalizeDigits(value);
  const local = normalized.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (local) normalized = [local[3], local[2].padStart(2, '0'), local[1].padStart(2, '0')].join('-');
  try { return date(normalized); } catch { return ''; }
}
export function safePhoto(v) {
  if (!v || /^https?:/.test(v)) return '';
  if (typeof v !== 'string' || v.length > PHOTO_MAX_CHARS || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v)) throw Error('الصورة غير صالحة أو كبيرة؛ أعد اختيارها لضغطها');
  return v;
}
function list(v, max, label) {
  if (!Array.isArray(v)) throw Error(`${label}: قائمة غير صالحة.`);
  if (v.length > max) throw Error(`${label}: عدد السجلات (${v.length}) يتجاوز الحد المسموح (${max}).`);
  return v;
}
function unique(rows, label) {
  if (new Set(rows.map(x => x.id)).size !== rows.length) throw Error(`${label}: معرّفات سجلات مكررة.`);
  return rows;
}
export function normalizeAuditEntry(entry) {
  const value = {
    id: text(entry?.id, 50, true, 'معرّف العملية'), action: text(entry.action, 80, true, 'اسم العملية'),
    subject: text(entry.subject ?? '', 100, false, 'مرجع العملية'), at: text(entry.at, 30, true, 'وقت العملية')
  };
  if (!Number.isFinite(Date.parse(value.at))) throw Error('تاريخ سجل العمليات غير صالح.');
  return value;
}

// Attendance saved by the «2.0» local dashboard (members[].attendanceHistory: {id, day, date, time, timestamp}).
// It becomes «تسجيل حضور» audit entries, so the database rebuilds the attendance rows (with their original
// date and time) and the monthly reports count them.
function attendanceTime(entry) {
  if (Number.isFinite(entry?.timestamp) && entry.timestamp > 946_684_800_000 && entry.timestamp < 4_102_444_800_000) {
    return new Date(entry.timestamp).toISOString();
  }
  const day = accountingDate(entry?.date);
  if (!day) return '';
  const clock = normalizeDigits(entry?.time).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(ص|م|am|pm)?/i);
  let hours = clock ? Number(clock[1]) % 12 : 12;
  if (clock && /^(م|pm)$/i.test(clock[4] ?? '')) hours += 12;
  else if (clock && !clock[4]) hours = Number(clock[1]);
  const local = `${day}T${String(hours).padStart(2, '0')}:${clock?.[2] ?? '00'}:${clock?.[3] ?? '00'}+02:00`;
  return Number.isFinite(Date.parse(local)) ? new Date(local).toISOString() : '';
}
export function attendanceAudit(rawMember, memberId) {
  if (!Array.isArray(rawMember?.attendanceHistory)) return [];
  const seen = new Set();
  return rawMember.attendanceHistory.slice(0, 1000).flatMap((entry, index) => {
    const at = attendanceTime(entry);
    const id = `att-${memberId}-${String(entry?.id ?? index).replace(/[^\w-]/g, '').slice(0, 24) || index}`;
    if (!at || seen.has(id)) return [];
    seen.add(id);
    return [{id, action: ACTIONS.attend, subject: String(memberId), at}];
  });
}

export function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('ملف بيانات غير صالح');
  const s = input.state ?? input;
  if (!s || typeof s !== 'object') throw Error('ملف بيانات غير صالح');
  if (s.schemaVersion != null && ![1, 2].includes(s.schemaVersion)) throw Error('إصدار الملف غير مدعوم');
  const legacy = s.schemaVersion !== 2;
  const members = unique(list(s.members, LIMITS.members, 'المشتركون').map(m => {
    const name = text(m?.name, 100, true, 'اسم المشترك');
    const totalPrice = number(m.totalPrice, 0, 10_000_000, false, 'سعر الباقة');
    const debtCarried = number(m.debtCarried ?? 0, 0, 10_000_000, false, 'المستحق المرحّل');
    const due = piasters(totalPrice) + piasters(debtCarried);
    const paid = number(m.paid, 0, due / 100, false, `المدفوع للمشترك ${name} (لا يتجاوز المستحق)`);
    const totalSessions = number(m.totalSessions, 1, 1000, true, 'عدد الحصص');
    const packageType = text(m.packageType ?? 'custom', 20, true, 'الباقة');
    if (!PACKAGE_IDS.includes(packageType)) throw Error('باقة غير صالحة');
    const phone = normalizePhone(text(m.phone, 25, true, 'رقم الهاتف'));
    if (!/^[+\d ()-]{7,25}$/.test(phone)) throw Error('رقم الهاتف غير صالح.');
    return {id: number(m.id, 1, Number.MAX_SAFE_INTEGER, true, 'معرّف المشترك'), name, phone,
      photo: safePhoto(m.photo), startDate: date(m.startDate, 'تاريخ البداية'), packageType, totalPrice, debtCarried, paid,
      remaining: (due - piasters(paid)) / 100,
      totalSessions, remainingSessions: number(m.remainingSessions, 0, totalSessions, true, 'الحصص المتبقية'),
      validityDays: number(m.validityDays ?? 30, 1, 3650, true, 'مدة الصلاحية'),
      notes: text(m.notes ?? '', 500, false, 'الملاحظات')};
  }), 'المشتركون');
  const expenses = unique(list(s.expenses ?? [], LIMITS.expenses, 'المصروفات').map(e => {
    const originalDate = text(e?.date, 40, true, 'تاريخ المصروف');
    return {id: number(e.id, 1, Number.MAX_SAFE_INTEGER, true, 'معرّف المصروف'), title: text(e.title, 200, true, 'بند المصروف'),
      amount: number(e.amount, 0.01, 10_000_000, false, 'مبلغ المصروف'), date: accountingDate(originalDate) || originalDate};
  }), 'المصروفات');
  const opening = members.filter(m => m.paid > 0).map(m => ({id: m.id, memberId: m.id, amount: m.paid, date: m.startDate, kind: 'opening'}));
  const payments = unique(list(legacy ? opening : s.payments, LIMITS.payments, 'المقبوضات').map(p => ({
    id: number(p?.id, 1, Number.MAX_SAFE_INTEGER, true, 'معرّف الدفعة'), memberId: number(p.memberId, 1, Number.MAX_SAFE_INTEGER, true, 'معرّف المشترك'),
    amount: number(p.amount, -10_000_000, 10_000_000, false, 'مبلغ الدفعة'), date: date(p.date, 'تاريخ الدفعة'), kind: text(p.kind, 30, true, 'نوع الدفعة')
  })), 'المقبوضات');
  const savedAudit = list(s.audit ?? [], LIMITS.audit, 'سجل العمليات').map(normalizeAuditEntry);
  const known = new Set(savedAudit.map(entry => entry.id));
  const imported = s.members.flatMap((raw, index) => attendanceAudit(raw, members[index].id)).filter(entry => !known.has(entry.id));
  const audit = unique(list([...savedAudit, ...imported], LIMITS.audit, 'سجل العمليات'), 'سجل العمليات');
  const adminWhatsApp = normalizePhone(text(s.adminWhatsApp ?? '', 25, false, 'رقم واتساب الإدارة'));
  if (adminWhatsApp && !/^[+\d ()-]{7,25}$/.test(adminWhatsApp)) throw Error('رقم واتساب الإدارة غير صالح.');
  const state = {schemaVersion: 2, members, expenses, payments, audit, managerPhoto: safePhoto(s.managerPhoto), adminWhatsApp};
  if (stateSize(state) > MAX_BYTES) throw Error('البيانات تجاوزت الحد المسموح (12 MB)؛ نزّل نسخة ثم احذف صور المشتركين غير الضرورية');
  return state;
}

export const stateSize = state => new TextEncoder().encode(JSON.stringify(state)).length;

// Splits the audit log into the entries to keep in the active state and the older ones to archive.
export function splitAudit(audit, keep = AUDIT_KEEP, trigger = AUDIT_TRIGGER) {
  if (audit.length <= trigger) return {keep: audit, archive: []};
  const sorted = [...audit].sort((a, b) => a.at.localeCompare(b.at));
  return {keep: sorted.slice(-keep), archive: sorted.slice(0, sorted.length - keep)};
}

// International WhatsApp number (digits only) or '' when it cannot be determined.
export function whatsappDigits(phone, country = '20') {
  let digits = normalizeDigits(phone).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = country + digits.slice(1);
  else if (/^1\d{9}$/.test(digits)) digits = country + digits;
  return /^\d{10,15}$/.test(digits) ? digits : '';
}
