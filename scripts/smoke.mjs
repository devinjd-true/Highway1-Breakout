import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const BASE_PREFIX = '/Highway1-Breakout/';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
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
        if (!filePath.startsWith(DIST_DIR + path.sep) && filePath !== DIST_DIR) {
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

async function waitFrames(page, n = 2) {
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

function assert(cond, worker, message) {
  if (!cond) {
    throw new Error(`[FAIL -> ${worker}] ${message}`);
  }
}

async function getState(page) {
  return page.evaluate(() => window.__GAME_DEBUG__?.getState?.());
}

async function stepSim(page, seconds) {
  const ok = await page.evaluate((sec) => {
    if (typeof window.__GAME_DEBUG__?.stepSim !== 'function') return false;
    window.__GAME_DEBUG__.stepSim(sec);
    return true;
  }, seconds);
  assert(ok, 'Worker 4', 'window.__GAME_DEBUG__.stepSim is missing (expected deterministic stepper)');
}

async function main() {
  console.log('=== Highway 1 Breakout 2.0 — Headless E2E Smoke Test ===');
  try {
    await fs.access(path.join(DIST_DIR, 'index.html'));
  } catch {
    throw new Error('[FAIL -> Coordinator] dist/index.html missing — run `npm run build` first');
  }

  const { server, port } = await startStaticServer();
  const url = `http://127.0.0.1:${port}${BASE_PREFIX}`;
  console.log(`Static dist server ready at ${url}`);

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const externalFontWarnings = [];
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

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        console.error('  [CONSOLE ERR]', text);
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => {
      const text = String(err);
      console.error('  [PAGE ERR]', text);
      pageErrors.push(text);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        if (res.url().includes('fonts.g')) {
          externalFontWarnings.push(`${res.status()} ${res.url()}`);
          console.warn('  [WARN FONT HTTP]', res.status(), res.url());
        } else {
          console.error('  [HTTP ERR]', res.status(), res.url());
          failedRequests.push(`${res.status()} ${res.url()}`);
        }
      }
    });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.isReady?.()), { timeout: 60000 });
    await waitFrames(page, 3);

    // 1. Enter Santa Monica Spawn Plaza
    console.log('\n[Test 1] Enter Santa Monica Spawn Plaza...');
    await page.evaluate(() => window.__GAME_DEBUG__?.setStage('spawn-plaza'));
    await waitFrames(page, 2);
    const spawn = await getState(page);
    console.log('  state:', JSON.stringify(spawn));
    assert(spawn?.speedKmh === 0, 'Worker 4', `Expected spawn speedKmh === 0, got ${spawn?.speedKmh}`);
    assert(
      spawn?.ignitionState === 'off',
      'Worker 4',
      `Expected spawn ignitionState === 'off', got ${spawn?.ignitionState}`
    );
    assert(spawn?.wantedStars === 0, 'Worker 4', `Expected spawn wantedStars === 0, got ${spawn?.wantedStars}`);
    assert(
      spawn?.activePoliceCount === 0,
      'Worker 4',
      `Expected spawn activePoliceCount === 0, got ${spawn?.activePoliceCount}`
    );
    console.log('  [PASS] Spawn Plaza stationary, ignition off, 0 stars, 0 police');

    // 2. Zero auto-creep check (1.2s real time with NO keys)
    console.log('\n[Test 2] Wait 1.2s with NO keys (zero auto-creep)...');
    await page.waitForTimeout(1200);
    await waitFrames(page, 2);
    const idle = await getState(page);
    console.log('  state:', JSON.stringify(idle));
    assert(idle?.speedKmh === 0, 'Worker 4', `Auto-creep detected! speedKmh=${idle?.speedKmh} after 1.2s idle`);
    assert(
      idle?.ignitionState === 'off',
      'Worker 4',
      `Unexpected ignition change while idle: ${idle?.ignitionState}`
    );
    console.log('  [PASS] Zero auto-creep confirmed');

    // 3. Hold KeyW -> verify cranking after 2 rAFs -> stepSim(2.2) -> running & > 12 km/h
    console.log('\n[Test 3] Hold KeyW (ignition cranking -> running -> speed > 12 km/h)...');
    await page.evaluate(() => window.focus());
    await page.keyboard.down('KeyW');
    await waitFrames(page, 2);
    let crankState = await getState(page);
    console.log('  state @ +2 rAF:', JSON.stringify(crankState));
    if (crankState?.ignitionState === 'off') {
      // Fallback micro-step in case rAF fired ahead of React frame commit
      await stepSim(page, 0.15);
      crankState = await getState(page);
      console.log('  state @ +stepSim(0.15):', JSON.stringify(crankState));
    }
    assert(
      crankState?.ignitionState === 'cranking',
      'Worker 4',
      `Expected ignitionState === 'cranking' on KeyW hold, got ${crankState?.ignitionState}`
    );
    console.log(`  [PASS] KeyW triggered cold-start crank (rpm=${crankState.rpm?.toFixed?.(3)})`);

    await stepSim(page, 2.2);
    const accelState = await getState(page);
    await page.keyboard.up('KeyW');
    console.log('  state @ +stepSim(2.2):', JSON.stringify(accelState));
    assert(
      accelState?.ignitionState === 'running',
      'Worker 4',
      `Expected ignitionState === 'running' after 2.2s throttle, got ${accelState?.ignitionState}`
    );
    assert(
      (accelState?.speedKmh ?? 0) > 12,
      'Worker 4',
      `Expected speedKmh > 12 after 2.2s throttle, got ${accelState?.speedKmh}`
    );
    console.log(`  [PASS] Ignition=running, speed=${accelState.speedKmh} km/h`);

    // 4. Trigger pedestrian hit -> wanted stars & police spawn
    console.log('\n[Test 4] triggerPedHit() -> wantedStars >= 1 & activePoliceCount >= 1...');
    await page.evaluate(() => window.__GAME_DEBUG__?.triggerPedHit());
    await waitFrames(page, 1);
    const chased = await getState(page);
    console.log('  state:', JSON.stringify(chased));
    assert(
      (chased?.wantedStars ?? 0) >= 1,
      'Worker 4',
      `Expected wantedStars >= 1 after triggerPedHit(), got ${chased?.wantedStars}`
    );
    assert(
      (chased?.activePoliceCount ?? 0) >= 1,
      'Worker 4',
      `Expected activePoliceCount >= 1 after triggerPedHit(), got ${chased?.activePoliceCount}`
    );
    console.log(`  [PASS] Wanted=${chased.wantedStars}★, CHP units=${chased.activePoliceCount}`);

    // 5. Escape police -> stepSim(1.5) -> isEscaping === true -> stepSim(11.0) -> wanted cleared
    console.log('\n[Test 5] escapePolice() -> stepSim(1.5) -> stepSim(11.0) -> wanted cleared...');
    await page.evaluate(() => window.__GAME_DEBUG__?.escapePolice());
    await stepSim(page, 1.5);
    const escaping = await getState(page);
    console.log('  state @ +stepSim(1.5):', JSON.stringify(escaping));
    assert(
      escaping?.isEscaping === true,
      'Worker 4',
      `Expected isEscaping === true after escapePolice() + 1.5s, got ${JSON.stringify(escaping)}`
    );
    console.log(`  [PASS] isEscaping=true, escapeTimer=${escaping.escapeTimer?.toFixed?.(2)}`);

    await stepSim(page, 11.0);
    await waitFrames(page, 1);
    const cleared = await getState(page);
    console.log('  state @ +stepSim(11.0):', JSON.stringify(cleared));
    assert(
      cleared?.wantedStars === 0,
      'Worker 4',
      `Wanted stars did not clear after 11.0s escape countdown! state=${JSON.stringify(cleared)}`
    );
    assert(
      cleared?.activePoliceCount === 0,
      'Worker 4',
      `Police did not despawn after 11.0s escape countdown! state=${JSON.stringify(cleared)}`
    );
    console.log('  [PASS] Wanted cleared (0★, 0 police)');

    // 6. Pause & unpause
    console.log('\n[Test 6] setPaused(true) / setPaused(false)...');
    await page.evaluate(() => window.__GAME_DEBUG__?.setPaused(true));
    await waitFrames(page, 1);
    const paused = await getState(page);
    console.log('  paused state:', JSON.stringify(paused));
    assert(paused?.phase === 'paused', 'Worker 4/5', `Expected phase === 'paused', got ${paused?.phase}`);

    await page.evaluate(() => window.__GAME_DEBUG__?.setPaused(false));
    await waitFrames(page, 1);
    const resumed = await getState(page);
    console.log('  resumed state:', JSON.stringify(resumed));
    assert(
      resumed?.phase === 'playing',
      'Worker 4/5',
      `Expected phase === 'playing' after unpause, got ${resumed?.phase}`
    );
    console.log('  [PASS] Pause/resume verified');

    // 7. Telemetry gates
    console.log('\n=== Telemetry Summary ===');
    console.log(`Console errors:        ${consoleErrors.length}`);
    console.log(`Page errors:           ${pageErrors.length}`);
    console.log(`Failed requests >=400: ${failedRequests.length}`);
    if (externalFontWarnings.length > 0) {
      console.log(`Font warnings (ext):   ${externalFontWarnings.length}`);
    }

    assert(consoleErrors.length === 0, 'All', `Found ${consoleErrors.length} console errors`);
    assert(pageErrors.length === 0, 'All', `Found ${pageErrors.length} page errors`);
    assert(failedRequests.length === 0, 'All', `Found ${failedRequests.length} HTTP >= 400 responses`);

    console.log('\nALL SMOKE TESTS PASSED.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections?.();
    server.close();
  }
}

main().catch((err) => {
  console.error('\n' + (err?.stack || err));
  process.exit(1);
});
