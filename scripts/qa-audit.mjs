import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const CARS_DIR = path.join(PUBLIC_DIR, 'assets', 'cars');
const CARS_MANIFEST = path.join(PUBLIC_DIR, 'assets', 'cars-manifest.json');
const ENV_DIR = path.join(PUBLIC_DIR, 'assets', 'env');
const ENV_MANIFEST = path.join(PUBLIC_DIR, 'assets', 'env-manifest.json');
const GEO_FILE = path.join(ROOT, 'src', 'data', 'ca-geography.json');
const VITE_CONFIG = path.join(ROOT, 'vite.config.ts');
const SRC_DIR = path.join(ROOT, 'src');

const MIN_CARS = 6;
const MIN_CAR_TRIS = 15000;
const MAX_GROUND_TOLERANCE = 0.04;
const MIN_ENV_BUILDINGS = 5;
const MIN_CORRIDOR_LENGTH_M = 9500;

const REQUIRED_ENV_IDS = [
  'santa_monica_pier',
  'bixby_bridge',
  'palm_california_fan',
  'cypress_monterey',
  'coastal_rock_cluster',
  'coastal_shrub',
  'traffic_signal',
  'road_cone',
];

const failures = [];
const warnings = [];
let passes = 0;

function pass(msg) {
  passes += 1;
  console.log(`  [PASS] ${msg}`);
}

function warn(worker, msg) {
  const line = `[WARN -> ${worker}] ${msg}`;
  warnings.push(line);
  console.warn(`  ${line}`);
}

function fail(worker, msg) {
  const line = `[FAIL -> ${worker}] ${msg}`;
  failures.push(line);
  console.error(`  ${line}`);
}

async function fileExists(p) {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

async function readJson(p, worker, label) {
  if (!(await fileExists(p))) {
    fail(worker, `Missing required file: ${label} (${path.relative(ROOT, p)})`);
    return null;
  }
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch (err) {
    fail(worker, `Invalid JSON in ${label}: ${err.message}`);
    return null;
  }
}

/**
 * Parses GLB binary header & JSON chunk (glTF 2.0 spec) and computes triangle
 * counts from raw accessors when geometry is not Draco-compressed.
 */
async function inspectGlb(filePath) {
  const buf = await fs.readFile(filePath);
  const sizeBytes = buf.byteLength;
  if (sizeBytes < 20) {
    return { valid: false, sizeBytes, error: `File too small (${sizeBytes} bytes)` };
  }
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') {
    return { valid: false, sizeBytes, error: `Invalid GLB magic "${magic}" (expected "glTF")` };
  }
  const version = buf.readUInt32LE(4);
  if (version !== 2) {
    return { valid: false, sizeBytes, error: `Unsupported GLB version ${version} (expected 2)` };
  }
  const declaredLen = buf.readUInt32LE(8);
  if (declaredLen !== sizeBytes) {
    return {
      valid: false,
      sizeBytes,
      error: `GLB header length (${declaredLen}) does not match file size (${sizeBytes})`,
    };
  }
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) {
    return {
      valid: false,
      sizeBytes,
      error: `First GLB chunk is not JSON (0x${chunkType.toString(16)})`,
    };
  }
  if (20 + chunkLen > sizeBytes) {
    return { valid: false, sizeBytes, error: `Truncated JSON chunk (${chunkLen} bytes)` };
  }

  let gltf;
  try {
    gltf = JSON.parse(buf.toString('utf8', 20, 20 + chunkLen));
  } catch (err) {
    return { valid: false, sizeBytes, error: `Malformed GLB JSON chunk: ${err.message}` };
  }

  const extensionsUsed = Array.isArray(gltf.extensionsUsed) ? gltf.extensionsUsed : [];
  let usesDraco = extensionsUsed.includes('KHR_draco_mesh_compression');
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];

  const meshTriCounts = meshes.map((mesh) => {
    let tris = 0;
    for (const prim of mesh.primitives || []) {
      if (prim.extensions?.KHR_draco_mesh_compression) usesDraco = true;
      const mode = prim.mode ?? 4;
      let count = 0;
      if (prim.indices !== undefined && accessors[prim.indices]?.count !== undefined) {
        count = accessors[prim.indices].count;
      } else if (
        prim.attributes?.POSITION !== undefined &&
        accessors[prim.attributes.POSITION]?.count !== undefined
      ) {
        count = accessors[prim.attributes.POSITION].count;
      }
      if (mode === 4) tris += Math.floor(count / 3);
      else if (mode === 5 || mode === 6) tris += Math.max(0, count - 2);
    }
    return tris;
  });

  const uniqueMeshTris = meshTriCounts.reduce((acc, n) => acc + n, 0);
  const instancedMeshTris = nodes.reduce((acc, node) => {
    if (typeof node.mesh === 'number' && meshTriCounts[node.mesh] !== undefined) {
      return acc + meshTriCounts[node.mesh];
    }
    return acc;
  }, 0);

  const nodeNames = nodes.map((n) => n.name).filter((n) => typeof n === 'string');

  return {
    valid: true,
    sizeBytes,
    usesDraco,
    extensionsUsed,
    uniqueMeshTris,
    instancedMeshTris,
    rawTris: Math.max(uniqueMeshTris, instancedMeshTris),
    nodeCount: nodes.length,
    nodeNames,
    meshCount: meshes.length,
  };
}

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function nonEmptyStringArray(v) {
  return Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.trim().length > 0);
}

