import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'scripts', 'raw-cars');
const UNPACKED_DIR = path.join(RAW_DIR, '_unpacked');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'cars');
const MANIFEST_OUT = path.join(ROOT, 'public', 'assets', 'cars-manifest.json');
const BLENDER_SCRIPT = path.join(ROOT, 'scripts', 'blender', 'polish_cars.py');
const BLENDER_META = path.join(RAW_DIR, '_blender_meta.json');
const MIN_PLAYER_CAR_TRIS = 15000;
const ALL_PAINTS = ['rosso', 'pacific', 'obsidian', 'sunset', 'pearl'];

// Set to false via --no-draco if testing uncompressed output
const USE_DRACO = !process.argv.includes('--no-draco');

const CARS = [
  {
    id: 'ferrari_458',
    brand: 'Ferrari',
    model: '458 Italia',
    name: 'Ferrari 458 Italia',
    year: 2015,
    subtitle: '4.5L NA V8 · 中置后驱海岸超跑',
    tag: 'SUPERCAR',
    plate: '8FER458',
    defaultPaint: 'rosso',
    specs: {
      hp: 562,
      topSpeedKmh: 325,
      topSpeedMs: 91,
      accel: 94,
      drift: 88,
      handling: 96,
      mass: 1.0,
      accelRate: 25.0,
      brakeRate: 44,
      grip: 12.2,
      driftGrip: 4.6,
      nitroBonus: 18,
    },
    sourceAttribution: 'MIT (three.js examples)',
    urls: [
      'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari.glb',
      'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r175/examples/models/gltf/ferrari.glb',
    ],
  },
  {
    id: 'porsche_911_4s',
    brand: 'Porsche',
    model: '911 Carrera 4S',
    name: 'Porsche 911 Carrera 4S',
    year: 2020,
    subtitle: '3.0L H6 双涡轮 · 全轮驱动 GT 标杆',
    tag: 'SPORTS GT',
    plate: '7P9114S',
    defaultPaint: 'pearl',
    specs: {
      hp: 443,
      topSpeedKmh: 308,
      topSpeedMs: 86,
      accel: 92,
      drift: 86,
      handling: 97,
      mass: 1.06,
      accelRate: 24.5,
      brakeRate: 44,
      grip: 13.0,
      driftGrip: 4.8,
      nitroBonus: 17,
    },
    sourceAttribution: 'CC-BY-SA-4.0 (Karol Miklas via Prajyot-Desai/AutoVerse)',
    urls: [
      'https://raw.githubusercontent.com/Prajyot-Desai/AutoVerse/main/public/models/porsche.glb',
      'https://cdn.jsdelivr.net/gh/Prajyot-Desai/AutoVerse@main/public/models/porsche.glb',
    ],
  },
  {
    id: 'porsche_930_turbo',
    brand: 'Porsche',
    model: '911 (930) Turbo',
    name: 'Porsche 911 (930) Turbo',
    year: 1975,
    subtitle: '风冷涡轮传奇 · 经典鲸尾宽体',
    tag: 'CLASSIC',
    plate: '9P930TB',
    defaultPaint: 'obsidian',
    specs: {
      hp: 260,
      topSpeedKmh: 285,
      topSpeedMs: 79,
      accel: 82,
      drift: 94,
      handling: 88,
      mass: 0.94,
      accelRate: 21.5,
      brakeRate: 38,
      grip: 10.6,
      driftGrip: 3.9,
      nitroBonus: 17,
    },
    sourceAttribution: 'Open-source mirror (begmuhommet/car-configurator)',
    urls: [
      'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/porsche.glb',
      'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/porsche.glb',
    ],
  },
  {
    id: 'lamborghini_urus',
    brand: 'Lamborghini',
    model: 'Urus',
    name: 'Lamborghini Urus',
    year: 2022,
    subtitle: '4.0L V8 双涡轮 · 旗舰超级 SUV',
    tag: 'SUPER SUV',
    plate: '8URUS65',
    defaultPaint: 'sunset',
    specs: {
      hp: 641,
      topSpeedKmh: 305,
      topSpeedMs: 85,
      accel: 90,
      drift: 80,
      handling: 86,
      mass: 1.55,
      accelRate: 23.8,
      brakeRate: 40,
      grip: 11.4,
      driftGrip: 4.5,
      nitroBonus: 17,
    },
    sourceAttribution: 'CC-BY-NC-4.0 (Steven Grey via begmuhommet/car-configurator)',
    urls: [
      'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/lambargini.glb',
      'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/lambargini.glb',
    ],
  },
  {
    id: 'bmw_m5_f90',
    brand: 'BMW',
    model: 'M5 (F90)',
    name: 'BMW M5 (F90)',
    year: 2018,
    subtitle: '4.4L 双涡轮 V8 · M xDrive 西装暴徒',
    tag: 'SPORTS SEDAN',
    plate: '8BMWM5F',
    defaultPaint: 'pacific',
    specs: {
      hp: 600,
      topSpeedKmh: 305,
      topSpeedMs: 85,
      accel: 93,
      drift: 90,
      handling: 90,
      mass: 1.38,
      accelRate: 24.4,
      brakeRate: 41,
      grip: 11.8,
      driftGrip: 4.2,
      nitroBonus: 18,
    },
    sourceAttribution: 'CC-BY-NC-4.0 (Outlaw Games via SriramDivi1/BMW-Landing-Page)',
    urls: [
      'https://raw.githubusercontent.com/SriramDivi1/BMW-Landing-Page/main/public/assets/BMW3DHero/2018_bmw_m5.glb',
      'https://cdn.jsdelivr.net/gh/SriramDivi1/BMW-Landing-Page@main/public/assets/BMW3DHero/2018_bmw_m5.glb',
    ],
  },
  {
    id: 'bmw_m3_gtr',
    brand: 'BMW',
    model: 'M3 GTR (E46)',
    name: 'BMW M3 GTR (E46)',
    year: 2005,
    subtitle: '4.0L 赛车 V8 · 经典赛道宽体原型',
    tag: 'RACE GT',
    plate: '9M3GTRE',
    defaultPaint: 'pacific',
    specs: {
      hp: 493,
      topSpeedKmh: 316,
      topSpeedMs: 88,
      accel: 92,
      drift: 95,
      handling: 95,
      mass: 1.02,
      accelRate: 24.8,
      brakeRate: 43,
      grip: 12.6,
      driftGrip: 4.1,
      nitroBonus: 19,
    },
    sourceAttribution: 'CC-BY-NC-SA-4.0 (OUTPISTON via Srinkk/bmw-drive-reveal)',
    urls: [
      'https://raw.githubusercontent.com/Srinkk/bmw-drive-reveal/main/public/models/bmw_car.glb',
      'https://cdn.jsdelivr.net/gh/Srinkk/bmw-drive-reveal@main/public/models/bmw_car.glb',
    ],
  },
  {
    id: 'datsun_240z',
    brand: 'Datsun',
    model: '240Z (Fairlady Z)',
    name: 'Datsun 240Z (Fairlady Z)',
    year: 1971,
    subtitle: '直六经典湾岸跑车 · 轻盈丝滑甩尾',
    tag: 'JDM CLASSIC',
    plate: '7Z240CA',
    defaultPaint: 'sunset',
    specs: {
      hp: 151,
      topSpeedKmh: 265,
      topSpeedMs: 74,
      accel: 76,
      drift: 97,
      handling: 90,
      mass: 0.85,
      accelRate: 19.5,
      brakeRate: 36,
      grip: 10.2,
      driftGrip: 3.5,
      nitroBonus: 18,
    },
    sourceAttribution: 'Open-source mirror (begmuhommet/car-configurator)',
    urls: [
      'https://raw.githubusercontent.com/begmuhommet/car-configurator/main/public/models/datsun.glb',
      'https://cdn.jsdelivr.net/gh/begmuhommet/car-configurator@main/public/models/datsun.glb',
    ],
  },
];

