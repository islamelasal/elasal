// Shared by the static build (src/pages.mjs), the public runtime (content.js) and the dashboard (site-admin.js):
// one renderer, so admin-edited content looks exactly like the built pages. Everything that comes from the
// database goes through esc()/safe URLs here — never interpolate raw values into HTML elsewhere.

export const esc = value => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export const LIMITS = {posts: 200, gallery: 400, title: 160, summary: 400, body: 20000, caption: 200, category: 40, url: 600};

// Images may come from the site itself (assets/…) or from the project's public Supabase Storage bucket.
// Anything else is blocked by the page CSP anyway, so it is dropped here instead of showing a broken image.
export function safeImage(value, storagePrefix = '') {
  const url = String(value ?? '').trim();
  if (/^assets\/[\w./-]+\.(?:webp|jpe?g|png|avif|svg)$/i.test(url) && !url.includes('..')) return url;
  if (storagePrefix && url.startsWith(storagePrefix) && /^https:\/\/[^\s"'<>]+$/.test(url)) return url;
  return '';
}
export const safeLink = value => {
  const url = String(value ?? '').trim();
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && url.length <= LIMITS.url ? parsed.href : '';
  } catch { return ''; }
};

// ---- Video links → privacy-friendly embeds -------------------------------------------------------
// The admin only pastes a link (YouTube / Shorts / Facebook video or reel / Instagram post or reel /
// TikTok / Vimeo / Google Drive). Unknown links still work as a plain "watch" button.
export const VIDEO_FRAME_HOSTS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.facebook.com',
  'https://www.instagram.com', 'https://www.tiktok.com', 'https://drive.google.com'];

export function parseVideo(value) {
  const href = safeLink(value);
  if (!href) return null;
  const url = new URL(href);
  const host = url.hostname.replace(/^(www\.|m\.|mobile\.)/, '');
  const path = url.pathname.replace(/\/+$/, '');
  const base = {url: href, provider: 'link', label: 'الفيديو', embed: '', thumb: '', vertical: false};
  let m;
  if (host === 'youtu.be' || host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
    let id = host === 'youtu.be' ? path.slice(1) : url.searchParams.get('v');
    let vertical = false;
    if ((m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(path))) { id = m[1]; vertical = path.startsWith('/shorts'); }
    if (!/^[\w-]{11}$/.test(id || '')) return {...base, provider: 'youtube', label: 'يوتيوب'};
    const start = parseInt(url.searchParams.get('t') || url.searchParams.get('start') || '', 10);
    return {...base, provider: 'youtube', label: 'يوتيوب', vertical, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      embed: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1&autoplay=1${start > 0 ? '&start=' + start : ''}`};
  }
  if (host === 'vimeo.com' && (m = /^\/(?:video\/)?(\d{6,12})/.exec(path))) {
    return {...base, provider: 'vimeo', label: 'Vimeo', embed: `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1`};
  }
  if (host === 'facebook.com' || host === 'fb.watch' || host === 'web.facebook.com') {
    return {...base, provider: 'facebook', label: 'فيسبوك', vertical: /\/reels?\//.test(path),
      embed: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(href)}&show_text=false&autoplay=true`};
  }
  if (host === 'instagram.com' && (m = /^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]+)/.exec(path))) {
    const kind = m[1].startsWith('reel') ? 'reel' : m[1];
    return {...base, provider: 'instagram', label: 'إنستجرام', vertical: true, embed: `https://www.instagram.com/${kind}/${m[2]}/embed`};
  }
  if (host === 'tiktok.com' && (m = /\/video\/(\d{8,25})/.exec(path))) {
    return {...base, provider: 'tiktok', label: 'تيك توك', vertical: true, embed: `https://www.tiktok.com/embed/v2/${m[1]}`};
  }
  if (host.endsWith('tiktok.com')) return {...base, provider: 'tiktok', label: 'تيك توك', vertical: true};
  if (host === 'drive.google.com' && (m = /\/file\/d\/([\w-]{10,})/.exec(path))) {
    return {...base, provider: 'drive', label: 'Google Drive', embed: `https://drive.google.com/file/d/${m[1]}/preview`};
  }
  return base;
}

