import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const CARS_MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'cars-manifest.json');
const BASE_PREFIX = '/Highway1-Breakout/';
const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4d1047b1-99ab-4211-b1ac-f2dd1fa19a33';

const roundArgIdx = process.argv.indexOf('--round');
const roundNum = roundArgIdx >= 0 && process.argv[roundArgIdx + 1] ? process.argv[roundArgIdx + 1] : '1';
const outDir = path.join(ARTIFACT_DIR, `snapshots-swarm-round${roundNum}`);

const FALLBACK_CAR_IDS = [
  'ferrari_458',
  'porsche_911_4s',
  'porsche_930_turbo',
  'lamborghini_urus',
  'bmw_m5_f90',
  'bmw_m3_gtr',
  'datsun_240z',
];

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

async function buildStages() {
  let carEntries = [];
  try {
    const raw = JSON.parse(await fs.readFile(CARS_MANIFEST_PATH, 'utf8'));
    if (Array.isArray(raw.cars) && raw.cars.length > 0) {
      carEntries = raw.cars
        .filter((c) => c && typeof c.id === 'string' && c.id.trim())
        .map((c) => ({ id: c.id.trim(), sizeBytes: Number(c.sizeBytes) || 0 }));
      console.log(`Loaded ${carEntries.length} cars from public/assets/cars-manifest.json`);
    }
  } catch {
    // Graceful fallback when manifest is unavailable.
  }
  if (carEntries.length === 0) {
    carEntries = FALLBACK_CAR_IDS.map((id) => ({ id, sizeBytes: 0 }));
    console.log(`Fallback car list active (${carEntries.length} known IDs)`);
  }

  const carStages = carEntries.map((car, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const waitMs = car.sizeBytes > 6_000_000 ? 3400 : 2800;
    return {
      name: `car:${car.id}`,
      file: `${num}_car_${car.id}.png`,
      waitMs,
    };
  });

  const worldStartIdx = Math.max(8, carStages.length + 1);
  const worldDefs = [
    { name: 'spawn-plaza', slug: 'spawn_idle_plaza', waitMs: 2000 },
    { name: 'ignition-startup', slug: 'ignition_crank', waitMs: 1400 },
    { name: 'pch-wide', slug: 'pch_wide_highway', waitMs: 1800 },
    { name: 'bixby-bridge', slug: 'bigsur_bixby_sunset', waitMs: 2200 },
    { name: 'carmel-town', slug: 'carmel_village', waitMs: 2200 },
    { name: 'police-pursuit', slug: 'wanted_chase_neon', waitMs: 2600 },
    { name: 'pause-menu', slug: 'pause_menu', waitMs: 1200 },
  ];
  const worldStages = worldDefs.map((w, idx) => ({
    name: w.name,
    file: `${String(worldStartIdx + idx).padStart(2, '0')}_${w.slug}.png`,
    waitMs: w.waitMs,
  }));

  return [...carStages, ...worldStages];
}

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
  const stages = await buildStages();
  console.log(`=== Capturing Swarm Visual Critique Round ${roundNum} (${stages.length} shots) -> ${outDir} ===`);

  const { server, port } = await startStaticServer();
  const url = `http://127.0.0.1:${port}${BASE_PREFIX}`;
  console.log(`Static dist server ready at ${url}`);

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const invariantErrors = [];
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
    await page.waitForTimeout(3600);
    await waitFrames(page, 4);

    for (const st of stages) {
      await page.evaluate((stageName) => window.__GAME_DEBUG__?.setStage(stageName), st.name);
      await page.waitForTimeout(st.waitMs);
      await waitFrames(page, 4);
      const outPath = path.join(outDir, st.file);
      await page.screenshot({ path: outPath, timeout: 60000 });
      const info = await page.evaluate(() => window.__GAME_DEBUG__?.getState?.());
      console.log(`  [SHOT] ${st.file} | state=${JSON.stringify(info)}`);

      if (st.name === 'spawn-plaza') {
        if (
          info?.speedKmh !== 0 ||
          info?.ignitionState !== 'off' ||
          info?.wantedStars !== 0 ||
          info?.activePoliceCount !== 0
        ) {
          const msg = `[FAIL -> Worker 4] Spawn plaza invariant failed: ${JSON.stringify(info)}`;
          console.error(`  ${msg}`);
          invariantErrors.push(msg);
        } else {
          console.log('  [PASS] Spawn plaza: stationary, ignition OFF, 0 stars, 0 police');
        }
      }
      if (st.name === 'pause-menu' && info?.phase !== 'paused') {
        const msg = `[FAIL -> Worker 4/5] pause-menu stage did not enter phase="paused": ${JSON.stringify(info)}`;
        console.error(`  ${msg}`);
        invariantErrors.push(msg);
      }
    }

    console.log('\n=== Telemetry Summary ===');
    console.log(`Output directory:      ${outDir}`);
    console.log(`Screenshots captured:  ${stages.length}`);
    console.log(`Console errors:        ${consoleErrors.length}`);
    if (consoleErrors.length > 0) {
      consoleErrors.forEach((e, i) => console.log(`  console[${i}]: ${e}`));
    }
    console.log(`Page errors:           ${pageErrors.length}`);
    if (pageErrors.length > 0) {
      pageErrors.forEach((e, i) => console.log(`  pageerr[${i}]: ${e}`));
    }
    console.log(`Failed requests >=400: ${failedRequests.length}`);
    if (failedRequests.length > 0) {
      failedRequests.forEach((e, i) => console.log(`  http[${i}]: ${e}`));
    }
    console.log(`Invariant failures:    ${invariantErrors.length}`);
    if (invariantErrors.length > 0) {
      invariantErrors.forEach((e, i) => console.log(`  inv[${i}]: ${e}`));
    }

    if (failedRequests.length > 0 || pageErrors.length > 0 || invariantErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections?.();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
