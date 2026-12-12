import { mark, markPath, colors } from '../cloudflare/src/og-brand.js';
import { BRAND_ASSET_VERSION, routePageMetadata, SITE_ORIGIN } from '../cloudflare/src/page-metadata.js';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { Resvg, initWasm } from '../cloudflare/node_modules/@resvg/resvg-wasm/index.mjs';

// Build-time only. Every public icon and social card is local and deterministic;
// request handlers never fetch artwork, load fonts, or generate these PNGs.
// The mark is the optical horizon-cut circle from docs/horizon-system.css.
const root = path => new URL('../' + path, import.meta.url);
const check = process.argv.includes('--check');
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const text = (x, y, value, size = 24, color = colors.black, weight = 400, extra = '') => `<text x="${x}" y="${y}" font-family="Token Horizon Sans" font-size="${size}" font-weight="${weight}" fill="${color}" ${extra}>${esc(value)}</text>`;
const rect = (x, y, width, height, fill, radius = 0, extra = '') => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" ${extra}/>`;
const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>\n`;
const icon = (size, rounded = false) => svg(size, size,
  rect(0, 0, size, size, colors.black, rounded ? size * .23 : 0)
  + mark(size * .15, size * .15, size * .7, colors.text));

const [wasm, ...fonts] = await Promise.all([
  'cloudflare/node_modules/@resvg/resvg-wasm/index_bg.wasm',
  'cloudflare/fonts/TokenHorizonSans-Regular.ttf',
  'cloudflare/fonts/TokenHorizonSans-SemiBold.ttf',
  'cloudflare/fonts/JetBrainsMono-Regular.ttf'
].map(path => readFile(root(path))));
await initWasm(wasm);
function raster(source) {
  const renderer = new Resvg(source, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: 'Token Horizon Sans' } });
  const image = renderer.render();
  try { return Buffer.from(image.asPng()); }
  finally { image.free(); renderer.free(); }
}
async function output(path, contents) {
  if (check) {
    assert.deepEqual(await readFile(root(path)), Buffer.from(contents), `${path} is stale. Run node scripts/build-brand-assets.mjs.`);
  } else await writeFile(root(path), contents);
  console.log(`${check ? 'Verified' : 'Built'} ${path} (${Buffer.byteLength(contents)} bytes)`);
}
function ico(images) {
  // PNG-backed ICO entries are supported by current desktop browsers and Windows.
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const at = 6 + index * 16;
    header[at] = size === 256 ? 0 : size; header[at + 1] = header[at];
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8); header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(image => image.png)]);
}

await output('docs/assets/favicon.svg', icon(64, true));
await output('docs/assets/safari-pinned-tab.svg', svg(24, 24, `<path d="${markPath}" fill="#000"/>`));
await output('docs/favicon-32x32.png', raster(icon(32, true)));
await output('docs/favicon-48x48.png', raster(icon(48, true)));
await output('docs/favicon.ico', ico([16, 32, 48, 64].map(size => ({ size, png: raster(icon(size, true)) }))));
for (const [path, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  await output('docs/' + path, raster(icon(size)));
}
await output('docs/site.webmanifest', JSON.stringify({
  id: './', name: 'Token Horizon', short_name: 'Token Horizon',
  description: 'Track AI token usage, costs and plan limits across coding tools and local models.',
  start_url: './', scope: './', display: 'browser', lang: 'en',
  background_color: colors.black, theme_color: colors.black,
  icons: [192, 512].map(size => ({ src: `./icon-${size}.png?v=${BRAND_ASSET_VERSION}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' }))
}, null, 2) + '\n');

