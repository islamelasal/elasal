// Interaction test for the public site script (site.js) against the real generated index.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const dom = new JSDOM(html, {url: 'https://elasal.github.io/academy/', pretendToBeVisual: true});
const {window} = dom;
const {document} = window;
const clicked = [];
window.HTMLAnchorElement.prototype.click = function () { clicked.push({href: this.href, target: this.target, rel: this.rel}); };
window.matchMedia = () => ({matches: false, addEventListener() {}});
Object.assign(globalThis, {
  window, document, location: window.location, FormData: window.FormData, matchMedia: window.matchMedia,
  scrollY: 0, addEventListener: window.addEventListener.bind(window), requestAnimationFrame: fn => setTimeout(fn, 16)
});

const {bookingMessage} = await import('../site.js');
const form = document.querySelector('form[data-booking]');
const submit = () => form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));

test('progressive enhancement: the form replaces the plain WhatsApp fallback', () => {
  assert.equal(document.documentElement.classList.contains('js'), true);
  assert.equal(form.hidden, false);
  assert.equal(document.querySelector('[data-booking-fallback]').hidden, true);
});

test('booking form requires a name and does not open WhatsApp without it', () => {
  submit();
  assert.equal(clicked.length, 0);
  assert.equal(document.getElementById('bk-name-error').hidden, false);
  assert.equal(document.getElementById('bk-name').hasAttribute('aria-invalid'), true);
  document.getElementById('bk-name').dispatchEvent(new window.Event('input'));
  assert.equal(document.getElementById('bk-name-error').hidden, true);
});

test('booking form opens a prefilled WhatsApp message to the academy', () => {
  document.getElementById('bk-name').value = '  أحمد   علي ';
  document.getElementById('bk-program').value = 'التدريب الفردي (برايفت)';
  document.getElementById('bk-time').value = 'مساءً';
  document.getElementById('bk-note').value = 'عندي 16 سنة';
  submit();
  assert.equal(clicked.length, 1);
  const url = new URL(clicked[0].href);
  assert.equal(url.origin + url.pathname, 'https://wa.me/201004969332');
  assert.equal(clicked[0].rel, 'noopener');
  const text = url.searchParams.get('text');
  assert.match(text, /الاسم: أحمد علي/);
  assert.match(text, /التدريب: التدريب الفردي \(برايفت\)/);
  assert.match(text, /الفرع: الحي السابع/);
  assert.match(text, /الوقت المناسب: مساءً/);
  assert.match(text, /ملاحظات: عندي 16 سنة/);
});

test('bookingMessage skips empty fields and caps long input', () => {
  const text = bookingMessage({name: 'سارة', note: '   ', level: 'x'.repeat(500)});
  assert.doesNotMatch(text, /ملاحظات/);
  assert.equal(text.split('\n').find(line => line.startsWith('المستوى')).length, 'المستوى: '.length + 300);
});

test('stats keep their final values for no-JS readers and crawlers', () => {
  const values = [...document.querySelectorAll('[data-count]')].map(el => el.textContent.replace(/,/g, ''));
  assert.deepEqual(values, [...document.querySelectorAll('[data-count]')].map(el => el.dataset.count));
});
