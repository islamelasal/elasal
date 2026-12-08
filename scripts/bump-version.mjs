// Bumps the cache-busting query (?v=N) on every local asset reference and the service worker cache name,
// then regenerates the public pages (their version lives in src/site-data.mjs).
// Usage: npm run bump  (then commit). tests/site.test.js fails if versions are inconsistent.
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';

// Tests import modules with the same ?v= so they share one module instance with app code.
const tests = (await readdir('tests')).filter(name => name.endsWith('.js')).map(name => 'tests/' + name);
// Every root script (they import each other with ?v=N) plus the hand-written pages and the tests.
const scripts = (await readdir('.')).filter(name => name.endsWith('.js'));
const files = ['admin.html', 'account.html', ...scripts, ...tests];
const current = Number((await readFile('admin.html', 'utf8')).match(/events\.js\?v=(\d+)/)[1]);
const next = current + 1;
for (const file of files) {
  const source = await readFile(file, 'utf8');
  const updated = source.replaceAll(`?v=${current}`, `?v=${next}`).replace(`elasal-v${current}'`, `elasal-v${next}'`);
  if (updated !== source) await writeFile(file, updated);
}
const dataFile = 'src/site-data.mjs';
const data = await readFile(dataFile, 'utf8');
await writeFile(dataFile, data.replace(/export const VERSION = \d+;/, `export const VERSION = ${next};`));
execFileSync(process.execPath, ['scripts/build-pages.mjs'], {stdio: 'inherit'});
console.log(`Asset version: v${current} → v${next}`);
