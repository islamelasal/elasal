// Static checks that catch broken wiring before it reaches GitHub Pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const exists = file => existsSync(new URL('../' + file, import.meta.url));
const PAGES = ['index.html', 'training.html', 'topics.html', 'gallery.html', 'contact.html', 'admin.html', 'account.html', '404.html'];
const SCRIPTS = ['app.js', 'account.js', 'db.js', 'backup.js', 'supabase-config.js', 'events.js', 'storage.js', 'finance.js', 'gallery.js', 'site.js', 'content.js', 'content-format.js', 'theme.js', 'site-admin.js', 'sw.js'];
const PUBLIC = ['index.html', 'training.html', 'topics.html', 'gallery.html', 'contact.html', '404.html'];
const admin = read('admin.html');

test('every local file referenced by the pages exists', () => {
  for (const page of PAGES) {
    for (const [, ref] of read(page).matchAll(/(?:src|href)="(\.\/[^"#?]*|\/elasal\/[^"#?]*)/g)) {
      let file = ref.replace(/^\/elasal\//, './').replace(/^\.\//, '');
      if (file === '' || file.endsWith('/')) file += 'index.html';
      assert.ok(exists(file), `${page} → ${ref}`);
    }
    for (const [, set] of read(page).matchAll(/srcset="([^"]+)"/g)) {
      for (const candidate of set.split(',')) {
        const ref = candidate.trim().split(/\s+/)[0].replace(/^\/elasal\//, './').replace(/^\.\//, '');
        assert.ok(exists(ref), `${page} srcset → ${ref}`);
      }
    }
  }
});

test('all cache-busting versions match (run `npm run bump` to change them)', () => {
  const versions = new Set();
  for (const file of [...PAGES, ...SCRIPTS]) for (const [, v] of read(file).matchAll(/\?v=(\d+)/g)) versions.add(v);
  assert.equal(versions.size, 1, `found versions: ${[...versions].join(', ')}`);
  const [version] = versions;
  assert.match(read('sw.js'), new RegExp(`const CACHE = 'elasal-v${version}'`));
  const tests = readdirSync(new URL('../tests/', import.meta.url)).filter(name => name.endsWith('.js')).map(name => 'tests/' + name);
  for (const file of tests) {
    for (const [, v] of read(file).matchAll(/\?v=(\d+)/g)) assert.equal(v, version, `${file} imports ?v=${v}`);
  }
  for (const file of SCRIPTS) {
    for (const [, spec] of read(file).matchAll(/from '(\.\/[^']+)'/g)) assert.match(spec, /\?v=\d+$/, `${file} imports ${spec} without ?v=`);
  }
});

test('service worker precaches only files that exist', () => {
  const list = read('sw.js').match(/PRECACHE = \[([\s\S]*?)\];/)[1];
  for (const [, ref] of list.matchAll(/'\.\/([^'?]*)/g)) assert.ok(ref === '' || exists(ref), ref);
});

