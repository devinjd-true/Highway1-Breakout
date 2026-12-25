import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets');

function validateBuffer(buf, kind) {
  if (!buf || buf.length === 0) return { ok: false, reason: 'empty buffer' };
  switch (kind) {
    case 'glb': {
      if (buf.length < 2048) return { ok: false, reason: `too small (${buf.length}B)` };
      const magic = buf.toString('ascii', 0, 4);
      if (magic !== 'glTF') return { ok: false, reason: `bad glTF magic: ${magic}` };
      return { ok: true };
    }
    case 'hdr': {
      if (buf.length < 10240) return { ok: false, reason: `too small (${buf.length}B)` };
      const head = buf.toString('ascii', 0, 12);
      if (!head.startsWith('#?RADIANCE') && !head.startsWith('#?RGBE')) {
        return { ok: false, reason: `bad HDR header: ${head}` };
      }
      return { ok: true };
    }
    case 'jpg': {
      if (buf.length < 2048) return { ok: false, reason: `too small (${buf.length}B)` };
      if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return { ok: false, reason: 'bad JPEG magic bytes' };
      }
      return { ok: true };
    }
    case 'png': {
      if (buf.length < 1024) return { ok: false, reason: `too small (${buf.length}B)` };
      const sig = [0x89, 0x50, 0x4e, 0x47];
      if (!sig.every((b, i) => buf[i] === b)) {
        return { ok: false, reason: 'bad PNG magic bytes' };
      }
      return { ok: true };
    }
    case 'wasm': {
      if (buf.length < 10240) return { ok: false, reason: `too small (${buf.length}B)` };
      const sig = [0x00, 0x61, 0x73, 0x6d];
      if (!sig.every((b, i) => buf[i] === b)) {
        return { ok: false, reason: 'bad WASM magic bytes' };
      }
      return { ok: true };
    }
    case 'js': {
      if (buf.length < 1024) return { ok: false, reason: `too small (${buf.length}B)` };
      return { ok: true };
    }
    default:
      return { ok: buf.length > 0 };
  }
}

async function fetchBufferWithFallback(urls, kind, label) {
  let lastErr = '';
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
      if (!res.ok) {
        lastErr = `HTTP ${res.status} from ${url}`;
        continue;
      }
      const arr = new Uint8Array(await res.arrayBuffer());
      const buf = Buffer.from(arr);
      const check = validateBuffer(buf, kind);
      if (!check.ok) {
        lastErr = `validation failed (${check.reason}) from ${url}`;
        continue;
      }
      return { buf, url };
    } catch (err) {
      lastErr = `${err.message} from ${url}`;
    }
  }
  throw new Error(`[${label}] all URLs failed. Last error: ${lastErr}`);
}

