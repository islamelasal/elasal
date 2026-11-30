# Elasal Boxing Academy — website & admin dashboard

Arabic (RTL) static website for **أكاديمية العسال للملاكمة**, an admin dashboard for members,
subscriptions, sessions, payments and expenses, and a member portal. Data lives in **Supabase**
(Postgres + Auth, protected by Row Level Security). Hosted on GitHub Pages from the root of `main`:
<https://elasal.github.io/academy/>.

> User guide (Arabic): [README.ar.md](README.ar.md) · Supabase setup (Arabic, step by step): [SUPABASE.ar.md](SUPABASE.ar.md)

## Quick start

```bash
npm install        # dev dependencies only (jsdom, fake-indexeddb, embedded-postgres, pg) — nothing ships to visitors
npm run serve      # http://localhost:8080/academy/  (applies the rules in _headers, like a real host)
npm run build      # regenerate the public HTML pages from src/ (commit the result)
npm test           # syntax check + unit, site-integrity and DOM tests (admin, member portal, public)
npm run test:sql   # runs supabase/schema.sql on a throw-away local PostgreSQL: RLS, RPCs, and the upgrade from the earlier draft schema
```

Before the dashboard works, run `supabase/schema.sql` once in the Supabase SQL Editor and create the
first admin — see [SUPABASE.ar.md](SUPABASE.ar.md). The dashboard needs a **secure context**
(`https://` or `http://localhost`); opening the files with `file://` will not work.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html`, `training.html`, `gallery.html`, `contact.html`, `404.html` | Public pages — **generated** by `npm run build`; do not edit by hand. |
| `src/site-data.mjs` | Verified public facts: phone, branches, WhatsApp messages, asset version. |
| `src/templates.mjs`, `src/pages.mjs` | Shared partials (header, footer, pricing, booking form, FAQ, JSON-LD) and page bodies. |
| `site.js` | Public progressive enhancement: scroll reveal, counters, WhatsApp booking form, copy-number, sticky header. Pages work fully without it. |
| `gallery.js` | Photo viewer on `gallery.html` (deep-linkable `#photo-N`). |
| `assets/site.css` | Public design system (dark cinematic theme, Alexandria display font, responsive, reduced-motion aware). |
| `admin.html` | Dashboard markup. All popups are native `<dialog>` elements. |
| `events.js` | Admin entry point. Dispatches `data-on{click,change,input,submit}="name"` to `ui.name` in `app.js` and registers the service worker. |
| `app.js` | Dashboard UI: sign-in, rendering, forms, dialogs, backups (download / upload old files / migrate the old on-device vault). |
| `account.html`, `account.js` | Member portal: a member signs in and sees only their own subscription, payments and attendance; password reset. |
| `db.js` | Supabase data layer shared by both pages: auth, paged reads, row ↔ state mapping, `admin_*` RPC calls, Arabic error messages. |
| `supabase-config.js` | Project URL and **publishable** key (public by design; RLS protects the data). |
| `supabase/schema.sql` | Tables, constraints, RLS policies, `admin_*` / portal functions, grants. Idempotent. |
| `assets/vendor/supabase.js` | Vendored supabase-js v2 UMD build (the CSP blocks CDNs). |
| `backup.js` | Password-encrypted backup files (same format as the old dashboard, so old files still open). |
| `model.js` | Pure, side-effect-free validation and helpers (`normalize`, `PACKAGES`, `parseNumber`, …). |
| `storage.js` | The old encrypted IndexedDB vault — kept only to migrate data saved by the previous local-only dashboard. |
| `finance.js` | Monthly report, member history and CSV exports. |
| `sw.js`, `manifest.webmanifest` | Offline support (network-first cache) and "add to home screen". |
| `scripts/build-pages.mjs` | Renders `src/` into the root HTML files. |
| `scripts/serve.mjs`, `scripts/bump-version.mjs` | Local dev server and cache-busting helper (bump also rebuilds pages). |
| `tests/` | `node:test` suites; `tests/fake-supabase.js` is an in-memory Supabase for the DOM tests, `tests/sql/` runs the real SQL on PostgreSQL. |

## Data & security model

* **Supabase** stores everything. The browser talks to it with the publishable key; every table has
  Row Level Security and the `anon` role has no table or function privileges at all:
  * visitors see only the static public site;
  * a member (auth user linked through `members.user_id`) can `SELECT` only their own member row,
    subscriptions, payments and attendance — never other members, expenses, settings, the audit log or
    the admin notes (kept in the separate `member_notes` table);
  * admins (`user_roles.role = 'admin'`, checked by the `SECURITY DEFINER` function `is_admin()`) have
    full CRUD. The last admin cannot be removed (trigger).
* Business writes go through `admin_*` SQL functions (`SECURITY INVOKER`, so RLS still applies):
  each one validates input, runs as a single transaction, and appends to the append-only `audit_log`
  with the same labels as `ACTIONS` in `model.js` (reports count attendance from it).
* **Subscriptions** are rows with `start_date`/`end_date` (end = expiry date; `validity_days` and
  `remaining` are generated columns), one `active` row per member (partial unique index). Renewing
  closes the current row as `renewed` and inserts a new one, so the history is kept; attendance rows
  are stored in `attendance`. Check constraints enforce end > start, sessions within range and
  paid ≤ price + carried debt.
