// «إدارة الموقع»: edit the public website from the dashboard without touching code.
//  • المواضيع: blog-style topics — image (upload or pick a site image) or a video link (YouTube / Facebook /
//    Instagram reels / TikTok / Vimeo) with a written explanation; publish/hide, reorder, delete.
//  • معرض الصور: upload several photos at once, captions, categories, order, hide/delete.
//  • إعدادات الموقع: announcement, phone/WhatsApp, social links, branch addresses and hours.
//  • نسخ المحتوى: download / restore a JSON copy, or go back to the built-in content.
// Everything is saved with admin_save_content() (validated + audited in SQL) and appears on the public
// pages on the next visit; images go to the public «site-media» Storage bucket (admins only can upload).
import {siteContent, isDemo, friendlyError} from './db.js?v=7';
import {esc, parseVideo, renderBody, SOCIALS, LIMITS, TICKER_MAX} from './content-format.js?v=7';

const $ = id => document.getElementById(id);
const KEYS = ['posts', 'gallery', 'settings'];
const TABS = [['posts', 'المواضيع'], ['gallery', 'معرض الصور'], ['settings', 'إعدادات الموقع'], ['backup', 'نسخ المحتوى']];
let helpers = {notify: () => {}, error: console.error, confirmAction: async () => true};
let content = null;          // {posts, gallery, settings}
let stored = {};             // which keys already live in the database
let defaults = null;         // assets/content.json (built-in content, categories, branches)
let tab = 'posts';
let editing = null;          // index of the post in the editor (-1 = new post)
let draft = null;            // post being edited
let busy = false;
let galleryTimer = null;

const clone = value => structuredClone(value);
const src = url => (/^(https:|data:)/.test(url) ? url : './' + url);

// ---- Loading -------------------------------------------------------------------------------------

async function loadDefaults() {
  if (defaults) return defaults;
  const response = await fetch('./assets/content.json?v=7', {cache: 'no-cache'});
  if (!response.ok) throw Error('تعذر تحميل المحتوى الافتراضي للموقع.');
  defaults = await response.json();
  return defaults;
}

async function load() {
  const [base, rows] = await Promise.all([loadDefaults(), siteContent.load()]);
  stored = Object.fromEntries(KEYS.map(key => [key, key in rows]));
  content = Object.fromEntries(KEYS.map(key => [key, clone(rows[key]?.value ?? base[key])]));
  content.settings = {...clone(base.settings), ...content.settings, socials: {...base.settings.socials, ...content.settings.socials}};
}

export async function openSiteManager(options = {}) {
  helpers = {...helpers, ...options};
  const dialog = $('modal-site');
  $('site-body').innerHTML = '<p class="muted">جارٍ تحميل محتوى الموقع…</p>';
  if (!dialog.open) dialog.showModal();
  try {
    await load();
    editing = null;
    render();
  } catch (e) {
    $('site-body').innerHTML = `<p class="form-error">${esc(friendlyError(e).message)}</p>`;
  }
}

// ---- Saving --------------------------------------------------------------------------------------

async function persist(key, message = 'تم الحفظ — التعديل ظاهر الآن على الموقع') {
  if (busy) return false;
  busy = true;
  setStatus('جارٍ الحفظ…');
  try {
    await siteContent.save(key, content[key]);
    stored[key] = true;
    setStatus('تم الحفظ');
    helpers.notify(message);
    return true;
  } catch (e) {
    setStatus(friendlyError(e).message, true);
    helpers.error(e);
    return false;
  } finally { busy = false; }
}

function setStatus(text, isError = false) {
  const el = $('site-status');
  if (!el) return;
  el.textContent = text;
  el.dataset.error = String(isError);
}

// ---- Images --------------------------------------------------------------------------------------

const toBlob = (canvas, type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));

async function resize(bitmap, max, quality) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let blob = await toBlob(canvas, 'image/webp', quality);
  if (!blob || blob.type !== 'image/webp') {          // older Safari cannot encode WebP
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    fctx.fillStyle = '#111011';
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(canvas, 0, 0);
    blob = await toBlob(flat, 'image/jpeg', quality);
  }
  return {blob, width: canvas.width, height: canvas.height};
}

