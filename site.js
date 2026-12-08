// Progressive enhancement for the public pages. Everything works without this file;
// it only adds motion, the WhatsApp booking form and small conveniences.
const root = document.documentElement;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
root.classList.add('js');

// ---- Light / dark theme (the choice is applied before paint by theme.js) ----
const THEME_KEY = 'elasal-site-theme';
const themeColor = document.querySelector('meta[name="theme-color"]');
function setTheme(theme, save = true) {
  root.dataset.theme = theme;
  themeColor?.setAttribute('content', theme === 'light' ? '#f7f3ec' : '#0b0a0b');
  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    button.setAttribute('aria-pressed', String(theme === 'light'));
    const label = theme === 'light' ? 'تفعيل الوضع الداكن' : 'تفعيل الوضع الفاتح';
    button.title = label;
    button.querySelector('[data-theme-label]').textContent = label;
  }
  if (save) try { localStorage.setItem(THEME_KEY, theme); } catch {}
}
setTheme(root.dataset.theme === 'light' ? 'light' : 'dark', false);
for (const button of document.querySelectorAll('[data-theme-toggle]')) {
  button.hidden = false;
  button.addEventListener('click', () => {
    root.classList.add('theme-switching');
    setTheme(root.dataset.theme === 'light' ? 'dark' : 'light');
    setTimeout(() => root.classList.remove('theme-switching'), 350);
  });
}

// ---- Header: solid background once the page scrolls ----
const header = document.querySelector('[data-header]');
if (header) {
  const update = () => header.classList.toggle('is-scrolled', scrollY > 24);
  update();
  addEventListener('scroll', update, {passive: true});
}

// ---- Mobile menu (native popover): close after choosing an in-page link ----
const menu = document.getElementById('site-menu');
menu?.addEventListener('click', event => {
  if (event.target.closest('a') && menu.matches?.(':popover-open')) menu.hidePopover();
});

// Fallback for browsers without popover support (the <html> gets .no-popover from theme.js): the same
// buttons open/close the menu with a class, plus Escape, outside click and link click close it.
if (menu && document.documentElement.classList.contains('no-popover')) {
  const toggle = document.querySelector('.menu-toggle');
  const setOpen = open => {
    menu.classList.toggle('is-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('menu-open', open);
    if (open) menu.querySelector('a, button')?.focus({preventScroll: true});
  };
  toggle?.setAttribute('aria-controls', 'site-menu');
  toggle?.setAttribute('aria-expanded', 'false');
  for (const button of document.querySelectorAll('[popovertarget="site-menu"]')) {
    button.addEventListener('click', event => {
      event.preventDefault();
      setOpen(button.getAttribute('popovertargetaction') === 'hide' ? false : !menu.classList.contains('is-open'));
      if (!menu.classList.contains('is-open')) toggle?.focus({preventScroll: true});
    });
  }
  menu.addEventListener('click', event => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && menu.classList.contains('is-open')) { setOpen(false); toggle?.focus(); } });
  document.addEventListener('click', event => {
    if (menu.classList.contains('is-open') && !menu.contains(event.target) && !event.target.closest('.menu-toggle')) setOpen(false);
  });
}

// ---- Scroll reveal + count-up ----
const format = new Intl.NumberFormat('en-US');
function countUp(el) {
  const target = Number(el.dataset.count);
  if (!Number.isFinite(target) || reduceMotion.matches) return;
  const start = performance.now();
  const duration = Math.min(1600, 500 + target);
  const step = now => {
    const t = Math.min(1, (now - start) / duration);
    el.textContent = format.format(Math.round(target * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const revealables = document.querySelectorAll('[data-reveal]');
const counters = document.querySelectorAll('[data-count]');
if ('IntersectionObserver' in window && !reduceMotion.matches) {
  root.classList.add('reveal-ready');
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      if (entry.target.dataset.count) countUp(entry.target);
      observer.unobserve(entry.target);
    }
  }, {rootMargin: '0px 0px -8% 0px', threshold: 0.12});
  revealables.forEach(el => observer.observe(el));
  counters.forEach(el => observer.observe(el));
  // Fast scrolling or jumping to an anchor (#pricing) can skip elements without them ever
  // intersecting. After scrolling settles, reveal everything above the bottom of the viewport.
  let settle;
  addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      for (const el of document.querySelectorAll('[data-reveal]:not(.is-visible)')) {
        if (el.getBoundingClientRect().top < innerHeight) {
          el.classList.add('is-visible');
          observer.unobserve(el);
        }
      }
    }, 140);
  }, {passive: true});
}

// ---- WhatsApp booking form (no data is stored or sent anywhere except the user's own WhatsApp) ----
export function bookingMessage(data) {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const lines = ['مرحبًا، عايز أحجز أول حصة في أكاديمية العسال للملاكمة.'];
  const fields = [['الاسم', data.name], ['التدريب', data.program], ['الفرع', data.branch], ['المستوى', data.level], ['الوقت المناسب', data.time], ['ملاحظات', data.note]];
  for (const [label, value] of fields) if (clean(value)) lines.push(`${label}: ${clean(value)}`);
  return lines.join('\n');
}

for (const form of document.querySelectorAll('form[data-booking]')) {
  form.hidden = false;
  form.parentElement.querySelector('[data-booking-fallback]')?.setAttribute('hidden', '');
  const name = form.elements.name;
  const error = document.getElementById(name.getAttribute('aria-describedby') || 'bk-name-error');
  const showError = invalid => {
    if (error) error.hidden = !invalid;
    name.toggleAttribute('aria-invalid', invalid);
    if (invalid) name.setAttribute('aria-describedby', error?.id || '');
  };
  name.addEventListener('input', () => showError(false));
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!name.value.trim()) {
      showError(true);
      name.focus();
      return;
    }
    const data = Object.fromEntries(new FormData(form));
    const link = document.createElement('a');
    link.href = `https://wa.me/${form.dataset.phone}?text=${encodeURIComponent(bookingMessage(data))}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.click();
  });
}

// ---- Copy phone number ----
if (navigator.clipboard && window.isSecureContext) {
  for (const button of document.querySelectorAll('[data-copy]')) {
    button.hidden = false;
    const label = button.querySelector('[data-copy-label]');
    button.addEventListener('click', async () => {
      const show = (state, text, aria) => {
        button.dataset.state = state;
        button.setAttribute('aria-label', aria);
        if (label) label.textContent = text;
      };
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        show('done', 'تم النسخ', 'تم نسخ رقم الهاتف');
      } catch {
        show('error', 'تعذّر النسخ', 'تعذّر نسخ رقم الهاتف');
      }
      clearTimeout(button.resetTimer);
      button.resetTimer = setTimeout(() => { delete button.dataset.state; button.setAttribute('aria-label', 'انسخ رقم الهاتف'); if (label) label.textContent = 'نسخ'; }, 2000);
    });
  }
}

// ---- Content edited from the dashboard (topics, gallery, social links, phone, announcement) ----
// Loaded after the page is interactive so it never delays the first paint.
const loadContent = () => import('./content.js?v=7').catch(() => {});
if ('requestIdleCallback' in window) requestIdleCallback(loadContent, {timeout: 1500});
else setTimeout(loadContent, 300);

// ---- Offline support (same network-first worker as the dashboard) ----
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register(new URL('./sw.js', import.meta.url)).catch(() => {}));
}
