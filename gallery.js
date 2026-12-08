// Media interactions for the gallery and topics pages: full-screen viewer (with zoom for infographics),
// category filters, click-to-load video embeds and opening a topic from its link (#slug).
// Uses event delegation so content re-rendered by content.js (from the dashboard) keeps working.
const ALLOWED_FRAMES = ['https://www.youtube-nocookie.com/', 'https://player.vimeo.com/', 'https://www.facebook.com/',
  'https://www.instagram.com/', 'https://www.tiktok.com/', 'https://drive.google.com/'];
const viewer = document.getElementById('photo-viewer');
const photo = document.getElementById('photo-full');
const stage = document.getElementById('photo-stage');
const description = document.getElementById('photo-description');
const position = document.getElementById('photo-position');
const previous = document.getElementById('photo-prev');
const next = document.getElementById('photo-next');
const zoom = document.getElementById('photo-zoom');
const galleryGrid = document.querySelector('[data-gallery-grid]');   // only the gallery page uses #photo-N links
const format = new Intl.NumberFormat('ar-EG');
let group = null;
let active = -1;
let opener;

const visible = el => !el.closest('[hidden]') && !el.closest('.is-filtered');
const links = () => (group ? [...group.querySelectorAll('[data-lightbox]')].filter(visible) : []);

function setZoom(on) {
  viewer?.classList.toggle('is-zoomed', on);
  zoom?.setAttribute('aria-pressed', String(on));
  if (zoom) zoom.textContent = on ? 'ملاءمة الشاشة' : 'تكبير';
  if (stage) stage.scrollTop = 0;
}

function render(index) {
  const items = links();
  const link = items[index];
  if (!link || !viewer) return;
  active = index;
  setZoom(false);
  photo.src = link.href;
  photo.alt = link.dataset.lightbox || link.querySelector('img')?.alt || '';
  description.textContent = link.dataset.lightbox || '';
  position.textContent = format.format(index + 1) + ' / ' + format.format(items.length);
  previous.disabled = index === 0;
  next.disabled = index === items.length - 1;
  if (!viewer.open) viewer.showModal();
}

function openAt(index) {
  if (!links()[index]) return;
  if (group === galleryGrid) {
    const key = '#photo-' + (index + 1);
    if (viewer.open) history.replaceState(history.state, '', key);
    else history.pushState({gallery: true}, '', key);
  }
  render(index);
}

function closeViewer() {
  if (!viewer?.open) return;
  viewer.close();
  active = -1;
  photo.removeAttribute('src');
  opener?.focus();
}

function dismiss() {
  if (group === galleryGrid && history.state?.gallery) history.back();
  else {
    if (/^#photo-/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
    closeViewer();
  }
}

// Topics: #slug opens that topic's full text and scrolls to it.
function openTopicFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id || id.startsWith('photo-')) return;
  const post = document.getElementById(id);
  if (post?.classList.contains('post')) {
    const details = post.querySelector('details');
    if (details) details.open = true;
    post.scrollIntoView({block: 'start'});
  }
}

function syncLocation() {
  const matched = /^#photo-([1-9][0-9]*)$/.exec(location.hash);
  if (matched && galleryGrid) {
    group = galleryGrid;
    const index = Number(matched[1]) - 1;
    if (links()[index]) return render(index);
  }
  if (group === galleryGrid) closeViewer();
  openTopicFromHash();
}

// ---- Filters ----
function applyFilter(bar) {
  const value = bar.querySelector('[aria-pressed="true"]')?.dataset.filter ?? '';
  const container = bar.parentElement.querySelector('[data-posts], [data-gallery-grid]');
  if (!container) return;
  let shown = 0;
  for (const item of container.children) {
    const match = !value || (value === 'video' ? item.dataset.kind === 'video' : item.dataset.category === value);
    item.classList.toggle('is-filtered', !match);
    if (match) shown++;
  }
  const empty = bar.parentElement.querySelector('[data-empty]');
  if (empty) empty.hidden = shown > 0;
  // The topics index follows the same filter.
  const index = bar.parentElement.querySelector('[data-topic-index]');
  if (index) {
    for (const item of index.children) {
      item.hidden = !(!value || (value === 'video' ? item.dataset.kind === 'video' : item.dataset.category === value));
    }
    const count = bar.parentElement.querySelector('[data-topic-count]');
    if (count) count.textContent = shown;
  }
}

// On phones the index starts folded so the first topic is visible right away.
const indexBox = document.querySelector('[data-topic-index-box]');
if (indexBox && matchMedia('(max-width: 700px)').matches) indexBox.open = false;

for (const bar of document.querySelectorAll('.filter-bar')) {
  bar.hidden = false;
  bar.addEventListener('click', event => {
    const chip = event.target.closest('[data-filter]');
    if (!chip) return;
    for (const other of bar.querySelectorAll('[data-filter]')) other.setAttribute('aria-pressed', String(other === chip));
    applyFilter(bar);
  });
}

// ---- Video facades → iframe on demand ----
function playVideo(box) {
  const src = box.dataset.video || '';
  if (!ALLOWED_FRAMES.some(prefix => src.startsWith(prefix))) return;
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.title = box.querySelector('.video-play')?.getAttribute('aria-label') || 'فيديو';
  frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  box.replaceChildren(frame);
  box.classList.add('is-playing');
}

document.addEventListener('click', event => {
  const play = event.target.closest('.video-play');
  if (play) { playVideo(play.closest('.video-embed')); return; }
  const link = event.target.closest('[data-lightbox]');
  if (!link || !viewer || event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  opener = link;
  group = link.closest('[data-lightbox-group]');
  openAt(links().indexOf(link));
});

if (viewer) {
  document.getElementById('photo-back').addEventListener('click', dismiss);
  previous.addEventListener('click', () => openAt(active - 1));
  next.addEventListener('click', () => openAt(active + 1));
  zoom?.addEventListener('click', () => setZoom(!viewer.classList.contains('is-zoomed')));
  photo.addEventListener('click', () => setZoom(!viewer.classList.contains('is-zoomed')));
  viewer.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  viewer.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') openAt(active - 1);
    if (event.key === 'ArrowLeft') openAt(active + 1);
  });
}

// content.js re-renders lists when the dashboard has newer content: keep the chosen filter and the #link.
document.addEventListener('elasal:content', () => {
  for (const bar of document.querySelectorAll('.filter-bar')) applyFilter(bar);
  openTopicFromHash();
});
addEventListener('popstate', syncLocation);
addEventListener('hashchange', openTopicFromHash);
syncLocation();
