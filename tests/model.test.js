import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_KEEP, AUDIT_TRIGGER, LIMITS, PACKAGES, PACKAGE_IDS, accountingDate, addDays, emptyState, expired, expiresSoon,
  expiryDate, normalize, normalizeDigits, parseNumber, splitAudit, today, uid, whatsappDigits
} from '../model.js?v=7';

const member = (overrides = {}) => ({
  id: 1, name: 'يوسف', phone: '01012345678', startDate: '2026-01-01', packageType: 'p5',
  totalPrice: 2050, paid: 1000, totalSessions: 5, remainingSessions: 5, validityDays: 30, ...overrides
});
const v2 = (overrides = {}) => ({...emptyState(), members: [member()], ...overrides});

test('normalize computes remaining in piasters without float drift', () => {
  const state = normalize(v2({members: [member({totalPrice: 0.3, paid: 0.1, debtCarried: 0.2})]}));
  assert.equal(state.members[0].remaining, 0.4);
});

test('normalize rejects paid above what is due', () => {
  assert.throws(() => normalize(v2({members: [member({paid: 3000})]})), /لا يتجاوز المستحق/);
});

test('normalize accepts Arabic-Indic digits in phone numbers and converts them', () => {
  const state = normalize(v2({members: [member({phone: '٠١٠١٢٣٤٥٦٧٨'})]}));
  assert.equal(state.members[0].phone, '01012345678');
});

test('normalize rejects unknown packages and duplicate ids', () => {
  assert.throws(() => normalize(v2({members: [member({packageType: 'zz'})]})), /باقة غير صالحة/);
  assert.throws(() => normalize(v2({members: [member(), member()]})), /مكررة/);
});

test('legacy schema rebuilds opening payments from paid amounts', () => {
  const state = normalize({members: [member({paid: 500})], expenses: []});
  assert.deepEqual(state.payments, [{id: 1, memberId: 1, amount: 500, date: '2026-01-01', kind: 'opening'}]);
});

test('normalize keeps notes and defaults them to empty', () => {
  assert.equal(normalize(v2()).members[0].notes, '');
  assert.equal(normalize(v2({members: [member({notes: ' مبتدئ '})]})).members[0].notes, 'مبتدئ');
});

test('record limits are generous enough for years of use', () => {
  assert.ok(LIMITS.payments >= 100_000 && LIMITS.expenses >= 100_000);
  const audit = Array.from({length: AUDIT_TRIGGER}, (_, i) => ({id: 'a' + i, action: 'تسجيل حضور', subject: '1', at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()}));
  assert.doesNotThrow(() => normalize(v2({audit})));
});

test('splitAudit keeps the newest entries and archives the rest', () => {
  const audit = Array.from({length: AUDIT_TRIGGER + 1}, (_, i) => ({id: String(i), at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()}));
  const {keep, archive} = splitAudit(audit.slice().reverse());
  assert.equal(keep.length, AUDIT_KEEP);
  assert.equal(archive.length, AUDIT_TRIGGER + 1 - AUDIT_KEEP);
  assert.equal(keep.at(-1).id, String(AUDIT_TRIGGER));
  assert.ok(archive.every(entry => Number(entry.id) < Number(keep[0].id)));
  assert.deepEqual(splitAudit(audit.slice(0, 10)).archive, []);
});

test('accountingDate understands local formats and Arabic digits', () => {
  assert.equal(accountingDate('٠٥/٠٣/٢٠٢٦'), '2026-03-05');
  assert.equal(accountingDate('5-3-2026'), '2026-03-05');
  assert.equal(accountingDate('2026-02-30'), '');
  assert.equal(accountingDate('garbage'), '');
});

test('parseNumber handles Arabic input and rejects blanks unless a fallback is given', () => {
  assert.equal(parseNumber('١٬٥٠٠٫٥', 'المبلغ'), 1500.5);
  assert.equal(parseNumber('1,500', 'المبلغ'), 1500);
  assert.equal(parseNumber('', 'المبلغ', {fallback: 0}), 0);
  assert.throws(() => parseNumber('', 'المبلغ'), /أدخل المبلغ/);
  assert.throws(() => parseNumber('abc', 'المبلغ'), /رقمًا/);
  assert.throws(() => parseNumber('2.5', 'الحصص', {integer: true}), /عددًا صحيحًا/);
  assert.throws(() => parseNumber('11', 'الحصص', {max: 10}), /بين/);
});

test('normalizeDigits strips direction marks', () => {
  assert.equal(normalizeDigits('\u200f٠١٢\u200e'), '012');
});

test('expiry and expiring-soon rules', () => {
  const m = normalize(v2()).members[0];
  assert.equal(expiryDate(m), '2026-01-31');
  assert.equal(expired(m, '2026-01-30'), false);
  assert.equal(expired(m, '2026-01-31'), true);
  assert.equal(expiresSoon(m, '2026-01-10'), false);
  assert.equal(expiresSoon(m, '2026-01-25'), true);
  assert.equal(expiresSoon({...m, remainingSessions: 2}, '2026-01-02'), true);
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
});

test('today() uses the Cairo calendar day', () => {
  assert.equal(today(new Date('2026-06-30T22:30:00Z')), '2026-07-01');
});

test('uid is unique and monotonic even within one millisecond', () => {
  const ids = Array.from({length: 2000}, uid);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id, i) => i === 0 || id > ids[i - 1]));
  assert.ok(ids.every(Number.isSafeInteger));
});

test('whatsappDigits builds international Egyptian numbers', () => {
  assert.equal(whatsappDigits('010 1234 5678'), '201012345678');
  assert.equal(whatsappDigits('+20 101 234 5678'), '201012345678');
  assert.equal(whatsappDigits('00201012345678'), '201012345678');
  assert.equal(whatsappDigits('1012345678'), '201012345678');
  assert.equal(whatsappDigits('123'), '');
});

test('package list is the single source of truth', () => {
  assert.deepEqual(PACKAGE_IDS, [...PACKAGES.map(p => p.id), 'custom']);
  for (const p of PACKAGES) assert.ok(p.price > 0 && p.sessions > 0 && p.days > 0, p.id);
});
