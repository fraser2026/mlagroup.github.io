import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outPath = path.join(root, 'tools', '_dossier-cover-preview.png');

async function loadPuppeteer() {
  const require = createRequire(path.join(root, 'package.json'));
  const candidates = [
    path.join(root, 'node_modules', 'puppeteer'),
    path.join(root, 'app', 'node_modules', 'puppeteer'),
    'puppeteer',
  ];
  for (const c of candidates) {
    try {
      return require(c);
    } catch {
      /* try next */
    }
  }
  throw new Error('puppeteer not found; install or use playwright');
}

const puppeteer = await loadPuppeteer();
const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 920, height: 1320, deviceScaleFactor: 2 });
  await page.goto('http://127.0.0.1:8766/dossier-template.html', {
    waitUntil: 'networkidle0',
    timeout: 90000,
  });
  await page.waitForSelector('.cover-swoosh');
  await page.waitForFunction(() => {
    const img = document.querySelector('.cover-swoosh');
    return img && img.complete && img.naturalWidth > 0;
  });

  const info = await page.evaluate(() => {
    const img = document.querySelector('.cover-swoosh');
    const c = document.querySelector('.cover');
    const ir = img.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    const overlap = Math.min(ir.bottom, cr.bottom) - Math.max(ir.top, cr.top);
    return {
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      complete: img.complete,
      src: img.currentSrc,
      swooshInCover: {
        top: +(ir.top - cr.top).toFixed(1),
        left: +(ir.left - cr.left).toFixed(1),
        width: +ir.width.toFixed(1),
        height: +ir.height.toFixed(1),
        bottom: +(ir.bottom - cr.top).toFixed(1),
      },
      cover: { width: +cr.width.toFixed(1), height: +cr.height.toFixed(1) },
      visibleOverlapPx: +overlap.toFixed(1),
    };
  });
  console.log(JSON.stringify(info, null, 2));

  const cover = await page.$('.cover');
  await cover.screenshot({ path: outPath, type: 'png' });
  console.log('wrote', outPath);
} finally {
  await browser.close();
}
