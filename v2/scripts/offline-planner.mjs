import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPlanner } from './build-planner.mjs';

// Only package the allowlisted public build. Never read the household app or database.
const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
await buildPlanner(fileURLToPath(root), fileURLToPath(dist));
const read = name => readFileSync(new URL('plan/' + name, dist));
const inline = (name, mime) => 'data:' + mime + ';base64,' + read(name).toString('base64');

const js = read('planner.js').toString().replace('two-dinners.webp', inline('two-dinners.webp', 'image/webp'));
const css = read('planner.css').toString();
if (/<\/script/i.test(js) || /<\/style/i.test(css) || !js.includes('data:image/webp;base64,')) {
  throw new Error('Unexpected planner bundle. Check the script, styles and photo before exporting.');
}
const page = read('index.html').toString()
  .replace('./Vazirmatn.woff2', inline('Vazirmatn.woff2', 'font/woff2'))
  .replace('./Vazirmatn-Bold.woff2', inline('Vazirmatn-Bold.woff2', 'font/woff2'))
  .replace('<link rel="stylesheet" crossorigin href="./planner.css">', () => '<style>' + css + '</style>')
  .replace('<script type="module" crossorigin src="./planner.js"></script>', () => '<script type="module">' + js + '</script>');
if (/\.\/planner\.|two-dinners\.webp|Vazirmatn(-Bold)?\.woff2/.test(page) ||
    !page.includes(js) || !page.includes(css)) {
  throw new Error('The standalone planner still needs external assets.');
}
const output = new URL('pantry-pair.html', dist);
writeFileSync(output, page);
console.log('Offline planner saved to ' + fileURLToPath(output));