// Compresses on the device (large WebP + 600px thumbnail) and uploads both. Returns the gallery/post fields.
export async function uploadImage(file) {
  if (!file) return null;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error('اختر صورة JPG أو PNG أو WebP.');
  if (file.size > 30 * 1024 * 1024) throw Error('حجم الصورة أكبر من 30 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const full = await resize(bitmap, 1600, .82);
    const thumb = await resize(bitmap, 600, .74);
    const image = await siteContent.upload(full.blob, file.name);
    const thumbUrl = await siteContent.upload(thumb.blob, file.name.replace(/(\.\w+)?$/, '-600'));
    return {image, thumb: thumbUrl, width: full.width, height: full.height};
  } finally { bitmap.close?.(); }
}

// ---- Rendering -----------------------------------------------------------------------------------

function render() {
  $('site-tabs').innerHTML = TABS.map(([id, label]) =>
    `<button class="filter-chip${tab === id ? ' active' : ''}" type="button" role="tab" aria-selected="${tab === id}" data-site-tab="${id}">${label}` +
    (id === 'posts' ? ` <span class="counter-badge-gold">${content.posts.length}</span>` : id === 'gallery' ? ` <span class="counter-badge-gold">${content.gallery.length}</span>` : '') +
    '</button>').join('');
  const body = $('site-body');
  if (tab === 'posts') body.innerHTML = editing === null ? postsList() : postEditor();
  else if (tab === 'gallery') body.innerHTML = galleryPanel();
  else if (tab === 'settings') body.innerHTML = settingsPanel();
  else body.innerHTML = backupPanel();
  if (tab === 'posts' && editing !== null) updateVideoPreview();
}

const defaultNotice = key => stored[key] ? '' :
  `<p class="notice-banner site-notice">المعروض هنا هو المحتوى المدمج في الموقع حاليًا. أول تعديل تحفظه سينشره في قاعدة البيانات ويصبح كله قابلًا للتعديل.</p>`;

const moveButtons = (kind, i, length) =>
  `<button class="gold-action-btn" type="button" data-site-move="${kind}" data-index="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="تحريك لأعلى">▲</button>` +
  `<button class="gold-action-btn" type="button" data-site-move="${kind}" data-index="${i}" data-dir="1" ${i === length - 1 ? 'disabled' : ''} aria-label="تحريك لأسفل">▼</button>`;

function postsList() {
  const rows = content.posts.map((post, i) => {
    const video = post.video ? parseVideo(post.video) : null;
    const thumb = post.thumb || post.image || video?.thumb || '';
    return `<li class="site-row${post.published === false ? ' is-hidden' : ''}">
      ${thumb ? `<img src="${esc(src(thumb))}" alt="" width="64" height="64" loading="lazy">` : '<span class="site-thumb-ph" aria-hidden="true">▶</span>'}
      <div class="site-row-text"><strong>${esc(post.title)}</strong>
        <span>${esc(post.category || 'بدون قسم')} · ${video ? 'فيديو ' + esc(video.label) : 'صورة وشرح'}${post.published === false ? ' · <b>مخفي</b>' : ''}</span></div>
      <div class="site-row-actions">${moveButtons('posts', i, content.posts.length)}
        <button class="gold-action-btn" type="button" data-site-edit="${i}">تعديل</button>
        <button class="gold-action-btn" type="button" data-site-toggle="posts" data-index="${i}">${post.published === false ? 'إظهار' : 'إخفاء'}</button>
        <button class="gold-action-btn danger-btn" type="button" data-site-delete="posts" data-index="${i}">حذف</button></div>
    </li>`;
  }).join('');
  return `${defaultNotice('posts')}
    <div class="site-toolbar"><button class="modal-submit-gold" type="button" data-site-new>+ موضوع جديد (صورة أو فيديو)</button>
      <a class="gold-tool-btn" href="./topics.html" target="_blank" rel="noopener">فتح صفحة المواضيع ↗</a></div>
    <p class="muted">الترتيب هنا هو ترتيب الظهور على الموقع؛ أول ${TICKER_MAX} مواضيع منشورة تتحرك في شريط «مواضيع ونصائح» بالصفحة الرئيسية.</p>
    <ul class="site-list">${rows || '<li class="muted">لا توجد مواضيع بعد.</li>'}</ul>`;
}

