// After `vite build`, fold the JS and CSS into one self-contained HTML file,
// dist/jpool-preview.html, that any host (or a claude.ai artifact) can serve as is.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const read = (f) => readFileSync(join(dist, f), 'utf8');
let html = read('index.html');

html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/g, (_, f) => `<style>${read(f)}</style>`);

let js = '';
html = html.replace(/<script type="module"[^>]*src="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/g, (_, f) => {
  js += read(f).replace(/<\/script/gi, '<\\/script');
  return '';
});
// The bundle goes last in <body>, so the page's own text shows before the library starts.
html = html.replace('</body>', () => `<script type="module">${js}</script>\n</body>`);

writeFileSync(join(dist, 'jpool-preview.html'), html);
console.log(`wrote dist/jpool-preview.html (${(html.length / 1024).toFixed(0)} KB)`);