function parseGlbInfo(buf) {
  if (!buf || buf.length < 2048) return { ok: false, reason: `too small (${buf?.length || 0}B)` };
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') return { ok: false, reason: `bad magic: ${magic}` };
  const version = buf.readUInt32LE(4);
  if (version !== 2) return { ok: false, reason: `unsupported glTF version: ${version}` };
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
  const exts = json.extensionsUsed || [];
  const hasDraco = exts.includes('KHR_draco_mesh_compression');
  const matNames = (json.materials || []).map((m) => m.name || '');
  const isPolished = matNames.includes('mat_body_paint');
  return { ok: true, tris, hasDraco, isPolished, exts, matNames };
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function downloadCar(car) {
  let lastErr = '';
  for (const url of car.urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) {
        lastErr = `HTTP ${res.status} from ${url}`;
        continue;
      }
      const buf = Buffer.from(new Uint8Array(await res.arrayBuffer()));
      const info = parseGlbInfo(buf);
      if (!info.ok) {
        lastErr = `validation failed (${info.reason}) from ${url}`;
        continue;
      }
      if (info.tris < MIN_PLAYER_CAR_TRIS) {
        lastErr = `low-poly rejected (${info.tris} tris < ${MIN_PLAYER_CAR_TRIS}) from ${url}`;
        continue;
      }
      return { buf, info, url };
    } catch (err) {
      lastErr = `${err.message} from ${url}`;
    }
  }
  throw new Error(`[${car.id}] all download URLs failed: ${lastErr}`);
}

