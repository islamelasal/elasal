// Single source of truth for public-site facts. Pages are generated from this file by
// `npm run build` (scripts/build-pages.mjs); prices come from PACKAGES in model.js.
// Only put verified facts here — everything on the public site is rendered from it.
import {PACKAGES} from '../model.js';

export const VERSION = 7;
// Public address of the site (GitHub Pages: https://elasal.github.io/academy/ ← repository ELASAL/academy).
// Change it here only: canonical links, the 404 page, robots.txt, sitemap.xml and `npm run serve` follow it.
export const ORIGIN = 'https://elasal.github.io/academy/';
export const BASE_PATH = new URL(ORIGIN).pathname;   // '/academy/'
export const NAME = 'أكاديمية العسال للملاكمة';
export const NAME_EN = 'El-Assal Boxing Academy';
export const COACH = 'الكابتن محمد العسال';
export const AREA = 'مدينة نصر، القاهرة';

// Coach credentials as printed on the academy's own introduction posters (assets/media/coach-profile.webp).
export const CREDENTIALS = [
  ['medal', 'مدرب منتخب مصر للناشئين سابقًا', 'وتدريب منتخب مصر والفريق العسكري.'],
  ['shield', 'مدرب معتمد من الاتحاد المصري للملاكمة', 'تدريب بأسس علمية وآمنة.'],
  ['star', 'أكثر من 25 سنة خبرة', 'في التدريب منذ 1998، ومدير فني لمؤسسات رياضية داخل وخارج مصر.']
];
export const SINCE = 1998;

export const PHONE = {
  e164: '+201004969332',
  wa: '201004969332',
  display: '0100 496 9332',
  local: '01004969332'
};

export const BRANCHES = [
  {
    id: 'branch-7', name: 'الحي السابع', venue: 'Top Fighters Academy', street: 'شارع ذاكر حسين، بجوار إنبي', focus: 'الجروبات',
    maps: 'https://www.google.com/maps/search/?api=1&query=Top+Fighters+Academy+Zaker+Hussein+Nasr+City',
    message: 'مرحبًا، عندي استفسار عن فرع الحي السابع (Top Fighters Academy) والمواعيد المتاحة، لو سمحت.'
  },
  {
    id: 'branch-8', name: 'الحي الثامن', venue: 'Ion Gym', street: 'شارع إبراهيم الرفاعي، بجوار السراج مول', focus: 'البرايفت',
    maps: 'https://www.google.com/maps/search/?api=1&query=Ion+Gym+El+Serag+Mall+Nasr+City',
    message: 'مرحبًا، عندي استفسار عن فرع الحي الثامن (Ion Gym) والمواعيد المتاحة، لو سمحت.'
  }
];

export const MESSAGES = {
  book: 'مرحبًا، عايز أحجز أول حصة في أكاديمية العسال للملاكمة. ممكن أعرف المواعيد المتاحة؟',
  individual: 'مرحبًا، عندي استفسار عن التدريب الفردي (برايفت) مع الكابتن محمد العسال، لو سمحت.',
  group: 'مرحبًا، عندي استفسار عن التدريب الجماعي ومواعيد الجروبات، لو سمحت.',
  schedule: 'مرحبًا، ممكن أعرف مواعيد التدريب المتاحة في الفروع؟',
  general: 'مرحبًا، عندي استفسار عن أكاديمية العسال للملاكمة، لو سمحت.'
};

export const wa = text => `https://wa.me/${PHONE.wa}?text=${encodeURIComponent(text)}`;
export const tel = `tel:${PHONE.e164}`;

// ---- Derived package facts (never hard-code prices in templates) ----
export const GROUPS = [
  {id: 'group', title: 'التدريب الجماعي', short: 'جروب', note: 'حصص مع المجموعة: لياقة وتكنيك وتمارين على الباد والكيس.'},
  {id: 'private', title: 'التدريب الفردي', short: 'برايفت', note: 'حصص خاصة مع الكابتن، خطة على مقاس مستواك وهدفك.'}
];

export const money = value => new Intl.NumberFormat('en-US').format(value);
export const perSession = pkg => Math.round(pkg.price / pkg.sessions);
export const sessionsLabel = n => (n >= 3 && n <= 10 ? `${n} حصص` : `${n} حصة`);
export function validityLabel(days) {
  const known = {30: 'شهر', 45: '45 يوم', 90: '3 شهور', 180: '6 شهور', 365: 'سنة كاملة'};
  return known[days] || `${days} يوم`;
}

export const packagesIn = group => PACKAGES.filter(p => p.group === group);
export const cheapest = group => packagesIn(group).reduce((a, b) => (b.price < a.price ? b : a));
export const bestValue = group => packagesIn(group).reduce((a, b) => (perSession(b) < perSession(a) ? b : a));
export const PRICE_MIN = Math.min(...PACKAGES.map(p => p.price));
export const PRICE_MAX = Math.max(...PACKAGES.map(p => p.price));
export const MAX_SESSIONS = Math.max(...PACKAGES.map(p => p.sessions));
export {PACKAGES};