function categoryOptions(list, extra = []) {
  return [...new Set([...extra, ...list].filter(Boolean))].map(c => `<option value="${esc(c)}"></option>`).join('');
}

function postEditor() {
  const p = draft;
  const kind = p.video ? 'video' : 'image';
  const images = [...new Set([...defaults.posts.map(x => x.image), ...defaults.gallery.map(x => x.image)])];
  return `<form id="site-post-form" class="site-editor" novalidate>
    <h3>${editing === -1 ? 'موضوع جديد' : 'تعديل الموضوع'}</h3>
    <div class="form-gold-group"><label for="sp-title">العنوان</label><input id="sp-title" name="title" maxlength="${LIMITS.title}" required value="${esc(p.title)}"></div>
    <div class="form-row">
      <div class="form-gold-group"><label for="sp-category">القسم</label><input id="sp-category" name="category" list="sp-categories" maxlength="${LIMITS.category}" value="${esc(p.category)}">
        <datalist id="sp-categories">${categoryOptions(content.posts.map(x => x.category), defaults.categories)}</datalist></div>
      <div class="form-gold-group"><label for="sp-date">التاريخ (اختياري)</label><input id="sp-date" name="date" type="date" value="${esc(p.date || '')}"></div>
    </div>
    <fieldset class="site-media-choice"><legend>نوع الموضوع</legend>
      <label class="check-row"><input type="radio" name="kind" value="image" ${kind === 'image' ? 'checked' : ''}> صورة / إنفوجراف</label>
      <label class="check-row"><input type="radio" name="kind" value="video" ${kind === 'video' ? 'checked' : ''}> فيديو أو ريلز (رابط فقط)</label>
    </fieldset>
    <div class="site-kind" data-kind="image" ${kind === 'image' ? '' : 'hidden'}>
      <div class="site-image-pick">
        <img id="sp-preview" src="${p.image ? esc(src(p.thumb || p.image)) : './assets/avatar.svg'}" alt="" width="120" height="120">
        <div>
          <label class="gold-tool-btn" for="sp-file">رفع صورة من الجهاز</label>
          <input id="sp-file" type="file" accept="image/jpeg,image/png,image/webp" class="visually-hidden" data-site-upload="post">
          <label for="sp-asset" class="field-hint">أو اختر من صور الموقع:</label>
          <select id="sp-asset" data-site-asset><option value="">— اختيار صورة موجودة —</option>
            ${images.map(url => `<option value="${esc(url)}" ${url === p.image ? 'selected' : ''}>${esc(url.replace('assets/media/', '').replace('assets/', ''))}</option>`).join('')}</select>
          <span class="field-hint">تُضغط الصورة تلقائيًا على جهازك قبل الرفع (WebP بجودة عالية + نسخة مصغرة للجوال).</span>
        </div>
      </div>
    </div>
    <div class="site-kind" data-kind="video" ${kind === 'video' ? '' : 'hidden'}>
      <div class="form-gold-group"><label for="sp-video">رابط الفيديو</label>
        <input id="sp-video" name="video" type="url" dir="ltr" inputmode="url" placeholder="https://www.youtube.com/watch?v=…" value="${esc(p.video || '')}" data-site-video>
        <span class="field-hint">يدعم: يوتيوب وShorts، فيسبوك (فيديو وريلز)، إنستجرام (بوست وريلز)، تيك توك، Vimeo، Google Drive. انسخ الرابط من زر «مشاركة» والصقه هنا.</span></div>
      <div id="sp-video-preview" class="site-video-preview" role="status"></div>
    </div>
    <div class="form-gold-group"><label for="sp-summary">ملخص قصير (يظهر تحت العنوان)</label><textarea id="sp-summary" name="summary" rows="2" maxlength="${LIMITS.summary}">${esc(p.summary)}</textarea></div>
    <div class="form-gold-group"><label for="sp-body">الشرح المكتوب</label><textarea id="sp-body" name="body" rows="12" maxlength="${LIMITS.body}" data-site-body>${esc(p.body)}</textarea>
      <span class="field-hint">سطر فاضي = فقرة جديدة · «## » في أول السطر = عنوان فرعي · «- » = نقطة · «1. » = خطوة مرقمة.</span></div>
    <details class="site-preview"><summary>معاينة الشرح</summary><div id="sp-body-preview" class="site-body-preview">${renderBody(p.body)}</div></details>
    <label class="check-row"><input type="checkbox" name="published" ${p.published === false ? '' : 'checked'}> منشور على الموقع</label>
    <p id="sp-error" class="form-error" role="alert"></p>
    <div class="dialog-actions"><button class="modal-submit-gold" type="submit">حفظ ونشر</button><button class="gold-tool-btn" type="button" data-site-cancel>رجوع للقائمة</button></div>
  </form>`;
}