* The dashboard keeps the familiar in-memory state shape (`db.js#loadState` maps rows to it, paging
  past PostgREST's 1 000-row limit), reloads after every write, refreshes every 2 minutes and on
  reconnect, and signs out after 5–60 idle minutes.
* **Importing old data:** «رفع نسخة احتياطية قديمة» accepts encrypted v1/v2 and plain legacy files,
  validates them with `normalize()`, then calls `admin_import_backup` in chunks. Import is idempotent
  (existing ids are skipped; old member ids are kept so QR codes stay valid), attendance is rebuilt
  from imported audit entries, and an optional replace mode wipes business data first. Data that was
  only in the old on-device vault can be migrated with the old password from the same browser.
* Sign-in is Supabase Auth email + password. Password reset links return to `account.html`
  (add it to Auth → URL Configuration → Redirect URLs).
* GitHub Pages **ignores `_headers`**. Pages therefore carry a `<meta>` CSP (no `unsafe-inline`;
  `connect-src` allows only `'self'` and the Supabase project) and `app.js`/`account.js` refuse to run
  inside a frame (clickjacking protection). `_headers` still applies on Cloudflare Pages/Netlify and with
  `npm run serve`. The service worker never caches cross-origin (Supabase) requests.

### Backup file format

```json
{"format": "elasal-encrypted-backup", "version": 2, "created_at": "…", "salt": "<b64>", "iv": "<b64>", "data": "<b64>"}
```

`data` is AES-GCM ciphertext (additional data `elasal-encrypted-backup:2`) of
`{"state": <state>, "archive": [<audit entries>]}`, keyed by PBKDF2 of the password that was active
chosen when the file was downloaded (files from the old dashboard use its vault password). Version 1
files (state only) and legacy plain JSON exports are still accepted on upload.

### State schema (v2)

`{schemaVersion: 2, members[], payments[], expenses[], audit[], managerPhoto, adminWhatsApp}` — see
`normalize()` in `model.js` for every field, type and limit. Money is validated and summed in
piasters to avoid floating-point drift.

## Changing things safely

* **Database changes:** edit `supabase/schema.sql` (keep it idempotent), run `npm run test:sql`, then
  run the file again in the Supabase SQL Editor. Keep `tests/fake-supabase.js` in step for the DOM tests.
* **Packages/prices:** edit `PACKAGES` in `model.js` only, then `npm run build`. The admin selects,
  the public price cards, "from" prices, FAQ answers and JSON-LD offers are all generated from it
  (the "best value" badge is the lowest price per session in each group). Existing members keep
  their recorded price unless the admin opts in while editing.
* **Public text, phone, branches:** edit `src/site-data.mjs` / `src/pages.mjs`, then `npm run build`.
  `tests/site.test.js` fails if a committed page is stale, a price drifts, an anchor/id/image is
  broken, a WhatsApp link targets the wrong number, or a CSS class is missing.
* **Deploying JS/CSS changes:** run `npm run bump` so every `?v=N` reference and the service-worker
  cache name change together. `tests/site.test.js` fails if versions drift.
* **New buttons/handlers:** add `data-onclick="myHandler"` in `admin.html` and `myHandler` to the
  `ui` object in `app.js`. The site tests verify every handler and every element id exists.
* No inline `style=""`, `<script>` or `on*=` attributes — the CSP blocks them (enforced by tests).
  The only inline `<script>` allowed is the non-executable `application/ld+json` structured data.

## Deployment

GitHub Pages serves the repository root of `main`. CI (`scripts/ci.yml`; move it to `.github/workflows/ci.yml` to enable it) runs `npm test`
and `npm run test:sql` on pushes and pull requests. `robots.txt`/`sitemap.xml` are provided for when the site moves to its
own domain; on a project page crawlers rely on the `noindex` meta tag in `admin.html`.

Note that GitHub Pages publishes **every committed file** (including `src/`, `tests/`, `package.json`).
None of them contain secrets (the Supabase key in `supabase-config.js` is the public publishable key;
never commit a `secret`/`service_role` key — a test guards against it). If you prefer to publish only the site files, switch Pages to
"GitHub Actions" as the source and deploy an artifact that excludes those folders
(`scripts/serve.mjs` already refuses to serve them locally).

### Public-site SEO & sharing

Each page has a canonical URL, Open Graph/Twitter tags with a 1200×630 `assets/og-image.jpg`, and
`ExerciseGym` + `SportsOrganization` JSON-LD per branch (`training.html` adds an `OfferCatalog` of
all packages). Images ship with explicit dimensions, `srcset` mobile variants, lazy loading below the
fold and a preloaded hero image.

## Licenses

Fonts: IBM Plex Sans Arabic (SIL OFL, `assets/fonts/OFL.txt`) and Alexandria 800 for headings
(SIL OFL, `assets/fonts/ALEXANDRIA-OFL.txt`). The atmosphere images `assets/atmos-*.webp` are
AI-generated decorative backgrounds and are never presented as photos of the academy. QR code: qrcode.js by davidshimjs
(MIT, `assets/QR-LICENSE.txt`). supabase-js v2.119.2 (MIT, `assets/vendor/supabase-js.LICENSE.txt`).