/**
 * Strips JS/TS/CSS comments while preserving single-quoted, double-quoted, and
 * template-literal strings so URLs like 'https://...' remain intact.
 */
function stripComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

async function listFilesRecursive(dir) {
  const results = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function blameForSrcFile(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  if (norm.startsWith('src/world/') || norm.startsWith('src/data/')) return 'Worker 3';
  if (norm.startsWith('src/gameplay/') || norm.startsWith('src/audio/')) return 'Worker 4';
  if (norm.startsWith('src/ui/') || norm.startsWith('src/store/')) return 'Worker 5';
  return 'Coordinator';
}

async function auditCars() {
  console.log('\n[1/4] Auditing Cars Manifest & GLBs (Worker 1)...');
  const manifest = await readJson(CARS_MANIFEST, 'Worker 1', 'public/assets/cars-manifest.json');
  if (!manifest) return;

  if (!Array.isArray(manifest.cars)) {
    fail('Worker 1', 'cars-manifest.json missing `cars` array');
    return;
  }
  if (manifest.cars.length < MIN_CARS) {
    fail('Worker 1', `Only ${manifest.cars.length} cars in cars-manifest.json (minimum ${MIN_CARS})`);
  } else {
    pass(`cars-manifest.json lists ${manifest.cars.length} cars (>= ${MIN_CARS})`);
  }

  let diskGlbs = [];
  try {
    diskGlbs = (await fs.readdir(CARS_DIR))
      .filter((f) => f.toLowerCase().endsWith('.glb'))
      .sort();
  } catch (err) {
    fail('Worker 1', `Cannot read public/assets/cars/: ${err.message}`);
    return;
  }
  if (diskGlbs.length < MIN_CARS) {
    fail('Worker 1', `Only ${diskGlbs.length} .glb files in public/assets/cars/ (minimum ${MIN_CARS})`);
  }

  const platesSeen = new Map();
  const idsSeen = new Set();
  const registeredFiles = new Set();

  for (const car of manifest.cars) {
    const label = car?.id || '<unknown-car>';
    if (!car || typeof car.id !== 'string' || !car.id.trim()) {
      fail('Worker 1', 'Car entry missing valid `id`');
      continue;
    }
    if (idsSeen.has(car.id)) {
      fail('Worker 1', `Duplicate car id "${car.id}" in cars-manifest.json`);
    }
    idsSeen.add(car.id);

    if (car.blenderPolished !== true) {
      fail('Worker 1', `${label}: blenderPolished must be true (got ${car.blenderPolished})`);
    }
    if (!car.brand || !car.name) {
      fail('Worker 1', `${label}: missing real brand or name`);
    }
    if (typeof car.year !== 'number' || car.year < 1950 || car.year > 2027) {
      fail('Worker 1', `${label}: invalid year (${car.year})`);
    }

    // California license plate checks
    const plate = typeof car.plate === 'string' ? car.plate.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{4,8}$/.test(plate) || /^(TEST|TODO|XXXX|NONE|CAR)/.test(plate)) {
      fail('Worker 1', `${label}: invalid California plate "${car.plate}"`);
    } else if (platesSeen.has(plate)) {
      fail('Worker 1', `${label}: duplicate plate "${plate}" (already assigned to ${platesSeen.get(plate)})`);
    } else {
      platesSeen.set(plate, label);
    }

    // Grounded bounds check
    const minB = car.bounds?.min;
    const maxB = car.bounds?.max;
    const sizeB = car.bounds?.size;
    if (!isVec3(minB) || !isVec3(maxB) || !isVec3(sizeB)) {
      fail('Worker 1', `${label}: invalid bounds arrays`);
    } else {
      if (Math.abs(minB[1]) > MAX_GROUND_TOLERANCE) {
        fail(
          'Worker 1',
          `${label}: not grounded — Math.abs(bounds.min[1]) = ${Math.abs(minB[1]).toFixed(4)}m > ${MAX_GROUND_TOLERANCE}m`
        );
      }
      if (sizeB[2] < 3.0 || sizeB[2] > 6.5) {
        fail(
          'Worker 1',
          `${label}: suspicious length bounds.size[2] = ${sizeB[2].toFixed(2)}m (expected real car length 3.0-6.5m along +Z)`
        );
      }
    }

    // Material slots
    for (const slot of ['paint', 'tire', 'glass']) {
      if (!nonEmptyStringArray(car.materialSlots?.[slot])) {
        fail('Worker 1', `${label}: materialSlots.${slot} must be a non-empty array of strings`);
      }
    }

    // Plate mount orientation sanity (+Z nose > -Z tail)
    if (!isVec3(car.plateMount?.front) || !isVec3(car.plateMount?.rear)) {
      fail('Worker 1', `${label}: missing plateMount.front / plateMount.rear vec3`);
    } else if (car.plateMount.front[2] <= car.plateMount.rear[2]) {
      fail(
        'Worker 1',
        `${label}: plateMount orientation inverted (front.z=${car.plateMount.front[2]} <= rear.z=${car.plateMount.rear[2]}; expected +Z forward)`
      );
    }

    // Triangle count (manifest)
    if (typeof car.triangles !== 'number' || car.triangles < MIN_CAR_TRIS) {
      fail(
        'Worker 1',
        `${label}: manifest triangle count ${car.triangles} < ${MIN_CAR_TRIS} (low-poly rejected!)`
      );
    }

    // Resolve and inspect GLB binary
    const relPath = typeof car.modelPath === 'string' ? car.modelPath.replace(/^\/+/, '') : '';
    if (!relPath || !relPath.endsWith('.glb')) {
      fail('Worker 1', `${label}: invalid modelPath "${car.modelPath}"`);
      continue;
    }
    const absGlb = path.join(PUBLIC_DIR, relPath);
    if (!absGlb.startsWith(PUBLIC_DIR + path.sep)) {
      fail('Worker 1', `${label}: modelPath escapes public/: "${car.modelPath}"`);
      continue;
    }
    if (path.dirname(absGlb) === CARS_DIR) {
      registeredFiles.add(path.basename(absGlb));
    }
    if (!(await fileExists(absGlb))) {
      fail('Worker 1', `${label}: GLB file missing at public/${relPath}`);
      continue;
    }

    const info = await inspectGlb(absGlb);
    if (!info.valid) {
      fail('Worker 1', `${label}: invalid GLB (${info.error})`);
      continue;
    }
    if (info.sizeBytes < 10240) {
      fail('Worker 1', `${label}: GLB file suspiciously small (${info.sizeBytes} bytes)`);
    }
    if (typeof car.sizeBytes !== 'number' || car.sizeBytes <= 0) {
      fail('Worker 1', `${label}: manifest sizeBytes invalid (${car.sizeBytes})`);
    } else if (Math.abs(car.sizeBytes - info.sizeBytes) > 4096) {
      warn(
        'Worker 1',
        `${label}: manifest sizeBytes (${car.sizeBytes}) differs from disk (${info.sizeBytes})`
      );
    }

    if (!info.usesDraco) {
      if (info.rawTris < MIN_CAR_TRIS) {
        fail(
          'Worker 1',
          `${label}: raw GLB triangle count ${info.rawTris} < ${MIN_CAR_TRIS} (low-poly/boxy mesh rejected!)`
        );
      } else {
        pass(
          `${label}: GLB ok | ${info.sizeBytes}B | manifest=${car.triangles} raw=${info.rawTris} tris | minY=${minB?.[1]?.toFixed?.(4)} | plate=${plate}`
        );
      }
    } else if (car.triangles >= MIN_CAR_TRIS) {
      pass(
        `${label}: Draco GLB ok | ${info.sizeBytes}B | manifest=${car.triangles} tris (Draco) | minY=${minB?.[1]?.toFixed?.(4)} | plate=${plate}`
      );
    }
  }

  // Ensure EVERY .glb sitting in public/assets/cars/ is valid and registered
  for (const filename of diskGlbs) {
    if (!registeredFiles.has(filename)) {
      fail('Worker 1', `Unregistered GLB in public/assets/cars/: ${filename} (not listed in cars-manifest.json)`);
      const info = await inspectGlb(path.join(CARS_DIR, filename));
      if (!info.valid) {
        fail('Worker 1', `${filename}: invalid GLB (${info.error})`);
      } else if (!info.usesDraco && info.rawTris < MIN_CAR_TRIS) {
        fail('Worker 1', `${filename}: raw GLB triangle count ${info.rawTris} < ${MIN_CAR_TRIS}`);
      }
    }
  }
}

