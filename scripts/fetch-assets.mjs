import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets');
const MIN_PLAYER_CAR_TRIS = 15000;

function countGlbTriangles(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  let tris = 0;
  for (const m of json.meshes || []) {
    for (const p of m.primitives || []) {
      if (p.indices !== undefined && json.accessors?.[p.indices]) {
        tris += Math.floor(json.accessors[p.indices].count / 3);
      } else if (p.attributes?.POSITION !== undefined && json.accessors?.[p.attributes.POSITION]) {
        tris += Math.floor(json.accessors[p.attributes.POSITION].count / 3);
      }
    }
  }
  return { tris, extras: json.asset?.extras || {}, meshes: (json.meshes || []).length };
}

function validateBuffer(buf, kind, category) {
  if (!buf || buf.length === 0) return { ok: false, reason: 'empty buffer' };
  switch (kind) {
    case 'glb': {
      if (buf.length < 2048) return { ok: false, reason: `too small (${buf.length}B)` };
      const magic = buf.toString('ascii', 0, 4);
      if (magic !== 'glTF') return { ok: false, reason: `bad glTF magic: ${magic}` };
      if (category === 'player-car') {
        const info = countGlbTriangles(buf);
        if (info.tris < MIN_PLAYER_CAR_TRIS) {
          return {
            ok: false,
            reason: `low-poly rejected (${info.tris} tris < ${MIN_PLAYER_CAR_TRIS} min)`,
          };
        }
        return { ok: true, tris: info.tris, meshes: info.meshes };
      }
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

async function fetchBufferWithFallback(urls, kind, category, label) {
  let lastErr = '';
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!res.ok) {
        lastErr = `HTTP ${res.status} from ${url}`;
        continue;
      }
      const buf = Buffer.from(new Uint8Array(await res.arrayBuffer()));
      const check = validateBuffer(buf, kind, category);
      if (!check.ok) {
        lastErr = `validation failed (${check.reason}) from ${url}`;
        continue;
      }
      return { buf, url, meta: check };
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
    // fallback CDN
  }
  if (fallbackUrl) urls.push(fallbackUrl);
  return urls;
}

async function ensureAsset(entry, manifest) {
  const fullPath = path.join(OUT_DIR, entry.dest);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });

  try {
    const existing = await fs.readFile(fullPath);
    const check = validateBuffer(existing, entry.kind, entry.category);
    if (check.ok) {
      const extra = check.tris ? ` | ${check.tris.toLocaleString()} tris` : '';
      console.log(`  [SKIP] ${entry.dest} (${(existing.length / 1024).toFixed(1)} KB${extra})`);
      manifest.push({
        path: `assets/${entry.dest.replace(/\\/g, '/')}`,
        kind: entry.kind,
        category: entry.category,
        realModel: entry.realModel,
        plate: entry.plate,
        tris: check.tris,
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
  const { buf, url, meta } = await fetchBufferWithFallback(urls, entry.kind, entry.category, entry.dest);
  await fs.writeFile(fullPath, buf);
  const extra = meta.tris ? ` | ${meta.tris.toLocaleString()} tris` : '';
  console.log(`  [OK]   ${entry.dest} (${(buf.length / 1024).toFixed(1)} KB${extra}) <- ${url}`);
  manifest.push({
    path: `assets/${entry.dest.replace(/\\/g, '/')}`,
    kind: entry.kind,
    category: entry.category,
    realModel: entry.realModel,
    plate: entry.plate,
    tris: meta.tris,
    license: entry.license,
    source: url,
    bytes: buf.length,
    cached: false,
  });
}

async function main() {
  console.log('=== Highway 1: Speed Breakout 2.0 — High-Poly Real Car Asset Pipeline ===');
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Remove deprecated boxy low-poly v1 player models if present
  for (const oldFile of ['cars/gtr.glb', 'cars/muscle_chassis.glb', 'cars/muscle_wheel.glb', 'cars/ferrari.glb']) {
    try {
      await fs.rm(path.join(OUT_DIR, oldFile), { force: true });
    } catch {
      // ignore
    }
  }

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

    // 7 Verified High-Poly Real-World Player Cars (ALL >= 15,000 triangles!)
    {
      dest: 'cars/ferrari_458.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'Ferrari 458 Italia',
      plate: '8FER458',
      license: 'MIT (three.js examples)',
      urls: [
        'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari.glb',
        'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r175/examples/models/gltf/ferrari.glb',
      ],
    },
    {
      dest: 'cars/porsche_911_4s.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'Porsche 911 Carrera 4S',
      plate: '7P9114S',
      license: 'CC-BY-SA-4.0 (Karol Miklas via Prajyot-Desai/AutoVerse)',
      urls: [
        'https://raw.githubusercontent.com/Prajyot-Desai/AutoVerse/main/public/models/porsche.glb',
        'https://cdn.jsdelivr.net/gh/Prajyot-Desai/AutoVerse@main/public/models/porsche.glb',
      ],
    },
    {
      dest: 'cars/porsche_930_turbo.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'Porsche 911 (930) Turbo',
      plate: '9P930TB',
      license: 'Open-source mirror (begmuhommet/car-configurator)',
      urls: [
        'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/porsche.glb',
        'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/porsche.glb',
      ],
    },
    {
      dest: 'cars/lamborghini_urus.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'Lamborghini Urus',
      plate: '8URUS65',
      license: 'CC-BY-NC-4.0 (Steven Grey via begmuhommet/car-configurator)',
      urls: [
        'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/lambargini.glb',
        'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/lambargini.glb',
      ],
    },
    {
      dest: 'cars/bmw_m5_f90.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'BMW M5 (F90)',
      plate: '8BMWM5F',
      license: 'CC-BY-NC-4.0 (Outlaw Games via SriramDivi1/BMW-Landing-Page)',
      urls: [
        'https://raw.githubusercontent.com/SriramDivi1/BMW-Landing-Page/main/public/assets/BMW3DHero/2018_bmw_m5.glb',
        'https://cdn.jsdelivr.net/gh/SriramDivi1/BMW-Landing-Page@main/public/assets/BMW3DHero/2018_bmw_m5.glb',
      ],
    },
    {
      dest: 'cars/bmw_m3_gtr.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'BMW M3 GTR (E46)',
      plate: '9M3GTRE',
      license: 'CC-BY-NC-SA-4.0 (OUTPISTON via Srinkk/bmw-drive-reveal)',
      urls: [
        'https://raw.githubusercontent.com/Srinkk/bmw-drive-reveal/main/public/models/bmw_car.glb',
        'https://cdn.jsdelivr.net/gh/Srinkk/bmw-drive-reveal@main/public/models/bmw_car.glb',
      ],
    },
    {
      dest: 'cars/datsun_240z.glb',
      kind: 'glb',
      category: 'player-car',
      realModel: 'Datsun 240Z',
      plate: '7Z240CA',
      license: 'Open-source mirror (begmuhommet/car-configurator)',
      urls: [
        'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/datsun.glb',
        'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/datsun.glb',
      ],
    },

    // Knockable roadside cones (CC0 Kenney)
    {
      dest: 'traffic/cone.glb',
      kind: 'glb',
      category: 'prop',
      license: 'CC0 1.0 (Kenney Car Kit)',
      urls: [`${kenneyBase}cone.glb`, `${kenneyFallback}cone.glb`],
    },
    {
      dest: 'traffic/Textures/colormap.png',
      kind: 'png',
      category: 'prop',
      license: 'CC0 1.0 (Kenney Car Kit)',
      urls: [`${kenneyBase}Textures/colormap.png`, `${kenneyFallback}Textures/colormap.png`],
    },

    // Poly Haven 1K PBR Textures (CC0)
    ...['asphalt_02', 'cliff_side', 'coast_sand_rocks_02'].flatMap((id) => {
      const short = id.split('_')[0];
      return [
        { map: 'Diffuse', suffix: 'diff', phSuffix: 'diff' },
        { map: 'nor_gl', suffix: 'nor', phSuffix: 'nor_gl' },
        { map: 'Rough', suffix: 'rough', phSuffix: 'rough' },
      ].map(({ map, suffix, phSuffix }) => ({
        dest: `textures/${short}_${suffix}.jpg`,
        kind: 'jpg',
        category: 'pbr-texture',
        license: `CC0 1.0 (Poly Haven: ${id})`,
        sourceNote: `https://polyhaven.com/a/${id}`,
        urls: [],
        resolve: () =>
          resolvePolyHavenUrl(
            id,
            map,
            '1k',
            'jpg',
            `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${id}/${id}_${phSuffix}_1k.jpg`
          ),
      }));
    }),

    // Poly Haven 1K HDRIs (CC0)
    {
      dest: 'hdri/sunset.hdr',
      kind: 'hdr',
      category: 'hdri',
      license: 'CC0 1.0 (Poly Haven: belfast_sunset_puresky)',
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
        version: '2.0.0',
        generatedAt: new Date().toISOString(),
        minPlayerCarTris: MIN_PLAYER_CAR_TRIS,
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