async function ensureRawCar(car) {
  const rawPath = path.join(RAW_DIR, `${car.id}.glb`);
  if (await fileExists(rawPath)) {
    const buf = await fs.readFile(rawPath);
    const info = parseGlbInfo(buf);
    if (info.ok && info.tris >= MIN_PLAYER_CAR_TRIS) {
      console.log(`  [RAW CACHED] ${car.id}.glb (${(buf.length / 1024).toFixed(1)} KB | ${info.tris.toLocaleString()} tris)`);
      return rawPath;
    }
    console.warn(`  [RAW INVALID] ${car.id}.glb (${info.reason || `${info.tris} tris`}), refreshing...`);
  }

  // Prefer copying an existing unpolished copy from public/assets/cars/ if present
  const pubPath = path.join(OUT_DIR, `${car.id}.glb`);
  if (await fileExists(pubPath)) {
    const buf = await fs.readFile(pubPath);
    const info = parseGlbInfo(buf);
    if (info.ok && info.tris >= MIN_PLAYER_CAR_TRIS && !info.isPolished) {
      await fs.writeFile(rawPath, buf);
      console.log(`  [RAW COPIED] ${car.id}.glb from public/assets/cars (${(buf.length / 1024).toFixed(1)} KB | ${info.tris.toLocaleString()} tris)`);
      return rawPath;
    }
  }

  const { buf, info, url } = await downloadCar(car);
  await fs.writeFile(rawPath, buf);
  console.log(`  [RAW DOWNLOADED] ${car.id}.glb (${(buf.length / 1024).toFixed(1)} KB | ${info.tris.toLocaleString()} tris) <- ${url}`);
  return rawPath;
}