async function auditEnv() {
  console.log('\n[2/4] Auditing Environment Manifest & GLBs (Worker 2)...');
  const manifest = await readJson(ENV_MANIFEST, 'Worker 2', 'public/assets/env-manifest.json');
  if (!manifest) return;

  if (!Array.isArray(manifest.assets)) {
    fail('Worker 2', 'env-manifest.json missing `assets` array');
    return;
  }

  const byId = new Map();
  const buildingPaths = new Set();
  const registeredFiles = new Set();

  for (const item of manifest.assets) {
    const label = item?.id || '<unknown-env>';
    if (!item || typeof item.id !== 'string' || !item.id.trim()) {
      fail('Worker 2', 'Env entry missing valid `id`');
      continue;
    }
    if (byId.has(item.id)) {
      fail('Worker 2', `Duplicate env asset id "${item.id}"`);
    }
    byId.set(item.id, item);

    if (item.blenderBuilt !== true) {
      fail('Worker 2', `${label}: blenderBuilt must be true (got ${item.blenderBuilt})`);
    }
    if (typeof item.triangles !== 'number' || item.triangles <= 0) {
      fail('Worker 2', `${label}: invalid manifest triangles (${item.triangles})`);
    }

    const relPath = typeof item.modelPath === 'string' ? item.modelPath.replace(/^\/+/, '') : '';
    if (!relPath || !relPath.endsWith('.glb')) {
      fail('Worker 2', `${label}: invalid modelPath "${item.modelPath}"`);
      continue;
    }
    const absGlb = path.join(PUBLIC_DIR, relPath);
    if (!absGlb.startsWith(PUBLIC_DIR + path.sep)) {
      fail('Worker 2', `${label}: modelPath escapes public/: "${item.modelPath}"`);
      continue;
    }
    if (path.dirname(absGlb) === ENV_DIR) {
      registeredFiles.add(path.basename(absGlb));
    }
    if (item.category === 'building') {
      buildingPaths.add(relPath);
    }

    if (!(await fileExists(absGlb))) {
      fail('Worker 2', `${label}: GLB file missing at public/${relPath}`);
      continue;
    }
    const info = await inspectGlb(absGlb);
    if (!info.valid) {
      fail('Worker 2', `${label}: invalid GLB (${info.error})`);
      continue;
    }
    if (info.sizeBytes < 500) {
      fail('Worker 2', `${label}: GLB file suspiciously empty (${info.sizeBytes} bytes)`);
      continue;
    }
    if (!info.usesDraco && info.rawTris <= 0) {
      fail('Worker 2', `${label}: GLB contains 0 triangles`);
      continue;
    }

    if (item.id === 'santa_monica_pier') {
      const hasManifestRotor =
        Array.isArray(item.animatedNodes) && item.animatedNodes.includes('FerrisWheelRotor');
      const hasGlbRotor = info.nodeNames.includes('FerrisWheelRotor');
      if (!hasManifestRotor) {
        fail('Worker 2', `santa_monica_pier: animatedNodes must include "FerrisWheelRotor"`);
      }
      if (!hasGlbRotor) {
        fail(
          'Worker 2',
          `santa_monica_pier: GLB scene graph missing node named "FerrisWheelRotor" (found: ${info.nodeNames.slice(0, 12).join(', ')})`
        );
      }
      if (hasManifestRotor && hasGlbRotor) {
        pass(`santa_monica_pier: FerrisWheelRotor verified in manifest & GLB node tree`);
      }
    }

    pass(
      `${label} [${item.category}]: GLB ok | ${info.sizeBytes}B | manifest=${item.triangles}${info.usesDraco ? ' (Draco)' : ` raw=${info.rawTris}`} tris`
    );
  }

  for (const reqId of REQUIRED_ENV_IDS) {
    if (!byId.has(reqId)) {
      fail('Worker 2', `Missing required env asset "${reqId}" in env-manifest.json`);
    }
  }

  if (buildingPaths.size < MIN_ENV_BUILDINGS) {
    fail(
      'Worker 2',
      `Only ${buildingPaths.size} distinct building GLBs with category="building" (minimum ${MIN_ENV_BUILDINGS})`
    );
  } else {
    pass(`${buildingPaths.size} distinct building GLBs verified (>= ${MIN_ENV_BUILDINGS})`);
  }

  try {
    const diskEnv = (await fs.readdir(ENV_DIR)).filter((f) => f.toLowerCase().endsWith('.glb')).sort();
    for (const filename of diskEnv) {
      if (!registeredFiles.has(filename)) {
        warn('Worker 2', `Extra unregistered GLB in public/assets/env/: ${filename}`);
      }
      const info = await inspectGlb(path.join(ENV_DIR, filename));
      if (!info.valid || info.sizeBytes < 500) {
        fail('Worker 2', `public/assets/env/${filename}: invalid or empty GLB (${info.error || info.sizeBytes})`);
      }
    }
  } catch (err) {
    fail('Worker 2', `Cannot read public/assets/env/: ${err.message}`);
  }
}

