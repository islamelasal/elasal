// Zero-dependency static server for local development: `npm run serve` → http://localhost:8080/academy/
// Serves the repository under the GitHub Pages path of ORIGIN (src/site-data.mjs) and applies the rules in `_headers`.
import {createServer} from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import {extname, join, normalize, resolve} from 'node:path';
import {ORIGIN} from '../src/site-data.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '0.0.0.0';
const base = new URL(ORIGIN).pathname;
// ALLOW_FRAMING=1 lets the site render inside an iframe preview (development only): it drops the
// anti-framing headers and marks pages so app.js skips its frame guard. Production never sets this.
const allowFraming = process.env.ALLOW_FRAMING === '1';
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml'
};

async function headerRules() {
  const rules = [];
  let current;
  for (const line of (await readFile(join(root, '_headers'), 'utf8')).split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push(current = {pattern: line.trim(), headers: {}});
    else if (current) {
      const index = line.indexOf(':');
      current.headers[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
  }
  return rules;
}
// Development-only files are never served (mirrors what a production deploy should expose).
const PRIVATE = new Set(['node_modules', 'tests', 'scripts', 'src', 'package.json', 'package-lock.json', '_headers']);
const matches = (pattern, path) => pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern;

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/' ) { response.writeHead(302, {Location: base}); return response.end(); }
  if (!url.pathname.startsWith(base)) { response.writeHead(404); return response.end('Not found'); }
  let path = decodeURIComponent(url.pathname.slice(base.length - 1));
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(root, path));
  const headers = {};
  for (const rule of await headerRules()) if (matches(rule.pattern, path)) Object.assign(headers, rule.headers);
  if (allowFraming) {
    delete headers['X-Frame-Options'];
    if (headers['Content-Security-Policy']) headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(/;\s*frame-ancestors[^;]*/, '');
  }
  try {
    if (!file.startsWith(root) || path.split('/').some(part => part.startsWith('.')) || PRIVATE.has(path.split('/')[1])) throw Error('forbidden');
    if (!(await stat(file)).isFile()) throw Error('not a file');
    let body = await readFile(file);
    if (allowFraming && extname(file) === '.html') {
      body = body.toString().replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n    <meta name="elasal-dev-allow-framing" content="1">');
    }
    response.writeHead(200, {...headers, 'Content-Type': types[extname(file)] || 'application/octet-stream'});
    response.end(body);
  } catch {
    response.writeHead(404, {...headers, 'Content-Type': types['.html']});
    response.end(await readFile(join(root, '404.html')));
  }
}).listen(port, host, () => console.log(`Elasal site: http://localhost:${port}${base}`));