// Keep copy inside the left half. The original art remains available without lettering.
const cards = [
  // file, manual icon, caption, title lines, artwork, horizontal position, width
  ['og', 'usage', 'Tokens, cost and plan limits', ['Track your', 'AI usage.'], 'totality', -48, 1248],
  ['og-models', 'models', 'Model catalog', ['Compare', 'AI models'], 'rings', 425, 924],
  ['og-providers', 'constellation', 'Model catalog', ['AI model', 'providers'], 'cluster', 448, 800],
  ['og-cheapest', 'pricing', 'Model catalog', ['Compare', 'token prices'], 'benchmark-results', 330, 1070],
  ['og-plans', 'limits', 'Model catalog', ['AI subscription', 'plans'], 'pricing-evidence', 426, 1016],
  ['og-docs', 'docs', 'Documentation', ['Set up', 'Token Horizon'], 'lunar-dawn', 70, 1150],
  ['og-blog', 'docs', 'Token Horizon Blog', ['Engineering', 'notes'], 'rings', 184, 1420],
  ['og-design', 'eclipse', 'Icons, type and artwork', ['Design system'], 'totality', 96, 1104],
  ['og-benchmarks', 'benchmarks', 'Evaluation reports', ['Model', 'benchmarks'], 'benchmark-results', 290, 1220],
  ['og-leaderboard', 'leaderboard', 'Community', ['AI usage', 'leaderboard'], 'tracking-tokens', 338, 1160],
  ['og-teams', 'crew', 'Community', ['Team', 'rankings'], 'cluster', 510, 690],
  ['og-leagues', 'twin-stars', 'Community', ['Usage', 'leagues'], 'lunar-dawn', 6, 1194],
  ['og-login', 'sign-in', 'Account', ['Sign in'], 'totality', -108, 1308],
  ['og-connect', 'mcp', 'Model Context Protocol', ['Connect', 'your tools'], 'context-injection', 240, 1130],
  ['og-workspace', 'privacy', 'Account', ['Your', 'workspace'], 'rings', 420, 795],
  ['og-context-injection', 'context', 'Context management', ['What belongs in', 'the next prompt?'], 'context-injection', 365, 1080],
  ['og-tracking-tokens', 'tokens', 'Token tracking', ['Why three requests', 'used 32,600 tokens'], 'tracking-tokens', 398, 946],
  ['og-benchmark-results', 'benchmarks', 'Benchmarks', ['Two models scored', '72.8%. Now what?'], 'benchmark-results', 420, 920],
  ['og-pricing-evidence', 'pricing', 'Pricing', ['How a subscription', 'ended up labelled free'], 'pricing-evidence', 486, 892],
  ['og-why-token-horizon', 'eclipse', 'Product', ['Why Token Horizon', 'exists'], 'why-token-horizon', 366, 1200],
];
const artFolder = 'token-horizon-design-system/assets/cosmos';
for (const [file, symbol, caption, lines, art, x, width] of cards) {
  const photo = ['totality', 'rings', 'lunar-dawn', 'cluster'].includes(art);
  const path = photo ? `${artFolder}/${art}.png` : `docs/assets/blog/${art}.png`;
  const url = photo ? `../design/assets/cosmos/${art}.png` : `blog/${art}.png`;
  const glyph = (await readFile(root(`token-horizon-design-system/assets/icons/${symbol}.svg`), 'utf8'))
    .replace(/<title>.*?<\/title>/, '').replace('width="24" height="24"', 'x="72" y="513" width="29" height="29"').replaceAll('currentColor', '#c3c3c3');
  const size = Math.min(96, Math.round(1120 / Math.max(...lines.map(line => line.length))));
  const words = lines.map((line, i) => text(68, 335 + (i - (lines.length - 1) / 2) * size, line, size, '#fafafa', 600, `letter-spacing="-${size * .019}"`)).join('');
  const source = svg(1200, 630, `<title>${esc(lines.join(' '))} · Token Horizon</title>
    <defs><linearGradient id="fade"><stop offset=".43"/><stop offset=".47" stop-opacity=".91"/><stop offset=".69" stop-opacity="0"/></linearGradient></defs>
    <rect width="1200" height="630" fill="#000"/>
    <image href="${url}" x="${x}" y="0" width="${width}" height="630" preserveAspectRatio="xMidYMid slice"/>
    <rect width="1200" height="630" fill="url(#fade)"/>
    ${mark(68, 68, 43, '#fff')}${text(123, 100, 'Token Horizon', 31, '#fff', 600, 'letter-spacing="-.5"')}
    ${words}
    ${glyph}${text(116, 536, caption, 26, '#c3c3c3')}`);
  const bytes = await readFile(root(path));
  const png = raster(source.replace(url, 'data:image/png;base64,' + bytes.toString('base64')));
  assert.equal(png.readUInt32BE(16), 1200, file);
  assert.equal(png.readUInt32BE(20), 630, file);
  assert.ok(png.length < 1024 * 1024, `${file} is larger than 1 MiB`);
  await output('docs/assets/' + file + '.svg', source);
  await output('docs/assets/' + file + '.png', png);
}

// Navigation within the dashboard must preserve the previews returned to crawlers.
const pages = {};
for (const view of ['leaderboard', 'models', 'teams', 'leagues', 'login', 'invite', 'dashboard', 'billing', 'settings', 'shared', 'cheapest', 'providers', 'plans']) {
  const path = ['cheapest', 'providers', 'plans'].includes(view) ? '/models?tab=' + view : '/leaderboard?view=' + view;
  const { title, description, url, image, alt } = routePageMetadata(new URL(path, SITE_ORIGIN));
  pages[view] = { title, description, url, image, alt };
}
const dashboard = 'docs/leaderboard.html';
const html = await readFile(root(dashboard), 'utf8');
const marker = /^const discoveryPages = .*?;$/m;
assert.match(html, marker);
await output(dashboard, html.replace(marker, () => `const discoveryPages = ${JSON.stringify(pages)};`));