function updateVideoPreview() {
  const box = $('sp-video-preview');
  const input = $('sp-video');
  if (!box || !input) return;
  const value = input.value.trim();
  if (!value) { box.innerHTML = ''; return; }
  const video = parseVideo(value);
  if (!video) { box.innerHTML = '<p class="form-error">الرابط غير صالح؛ يجب أن يبدأ بـ https://</p>'; return; }
  box.innerHTML = (video.thumb ? `<img src="${esc(video.thumb)}" alt="" width="160" height="120">` : '') +
    (video.embed ? `<p class="site-ok">✓ ${esc(video.label)}${video.vertical ? ' (طولي/ريلز)' : ''} — سيظهر الفيديو داخل الموقع ويعمل عند الضغط على تشغيل.</p>`
      : `<p class="muted">رابط ${esc(video.label)} لا يمكن عرضه داخل الصفحة (مثل الروابط المختصرة)؛ سيظهر زر «شاهد الفيديو» يفتحه. للأفضل انسخ الرابط الكامل للفيديو.</p>`);
}

function galleryPanel() {
  const cats = [...new Set([...defaults.galleryCategories, ...content.gallery.map(g => g.category)].filter(Boolean))];
  const cards = content.gallery.map((g, i) => `<li class="site-gallery-card${g.published === false ? ' is-hidden' : ''}">
      <img src="${esc(src(g.thumb || g.image))}" alt="" loading="lazy" width="200" height="200">
      <label class="visually-hidden" for="sg-caption-${i}">وصف الصورة</label>
      <input id="sg-caption-${i}" value="${esc(g.caption)}" maxlength="${LIMITS.caption}" placeholder="وصف الصورة" data-site-gallery="caption" data-index="${i}">
      <label class="visually-hidden" for="sg-cat-${i}">القسم</label>
      <input id="sg-cat-${i}" value="${esc(g.category)}" list="sg-categories" maxlength="${LIMITS.category}" placeholder="القسم" data-site-gallery="category" data-index="${i}">
      <div class="site-row-actions">${moveButtons('gallery', i, content.gallery.length)}
        <button class="gold-action-btn" type="button" data-site-toggle="gallery" data-index="${i}">${g.published === false ? 'إظهار' : 'إخفاء'}</button>
        <button class="gold-action-btn danger-btn" type="button" data-site-delete="gallery" data-index="${i}">حذف</button></div>
    </li>`).join('');
  return `${defaultNotice('gallery')}
    <div class="site-toolbar">
      <div class="form-gold-group"><label for="sg-new-cat">قسم الصور الجديدة</label><input id="sg-new-cat" list="sg-categories" value="${esc(cats[0] || '')}"></div>
      <label class="modal-submit-gold" for="sg-files">+ رفع صور (يمكن اختيار أكثر من صورة)</label>
      <input id="sg-files" type="file" accept="image/jpeg,image/png,image/webp" multiple class="visually-hidden" data-site-upload="gallery">
      <a class="gold-tool-btn" href="./gallery.html" target="_blank" rel="noopener">فتح المعرض ↗</a>
    </div>
    <datalist id="sg-categories">${categoryOptions(cats)}</datalist>
    <p class="muted">تعديل الوصف أو القسم يُحفظ تلقائيًا. الوصف يظهر تحت الصورة ويُقرأ لقارئات الشاشة.</p>
    <ul class="site-gallery">${cards || '<li class="muted">لا توجد صور بعد.</li>'}</ul>`;
}

