// Shared HTML partials for the public pages. Output must stay CSP-clean:
// no inline styles, no inline scripts (JSON-LD data blocks are allowed), no on* attributes.
import {
  VERSION, ORIGIN, NAME, NAME_EN, COACH, AREA, PHONE, BRANCHES, MESSAGES, GROUPS, wa, tel,
  money, perSession, sessionsLabel, validityLabel, packagesIn, bestValue, PRICE_MIN, PRICE_MAX, PACKAGES
} from './site-data.mjs';
import {SUPABASE_URL} from '../supabase-config.js';
import {VIDEO_FRAME_HOSTS, socialLinks, socialIcon} from '../content-format.js';
import {SETTINGS} from './content.mjs';

export const esc = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const PATHS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  arrow: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3z"/><path d="m9 12 2 2 4-4"/>',
  bag: '<path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5V8m0 8v1.5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 10h8M8 13h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  steps: '<path d="M4 19h4v-4h4v-4h4V7h4"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.5 4.5 0 0 1 12 7.5 4.5 4.5 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  external: '<path d="M14 5h5v5m0-5-8 8M11 6H6v12h12v-5"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4m6-4v4"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/><path d="M9 8h7M9 11.5h5"/>',
  home: '<path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 9.8V19.5h11V9.8"/><path d="M10 19.5v-5h4v5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="m4 17.5 5-4.5 3.5 3 3-2.5 4.5 4"/>',
  medal: '<circle cx="12" cy="15" r="5.5"/><path d="M8.5 3 12 9.5 15.5 3M12 12.5l.9 1.8 2 .3-1.4 1.4.3 2-1.8-.9-1.8.9.3-2-1.4-1.4 2-.3z"/>'
};

export const icon = name =>
  `<svg class="icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;

const waIcon = b => `<img class="btn-icon" src="${b}assets/whatsapp.svg" width="22" height="22" alt="">`;
const v = `?v=${VERSION}`;

export const NAV = [
  {id: 'index', href: '', label: 'الرئيسية', icon: 'home'},
  {id: 'training', href: 'training.html', label: 'التدريب والأسعار', icon: 'target'},
  {id: 'topics', href: 'topics.html', label: 'مواضيع ونصائح', icon: 'book'},
  {id: 'gallery', href: 'gallery.html', label: 'معرض الصور', icon: 'image'},
  {id: 'contact', href: 'contact.html', label: 'الفروع والتواصل', icon: 'pin'}
];

// Public pages read the website content (topics, gallery, settings) from Supabase and can show video embeds
// (click-to-load) and images from the public storage bucket; everything else stays 'self'.
export const CSP = `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' ${SUPABASE_URL} https://i.ytimg.com; font-src 'self'; ` +
  `connect-src 'self' ${SUPABASE_URL}; frame-src ${VIDEO_FRAME_HOSTS.join(' ')}; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`;