async function auditGeography() {
  console.log('\n[3/4] Auditing California Geography (Worker 3)...');
  const geo = await readJson(GEO_FILE, 'Worker 3', 'src/data/ca-geography.json');
  if (!geo) return;

  const compass = geo.meta?.compass;
  if (!compass) {
    fail('Worker 3', 'ca-geography.json missing meta.compass');
  } else {
    if (compass.westOcean !== '-X') {
      fail('Worker 3', `ca-geography.json meta.compass.westOcean must be "-X" (got "${compass.westOcean}")`);
    }
    if (compass.eastMountains !== '+X') {
      fail(
        'Worker 3',
        `ca-geography.json meta.compass.eastMountains must be "+X" (got "${compass.eastMountains}")`
      );
    }
    if (compass.westOcean === '-X' && compass.eastMountains === '+X') {
      pass(`Compass verified: westOcean=-X, eastMountains=+X`);
    }
  }

  if (!Array.isArray(geo.spine) || geo.spine.length < 10) {
    fail('Worker 3', `ca-geography.json spine invalid or too short (${geo.spine?.length ?? 0} points)`);
  } else {
    let spineLenXZ = 0;
    for (let i = 1; i < geo.spine.length; i += 1) {
      const a = geo.spine[i - 1];
      const b = geo.spine[i];
      if (!isVec3(a) || !isVec3(b)) {
        fail('Worker 3', `ca-geography.json spine point ${i} is not a valid [x,y,z] tuple`);
        break;
      }
      spineLenXZ += Math.hypot(b[0] - a[0], b[2] - a[2]);
    }
    const metaLen = geo.meta?.totalLengthMeters;
    if (typeof metaLen === 'number' && metaLen < MIN_CORRIDOR_LENGTH_M) {
      fail(
        'Worker 3',
        `ca-geography.json meta.totalLengthMeters = ${metaLen}m < ${MIN_CORRIDOR_LENGTH_M}m`
      );
    }
    if (spineLenXZ < MIN_CORRIDOR_LENGTH_M) {
      fail(
        'Worker 3',
        `ca-geography.json computed spine arc length = ${spineLenXZ.toFixed(1)}m < ${MIN_CORRIDOR_LENGTH_M}m`
      );
    } else {
      pass(`Corridor spine length verified: ${spineLenXZ.toFixed(1)}m (>= ${MIN_CORRIDOR_LENGTH_M}m)`);
    }
  }

  const zones = Array.isArray(geo.zones) ? geo.zones : [];
  const haystack = zones.map((z) => `${z.id || ''} ${z.title || ''} ${z.subtitle || ''}`.toLowerCase());
  for (const requiredZone of ['santa monica', 'bixby', 'carmel']) {
    if (!haystack.some((s) => s.includes(requiredZone))) {
      fail('Worker 3', `ca-geography.json zones missing "${requiredZone}"`);
    } else {
      pass(`Zone verified: "${requiredZone}"`);
    }
  }
}