test('every data-on* handler in admin.html exists in app.js ui', () => {
  const block = read('app.js').match(/export const ui = \{([\s\S]*?)\n\};/)[1];
  const names = new Set([...block.matchAll(/(?:^|[\s,{])([A-Za-z]+)(?=\s*(?:[,(:]|$))/gm)].map(m => m[1]));
  for (const [, name] of admin.matchAll(/data-on(?:click|change|input|submit)="([^"]+)"/g)) assert.ok(names.has(name), `missing ui.${name}`);
});

test('every element id used by the admin scripts exists in admin.html', () => {
  const ids = new Set([...admin.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const used = new Set();
  for (const [, id] of read('app.js').matchAll(/\$\('([a-z-]+)'\)/g)) used.add(id);
  for (const [, id] of read('finance.js').matchAll(/getElementById\('([a-z-]+)'\)/g)) used.add(id);
  for (const prefix of ['', 'edit-', 'renew-']) {
    for (const id of ['package', 'custom-pkg-box', 'custom-sessions', 'custom-price', 'custom-days', 'price', 'paid', 'remaining']) used.add(prefix + id);
  }
  for (const id of used) assert.ok(ids.has(id), `#${id} is referenced but missing`);
  assert.equal(ids.size, [...admin.matchAll(/\sid="/g)].length, 'duplicate ids in admin.html');
});

test('every element id used by the member portal exists in account.html', () => {
  const page = read('account.html');
  const ids = new Set([...page.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  for (const [, id] of read('account.js').matchAll(/\$\('([a-z-]+)'\)/g)) assert.ok(ids.has(id), `#${id} is referenced but missing`);
  assert.equal(ids.size, [...page.matchAll(/\sid="/g)].length, 'duplicate ids in account.html');
});

test('Supabase: only the public key is in the repo and the CSP allows exactly that project', async () => {
  const config = read('supabase-config.js');
  const url = config.match(/SUPABASE_URL = '([^']+)'/)[1];
  const key = config.match(/SUPABASE_PUBLISHABLE_KEY = '([^']+)'/)[1];
  assert.match(url, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
  assert.match(key, /^sb_publishable_/, 'only the publishable (public) key may be committed');
  for (const file of ['app.js', 'account.js', 'db.js', 'supabase-config.js', 'admin.html', 'account.html', 'README.md', 'SUPABASE.ar.md']) {
    assert.doesNotMatch(read(file), /sb_secret_|service_role"?\s*[:=]\s*['"]ey/, `${file} must never contain a secret key`);
  }
  const host = new URL(url).host;
  for (const file of ['admin.html', 'account.html', '_headers']) {
    const csp = read(file).match(/Content-Security-Policy"? ?(?:content="|: )([^"\n]+)/)[1];
    const connect = csp.match(/connect-src ([^;]+)/)[1].trim().split(/\s+/);
    assert.deepEqual(connect, ["'self'", `https://${host}`, `wss://${host}`], `${file} connect-src`);
  }
  // Public pages only read website content (REST, no realtime) and may embed videos after a click.
  for (const page of PUBLIC) {
    const csp = read(page).match(/Content-Security-Policy" content="([^"]+)"/)[1];
    assert.match(csp, new RegExp(`connect-src 'self' https://${host};`), `${page} connect-src`);
    assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com /, `${page} frame-src`);
    assert.doesNotMatch(csp, /unsafe-|frame-src[^;]*\*/, `${page} CSP must stay strict`);
  }
  assert.equal(read('account.js').match(/ACADEMY_WHATSAPP = '(\d+)'/)[1], PHONE.wa, 'portal fallback number matches site data');
});

test('schema.sql defines every RPC the front end calls and audits with model.js labels', async () => {
  const sql = read('supabase/schema.sql');
  const {ACTIONS} = await import('../model.js?v=7');
  const called = new Set([...read('db.js').matchAll(/rpc\('([a-z_]+)'/g)].map(m => m[1]));
  assert.ok(called.size >= 14, `found ${called.size} RPC calls`);
  for (const name of called) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}\\(`), `${name} missing in schema.sql`);
    assert.match(sql.match(/p\.proname in \(([\s\S]*?)\)/)[1], new RegExp(`'${name}'`), `${name} is not granted to authenticated`);
  }
  const labels = [...sql.matchAll(/public\.audit\('([^']+)'/g)].map(m => m[1]);
  assert.ok(labels.length >= 12);
  for (const label of labels) assert.ok(Object.values(ACTIONS).includes(label), `audit label «${label}» is not in model.js ACTIONS`);
  for (const table of ['user_roles', 'settings', 'members', 'member_notes', 'subscriptions', 'payments', 'attendance', 'expenses', 'audit_log']) {
    assert.match(sql, new RegExp(`alter table public\\.${table}\\s+enable row level security`), `RLS not enabled on ${table}`);
  }
});

test('pages have no inline styles or scripts (CSP has no unsafe-inline)', () => {
  for (const page of PAGES) {
    const html = read(page);
    assert.doesNotMatch(html, /\sstyle="/, `${page} has an inline style attribute`);
    // JSON-LD data blocks are not executed, so the CSP allows them; anything else must be external.
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)(?![^>]*type="application\/ld\+json")[^>]*>/, `${page} has an inline script`);
    assert.doesNotMatch(html, /\son[a-z]+="/, `${page} has an inline event handler`);
    assert.match(html, /http-equiv="Content-Security-Policy"/, `${page} lacks a CSP`);
  }
  assert.doesNotMatch(admin, /unsafe-inline/);
  assert.doesNotMatch(read('app.js'), /style="/, 'app.js renders inline style attributes');
});

// ---------------- public site ----------------
import {renderAll} from '../scripts/build-pages.mjs';
import {PACKAGES} from '../model.js';
import {PHONE} from '../src/site-data.mjs';

test('generated pages are up to date (run `npm run build`)', () => {
  for (const {file, html} of renderAll()) assert.equal(read(file), html, `${file} is stale — run npm run build`);
});

test('public prices match PACKAGES in model.js', () => {
  for (const page of ['index.html', 'training.html']) {
    const html = read(page);
    const cards = [...html.matchAll(/data-package="([a-z0-9]+)"[\s\S]*?data-price="(\d+)"/g)];
    assert.equal(cards.length, PACKAGES.length, `${page} should list every package`);
    for (const [, id, price] of cards) assert.equal(Number(price), PACKAGES.find(p => p.id === id).price, `${page} ${id}`);
    assert.equal((html.match(/class="price-card is-featured"/g) || []).length, 2, `${page}: one best-value card per group`);
  }
});

test('public pages: one h1, unique ids, valid in-page anchors, sized images with alt', () => {
  for (const page of PUBLIC) {
    const html = read(page);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${page} must have exactly one h1`);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${page} has duplicate ids`);
    for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(target), `${page} → #${target} missing`);
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
      if (tag.includes('id="photo-full"')) continue; // the viewer image is filled in at runtime
      assert.match(tag, /\salt="/, `${page}: ${tag} lacks alt`);
      assert.match(tag, /\swidth="\d+"/, `${page}: ${tag} lacks width`);
      assert.match(tag, /\sheight="\d+"/, `${page}: ${tag} lacks height`);
    }
    assert.match(html, /<html lang="ar" dir="rtl">/);
    assert.match(html, /<meta name="description" content="[^"]{30,}">/, `${page} needs a description`);
  }
});

test('every WhatsApp and phone link points at the academy number with a readable message', () => {
  for (const page of PUBLIC.filter(name => name !== '404.html')) {
    const html = read(page);
    const links = [...html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g)].map(m => new URL(m[1].replaceAll('&amp;', '&')));
    assert.ok(links.length >= 3, `${page} needs WhatsApp CTAs at several scroll depths`);
    for (const url of links) {
      assert.equal(url.pathname, '/' + PHONE.wa);
      assert.match(url.searchParams.get('text'), /^مرحبًا/);
    }
    for (const [, number] of html.matchAll(/href="tel:([^"]+)"/g)) assert.equal(number, PHONE.e164);
  }
});

test('structured data is valid JSON describing the gyms', () => {
  for (const page of ['index.html', 'contact.html', 'training.html']) {
    const blocks = [...read(page).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, 1, page);
    const data = JSON.parse(blocks[0][1]);
    assert.equal(data['@context'], 'https://schema.org');
    const text = JSON.stringify(data);
    assert.ok(text.includes(PHONE.e164), `${page} JSON-LD lacks the phone`);
    if (page !== 'training.html') assert.equal(data['@graph'].filter(n => n['@type'] === 'ExerciseGym').length, 2);
    else assert.equal(data.hasOfferCatalog.itemListElement.length, PACKAGES.length);
  }
});

test('sitemap lists every indexable public page', () => {
  const sitemap = read('sitemap.xml');
  for (const page of PUBLIC.filter(name => name !== '404.html')) {
    const canonical = read(page).match(/<link rel="canonical" href="([^"]+)">/)[1];
    assert.ok(sitemap.includes(`<loc>${canonical}</loc>`), `${canonical} missing from sitemap.xml`);
  }
});

test('every class used by the public pages has CSS', () => {
  const css = read('assets/site.css') + read('assets/base.css');
  const ignore = new Set(['icon', 'js', 'reveal-ready', 'is-visible', 'is-scrolled', 'page-index', 'page-training', 'page-topics', 'page-gallery', 'page-contact', 'page-404']);
  for (const page of PUBLIC) {
    for (const [, list] of read(page).matchAll(/class="([^"]+)"/g)) {
      for (const name of list.split(/\s+/)) {
        if (ignore.has(name) || !name) continue;
        assert.ok(new RegExp(`\\.${name}(?![\\w-])`).test(css), `${page}: .${name} has no CSS rule`);
      }
    }
  }
});