// ---- Article text → HTML ---------------------------------------------------------------------------
// blank line = paragraph · "## " = sub-heading · "- " or "• " = bullet · "1. " = numbered step
export function renderBody(text, headingLevel = 3) {
  const blocks = [];
  let list = null;
  const close = () => { if (list) blocks.push(`<${list.tag}>${list.items.join('')}</${list.tag}>`); list = null; };
  const add = (tag, item) => {
    if (list?.tag !== tag) { close(); list = {tag, items: []}; }
    list.items.push(`<li>${item}</li>`);
  };
  let paragraph = [];
  const flush = () => { if (paragraph.length) blocks.push(`<p>${paragraph.join('<br>')}</p>`); paragraph = []; };
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    let m;
    if (!line) { flush(); close(); continue; }
    if ((m = /^#{2,3}\s+(.+)/.exec(line))) { flush(); close(); blocks.push(`<h${headingLevel}>${esc(m[1])}</h${headingLevel}>`); continue; }
    if ((m = /^[-•*]\s+(.+)/.exec(line))) { flush(); add('ul', esc(m[1])); continue; }
    if ((m = /^\d{1,2}[.)]\s+(.+)/.exec(line))) { flush(); add('ol', esc(m[1])); continue; }
    close();
    paragraph.push(esc(line));
  }
  flush(); close();
  return blocks.join('\n');
}

