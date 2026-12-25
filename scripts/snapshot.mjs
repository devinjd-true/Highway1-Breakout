import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const BASE_PREFIX = '/Highway1-Breakout/';
const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1047b1-99ab-4211-b1ac-f2dd1fa19a33';

const roundArgIdx = process.argv.indexOf('--round');
const roundNum = roundArgIdx >= 0 ? process.argv[roundArgIdx + 1] : '1';
const outDir = path.join(ARTIFACT_DIR, `snapshots-round${roundNum}`);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.hdr': 'application/octet-stream',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = (req.url || '/').split('?')[0];
        if (!reqUrl.startsWith('/Highway1-Breakout')) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        let rel = reqUrl.slice('/Highway1-Breakout'.length);
        if (!rel || rel === '/') rel = '/index.html';
        const filePath = path.join(DIST_DIR, decodeURIComponent(rel));
        if (!filePath.startsWith(DIST_DIR)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not Found');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

const STAGES = [
  { name: 'garage', file: '01_garage_closeup.png', waitMs: 1200 },
  { name: 'sunset-curve', file: '02_sunset_curve.png', waitMs: 900 },
  { name: 'bixby-bridge', file: '03_bixby_bridge.png', waitMs: 900 },
  { name: 'drift-nitro', file: '04_drift_nitro.png', waitMs: 1200 },
  { name: 'neon-police', file: '05_neon_police.png', waitMs: 1400 },
  { name: 'pause-menu', file: '06_pause_menu.png', waitMs: 700 },
];

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        function tick() {
          if (++i >= count) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }),
    n
  );
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  console.log(`=== Capturing Visual Critique Round ${roundNum} -> ${outDir} ===`);

  const { server, port } = await startStaticServer();
  const url = `http://127.0.0.1:${port}${BASE_PREFIX}`;
  console.log(`Static dist server ready at ${url}`);

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  let browser;

  try {
    browser = await chromium.launch({
      executablePath: '/usr/bin/google-chrome',
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('  [LIVE CONSOLE ERR]', msg.text());
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      console.error('  [LIVE PAGE ERR]', String(err));
      pageErrors.push(String(err));
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('fonts.g')) {
        console.error('  [LIVE HTTP ERR]', res.status(), res.url());
        failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.isReady?.()), { timeout: 60000 });
    // Let initial GLBs, HDRI, and textures settle nicely
    await page.waitForTimeout(3000);
    await waitFrames(page, 3);

    for (const st of STAGES) {
      await page.evaluate((stageName) => window.__GAME_DEBUG__?.setStage(stageName), st.name);
      await page.waitForTimeout(st.waitMs);
      await waitFrames(page, 3);
      const outPath = path.join(outDir, st.file);
      await page.screenshot({ path: outPath, timeout: 45000 });
      const info = await page.evaluate(() => window.__GAME_DEBUG__?.getState?.());
      console.log(`  [SHOT] ${st.file} | state=${JSON.stringify(info)}`);
    }

    console.log('\n=== Telemetry Summary ===');
    console.log(`Console errors: ${consoleErrors.length}`);
    for (const e of consoleErrors) console.error('  CONSOLE ERR:', e);
    console.log(`Page errors: ${pageErrors.length}`);
    for (const e of pageErrors) console.error('  PAGE ERR:', e);
    console.log(`Failed requests (>=400): ${failedRequests.length}`);
    for (const r of failedRequests) console.error('  HTTP ERR:', r);

    if (failedRequests.length > 0 || pageErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