// ---------- <head> ----------
export function head({b, path, title, description, image = 'assets/og-image.jpg', preload = [], jsonLd, noindex = false}) {
  const url = ORIGIN + path;
  const lines = [
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="referrer" content="strict-origin-when-cross-origin">',
    '<meta name="theme-color" content="#0b0a0b">',
    '<meta name="color-scheme" content="dark light">',
    `<script src="${b}theme.js${v}"></script>`,
    noindex ? '<meta name="robots" content="noindex">' : '',
    `<meta name="description" content="${esc(description)}">`,
    `<title>${esc(title)}</title>`,
    `<link rel="icon" href="${b}assets/favicon.svg" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="${b}assets/apple-touch-icon.png">`,
    noindex ? '' : `<link rel="canonical" href="${url}">`,
    `<link rel="manifest" href="${b}manifest.webmanifest">`,
    `<link rel="preload" href="${b}assets/fonts/alexandria-arabic-800.woff2" as="font" type="font/woff2" crossorigin>`,
    ...preload.map(p => `<link rel="preload" as="image" href="${b}${p.href}"${p.srcset ? ` imagesrcset="${p.srcset.replaceAll('./', b)}" imagesizes="100vw"` : ''} fetchpriority="high">`),
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="ar_EG">',
    `<meta property="og:site_name" content="${NAME}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    noindex ? '' : `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${ORIGIN}${image}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${COACH} — ${NAME}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<link rel="stylesheet" href="${b}assets/base.css${v}">`,
    `<link rel="stylesheet" href="${b}assets/site.css${v}">`,
    `<script type="module" src="${b}site.js${v}"></script>`,
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ''
  ];
  return lines.filter(Boolean).map(line => '    ' + line).join('\n');
}

// ---------- header / footer ----------
export function header(page, b) {
  const links = NAV.map(item =>
    `<a class="nav-link" href="${b}${item.href || ''}"${item.id === page ? ' aria-current="page"' : ''}><span class="nav-ico">${icon(item.icon)}</span><span class="nav-label">${item.label}</span></a>`).join('\n                    ');
  return `<a class="skip-link" href="#main">تخطَّ إلى المحتوى</a>
    <header class="site-header" data-header>
        <div class="topbar">
            <div class="container topbar-inner">
                <div class="topbar-tools">
                    <a class="social-link social-whatsapp" href="${wa(MESSAGES.general)}" target="_blank" rel="noopener" aria-label="واتساب الأكاديمية">${socialIcon('whatsapp')}</a>
                    <span class="social-links topbar-socials" data-socials>${socialLinks(SETTINGS.socials)}</span>
                    <a class="social-link social-phone" href="${tel}" aria-label="اتصال: ${PHONE.display}">${icon('phone')}<bdi class="visually-hidden" dir="ltr" data-phone-display>${PHONE.display}</bdi></a>
                </div>
                <div class="topbar-end">
                    <nav class="topbar-logins" aria-label="الدخول">
                        <a href="${b}account.html">${icon('user')}<span>دخول <span class="hide-xs">المشتركين</span><span class="show-xs">المشترك</span></span></a>
                        <a href="${b}admin.html">${icon('lock')}<span>دخول الإدارة</span></a>
                    </nav>
                    <button class="theme-toggle" type="button" data-theme-toggle aria-pressed="false" hidden>
                        <span class="theme-icon theme-icon-sun">${icon('sun')}</span><span class="theme-icon theme-icon-moon">${icon('moon')}</span><span class="visually-hidden" data-theme-label>الوضع الفاتح</span>
                    </button>
                </div>
            </div>
        </div>
        <div class="container site-header-inner">
            <a class="brand" href="${b}" aria-label="${NAME}، الصفحة الرئيسية">
                <img src="${b}assets/elasal-logo-600.webp" width="600" height="150" alt="">
            </a>
            <button class="menu-toggle" type="button" popovertarget="site-menu" aria-label="القائمة"><span aria-hidden="true"></span></button>
            <nav id="site-menu" class="site-nav" popover aria-label="القائمة الرئيسية">
                <button class="menu-close" type="button" popovertarget="site-menu" popovertargetaction="hide" aria-label="إغلاق القائمة"><span aria-hidden="true"></span></button>
                <div class="nav-links">
                    ${links}
                </div>
                <a class="btn btn-gold nav-cta" href="${wa(MESSAGES.book)}">${waIcon(b)}احجز حصتك</a>
                <div class="nav-extra">
                    <div class="nav-logins"><a href="${b}account.html">${icon('user')}دخول المشتركين</a><a href="${b}admin.html">${icon('lock')}دخول الإدارة</a></div>
                    <div class="nav-socials"><a class="social-link social-whatsapp" href="${wa(MESSAGES.general)}" target="_blank" rel="noopener" aria-label="واتساب الأكاديمية">${socialIcon('whatsapp')}</a><span class="social-links" data-socials>${socialLinks(SETTINGS.socials)}</span><a class="social-link social-phone" href="${tel}" aria-label="اتصال: ${PHONE.display}">${icon('phone')}</a></div>
                </div>
            </nav>
        </div>
    </header>`;
}

export function footer(b, message = MESSAGES.general) {
  const nav = NAV.map(item => `<li><a href="${b}${item.href}">${item.label}</a></li>`).join('');
  const branches = BRANCHES.map(br =>
    `<li><a href="${br.maps}" rel="noopener" target="_blank">${icon('pin')}<span>${br.name} — <bdi lang="en">${br.venue}</bdi></span></a></li>`).join('');
  return `<footer class="site-footer">
        <div class="container footer-grid">
            <div class="footer-brand">
                <img src="${b}assets/elasal-logo-600.webp" width="600" height="150" alt="${NAME}" loading="lazy" decoding="async">
                <p>تدريب ملاكمة فردي وجماعي مع ${COACH} في ${AREA}.</p>
            </div>
            <nav aria-label="روابط الموقع"><h2>الموقع</h2><ul>${nav}</ul></nav>
            <div><h2>الفروع</h2><ul class="footer-list">${branches}</ul></div>
            <div>
                <h2>تواصل</h2>
                <ul class="footer-list">
                    <li><a href="${wa(message)}">${waIcon(b)}<span>واتساب</span></a></li>
                    <li><a href="${tel}" data-phone-link>${icon('phone')}<bdi dir="ltr" data-phone-display>${PHONE.display}</bdi></a></li>
                </ul>
                <p class="footer-follow">تابعنا</p>
                <div class="social-links footer-socials" data-socials>${socialLinks(SETTINGS.socials)}</div>
            </div>
        </div>
        <div class="container footer-bottom">
            <span>© ${NAME}. كل الحقوق محفوظة.</span>
            <span class="footer-links"><a class="footer-admin" href="${b}account.html">دخول المشتركين</a> · <a class="footer-admin" href="${b}admin.html">دخول الإدارة</a></span>
        </div>
    </footer>
    <nav class="quick-contact" aria-label="الحجز والاستفسار">
        <a class="btn btn-gold" href="${wa(message)}">${waIcon(b)}<span>احجز على واتساب</span></a>
        <a class="btn btn-ghost" href="${tel}" data-phone-link aria-label="اتصال على ${PHONE.display}">${icon('phone')}<span>اتصال</span></a>
    </nav>
    <aside class="announcement" data-announcement hidden aria-label="إعلان">
        <p data-announcement-text></p>
        <button class="announcement-close" type="button" data-announcement-close aria-label="إخفاء الإعلان">×</button>
    </aside>`;
}

export function page({b, page, headOptions, body, footerMessage, scripts = []}) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${head({b, ...headOptions})}
</head>
<body class="page-${page}">
    ${header(page, b)}
    <main id="main">
${body.trim()}
    </main>
    ${footer(b, footerMessage)}
${scripts.map(src => `    <script type="module" src="${b}${src}${v}"></script>`).join('\n')}
</body>
</html>
`.replace(/\n\n+(?=<\/body>)/, '\n');
}

// ---------- reusable sections ----------
export const sectionHead = ({id, eyebrow, title, lead}) => `
                <header class="section-head" data-reveal>
                    ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
                    <h2 id="${id}">${title}</h2>
                    ${lead ? `<p class="section-lead">${lead}</p>` : ''}
                </header>`;

export function priceCard(pkg, featured) {
  const message = `مرحبًا، عايز أحجز باقة ${pkg.label} (${money(pkg.price)} ج.م). ممكن أعرف المواعيد المتاحة؟`;
  return `<li class="price-card${featured ? ' is-featured' : ''}" data-package="${pkg.id}" data-reveal>
                            ${featured ? '<span class="price-badge">أوفر سعر للحصة</span>' : ''}
                            <p class="price-sessions"><strong>${pkg.sessions}</strong> ${sessionsLabel(pkg.sessions).replace(/^\d+ /, '')}</p>
                            <p class="price-amount"><strong data-price="${pkg.price}">${money(pkg.price)}</strong> <span>ج.م</span></p>
                            <ul class="price-meta">
                                <li>${icon('calendar')}صلاحية ${validityLabel(pkg.days)}</li>
                                <li>${icon('coin')}${money(perSession(pkg))} ج.م للحصة تقريبًا</li>
                            </ul>
                            <a class="btn ${featured ? 'btn-gold' : 'btn-ghost'}" href="${wa(message)}">احجز الباقة</a>
                        </li>`;
}

export function pricing() {
  const groups = GROUPS.map(group => {
    const best = bestValue(group.id);
    return `<section class="price-group" aria-labelledby="price-${group.id}">
                    <header class="price-group-head">
                        <h3 id="price-${group.id}">${group.title} <span>(${group.short})</span></h3>
                        <p>${group.note}</p>
                    </header>
                    <ul class="price-list" role="list">
                        ${packagesIn(group.id).map(pkg => priceCard(pkg, pkg.id === best.id)).join('\n                        ')}
                    </ul>
                </section>`;
  }).join('\n                ');
  return `<!-- prices: generated from PACKAGES in model.js by \`npm run build\` — do not edit by hand -->
                ${groups}
                <p class="price-note">${icon('chat')}الأسعار بالجنيه المصري. سعر الحصة محسوب للمقارنة فقط. للاستفسار عن المواعيد أو أي باقة مخصصة <a href="${wa(MESSAGES.schedule)}">ابعتلنا على واتساب</a>.</p>`;
}

export function branches(b, headingLevel = 3) {
  const h = `h${headingLevel}`;
  return BRANCHES.map((br, i) => `<article class="branch-card" id="${br.id}" data-reveal>
                        <div class="branch-map" aria-hidden="true"><span class="branch-pin">${icon('pin')}</span><span class="branch-num">0${i + 1}</span></div>
                        <div class="branch-body">
                            <p class="eyebrow">فرع مدينة نصر · ${br.focus}</p>
                            <${h}>${br.name}</${h}>
                            <p class="branch-venue"><bdi lang="en">${br.venue}</bdi></p>
                            <p class="branch-address">${icon('pin')}<span><span data-branch-street="${br.id}">${br.street}</span>، مدينة نصر، القاهرة</span></p>
                            <p class="branch-hours" data-branch-hours="${br.id}" hidden>${icon('clock')}<span></span></p>
                            <div class="branch-actions">
                                <a class="btn btn-gold" href="${wa(br.message)}">${waIcon(b)}استفسر عن الفرع</a>
                                <a class="btn btn-ghost" href="${br.maps}" rel="noopener" target="_blank">افتح الخريطة ${icon('external')}</a>
                            </div>
                        </div>
                    </article>`).join('\n                    ');
}

export const scheduleNote = () => `<aside class="schedule-note" data-reveal>
                    <span class="schedule-icon">${icon('clock')}</span>
                    <div>
                        <h3>المواعيد</h3>
                        <p>مواعيد الجروبات والحصص الفردية بتختلف حسب الفرع والمستوى. ابعتلنا وهنرد عليك بالمواعيد المتاحة.</p>
                    </div>
                    <a class="btn btn-ghost" href="${wa(MESSAGES.schedule)}">اعرف المواعيد</a>
                </aside>`;

export function bookingForm(b) {
  const option = (value, label = value) => `<option value="${value}">${label}</option>`;
  return `<form class="booking-form" data-booking data-phone="${PHONE.wa}" hidden novalidate>
                        <div class="field">
                            <label for="bk-name">الاسم</label>
                            <input id="bk-name" name="name" type="text" autocomplete="name" maxlength="60" required>
                            <p class="field-error" id="bk-name-error" hidden>اكتب اسمك عشان نعرف نرد عليك.</p>
                        </div>
                        <div class="field-row">
                            <div class="field">
                                <label for="bk-program">التدريب</label>
                                <select id="bk-program" name="program">
                                    ${option('التدريب الجماعي')}${option('التدريب الفردي (برايفت)')}${option('لسه مش متأكد')}
                                </select>
                            </div>
                            <div class="field">
                                <label for="bk-branch">الفرع</label>
                                <select id="bk-branch" name="branch">
                                    ${BRANCHES.map(br => option(`${br.name} (${br.venue})`)).join('')}${option('الأقرب ليّا')}
                                </select>
                            </div>
                        </div>
                        <div class="field-row">
                            <div class="field">
                                <label for="bk-level">المستوى</label>
                                <select id="bk-level" name="level">
                                    ${option('مبتدئ تمامًا')}${option('اتمرنت قبل كده')}${option('متمرن حاليًا')}
                                </select>
                            </div>
                            <div class="field">
                                <label for="bk-time">الوقت المناسب</label>
                                <select id="bk-time" name="time">
                                    ${option('أي وقت')}${option('صباحًا')}${option('بعد الظهر')}${option('مساءً')}
                                </select>
                            </div>
                        </div>
                        <div class="field">
                            <label for="bk-note">ملاحظات <span>(اختياري)</span></label>
                            <textarea id="bk-note" name="note" rows="2" maxlength="300" placeholder="السن، الهدف، أي إصابة سابقة…"></textarea>
                        </div>
                        <button class="btn btn-gold btn-lg" type="submit">${waIcon(b)}ابعت الطلب على واتساب</button>
                        <p class="form-privacy">${icon('shield')}بياناتك مش بتتحفظ على الموقع — بتتبعت في رسالة واتساب أنت اللي بتبعتها.</p>
                    </form>
                    <a class="btn btn-gold btn-lg booking-fallback" href="${wa(MESSAGES.book)}" data-booking-fallback>${waIcon(b)}احجز على واتساب</a>`;
}

export const faq = items => `<div class="faq-list">
                    ${items.map(([q, a]) => `<details class="faq-item" data-reveal>
                        <summary>${q}</summary>
                        <div class="faq-answer"><p>${a}</p></div>
                    </details>`).join('\n                    ')}
                </div>`;

export const ticker = words => {
  const items = words.map(w => `<span>${w}</span>`).join('');
  return `<div class="ticker" aria-hidden="true"><div class="ticker-track"><div>${items}</div><div>${items}</div></div></div>`;
};

export const ctaBand = ({b, title, text, message = MESSAGES.book, image = 'atmos-bag'}) => `<section class="cta-band" aria-labelledby="cta-title">
            <picture class="cta-media" aria-hidden="true">
                <source media="(max-width: 700px)" srcset="${b}assets/${image}-640.webp">
                <img src="${b}assets/${image}.webp" width="1264" height="848" alt="" loading="lazy" decoding="async">
            </picture>
            <div class="container cta-inner" data-reveal>
                <h2 id="cta-title">${title}</h2>
                <p>${text}</p>
                <div class="hero-actions">
                    <a class="btn btn-gold btn-lg" href="${wa(message)}">${waIcon(b)}احجز على واتساب</a>
                    <a class="btn btn-ghost btn-lg" href="${tel}">${icon('phone')}<bdi dir="ltr">${PHONE.display}</bdi></a>
                </div>
            </div>
        </section>`;

export const waButton = (b, message, label, cls = 'btn btn-gold btn-lg') => `<a class="${cls}" href="${wa(message)}">${waIcon(b)}${label}</a>`;

// ---------- structured data ----------
const org = {
  '@type': 'SportsOrganization',
  '@id': ORIGIN + '#organization',
  name: NAME,
  alternateName: NAME_EN,
  url: ORIGIN,
  logo: ORIGIN + 'assets/icon-512.png',
  image: ORIGIN + 'assets/og-image.jpg',
  telephone: PHONE.e164,
  sport: 'Boxing',
  areaServed: AREA,
  founder: {'@type': 'Person', name: 'محمد العسال', jobTitle: 'مدرب ملاكمة'}
};

export const gymGraph = () => ({
  '@context': 'https://schema.org',
  '@graph': [org, ...BRANCHES.map(br => ({
    '@type': 'ExerciseGym',
    '@id': ORIGIN + 'contact.html#' + br.id,
    name: `${NAME} — ${br.name}`,
    parentOrganization: {'@id': org['@id']},
    url: ORIGIN + 'contact.html#' + br.id,
    image: ORIGIN + 'assets/og-image.jpg',
    telephone: PHONE.e164,
    priceRange: `EGP ${PRICE_MIN}–${PRICE_MAX}`,
    hasMap: br.maps,
    address: {
      '@type': 'PostalAddress',
      streetAddress: `${br.venue}، ${br.street}، ${br.name}`,
      addressLocality: 'مدينة نصر',
      addressRegion: 'القاهرة',
      addressCountry: 'EG'
    }
  }))]
});

export const offerGraph = () => ({
  '@context': 'https://schema.org',
  ...org,
  hasOfferCatalog: {
    '@type': 'OfferCatalog',
    name: 'باقات التدريب',
    itemListElement: PACKAGES.map(pkg => ({
      '@type': 'Offer',
      name: pkg.label,
      price: pkg.price,
      priceCurrency: 'EGP',
      eligibleDuration: {'@type': 'QuantitativeValue', value: pkg.days, unitCode: 'DAY'}
    }))
  }
});
