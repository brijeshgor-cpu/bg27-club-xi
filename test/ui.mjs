// The app in a real browser: every module loads, the start screen renders, a career starts and a club event can be
// answered from the home screen. Guards against a UI file that fails to parse (engine 6.3 shipped one: help.js).
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { createRequire } from 'module';
import { extname, join, normalize } from 'path';
import { fileURLToPath } from 'url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), SHOT = process.argv[2] || null;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = path.endsWith('/') ? path + 'index.html' : path;
  try { const body = await readFile(join(ROOT, file)); res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

let browser;
try {
  const { chromium } = createRequire(import.meta.url)('playwright');
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-act="newMenu"]', { timeout: 15000 }).catch(() => {});
  check(await page.locator('[data-act="newMenu"]').count() > 0, 'start screen renders');
  check(!errors.length, `no errors on load${errors.length ? `: ${errors.join(' | ')}` : ''}`);

  await page.locator('[data-act="newMenu"]').first().click();
  await page.locator('[data-act="ncPick"]').first().click();
  await page.locator('[data-act="startCareer"]').click();
  await page.waitForSelector('[data-act="playMenu"]', { timeout: 15000 }).catch(() => {});
  check(await page.locator('[data-act="playMenu"]').count() > 0, 'a new career reaches the home screen');

  // Raise an event and answer it from the home screen.
  await page.evaluate(async () => { const A = await import('./src/ui/app.js'), EV = await import('./src/core/events.js'); EV.raise(A.S.career, 'sponsor'); A.render(); });
  check(await page.locator('.evcard [data-act="evChoose"]').count() === 2, 'the event card shows its two choices');
  if (SHOT) await page.screenshot({ path: SHOT, fullPage: true });
  await page.locator('.evcard [data-act="evChoose"]').first().click();
  await page.waitForTimeout(300);
  const st = await page.evaluate(async () => { const A = await import('./src/ui/app.js'), EV = await import('./src/core/events.js'); const s = EV.eventState(A.S.career); return { pending: !!s.pending, log: s.log.length }; });
  check(!st.pending && st.log === 1 && await page.locator('.evcard').count() === 0, 'answering clears the card and logs the decision');
  for (const s of ['events', 'board']) { await page.evaluate(async k => { const A = await import('./src/ui/app.js'); A.S.sheet = { type: k }; A.render(); }, s); }
  check(!errors.length, `no errors while playing${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) { check(false, `browser run: ${e.message}`); }
finally { await browser?.close(); server.close(); }
console.log(fails ? `${fails} FAILED` : 'All UI checks passed');
process.exit(fails ? 1 : 0);