async function runGltfTransform(args) {
  const { stdout, stderr } = await execFileAsync('npx', ['--no-install', 'gltf-transform', ...args], {
    cwd: ROOT,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { stdout, stderr };
}

async function unpackForBlender(car, rawPath) {
  const unpackedPath = path.join(UNPACKED_DIR, `${car.id}.glb`);
  const rawStat = await fs.stat(rawPath);
  if (await fileExists(unpackedPath)) {
    const unpStat = await fs.stat(unpackedPath);
    if (unpStat.mtimeMs >= rawStat.mtimeMs) {
      const check = parseGlbInfo(await fs.readFile(unpackedPath));
      if (check.ok && !check.hasDraco && check.tris >= MIN_PLAYER_CAR_TRIS) {
        return unpackedPath;
      }
    }
  }
  await runGltfTransform(['copy', rawPath, unpackedPath]);
  return unpackedPath;
}

async function optimizePolishedGlb(car) {
  const srcPath = path.join(OUT_DIR, `${car.id}.glb`);
  const tmp1 = path.join(RAW_DIR, `_${car.id}_step1.glb`);
  const tmp2 = path.join(RAW_DIR, `_${car.id}_step2.glb`);
  const tmp3 = path.join(RAW_DIR, `_${car.id}_step3.glb`);
  const tmp4 = path.join(RAW_DIR, `_${car.id}_opt.glb`);

  try {
    await runGltfTransform(['dedup', srcPath, tmp1]);
    await runGltfTransform(['prune', tmp1, tmp2]);
    await runGltfTransform(['resize', '--width', '1024', '--height', '1024', tmp2, tmp3]);
    // Compress embedded textures to WebP while preserving small normal/decal fidelity
    await runGltfTransform(['webp', '--quality', '86', tmp3, tmp4]);

    let finalTemp = tmp4;
    if (USE_DRACO) {
      const tmpDraco = path.join(RAW_DIR, `_${car.id}_draco.glb`);
      await runGltfTransform(['draco', '--method', 'edgebreaker', '--quantize-position', '14', '--quantize-normal', '10', tmp4, tmpDraco]);
      finalTemp = tmpDraco;
    }

    const optBuf = await fs.readFile(finalTemp);
    const info = parseGlbInfo(optBuf);
    if (!info.ok || info.tris < MIN_PLAYER_CAR_TRIS) {
      throw new Error(`[${car.id}] optimized GLB failed check: ${JSON.stringify(info)}`);
    }

    const origBytes = (await fs.stat(srcPath)).size;
    await fs.writeFile(srcPath, optBuf);
    console.log(
      `  [OPT] ${car.id}.glb: ${(origBytes / 1024).toFixed(1)} KB -> ${(optBuf.length / 1024).toFixed(1)} KB | ` +
        `${info.tris.toLocaleString()} tris | draco=${info.hasDraco}`
    );
    return { sizeBytes: optBuf.length, glbTris: info.tris, hasDraco: info.hasDraco };
  } finally {
    for (const p of [tmp1, tmp2, tmp3, tmp4, path.join(RAW_DIR, `_${car.id}_draco.glb`)]) {
      await fs.rm(p, { force: true }).catch(() => {});
    }
  }
}

async function main() {
  console.log(`=== Highway 1 Breakout 2.0 — Car Asset & Blender Polish Pipeline (draco=${USE_DRACO}) ===`);
  await fs.mkdir(RAW_DIR, { recursive: true });
  await fs.mkdir(UNPACKED_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  // 1) Cache raw high-poly GLBs (never overwrite raw cache with polished outputs!)
  for (const car of CARS) {
    const rawPath = await ensureRawCar(car);
    await unpackForBlender(car, rawPath);
  }

  // 2) Run headless Blender 4.0 polish pipeline
  console.log('\n--- Running headless Blender 4.0 polish_cars.py ---');
  const { stdout, stderr } = await execFileAsync(
    'blender',
    ['--background', '--python', BLENDER_SCRIPT],
    { cwd: ROOT, maxBuffer: 32 * 1024 * 1024 }
  );
  if (stdout) {
    const interesting = stdout
      .split('\n')
      .filter((l) => /===|Exported|Decimat|Split|Wheel|Orientation|Removed|Wrote|\[WARN\]/.test(l));
    console.log(interesting.join('\n'));
  }
  if (stderr && /Traceback|Error:/i.test(stderr)) {
    throw new Error(`Blender failed:\n${stderr}`);
  }

  // 3) Read Blender metadata
  const blenderMeta = JSON.parse(await fs.readFile(BLENDER_META, 'utf8'));

  // 4) Optimize exported GLBs with gltf-transform
  console.log('\n--- Optimizing polished GLBs via gltf-transform ---');
  const manifestCars = [];
  for (const car of CARS) {
    const bm = blenderMeta.cars[car.id];
    if (!bm) throw new Error(`Missing Blender metadata for ${car.id}`);
    const opt = await optimizePolishedGlb(car);

    manifestCars.push({
      id: car.id,
      brand: car.brand,
      model: car.model,
      name: car.name,
      year: car.year,
      subtitle: car.subtitle,
      tag: car.tag,
      plate: car.plate,
      modelPath: `assets/cars/${car.id}.glb`,
      triangles: opt.glbTris,
      sizeBytes: opt.sizeBytes,
      bounds: bm.bounds,
      wheelNodes: bm.wheelNodes,
      materialSlots: bm.materialSlots,
      plateMount: bm.plateMount,
      exhaustOffsets: bm.exhaustOffsets,
      defaultPaint: car.defaultPaint,
      paints: ALL_PAINTS,
      specs: car.specs,
      sourceAttribution: car.sourceAttribution,
      blenderPolished: true,
    });
  }

  const manifest = {
    version: '2.0.0',
    generatedAt: new Date().toISOString(),
    blenderVersion: blenderMeta.blenderVersion,
    cars: manifestCars,
  };

  await fs.writeFile(MANIFEST_OUT, JSON.stringify(manifest, null, 2));
  console.log(`\n=== Wrote ${path.relative(ROOT, MANIFEST_OUT)} (${manifestCars.length} cars) ===`);

  const totalMB = manifestCars.reduce((s, c) => s + c.sizeBytes, 0) / (1024 * 1024);
  console.log(`Total polished car payload: ${totalMB.toFixed(2)} MB\n`);
  console.log('id | brand | model | tris | sizeBytes | minY | plate | orient(hlZ/tlZ)');
  for (const c of manifestCars) {
    const oc = blenderMeta.cars[c.id].orientationCheck;
    console.log(
      `${c.id} | ${c.brand} | ${c.model} | ${c.triangles} | ${c.sizeBytes} | ${c.bounds.min[1].toFixed(4)} | ${c.plate} | +Z (${oc.headlightMeanGltfZ}/${oc.taillightMeanGltfZ})`
    );
  }
}

main().catch((err) => {
  console.error('\n[fetch-cars ERROR]', err.message || err);
  process.exit(1);
});
