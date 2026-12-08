import test from 'node:test';
import assert from 'node:assert/strict';
import {ACTIONS, emptyState} from '../model.js?v=7';
import {buildMonthly, csvCell, memberHistory, membersCsvRows, reportCsvRows, toCsv} from '../finance.js?v=7';

const state = {
  ...emptyState(),
  members: [{id: 7, name: 'سارة', phone: '01000000000', startDate: '2026-03-01', packageType: 'p5', totalPrice: 2050,
    debtCarried: 0, paid: 1000, remaining: 1050, totalSessions: 5, remainingSessions: 4, validityDays: 30, photo: '', notes: ''}],
  payments: [
    {id: 1, memberId: 7, amount: 1000, date: '2026-03-01', kind: 'subscription'},
    {id: 2, memberId: 99, amount: 0.1, date: '2026-03-15', kind: 'settlement'},
    {id: 3, memberId: 7, amount: 500, date: '2026-04-01', kind: 'renewal'}
  ],
  expenses: [
    {id: 10, title: 'كهرباء', amount: 0.2, date: '2026-03-20'},
    {id: 11, title: 'قديم', amount: 50, date: 'غير معروف'},
    {id: 12, title: 'إيجار', amount: 300, date: '05/03/2026'}
  ],
  audit: [{id: 'b', action: ACTIONS.attend, subject: '7', at: '2026-03-02T10:00:00.000Z'}]
};
const archived = [
  {id: 'a', action: ACTIONS.attend, subject: '7', at: '2026-03-01T10:00:00.000Z'},
  {id: 'b', action: ACTIONS.attend, subject: '7', at: '2026-03-02T10:00:00.000Z'}
];

test('buildMonthly totals in piasters and filters the month', () => {
  const report = buildMonthly(state, '2026-03', archived);
  assert.equal(report.income, 100010);
  assert.equal(report.outgo, 30020);
  assert.equal(report.net, 69990);
  assert.equal(report.rows.length, 4);
  assert.equal(report.rows.find(r => r.id === 2).detail, '#99');
  assert.equal(report.undated.length, 1);
});

test('buildMonthly merges archived activity without duplicates and counts attendance', () => {
  const report = buildMonthly(state, '2026-03', archived);
  assert.deepEqual(report.activity.map(e => e.id), ['b', 'a']);
  assert.equal(report.attendance, 2);
});

test('memberHistory combines payments and audit entries, newest first', () => {
  const {rows, attendance} = memberHistory(state, 7, archived);
  assert.equal(attendance, 2);
  assert.equal(rows[0].label, 'تجديد');
  assert.equal(rows.filter(r => r.kind === 'payment').length, 2);
});

test('csvCell neutralises spreadsheet formulas and quotes values', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('-5'), '"\'-5"');
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell(null), '""');
});

test('CSV exports include a BOM and expected columns', () => {
  const csv = toCsv(membersCsvRows(state, '2026-03-10'));
  assert.ok(csv.startsWith('\uFEFF"المعرّف"'));
  assert.match(csv, /"سارة"/);
  assert.match(csv, /"نشط"/);
  const report = reportCsvRows(buildMonthly(state, '2026-03'), '2026-03');
  assert.deepEqual(report.at(-1).slice(0, 2), ['2026-03-01', 'اشتراك']);
});