function settingsPanel() {
  const s = content.settings;
  const branches = defaults.branches.map(b => {
    const saved = (s.branches || []).find(x => x.id === b.id) || {};
    return `<fieldset class="site-fieldset"><legend>فرع ${esc(b.name)} — ${esc(b.venue)}</legend>
      <div class="form-gold-group"><label for="ss-street-${b.id}">العنوان</label><input id="ss-street-${b.id}" name="street:${b.id}" maxlength="120" value="${esc(saved.street || b.street)}"></div>
      <div class="form-gold-group"><label for="ss-hours-${b.id}">المواعيد (اختياري)</label><input id="ss-hours-${b.id}" name="hours:${b.id}" maxlength="200" placeholder="مثال: يوميًا من 4 عصرًا إلى 11 مساءً عدا الجمعة" value="${esc(saved.hours || '')}"></div>
    </fieldset>`;
  }).join('');
  return `${defaultNotice('settings')}<form id="site-settings-form" class="site-editor" novalidate>
    <fieldset class="site-fieldset"><legend>إعلان يظهر للزوار</legend>
      <div class="form-gold-group"><label for="ss-announcement">نص الإعلان (اتركه فارغًا لإخفائه)</label><input id="ss-announcement" name="announcement" maxlength="200" value="${esc(s.announcement)}" placeholder="مثال: بدء جروب جديد للمبتدئين يوم السبت"></div>
      <div class="form-gold-group"><label for="ss-announcement-link">رابط للإعلان (اختياري)</label><input id="ss-announcement-link" name="announcementLink" type="url" dir="ltr" value="${esc(s.announcementLink)}" placeholder="https://"></div>
    </fieldset>
    <fieldset class="site-fieldset"><legend>التواصل</legend>
      <div class="form-gold-group"><label for="ss-phone">رقم الهاتف وواتساب الحجز</label><input id="ss-phone" name="phone" inputmode="tel" dir="ltr" maxlength="15" value="${esc(s.phone)}" placeholder="${esc(defaults.phone || '01004969332')}">
        <span class="field-hint">اتركه فارغًا لاستخدام الرقم الأساسي. يتغير في كل أزرار الاتصال وواتساب على الموقع.</span></div>
      ${SOCIALS.map(({key, label}) => `<div class="form-gold-group"><label for="ss-${key}">${label}</label><input id="ss-${key}" name="social:${key}" type="url" dir="ltr" value="${esc(s.socials?.[key] || '')}" placeholder="https://"></div>`).join('')}
    </fieldset>
    ${branches}
    <p id="ss-error" class="form-error" role="alert"></p>
    <button class="modal-submit-gold" type="submit">حفظ الإعدادات ونشرها</button>
  </form>`;
}

