// Live website content from the dashboard («إدارة الموقع»): topics, gallery and site settings
// (social links, phone number, branch addresses/hours, announcement). The static pages already contain the
// default content, so this only updates what the admin changed. It reads public.site_content through the
// Supabase REST API with the publishable key (read-only, protected by RLS) — no supabase-js download needed.
// The last copy is cached so repeat visits show the edited content instantly, even offline.
import {SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL} from './supabase-config.js?v=7';
import {cleanGalleryItem, cleanPost, cleanSettings, galleryFigure, postArticle, postTicker, socialLinks, topicIndex} from './content-format.js?v=7';

const PREFIX = `${SUPABASE_URL}/storage/v1/object/public/site-media/`;
const CACHE_KEY = 'elasal-site-content-v1';
const DISMISS_KEY = 'elasal-announcement-dismissed';
const base = (document.querySelector('link[rel="manifest"]')?.getAttribute('href') || './manifest.webmanifest').replace(/manifest\.webmanifest$/, '');
const targets = {
  posts: document.querySelector('[data-posts]'),
  latest: document.querySelector('[data-latest-posts]'),
  gallery: document.querySelector('[data-gallery-grid]'),
  index: document.querySelector('[data-topic-index]')
};
// Number used for new WhatsApp links before the settings (if any) replace it.
const pageWa = () => document.querySelector('a[href^="https://wa.me/"]')?.href.match(/wa\.me\/(\d+)/)?.[1] || '201004969332';
const keys = ['settings', ...(targets.posts || targets.latest ? ['posts'] : []), ...(targets.gallery ? ['gallery'] : [])];
const store = {
  get() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch { return null; } },
  set(value) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(value)); } catch {} }
};

let applied = '';
function apply(content) {
  const signature = JSON.stringify(keys.map(key => content[key] ?? null));
  if (signature === applied) return;
  applied = signature;
  // Lists first, settings last: the phone number from the settings must also reach the new WhatsApp links.
  if (Array.isArray(content.posts)) renderPosts(content.posts.map(p => cleanPost(p, PREFIX)).filter(p => p.published && p.title && (p.image || p.video)));
  if (Array.isArray(content.gallery) && targets.gallery) {
    const items = content.gallery.map(g => cleanGalleryItem(g, PREFIX)).filter(g => g.published && g.image);
    replace(targets.gallery, items.map(item => galleryFigure(item, base)).join(''));
  }
  if (content.settings) applySettings(cleanSettings(content.settings));
  document.dispatchEvent(new CustomEvent('elasal:content'));
}

// Re-render only when the HTML would really change (keeps open details, scroll position and focus otherwise).
function replace(element, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const normalize = node => node.innerHTML.replace(/ (?:is-visible|is-filtered|is-playing)\b/g, '').replace(/ open=""/g, '')
    .replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
  const holder = document.createElement('div');
  holder.append(template.content.cloneNode(true));
  if (normalize(holder) === normalize(element)) return;
  element.replaceChildren(template.content);
  element.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('is-visible'));
}

function renderPosts(posts) {
  if (targets.posts) replace(targets.posts, posts.map((post, i) => postArticle(post, base, i)).join(''));
  if (targets.latest) replace(targets.latest, postTicker(posts, base, pageWa()));
  if (targets.index) {
    replace(targets.index, topicIndex(posts));
    const count = document.querySelector('[data-topic-count]');
    if (count) count.textContent = posts.length;
  }
}

function applySettings(s) {
  const links = socialLinks(s.socials);
  for (const el of document.querySelectorAll('[data-socials]')) el.innerHTML = links;
  document.querySelector('.footer-follow')?.toggleAttribute('hidden', !links);

  if (s.phone) {
    const intl = '2' + s.phone;
    const display = `${s.phone.slice(0, 4)} ${s.phone.slice(4, 7)} ${s.phone.slice(7)}`;
    for (const a of document.querySelectorAll('a[href^="tel:"]')) a.href = 'tel:+' + intl;
    for (const a of document.querySelectorAll('a[href^="https://wa.me/"]')) a.href = a.href.replace(/^https:\/\/wa\.me\/\d+/, 'https://wa.me/' + intl);
    for (const el of document.querySelectorAll('[data-phone-display]')) el.textContent = display;
    for (const form of document.querySelectorAll('form[data-booking]')) form.dataset.phone = intl;
    for (const button of document.querySelectorAll('[data-copy]')) button.dataset.copy = s.phone;
    for (const el of document.querySelectorAll('[aria-label^="اتصال على"]')) el.setAttribute('aria-label', 'اتصال على ' + display);
  }

  for (const branch of s.branches) {
    if (!branch.id) continue;
    const street = document.querySelector(`[data-branch-street="${CSS.escape(branch.id)}"]`);
    if (street && branch.street) street.textContent = branch.street;
    const hours = document.querySelector(`[data-branch-hours="${CSS.escape(branch.id)}"]`);
    if (hours) {
      hours.hidden = !branch.hours;
      hours.querySelector('span').textContent = branch.hours;
    }
  }

  const bar = document.querySelector('[data-announcement]');
  if (bar) {
    let dismissed = '';
    try { dismissed = localStorage.getItem(DISMISS_KEY) || ''; } catch {}
    const text = bar.querySelector('[data-announcement-text]');
    text.replaceChildren();
    if (s.announcement && s.announcementLink) {
      const a = document.createElement('a');
      a.href = s.announcementLink;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = s.announcement;
      text.append(a);
    } else text.textContent = s.announcement;
    bar.hidden = !s.announcement || dismissed === s.announcement;
    bar.querySelector('[data-announcement-close]').onclick = () => {
      bar.hidden = true;
      try { localStorage.setItem(DISMISS_KEY, s.announcement); } catch {}
    };
  }
}

async function load() {
  const cached = store.get();
  if (cached?.content) apply(cached.content);
  if (!navigator.onLine) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `${SUPABASE_URL}/rest/v1/site_content?select=key,value&key=in.(${keys.join(',')})`;
    const response = await fetch(url, {headers: {apikey: SUPABASE_PUBLISHABLE_KEY, Accept: 'application/json'}, signal: controller.signal});
    if (!response.ok) return;           // table not created yet (schema not run) → keep the built-in content
    const rows = await response.json();
    const content = {...(cached?.content ?? {})};
    for (const key of keys) delete content[key];
    for (const row of rows) content[row.key] = row.value;
    store.set({at: Date.now(), content});
    apply(content);
  } catch { /* offline / blocked: the static page is complete on its own */ }
  finally { clearTimeout(timer); }
}

load();