async function resolvePolyHavenUrl(assetId, mapKey, resKey, ext, fallbackUrl) {
  const urls = [];
  try {
    const res = await fetch(`https://api.polyhaven.com/files/${assetId}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const data = await res.json();
      const url = data?.[mapKey]?.[resKey]?.[ext]?.url;
      if (url) urls.push(url);
    }
  } catch {
    // fall through to direct CDN fallback
  }
  if (fallbackUrl) urls.push(fallbackUrl);
  return urls;
}

async function ensureAsset(entry, manifest) {
  const fullPath = path.join(OUT_DIR, entry.dest);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });

  // Idempotent skip if already downloaded & valid
  try {
    const existing = await fs.readFile(fullPath);
    if (validateBuffer(existing, entry.kind).ok) {
      console.log(`  [SKIP] ${entry.dest} (${(existing.length / 1024).toFixed(1)} KB)`);
      manifest.push({
        path: `assets/${entry.dest.replace(/\\/g, '/')}`,
        kind: entry.kind,
        category: entry.category,
        license: entry.license,
        source: entry.sourceNote || entry.urls[0],
        bytes: existing.length,
        cached: true,
      });
      return;
    }
  } catch {
    // not present yet
  }

  const urls = typeof entry.resolve === 'function' ? await entry.resolve() : entry.urls;
  const { buf, url } = await fetchBufferWithFallback(urls, entry.kind, entry.dest);
  await fs.writeFile(fullPath, buf);
  console.log(`  [OK]   ${entry.dest} (${(buf.length / 1024).toFixed(1)} KB) <- ${url}`);
  manifest.push({
    path: `assets/${entry.dest.replace(/\\/g, '/')}`,
    kind: entry.kind,
    category: entry.category,
    license: entry.license,
    source: url,
    bytes: buf.length,
    cached: false,
  });
}

async function main() {
  console.log('=== Highway 1: Speed Breakout — Asset Pipeline ===');
  await fs.mkdir(OUT_DIR, { recursive: true });

  const dracoFiles = [
    { file: 'draco_decoder.wasm', kind: 'wasm' },
    { file: 'draco_decoder.js', kind: 'js' },
    { file: 'draco_wasm_wrapper.js', kind: 'js' },
  ];

  const kenneyBase =
    'https://raw.githubusercontent.com/CagriCatik/RaceTrack/main/assets/kenney_car-kit/Models/GLB%20format/';
  const kenneyFallback =
    'https://cdn.jsdelivr.net/gh/CagriCatik/RaceTrack@main/assets/kenney_car-kit/Models/GLB%20format/';

  const entries = [
    // Draco decoders
    ...dracoFiles.map(({ file, kind }) => ({
      dest: `draco/${file}`,
      kind,
      category: 'draco',
      license: 'Apache-2.0',
      urls: [
        `https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/jsm/libs/draco/gltf/${file}`,
        `https://cdn.jsdelivr.net/gh/mrdoob/three.js@r175/examples/jsm/libs/draco/gltf/${file}`,
      ],
    })),

    // Player sports cars
    {
      dest: 'cars/ferrari.glb',
      kind: 'glb',
      category: 'player-car',
      license: 'MIT (three.js examples)',
      urls: [
        'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari.glb',
        'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r175/examples/models/gltf/ferrari.glb',
      ],
    },
    {
      dest: 'cars/ferrari_ao.png',
      kind: 'png',
      category: 'player-car',
      license: 'MIT (three.js examples)',
      urls: [
        'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari_ao.png',
        'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r175/examples/models/gltf/ferrari_ao.png',
      ],
    },
    {
      dest: 'cars/gtr.glb',
      kind: 'glb',
      category: 'player-car',
      license: 'Open-source Godot Arcade Car repo',
      urls: [
        'https://raw.githubusercontent.com/lucasthomaz97/Godot-Arcade-Car/main/assets/Nissan%20GTR.glb',
        'https://cdn.jsdelivr.net/gh/lucasthomaz97/Godot-Arcade-Car@main/assets/Nissan%20GTR.glb',
      ],
    },
    {
      dest: 'cars/muscle_chassis.glb',
      kind: 'glb',
      category: 'player-car',
      license: 'CC-BY-4.0 (Alexus16 via pmndrs/racing-game)',
      urls: [
        'https://raw.githubusercontent.com/pmndrs/racing-game/main/public/models/chassis-draco.glb',
        'https://cdn.jsdelivr.net/gh/pmndrs/racing-game@main/public/models/chassis-draco.glb',
      ],
    },
    {
      dest: 'cars/muscle_wheel.glb',
      kind: 'glb',
      category: 'player-car',
      license: 'CC-BY-4.0 (pmndrs/racing-game)',
      urls: [
        'https://raw.githubusercontent.com/pmndrs/racing-game/main/public/models/wheel-draco.glb',
        'https://cdn.jsdelivr.net/gh/pmndrs/racing-game@main/public/models/wheel-draco.glb',
      ],
    },

    // Traffic, police & destructible props (CC0 Kenney Car Kit)
    ...['police.glb', 'sedan.glb', 'suv.glb', 'truck.glb', 'van.glb', 'taxi.glb', 'cone.glb'].map(
      (file) => ({
        dest: `traffic/${file}`,
        kind: 'glb',
        category: file === 'police.glb' ? 'police' : file === 'cone.glb' ? 'prop' : 'traffic',
        license: 'CC0 1.0 (Kenney Car Kit)',
        urls: [`${kenneyBase}${file}`, `${kenneyFallback}${file}`],
      })
    ),
    {
      dest: 'traffic/Textures/colormap.png',
      kind: 'png',
      category: 'traffic',
      license: 'CC0 1.0 (Kenney Car Kit)',
      urls: [`${kenneyBase}Textures/colormap.png`, `${kenneyFallback}Textures/colormap.png`],
    },

    // Poly Haven 1K PBR Textures (CC0)
    {
      dest: 'textures/asphalt_diff.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: asphalt_02)',
      sourceNote: 'https://polyhaven.com/a/asphalt_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'asphalt_02',
          'Diffuse',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_diff_1k.jpg'
        ),
    },
    {
      dest: 'textures/asphalt_nor.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: asphalt_02)',
      sourceNote: 'https://polyhaven.com/a/asphalt_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'asphalt_02',
          'nor_gl',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_nor_gl_1k.jpg'
        ),
    },
    {
      dest: 'textures/asphalt_rough.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: asphalt_02)',
      sourceNote: 'https://polyhaven.com/a/asphalt_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'asphalt_02',
          'Rough',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_rough_1k.jpg'
        ),
    },
    {
      dest: 'textures/cliff_diff.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: cliff_side)',
      sourceNote: 'https://polyhaven.com/a/cliff_side',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'cliff_side',
          'Diffuse',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_diff_1k.jpg'
        ),
    },
    {
      dest: 'textures/cliff_nor.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: cliff_side)',
      sourceNote: 'https://polyhaven.com/a/cliff_side',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'cliff_side',
          'nor_gl',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_nor_gl_1k.jpg'
        ),
    },
    {
      dest: 'textures/cliff_rough.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: cliff_side)',
      sourceNote: 'https://polyhaven.com/a/cliff_side',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'cliff_side',
          'Rough',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_rough_1k.jpg'
        ),
    },
    {
      dest: 'textures/coast_diff.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: coast_sand_rocks_02)',
      sourceNote: 'https://polyhaven.com/a/coast_sand_rocks_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'coast_sand_rocks_02',
          'Diffuse',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_rocks_02/coast_sand_rocks_02_diff_1k.jpg'
        ),
    },
    {
      dest: 'textures/coast_nor.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: coast_sand_rocks_02)',
      sourceNote: 'https://polyhaven.com/a/coast_sand_rocks_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'coast_sand_rocks_02',
          'nor_gl',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_rocks_02/coast_sand_rocks_02_nor_gl_1k.jpg'
        ),
    },
    {
      dest: 'textures/coast_rough.jpg',
      kind: 'jpg',
      category: 'pbr-texture',
      license: 'CC0 1.0 (Poly Haven: coast_sand_rocks_02)',
      sourceNote: 'https://polyhaven.com/a/coast_sand_rocks_02',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'coast_sand_rocks_02',
          'Rough',
          '1k',
          'jpg',
          'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_rocks_02/coast_sand_rocks_02_rough_1k.jpg'
        ),
    },

    // Poly Haven 1K Coastal HDRIs (CC0)
    {
      dest: 'hdri/sunset.hdr',
      kind: 'hdr',
      category: 'hdri',
      license: 'CC0 1.0 (Poly Haven: belfast_sunset_puresky)',
      sourceNote: 'https://polyhaven.com/a/belfast_sunset_puresky',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'belfast_sunset_puresky',
          'hdri',
          '1k',
          'hdr',
          'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/belfast_sunset_puresky_1k.hdr'
        ),
    },
    {
      dest: 'hdri/noon.hdr',
      kind: 'hdr',
      category: 'hdri',
      license: 'CC0 1.0 (Poly Haven: kloofendal_48d_partly_cloudy_puresky)',
      sourceNote: 'https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'kloofendal_48d_partly_cloudy_puresky',
          'hdri',
          '1k',
          'hdr',
          'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr'
        ),
    },
    {
      dest: 'hdri/neon.hdr',
      kind: 'hdr',
      category: 'hdri',
      license: 'CC0 1.0 (Poly Haven: blue_lagoon_night)',
      sourceNote: 'https://polyhaven.com/a/blue_lagoon_night',
      urls: [],
      resolve: () =>
        resolvePolyHavenUrl(
          'blue_lagoon_night',
          'hdri',
          '1k',
          'hdr',
          'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/blue_lagoon_night_1k.hdr'
        ),
    },
  ];

  const manifest = [];
  let failed = 0;
  for (const entry of entries) {
    try {
      await ensureAsset(entry, manifest);
    } catch (err) {
      failed++;
      console.error(`  [FAIL] ${entry.dest}: ${err.message}`);
    }
  }

  const totalBytes = manifest.reduce((sum, a) => sum + a.bytes, 0);
  await fs.writeFile(
    path.join(OUT_DIR, 'manifest.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        totalFiles: manifest.length,
        totalBytes,
        assets: manifest,
      },
      null,
      2
    )
  );

  console.log(
    `\n=== Done: ${manifest.length}/${entries.length} assets verified (${(
      totalBytes /
      (1024 * 1024)
    ).toFixed(2)} MB total), ${failed} failed ===`
  );
  if (failed > 0) process.exit(1);
}

main();
