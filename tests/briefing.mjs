#!/usr/bin/env node
// Morning Briefing test on the built site: the page lists the chapters, play starts the recording (or the device
// voice when an edition has none), chapters can be jumped to, pause works from the top bar, and nothing overflows.
// Playback is only asserted for an edition with a recording (a test browser has no voice to read with).
// Skips when the published data has no briefing yet.   node tests/briefing.mjs [--shots <dir>]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const data = JSON.parse(await readFile(join(root, 'radar-data.json'), 'utf8'));
if (!Array.isArray(data.briefings) || !data.briefings.length) { console.log('skip: no briefing in the data yet'); process.exit(0); }
let ranges = true; // false: a host that ignores range requests; chapters must still be reachable
const types = { '.html': 'text/html', '.json': 'application/json', '.mp3': 'audio/mpeg', '.xml': 'application/xml' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    const body = await readFile(join(root, path === '/' ? 'index.html' : path.replace(/\.\.+/g, '')));
    const head = { 'content-type': types[extname(path) || '.html'] || 'application/octet-stream', ...(ranges ? { 'accept-ranges': 'bytes' } : {}) };
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ''); // the player seeks with range requests, like on the real host
    if (m && ranges) { const a = +m[1], z = m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1; res.writeHead(206, { ...head, 'content-range': 'bytes ' + a + '-' + z + '/' + body.length }).end(body.subarray(a, z + 1)); return; }
    res.writeHead(200, head).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(0);
const url = 'http://127.0.0.1:' + server.address().port + '/';
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const exe = process.env.CHROMIUM_PATH;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
for (const [name, viewport, mobile, withRanges] of [['desktop', { width: 1440, height: 900 }, false, true], ['phone', { width: 390, height: 844 }, true, true], ['phone without range requests', { width: 390, height: 844 }, true, false]]) {
  ranges = withRanges;
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push(name + ': ' + e.message));
  await page.goto(url + '#morning');
  await page.waitForSelector('.mb-chap', { timeout: 15000 });
  const first = data.briefings[0], chapters = first.segments.length;
  check(await page.locator('.mb-chap').count() === chapters, name + ': expected ' + chapters + ' chapters');
  check((await page.locator('.mb-hero .title').textContent()) === first.title, name + ': title missing');
  check(await page.locator('#t-brief').isHidden(), name + ': top-bar control should be hidden before playing');
  if (shots) await page.screenshot({ path: join(shots, name.replace(/ /g, '-') + '-idle.png') });
  await page.locator('.mb-bar .primary').click();
  await page.waitForTimeout(400);
  if (!first.audio) { check(await page.locator('.mb-note').count() === 1, name + ': no note about the device voice'); await ctx.close(); continue; }
  await page.waitForSelector('.mb-chap.on', { timeout: 5000 });
  check(await page.locator('#t-brief').isVisible(), name + ': top-bar control should show while playing');
  check((await page.locator('.mb-bar .primary').getAttribute('aria-label')).startsWith('Pause'), name + ': play button should offer pause');
  if (chapters > 1) {
    await page.locator('.mb-go').nth(1).click();
    await page.waitForFunction(() => document.querySelectorAll('.mb-chap')[1].classList.contains('on'), null, { timeout: 5000 }).catch(() => problems.push(name + ': jumping to chapter 2 failed'));
  }
  await page.waitForTimeout(1500);
  if (chapters > 1) check(await page.evaluate(() => document.querySelectorAll('.mb-chap')[1].classList.contains('on')), name + ': the jump to chapter 2 did not hold (playback fell back to the start)');
  if (shots) await page.screenshot({ path: join(shots, name.replace(/ /g, '-') + '-playing.png') });
  await page.locator('#t-brief').click();
  check((await page.locator('.mb-bar .primary').getAttribute('aria-label')).startsWith('Play'), name + ': pause from the top bar failed');
  await page.locator('.mb-rate').click();
  check((await page.locator('.mb-rate').textContent()).startsWith('1,15'), name + ': speed did not change');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(overflow <= 0, name + ': horizontal overflow ' + overflow);
  await ctx.close();
}
await browser.close();
server.close();
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('ok: briefing test passed');
