// Website content helpers shared by the build, the public pages and the dashboard (content-format.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVideo, renderBody, cleanPost, cleanSettings, safeImage, postArticle, galleryFigure, socialLinks, socialIcon, titleParts, stackedTitle,
  postTicker, topicIndex, topicMessage, TICKER_MAX} from '../content-format.js?v=7';
import {readFileSync} from 'node:fs';
import {POSTS, GALLERY} from '../src/content.mjs';
import {existsSync} from 'node:fs';

test('video links become privacy-friendly embeds; unknown links stay plain links', () => {
  const yt = parseVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42');
  assert.equal(yt.provider, 'youtube');
  assert.match(yt.embed, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?.*start=42/);
  assert.equal(yt.thumb, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(parseVideo('https://youtu.be/dQw4w9WgXcQ').provider, 'youtube');
  const short = parseVideo('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share');
  assert.ok(short.vertical);
  const reel = parseVideo('https://www.instagram.com/reel/C8abcDEF123/?igsh=xyz');
  assert.deepEqual([reel.provider, reel.embed, reel.vertical], ['instagram', 'https://www.instagram.com/reel/C8abcDEF123/embed', true]);
  const fb = parseVideo('https://www.facebook.com/reel/1234567890');
  assert.ok(fb.embed.startsWith('https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Freel%2F1234567890'));
  assert.ok(fb.vertical);
  assert.equal(parseVideo('https://www.tiktok.com/@mohammed.el.assal/video/7301234567890123456').embed, 'https://www.tiktok.com/embed/v2/7301234567890123456');
  assert.equal(parseVideo('https://vm.tiktok.com/ZMabc/').embed, '');            // short link: shown as a button
  assert.equal(parseVideo('https://vimeo.com/123456789').embed, 'https://player.vimeo.com/video/123456789?autoplay=1&dnt=1');
  assert.equal(parseVideo('https://example.com/clip').provider, 'link');
  for (const bad of ['javascript:alert(1)', 'http://youtube.com/watch?v=dQw4w9WgXcQ', 'data:text/html,x', '', null]) assert.equal(parseVideo(bad), null);
});

test('article text renders headings, lists and paragraphs and escapes HTML', () => {
  const html = renderBody('مقدمة\nسطر تاني\n\n## عنوان\n- أ\n- ب <script>\n1. خطوة');
  assert.equal(html, '<p>مقدمة<br>سطر تاني</p>\n<h3>عنوان</h3>\n<ul><li>أ</li><li>ب &lt;script&gt;</li></ul>\n<ol><li>خطوة</li></ol>');
});

test('content from the database is cleaned before it reaches the page', () => {
  const prefix = 'https://x.supabase.co/storage/v1/object/public/site-media/';
  assert.equal(safeImage('assets/media/a.webp'), 'assets/media/a.webp');
  assert.equal(safeImage(prefix + '2026/a.webp', prefix), prefix + '2026/a.webp');
  for (const bad of ['https://evil.example/a.webp', 'assets/../x.webp', 'javascript:x', 'data:image/png;base64,AA']) assert.equal(safeImage(bad, prefix), '');
  const post = cleanPost({title: '<b>x</b>', image: 'https://evil.example/a.webp', video: 'javascript:1', slug: '"><img'}, prefix);
  assert.equal(post.image, '');
  assert.equal(post.video, '');
  assert.doesNotMatch(post.slug, /[<>"]/);
  const html = postArticle({...post, image: 'assets/media/a.webp', body: '<img src=x onerror=alert(1)>'});
  assert.doesNotMatch(html, /<b>|<img src=x/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  const settings = cleanSettings({phone: '0100 496-9332', socials: {facebook: 'javascript:alert(1)', instagram: 'https://instagram.com/x'}});
  assert.equal(settings.phone, '01004969332');
  assert.equal(socialLinks(settings.socials).match(/<a /g).length, 1);
  assert.equal(cleanSettings({phone: '123'}).phone, '');
});

test('default topics and gallery are complete and every image file exists', () => {
  assert.ok(POSTS.length >= 15);
  const slugs = new Set(POSTS.map(p => p.slug));
  assert.equal(slugs.size, POSTS.length, 'slugs are unique');
  for (const post of POSTS) {
    assert.ok(post.title && post.summary && post.body.length > 300, post.slug);
    for (const file of [post.image, post.thumb]) assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
  }
  for (const item of GALLERY) {
    for (const file of [item.image, item.thumb]) assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
    assert.ok(item.caption);
    if (item.post) assert.ok(slugs.has(item.post));
    assert.match(galleryFigure(item), /alt="[^"]+"/);
  }
});

test('topic titles split into a kicker, a main line and a gold accent line', () => {
  assert.deepEqual(titleParts('أخطاء شائعة (1): الجارد الواقع… وده بيكلفك كتير'),
    {kicker: 'أخطاء شائعة (1)', main: 'الجارد الواقع…', accent: 'وده بيكلفك كتير'});
  assert.deepEqual(titleParts('ليه بتتعب بسرعة؟ السر في التنفس'), {kicker: '', main: 'ليه بتتعب بسرعة؟', accent: 'السر في التنفس'});
  assert.deepEqual(titleParts('الإحماء الصحيح'), {kicker: '', main: 'الإحماء الصحيح', accent: ''});
  assert.deepEqual(titleParts(''), {kicker: '', main: '', accent: ''});
  const html = stackedTitle('سلسلة: <b>x</b>');
  assert.match(html, /^<span class="tl-kicker">سلسلة<\/span><span class="tl-main">&lt;b&gt;x&lt;\/b&gt;<\/span>$/, 'escaped');
});

test('home ticker: small cards, seamless loop, each with a topic link and a WhatsApp question', () => {
  const html = postTicker(POSTS, './', '201004969332');
  const items = html.match(/<li class="mini-topic"/g).length;
  assert.equal(items, Math.min(POSTS.length, TICKER_MAX) * 2, 'two identical halves');
  assert.equal((html.match(/aria-hidden="true" inert/g) || []).length, items / 2, 'the copy is hidden from screen readers and keyboard');
  assert.match(html, new RegExp(`href="\\./topics\\.html#${POSTS[0].slug}"`));
  const wa = html.match(/href="(https:\/\/wa\.me\/201004969332\?text=[^"]+)"/)[1];
  assert.equal(decodeURIComponent(wa.split('text=')[1]), topicMessage(POSTS[0].title));
  // A short list is repeated so each half is still wider than the screen.
  const short = postTicker(POSTS.slice(0, 2), './', '1');
  assert.ok(short.match(/<li class="mini-topic"/g).length >= 12);
  assert.equal(postTicker([], './', '1'), '');
  // Video topics get a play badge; titles are escaped.
  const video = postTicker([{slug: 'v', title: '<x>', category: 'تكنيك', video: 'https://youtu.be/dQw4w9WgXcQ'}], './', '1');
  assert.match(video, /mini-play/);
  assert.doesNotMatch(video, /<x>/);
});

test('topics page index lists every topic in order with its anchor, category and kind', () => {
  const html = topicIndex(POSTS);
  assert.equal(html.match(/<li /g).length, POSTS.length);
  POSTS.forEach((post, i) => assert.match(html, new RegExp(`<a href="#${post.slug}"><span class="ti-num">${String(i + 1).padStart(2, '0')}</span>`)));
  assert.match(html, /data-kind="(video|image)"/);
});

test('social icons: WhatsApp is available and links are colour-coded per network', () => {
  assert.match(socialIcon('whatsapp'), /^<svg[^>]*aria-hidden="true"/);
  assert.equal(socialIcon('unknown'), '');
  const html = socialLinks({facebook: 'https://facebook.com/x', tiktok: 'javascript:alert(1)'});
  assert.match(html, /class="social-link social-facebook"/);
  assert.doesNotMatch(html, /tiktok/, 'unsafe links are dropped');
});

test('header: login pills and socials are repeated inside the mobile menu', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const nav = page.slice(page.indexOf('<nav id="site-menu"'), page.indexOf('</nav>', page.indexOf('<nav id="site-menu"')));
  assert.match(nav, /class="nav-extra"/);
  assert.match(nav, /href="\.\/account\.html"/);
  assert.match(nav, /href="\.\/admin\.html"/);
  assert.match(nav, /social-whatsapp/);
  assert.match(page, /class="topic-ticker" data-ticker/);
});

test('wide cut-out photos keep the person in frame; unknown focus values are dropped', async () => {
  const {cleanGalleryItem} = await import('../content-format.js?v=7');
  const item = {image: 'assets/media/coach-red-jacket.webp', width: 1600, height: 1003, caption: 'x', category: 'y', transparent: true};
  assert.equal(cleanGalleryItem({...item, focus: 'right'}).focus, 'right');
  assert.equal(cleanGalleryItem({...item, focus: 'top"><script>'}).focus, '');
  assert.match(galleryFigure(cleanGalleryItem({...item, focus: 'right'})), /class="photo-card is-cutout focus-right"/);
  assert.match(galleryFigure(cleanGalleryItem(item)), /class="photo-card is-cutout"/);
  assert.equal(GALLERY.find(g => g.image.includes('coach-red-jacket')).focus, 'right');
});

test('header: five framed sections with icons, exactly one current page, extras only inside the mobile menu', () => {
  const css = readFileSync(new URL('../assets/site.css', import.meta.url), 'utf8');
  const pages = {'index.html': 'الرئيسية', 'training.html': 'التدريب والأسعار', 'topics.html': 'مواضيع ونصائح', 'gallery.html': 'معرض الصور', 'contact.html': 'الفروع والتواصل'};
  for (const [file, label] of Object.entries(pages)) {
    const page = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const rail = page.slice(page.indexOf('<div class="nav-links">'), page.indexOf('</div>', page.indexOf('<div class="nav-links">')));
    assert.equal(rail.match(/class="nav-link"/g).length, 5, file);
    assert.equal(rail.match(/<span class="nav-ico"><svg/g).length, 5, file + ': every section has an icon');
    const current = rail.match(/aria-current="page"[^]*?<span class="nav-label">([^<]+)/g);
    assert.equal(current.length, 1, file);
    assert.ok(current[0].endsWith(label), file + ' marks its own section');
  }
  assert.match(css, /\.nav-extra \{ display: none; \}/, 'logins/socials are not repeated on desktop');
  assert.match(css, /\.no-popover \.site-nav\.is-open/, 'menu works without the Popover API');
  assert.match(css, /@media \(min-width: 961px\) and \(max-width: 1180px\)/, 'narrow desktops keep the labels on one line');
  assert.match(readFileSync(new URL('../theme.js', import.meta.url), 'utf8'), /no-popover/);
});