function backupPanel() {
  return `<div class="site-editor">
    <h3>نسخة من محتوى الموقع</h3>
    <p class="muted">ملف JSON فيه كل المواضيع والمعرض والإعدادات. الصور المرفوعة محفوظة في مخزن Supabase وتبقى روابطها في الملف. النسخة المشفّرة الكاملة من «النسخ الاحتياطية» تشمل محتوى الموقع أيضًا.</p>
    <div class="backup-actions">
      <button class="modal-submit-gold" type="button" data-site-export>تنزيل نسخة المحتوى</button>
      <label class="gold-tool-btn" for="site-import-file">رفع نسخة محتوى واستعادتها</label>
      <input id="site-import-file" type="file" accept=".json,application/json" class="visually-hidden" data-site-import>
    </div>
    <h3>الرجوع للمحتوى الأصلي</h3>
    <p class="muted">يستبدل المواضيع والمعرض والإعدادات بالمحتوى المدمج في الموقع (المواضيع الـ${defaults.posts.length} والصور الأصلية). لا يحذف الصور المرفوعة من المخزن.</p>
    <button class="gold-tool-btn danger-btn" type="button" data-site-reset>استعادة المحتوى الأصلي</button>
  </div>`;
}

// ---- Post editor ---------------------------------------------------------------------------------

function readPostForm(form) {
  const data = new FormData(form);
  const kind = data.get('kind');
  const post = {
    ...draft,
    title: String(data.get('title') || '').trim(),
    category: String(data.get('category') || '').trim(),
    summary: String(data.get('summary') || '').trim(),
    body: String(data.get('body') || '').trim(),
    date: String(data.get('date') || ''),
    published: data.get('published') === 'on'
  };
  if (kind === 'video') {
    post.video = String(data.get('video') || '').trim();
    if (!post.video) throw Error('الصق رابط الفيديو.');
    if (!parseVideo(post.video)) throw Error('رابط الفيديو غير صالح؛ يجب أن يبدأ بـ https://');
  } else {
    post.video = '';
    if (!post.image) throw Error('اختر صورة للموضوع (رفع من الجهاز أو من صور الموقع).');
  }
  if (!post.title) throw Error('اكتب عنوان الموضوع.');
  return post;
}

function uniqueSlug() {
  const used = new Set(content.posts.map(p => p.slug));
  let slug;
  do slug = 't-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); while (used.has(slug));
  return slug;
}

// ---- Events --------------------------------------------------------------------------------------

