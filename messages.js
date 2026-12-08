// WhatsApp messages sent to members from the dashboard. Ported from the «نظام الإدارة الذكي 2.0» dashboard:
// every message type has a few wordings that rotate so members don't receive the exact same text each time.
// Pure functions (no DOM) so they can be unit-tested.
import {expiryDate} from './model.js?v=7';

export const ACADEMY = 'أكاديمية العسال للملاكمة';
const HEADER = `🥊 *${ACADEMY}* 🥊`;
const LINE = '━━━━━━━━━━━━━━━━';
const CAIRO = 'Africa/Cairo';

// Day name, ISO date and 12-hour time (Latin digits, ص/م) in Cairo time.
export function dateParts(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const day = new Intl.DateTimeFormat('ar-EG', {timeZone: CAIRO, weekday: 'long'}).format(date);
  const iso = new Intl.DateTimeFormat('en-CA', {timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit'}).format(date);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: CAIRO, hour: '2-digit', minute: '2-digit', hour12: true})
    .formatToParts(date).map(p => [p.type, p.value]));
  return {day, date: iso, time: `${parts.hour}:${parts.minute} ${/p/i.test(parts.dayPeriod) ? 'م' : 'ص'}`};
}

const pick = (list, variant) => list[(Number.isInteger(variant) ? variant : Math.floor(Math.random() * list.length)) % list.length];
const sessions = m => {
  const attended = m.totalSessions - m.remainingSessions;
  return `• الحصص التي حضرتها: *${attended}* حصة\n• الحصص المتبقية: *${m.remainingSessions}* حصة\n• إجمالي الباقة: *${m.totalSessions}* حصة`;
};
const money = n => Number(n).toLocaleString('en-US', {maximumFractionDigits: 2}) + ' ج.م';
// Optional footer: member portal link and the academy's WhatsApp number.
function footer({portal = '', contact = ''} = {}) {
  const lines = [];
  if (portal) lines.push(`📱 تابع اشتراكك في أي وقت: ${portal}`);
  if (contact) lines.push(`📞 للتواصل مع الإدارة: ${contact}`);
  return lines.length ? '\n\n' + lines.join('\n') : '';
}

export function attendanceMessage(m, when = new Date(), extra = {}, variant) {
  const {day, date, time} = dateParts(when);
  const details = `📅 اليوم: *${day}* (${date})\n⏰ الساعة: *${time}*\n${sessions(m)}\n• ينتهي الاشتراك: *${expiryDate(m)}*`;
  const body = pick([
    `عزيزي العميل / *${m.name}*،\nتم تسجيل حضور حصة اليوم بنجاح ✅\n\n${details}\n\nنتمنى لك دائمًا دوام التقدم والقوة! 💪`,
    `أهلًا بك يا عزيزنا / *${m.name}*.\nتم اعتماد حضورك اليوم في الحلبة ⚡\n\n${details}\n\nاستمر في الحفاظ على أدائك الرائع! 🚀`,
    `عزيزنا المشترك / *${m.name}*،\nمجهود ممتاز اليوم! تم تسجيل حضور الحصة ✅\n\n${details}\n\nنلتقي في الحصة القادمة لمزيد من التطور! 🔥`,
    `مرحبًا بك يا *${m.name}*،\nسعدنا بحضورك اليوم وتم تسجيل الحصة في سجلك الرياضي 📋\n\n${details}\n\nنحو لياقة أفضل وأقوى كل يوم! ⭐`,
    `عزيزي العميل *${m.name}*،\nتألق مستمر في التدريب! تم توثيق حضور حصتك ✅\n\n${details}\n\nإلى الأمام دائمًا ولا تتوقف! 💪`
  ], variant);
  return `${HEADER}\n\n${body}${footer(extra)}`;
}

export function renewalMessage(m, extra = {}, variant) {
  const end = expiryDate(m);
  const body = pick([
    `عزيزي العميل / *${m.name}*،\nنود تذكيرك بأن اشتراكك ينتهي بتاريخ (${end}).\n\n${sessions(m)}\n\nبادر بتجديد باقتك واستمر بقوتك المعهودة! 💪🔥`,
    `العميل الغالي / *${m.name}*،\nنظرًا لقرب انتهاء صلاحية باقتك في تاريخ (${end}).\n\n${sessions(m)}\n\nيسعدنا تجديد اشتراكك لنستمر سويًا في رحلة التفوق! 🥊✨`,
    `عزيزنا العميل *${m.name}*،\nباقتك التدريبية توشك على الانتهاء، وتاريخ انتهاء الصلاحية هو (${end}).\n\n${sessions(m)}\n\nننتظر تجديدك لنلتقي في الحصة القادمة ونحقق المزيد! 🚀`,
    `مرحبًا بك عزيزي العميل / *${m.name}*،\nنحيطك علمًا بأن اشتراكك سينتهي قريبًا بتاريخ (${end}).\n\n${sessions(m)}\n\nلا تفوّت فرصة الاستمرار معنا، بادر بالتجديد الآن! ⭐`,
    `عزيزي العميل *${m.name}*،\nنتابع معك جدولك الرياضي، ونود تذكيرك باقتراب انتهاء الباقة في (${end}).\n\n${sessions(m)}\n\nنحن بانتظار تجديدك لنواصل التألق! 💪`
  ], variant);
  return `${HEADER}\n\n${body}${footer(extra)}`;
}

export function debtMessage(m, extra = {}) {
  return `${HEADER}\n\nتحياتنا لـ عزيزي العميل *${m.name}*،\nنود تذكيرك بأن لديك مبلغًا متبقيًا مستحقًا بقيمة *${money(m.remaining)}*.\nبرجاء السداد في أقرب وقت، وشكرًا لتعاونك 🙏${footer(extra)}`;
}

export function summaryMessage(m, extra = {}) {
  return `${HEADER}\n\nأهلًا يا عزيزي العميل *${m.name}*،\n\n${sessions(m)}\n• بداية الاشتراك: *${m.startDate}*\n• نهاية الاشتراك: *${expiryDate(m)}*` +
    (m.remaining > 0 ? `\n• المبلغ المتبقي: *${money(m.remaining)}*` : '') + footer(extra);
}

export function qrMessage(m, extra = {}) {
  return `${HEADER}\n\nأهلًا بك عزيزي العميل / *${m.name}* 🥊\n\nإليك تفاصيل عضويتك في الأكاديمية:\n• كود العضوية التعريفي: *ACC-${m.id}*\n• اسم المشترك: *${m.name}*\n\nاحتفظ بكود الـ QR الخاص بك وأظهره عند الدخول للتعرّف عليك بسرعة 🚀⚡${footer(extra)}`;
}

// rows: attendance of the current subscription, newest first ({attended_at}).
export function attendanceLogMessage(m, rows, extra = {}) {
  let text = `${HEADER}\n\n📋 *تقرير سجل الحضور التفصيلي*\nعزيزي العميل / *${m.name}*\n\n${sessions(m)}\n• الاشتراك: من *${m.startDate}* إلى *${expiryDate(m)}*\n${LINE}\n`;
  if (rows.length) {
    text += '🗓️ *مواعيد الحضور المسجلة:*\n\n';
    [...rows].reverse().forEach((row, index) => {
      const {day, date, time} = dateParts(row.attended_at);
      text += `${index + 1}. يوم *${day}* (${date}) — الساعة *${time}*\n`;
    });
  } else {
    text += 'لا توجد مواعيد حضور مسجلة في الاشتراك الحالي.\n';
  }
  return `${text}\nنتمنى لك دائمًا دوام التقدم والقوة! 💪🥊${footer(extra)}`;
}
