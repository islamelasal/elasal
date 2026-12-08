// Generates the public HTML pages from src/ (templates + site data + PACKAGES prices).
// Usage: npm run build   — then commit the generated *.html files.
// tests/site.test.js fails when a generated page is out of date.
import {writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PAGES} from '../src/pages.mjs';

export const renderAll = () => PAGES.map(({file, render}) => ({file, html: render()}));

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  for (const {file, html} of renderAll()) {
    await writeFile(fileURLToPath(new URL(file, root)), html);
    console.log('built', file);
  }
}