function download(value, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], {type: 'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const today = () => new Date().toISOString().slice(0, 10);
export const exportSiteContent = async () => {
  const rows = await siteContent.load();
  return Object.fromEntries(KEYS.filter(key => key in rows).map(key => [key, rows[key].value]));
};
// Restores {posts?, gallery?, settings?} (from a content file or a full encrypted backup).
export async function restoreSiteContent(value) {
  const saved = [];
  for (const key of KEYS) {
    if (value?.[key] === undefined) continue;
    if (key === 'settings' ? typeof value[key] !== 'object' || Array.isArray(value[key]) : !Array.isArray(value[key])) throw Error('ملف المحتوى غير صالح.');
    await siteContent.save(key, value[key]);
    saved.push(key);
  }
  return saved;
}

function wire() {
  const dialog = $('modal-site');
  if (!dialog || dialog.dataset.wired) return;
  dialog.dataset.wired = 'true';

  dialog.addEventListener('click', async event => {
    const t = event.target;
    const tabButton = t.closest('[data-site-tab]');
    if (tabButton) { tab = tabButton.dataset.siteTab; editing = null; setStatus(''); render(); return; }
    if (t.closest('[data-site-new]')) {
      editing = -1;
      draft = {slug: uniqueSlug(), title: '', category: '', summary: '', body: '', image: '', thumb: '', width: 1200, height: 1200, video: '', date: today(), published: true};
      render();
      return;
    }
    const edit = t.closest('[data-site-edit]');
    if (edit) { editing = Number(edit.dataset.siteEdit); draft = clone(content.posts[editing]); render(); return; }
    if (t.closest('[data-site-cancel]')) { editing = null; render(); return; }
    const move = t.closest('[data-site-move]');
    if (move && !busy) {
      const list = content[move.dataset.siteMove], i = Number(move.dataset.index), j = i + Number(move.dataset.dir);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      render();
      await persist(move.dataset.siteMove, 'تم حفظ الترتيب');
      return;
    }
    const toggle = t.closest('[data-site-toggle]');
    if (toggle && !busy) {
      const item = content[toggle.dataset.siteToggle][Number(toggle.dataset.index)];
      item.published = item.published === false;
      render();
      await persist(toggle.dataset.siteToggle, item.published ? 'أصبح ظاهرًا على الموقع' : 'تم الإخفاء من الموقع');
      return;
    }
    const del = t.closest('[data-site-delete]');
    if (del && !busy) {
      const key = del.dataset.siteDelete, i = Number(del.dataset.index), item = content[key][i];
      if (!await helpers.confirmAction('حذف نهائي', `حذف «${item.title || item.caption || 'العنصر'}» من الموقع؟ يمكنك بدلًا من ذلك إخفاؤه مؤقتًا.`, 'حذف', true)) return;
      content[key].splice(i, 1);
      render();
      if (await persist(key, 'تم الحذف')) {
        const stillUsed = new Set([...content.posts, ...content.gallery].flatMap(x => [x.image, x.thumb]));
        await siteContent.remove([item.image, item.thumb].filter(url => url && !stillUsed.has(url)));
      }
      return;
    }
    if (t.closest('[data-site-export]')) {
      download({format: 'elasal-site-content', version: 1, exported_at: new Date().toISOString(), ...content}, `elasal-site-content-${today()}.json`);
      helpers.notify('تم تنزيل نسخة محتوى الموقع');
      return;
    }
    if (t.closest('[data-site-reset]') && !busy) {
      if (!await helpers.confirmAction('استعادة المحتوى الأصلي', 'سيتم استبدال المواضيع والمعرض والإعدادات الحالية بالمحتوى الأصلي للموقع.', 'استعادة', true)) return;
      busy = true;
      try {
        await restoreSiteContent({posts: defaults.posts, gallery: defaults.gallery, settings: defaults.settings});
        helpers.notify('تمت استعادة المحتوى الأصلي');
        busy = false;
        await openSiteManager();
      } catch (e) { helpers.error(e); } finally { busy = false; }
    }
  });

  dialog.addEventListener('change', async event => {
    const t = event.target;
    if (t.name === 'kind') {
      for (const box of dialog.querySelectorAll('.site-kind')) box.hidden = box.dataset.kind !== t.value;
      return;
    }
    if (t.matches('[data-site-asset]') && t.value) {
      const known = [...defaults.posts, ...defaults.gallery].find(x => x.image === t.value);
      Object.assign(draft, {image: t.value, thumb: known?.thumb || t.value, width: known?.width || 1200, height: known?.height || 1200});
      $('sp-preview').src = src(draft.thumb);
      return;
    }
    if (t.matches('[data-site-upload="post"]') && t.files[0]) {
      setStatus('جارٍ ضغط الصورة ورفعها…');
      try {
        Object.assign(draft, await uploadImage(t.files[0]));
        $('sp-preview').src = src(draft.thumb);
        $('sp-asset').value = '';
        setStatus('تم رفع الصورة — اضغط «حفظ ونشر» لحفظ الموضوع');
      } catch (e) { setStatus(friendlyError(e).message, true); }
      finally { t.value = ''; }
      return;
    }
    if (t.matches('[data-site-upload="gallery"]') && t.files.length && !busy) {
      const files = [...t.files], category = $('sg-new-cat').value.trim();
      let done = 0;
      busy = true;
      try {
        for (const file of files) {
          setStatus(`جارٍ رفع الصور… ${done + 1} من ${files.length}`);
          const uploaded = await uploadImage(file);
          content.gallery.unshift({...uploaded, caption: file.name.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').slice(0, 120), category, published: true});
          done++;
        }
      } catch (e) {
        setStatus(friendlyError(e).message, true);
      } finally { busy = false; t.value = ''; }
      if (done) {
        render();
        await persist('gallery', `تمت إضافة ${done} صورة للمعرض — عدّل الوصف تحت كل صورة`);
      }
      return;
    }
    if (t.matches('[data-site-gallery]')) {
      content.gallery[Number(t.dataset.index)][t.dataset.siteGallery] = t.value.trim();
      clearTimeout(galleryTimer);
      galleryTimer = setTimeout(() => persist('gallery', 'تم حفظ التعديل'), 500);
      return;
    }
    if (t.matches('[data-site-import]') && t.files[0]) {
      try {
        const file = JSON.parse(await t.files[0].text());
        const value = file.format === 'elasal-site-content' ? file : file.site ?? file;
        const parts = KEYS.filter(key => value[key] !== undefined).map(key => ({posts: 'المواضيع', gallery: 'المعرض', settings: 'الإعدادات'}[key]));
        if (!parts.length) throw Error('الملف لا يحتوي على محتوى للموقع.');
        if (!await helpers.confirmAction('استعادة محتوى الموقع', `سيتم استبدال: ${parts.join('، ')} بما في الملف.`, 'استعادة', true)) return;
        await restoreSiteContent(value);
        helpers.notify('تمت استعادة محتوى الموقع');
        await openSiteManager();
      } catch (e) { setStatus(friendlyError(e).message, true); helpers.error(e); }
      finally { t.value = ''; }
    }
  });

  // A video thumbnail that cannot load (private video, offline) is hidden instead of showing a broken image.
  dialog.addEventListener('error', event => { if (event.target.matches?.('.site-video-preview img, .site-row img')) event.target.hidden = true; }, true);
  dialog.addEventListener('input', event => {
    if (event.target.matches('[data-site-video]')) updateVideoPreview();
    if (event.target.matches('[data-site-body]')) $('sp-body-preview').innerHTML = renderBody(event.target.value);
  });

  dialog.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    if (form.id === 'site-post-form') {
      try {
        const post = readPostForm(form);
        $('sp-error').textContent = '';
        const before = editing === -1 ? null : content.posts[editing];
        if (editing === -1) content.posts.unshift(post);
        else content.posts[editing] = post;
        if (await persist('posts', editing === -1 ? 'تم نشر الموضوع الجديد' : 'تم حفظ الموضوع')) {
          editing = null;
          render();
          const used = new Set([...content.posts, ...content.gallery].flatMap(x => [x.image, x.thumb]));
          if (before) await siteContent.remove([before.image, before.thumb].filter(url => url && !used.has(url)));
        } else if (editing === -1) content.posts.shift();
        else content.posts[editing] = before;
      } catch (e) { $('sp-error').textContent = friendlyError(e).message; }
      return;
    }
    if (form.id === 'site-settings-form') {
      const data = new FormData(form);
      const phone = String(data.get('phone') || '').replace(/[^\d]/g, '');
      if (phone && !/^01[0125]\d{8}$/.test(phone)) { $('ss-error').textContent = 'رقم الهاتف غير صحيح؛ مثال: 01004969332'; return; }
      const socials = {};
      for (const {key, label} of SOCIALS) {
        const url = String(data.get('social:' + key) || '').trim();
        if (url && !/^https:\/\//.test(url)) { $('ss-error').textContent = `رابط ${label} يجب أن يبدأ بـ https://`; return; }
        socials[key] = url;
      }
      const link = String(data.get('announcementLink') || '').trim();
      if (link && !/^https:\/\//.test(link)) { $('ss-error').textContent = 'رابط الإعلان يجب أن يبدأ بـ https://'; return; }
      $('ss-error').textContent = '';
      content.settings = {
        announcement: String(data.get('announcement') || '').trim(),
        announcementLink: link,
        phone,
        socials,
        branches: defaults.branches.map(b => ({id: b.id, street: String(data.get('street:' + b.id) || '').trim(), hours: String(data.get('hours:' + b.id) || '').trim()}))
      };
      await persist('settings', 'تم حفظ إعدادات الموقع');
    }
  });
}

if (typeof document !== 'undefined') wire();
export const demoNote = isDemo ? 'في وضع التجربة تُحفظ الصور داخل هذا المتصفح فقط.' : '';