async function auditBasePathsAndAssetUrls() {
  console.log('\n[4/4] Auditing Vite Base Path & src/ assetUrl() Discipline...');
  if (!(await fileExists(VITE_CONFIG))) {
    fail('Coordinator', 'Missing vite.config.ts');
  } else {
    const viteText = await fs.readFile(VITE_CONFIG, 'utf8');
    if (!viteText.includes("'/Highway1-Breakout/'") && !viteText.includes('"/Highway1-Breakout/"')) {
      fail('Coordinator', `vite.config.ts does not contain '/Highway1-Breakout/' base path`);
    } else {
      pass(`vite.config.ts contains '/Highway1-Breakout/'`);
    }
  }

  const srcFiles = (await listFilesRecursive(SRC_DIR)).filter((f) =>
    /\.(ts|tsx|js|jsx|mjs|css)$/i.test(f)
  );
  const rawAssetLiteralRe = /(['"`])(\/assets\/[^'"`]*)\1/g;
  const cssUrlRe = /url\(\s*(['"]?)(\/assets\/[^'")]+)\1\s*\)/g;
  let violations = 0;

  for (const absFile of srcFiles) {
    const relFile = path.relative(ROOT, absFile);
    const raw = await fs.readFile(absFile, 'utf8');
    const clean = stripComments(raw);
    const isCss = absFile.toLowerCase().endsWith('.css');

    let match;
    if (isCss) {
      cssUrlRe.lastIndex = 0;
      while ((match = cssUrlRe.exec(clean)) !== null) {
        const line = clean.slice(0, match.index).split('\n').length;
        fail(blameForSrcFile(relFile), `${relFile}:${line} uses raw CSS url(${match[2]}) instead of base-safe URL`);
        violations += 1;
      }
    }

    rawAssetLiteralRe.lastIndex = 0;
    while ((match = rawAssetLiteralRe.exec(clean)) !== null) {
      const before = clean.slice(Math.max(0, match.index - 20), match.index);
      if (/assetUrl\s*\(\s*$/.test(before)) continue;
      const line = clean.slice(0, match.index).split('\n').length;
      fail(
        blameForSrcFile(relFile),
        `${relFile}:${line} contains raw "${match[2]}" literal not wrapped in assetUrl(...)`
      );
      violations += 1;
    }
  }

  if (violations === 0) {
    pass(`Scanned ${srcFiles.length} src/ files — 0 raw /assets/ literals bypassing assetUrl()`);
  }
}

async function main() {
  console.log('=== Highway 1 Breakout 2.0 — Ruthless QA Audit ===');
  await auditCars();
  await auditEnv();
  await auditGeography();
  await auditBasePathsAndAssetUrls();

  console.log('\n=== QA Audit Summary ===');
  console.log(`Passed checks: ${passes}`);
  console.log(`Warnings:      ${warnings.length}`);
  console.log(`Failures:      ${failures.length}`);

  if (failures.length > 0) {
    console.error('\nFailed gates:');
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
  console.log('\nALL QA AUDIT GATES PASSED.');
}

main().catch((err) => {
  console.error('[FAIL -> Coordinator] Uncaught qa-audit error:', err);
  process.exit(1);
});