export const slugify = (value, fallback = 'post') => {
  const slug = String(value ?? '').trim().toLowerCase().replace(/[^\w\u0600-\u06FF]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || fallback + '-' + Date.now().toString(36);
};

// ---- Cleaning (dashboard save + public render) ---------------------------------------------------
const text = (value, max) => String(value ?? '').trim().slice(0, max);

export function cleanPost(p, storagePrefix = '') {
  const video = parseVideo(p?.video);
  return {
    slug: /^[\w\u0600-\u06FF-]{1,80}$/.test(p?.slug || '') ? p.slug : slugify(p?.title),
    title: text(p?.title, LIMITS.title),
    category: text(p?.category, LIMITS.category),
    summary: text(p?.summary, LIMITS.summary),
    body: text(p?.body, LIMITS.body),
    image: safeImage(p?.image, storagePrefix),
    thumb: safeImage(p?.thumb, storagePrefix) || safeImage(p?.image, storagePrefix),
    width: Math.min(4000, Math.max(0, Number(p?.width) | 0)) || 1200,
    height: Math.min(6000, Math.max(0, Number(p?.height) | 0)) || 1200,
    video: video ? video.url : '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(p?.date || '') ? p.date : '',
    published: p?.published !== false
  };
}
export function cleanGalleryItem(g, storagePrefix = '') {
  return {
    image: safeImage(g?.image, storagePrefix),
    thumb: safeImage(g?.thumb, storagePrefix) || safeImage(g?.image, storagePrefix),
    width: Math.min(4000, Math.max(0, Number(g?.width) | 0)) || 1200,
    height: Math.min(6000, Math.max(0, Number(g?.height) | 0)) || 1200,
    caption: text(g?.caption, LIMITS.caption),
    category: text(g?.category, LIMITS.category),
    transparent: g?.transparent === true,
    focus: ['right', 'left'].includes(g?.focus) ? g.focus : '',     // wide cut-out: crop around the person
    post: /^[\w\u0600-\u06FF-]{1,80}$/.test(g?.post || '') ? g.post : '',
    published: g?.published !== false
  };
}
export const SOCIALS = [
  {key: 'facebook', label: 'فيسبوك'}, {key: 'instagram', label: 'إنستجرام'}, {key: 'tiktok', label: 'تيك توك'}, {key: 'youtube', label: 'يوتيوب'}
];
export function cleanSettings(s) {
  const socials = {};
  for (const {key} of SOCIALS) socials[key] = safeLink(s?.socials?.[key]);
  const phone = String(s?.phone ?? '').replace(/[^\d]/g, '');
  return {
    announcement: text(s?.announcement, 200),
    announcementLink: safeLink(s?.announcementLink),
    phone: /^01[0125]\d{8}$/.test(phone) ? phone : '',
    socials,
    branches: Array.isArray(s?.branches) ? s.branches.slice(0, 6).map(b => ({id: text(b?.id, 40), street: text(b?.street, 120), hours: text(b?.hours, 200)})) : []
  };
}

// ---- HTML pieces ---------------------------------------------------------------------------------
// `b` = base path ('./' or the absolute '/academy/' on the 404 page); remote (https) images are used as-is.
const src = (b, url) => (/^https:/.test(url) ? url : b + url);

export function videoBlock(video, title, b = './') {
  const v = parseVideo(video);
  if (!v) return '';
  const label = `شاهد الفيديو على ${v.label}`;
  if (!v.embed) {
    return `<a class="video-link" href="${esc(v.url)}" target="_blank" rel="noopener">${playIcon}<span>${esc(label)}</span></a>`;
  }
  // Click-to-load facade: no third-party requests (or cookies) until the visitor presses play.
  return `<div class="video-embed${v.vertical ? ' is-vertical' : ''}" data-video="${esc(v.embed)}" data-provider="${v.provider}">
                            ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" width="480" height="360" loading="lazy" decoding="async">` : ''}
                            <button class="video-play" type="button" aria-label="${esc('تشغيل فيديو: ' + title)}">${playIcon}<span>تشغيل الفيديو</span></button>
                            <a class="video-source" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.label)} ↗</a>
                        </div>`;
}
const playIcon = '<svg class="icon" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z"/></svg>';

export function postMedia(post, b = './', eager = false) {
  if (post.video) return videoBlock(post.video, post.title, b);
  if (!post.image) return '';
  return `<a class="post-media" href="${esc(src(b, post.image))}" data-lightbox="${esc(post.title)}">
                            <img src="${esc(src(b, post.thumb || post.image))}" srcset="${esc(src(b, post.thumb || post.image))} 600w, ${esc(src(b, post.image))} ${post.width}w" sizes="(max-width: 860px) 92vw, 440px" width="${post.width}" height="${post.height}" alt="${esc(post.title)}"${eager ? '' : ' loading="lazy"'} decoding="async">
                            <span class="zoom-hint">${zoomIcon}تكبير</span>
                        </a>`;
}
const zoomIcon = '<svg class="icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M11 8.5v5M8.5 11h5"/></svg>';

// Splits a title into stacked lines: an optional small kicker («سلسلة:», «أخطاء شائعة (1):»), the main line and
// a gold second line after «…» or the first question mark — e.g. «90% من الملاكمين عندهم قوة…» / «لكن مش بيعرفوا يستخدموها».
export function titleParts(title) {
  let rest = String(title || '').trim(), kicker = '', accent = '';
  const colon = rest.match(/^([^:：]{2,40})[:：]\s*(.+)$/);
  if (colon) [kicker, rest] = [colon[1].trim(), colon[2].trim()];
  const ellipsis = rest.match(/^(.+?(?:…|\.\.\.))\s*(.+)$/);
  const question = rest.match(/^(.+?؟)\s+(.+)$/);
  if (ellipsis) [rest, accent] = [ellipsis[1], ellipsis[2]];
  else if (question) [rest, accent] = [question[1], question[2]];
  return {kicker, main: rest, accent};
}
export function stackedTitle(title) {
  const {kicker, main, accent} = titleParts(title);
  return (kicker ? `<span class="tl-kicker">${esc(kicker)}</span>` : '') +
    `<span class="tl-main">${esc(main)}</span>` + (accent ? `<span class="tl-accent">${esc(accent)}</span>` : '');
}
const readMinutes = post => Math.max(1, Math.round(`${post.summary} ${post.body}`.split(/\s+/).filter(Boolean).length / 170));
const pad = n => String(n).padStart(2, '0');

export function postArticle(post, b = './', index = 0) {
  const kind = post.video ? (parseVideo(post.video)?.vertical ? 'ريلز' : 'فيديو') : 'صورة وشرح';
  return `<article class="post" id="${esc(post.slug)}" data-category="${esc(post.category)}" data-kind="${post.video ? 'video' : 'image'}">
                    <div class="post-media-wrap">
                        ${postMedia(post, b, index === 0)}
                    </div>
                    <div class="post-body">
                        <header class="post-head">
                            <span class="post-num" aria-hidden="true">${pad(index + 1)}</span>
                            <p class="post-meta"><span class="post-tag">${esc(post.category || 'نصائح')}</span><span>${kind}</span>${post.body ? `<span>قراءة ${readMinutes(post)} د</span>` : ''}</p>
                            <h2 class="post-title"><a href="#${esc(post.slug)}">${stackedTitle(post.title)}</a></h2>
                        </header>
                        ${post.summary ? `<p class="post-summary">${esc(post.summary)}</p>` : ''}
                        ${post.body ? `<details class="post-more">
                            <summary><span class="when-closed">اقرأ الشرح كامل</span><span class="when-open">إخفاء الشرح</span></summary>
                            <div class="post-text">${renderBody(post.body)}</div>
                        </details>` : ''}
                    </div>
                </article>`;
}

// Home page: small cards that glide from right to left (two identical halves → seamless loop; the copy is inert).
// Each card opens the topic and has a WhatsApp button with a ready message about that topic.
export const TICKER_MAX = 10;
export function topicMessage(title) {
  return `مرحبًا كابتن، قريت موضوع «${title}» على موقع أكاديمية العسال وعندي سؤال عنه، لو سمحت.`;
}
function miniTopic(post, b, wa, copy) {
  const video = post.video ? parseVideo(post.video) : null;
  const thumb = post.thumb || post.image || video?.thumb || '';
  const {main, accent} = titleParts(post.title);
  return `<li class="mini-topic"${copy ? ' aria-hidden="true" inert' : ''}>
                        <a class="mini-topic-link" href="${b}topics.html#${esc(post.slug)}">
                            <span class="mini-topic-media">${thumb ? `<img src="${esc(src(b, thumb))}" width="300" height="225" alt="" loading="lazy" decoding="async">` : ''}${video ? '<span class="mini-play" aria-hidden="true"></span>' : ''}</span>
                            <span class="mini-topic-body"><span class="post-tag">${esc(post.category || 'نصائح')}</span><strong>${esc(main)}${accent ? ` <span>${esc(accent)}</span>` : ''}</strong></span>
                        </a>
                        <a class="mini-topic-wa" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(topicMessage(post.title))}" target="_blank" rel="noopener" aria-label="اسأل الكابتن عن «${esc(post.title)}» على واتساب">${socialIcon('whatsapp')}</a>
                    </li>`;
}
export function postTicker(posts, b = './', wa = '') {
  let list = posts.slice(0, TICKER_MAX);
  if (!list.length) return '';
  while (list.length < 6) list = list.concat(posts.slice(0, TICKER_MAX));   // each half must be wider than the screen
  return [...list.map(p => miniTopic(p, b, wa, false)), ...list.map(p => miniTopic(p, b, wa, true))].join('\n                    ');
}

// Topics page: numbered index of every title, stacked (links to the article anchors).
export function topicIndex(posts) {
  return posts.map((post, i) => {
    const {kicker, main, accent} = titleParts(post.title);
    return `<li data-category="${esc(post.category)}" data-kind="${post.video ? 'video' : 'image'}"><a href="#${esc(post.slug)}"><span class="ti-num">${pad(i + 1)}</span><span class="ti-text">${kicker ? `<small>${esc(kicker)}</small>` : ''}<b>${esc(main)}</b>${accent ? `<span>${esc(accent)}</span>` : ''}</span></a></li>`;
  }).join('\n                    ');
}

export function galleryFigure(item, b = './') {
  return `<figure class="photo-card${item.transparent ? ' is-cutout' : ''}${item.focus ? ' focus-' + item.focus : ''}" data-category="${esc(item.category)}">
                        <a class="gallery-photo" href="${esc(src(b, item.image))}" data-lightbox="${esc(item.caption)}">
                            <img src="${esc(src(b, item.thumb || item.image))}" width="${item.width}" height="${item.height}" alt="${esc(item.caption)}" loading="lazy" decoding="async">
                        </a>
                        <figcaption>${esc(item.caption)}${item.post ? ` <a href="${b}topics.html#${esc(item.post)}">اقرأ الشرح</a>` : ''}</figcaption>
                    </figure>`;
}

export const categoriesOf = items => [...new Set(items.map(i => i.category).filter(Boolean))];

export function filterBar(categories, label, extra = []) {
  if (categories.length + extra.length < 2) return '';
  const button = (value, text, pressed = false) => `<button class="chip" type="button" data-filter="${esc(value)}" aria-pressed="${pressed}">${esc(text)}</button>`;
  return `<div class="filter-bar" role="toolbar" aria-label="${esc(label)}" hidden>
                    ${[button('', 'الكل', true), ...extra.map(([v, t]) => button(v, t)), ...categories.map(c => button(c, c))].join('\n                    ')}
                </div>`;
}

const SOCIAL_ICONS = {
  facebook: '<path d="M14 8.5h2.5V5H14a4 4 0 0 0-4 4v2H8v3.5h2V21h3.5v-6.5H16l.5-3.5h-3V9.2c0-.4.3-.7.5-.7z"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3.8" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.2" cy="6.8" r="1.2"/>',
  tiktok: '<path d="M15.5 3c.3 2.3 1.7 3.9 4 4.1v3.3a7.3 7.3 0 0 1-4-1.3v6.1A5.8 5.8 0 1 1 9.7 9.4v3.4a2.5 2.5 0 1 0 2.4 2.4V3z"/>',
  whatsapp: '<path d="M12 2.2a9.8 9.8 0 0 0-8.4 14.8L2.3 21.8l4.9-1.3A9.8 9.8 0 1 0 12 2.2zm0 17.9a8.1 8.1 0 0 1-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A8.1 8.1 0 1 1 12 20.1zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.2-.2-.5-.3z"/>',
  youtube: '<path d="M21.6 7.2a2.6 2.6 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4a2.6 2.6 0 0 0-1.8 1.8C2 8.8 2 12 2 12s0 3.2.4 4.8a2.6 2.6 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8zM10 15V9l5.2 3z"/>'
};
export function socialLinks(socials = {}) {
  return SOCIALS.filter(({key}) => safeLink(socials[key])).map(({key, label}) =>
    `<a class="social-link social-${key}" href="${esc(safeLink(socials[key]))}" target="_blank" rel="noopener" aria-label="${label}">${socialIcon(key)}</a>`).join('');
}
export const socialIcon = key => !Object.hasOwn(SOCIAL_ICONS, key) ? '' :
  `<svg class="icon" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false">${SOCIAL_ICONS[key]}</svg>`;
