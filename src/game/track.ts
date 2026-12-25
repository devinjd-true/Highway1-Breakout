import * as THREE from 'three';

export const ROAD_HALF_WIDTH = 9.0; // 4 lanes * 3.8m + narrow paved edge = 18m total width
export const LANE_WIDTH = 3.8;
export const LANE_CENTERS = [-5.7, -1.9, 1.9, 5.7]; // -X = ocean side (oncoming southbound), +X = cliff side (player northbound)
export const GUARDRAIL_OFFSET = 9.15;
export const TRACK_LEAD_IN = 360;
export const TRACK_GAMEPLAY_END = 4900;
export const TRACK_TAIL = 360;
export const TRACK_MIN_S = -TRACK_LEAD_IN;
export const TRACK_MAX_S = TRACK_GAMEPLAY_END + TRACK_TAIL;
export const TRACK_TOTAL_LEN = TRACK_MAX_S - TRACK_MIN_S;

export const BRIDGE_SPAN = { start: 1320, end: 1640 };
export const TUNNEL_SPAN = { start: 2820, end: 3080 };
export const JUMP_CREST_SPAN = { start: 2100, end: 2380 };

export interface CheckpointDef {
  id: number;
  s: number;
  label: string;
  bonusSec: number;
  isFinish?: boolean;
}

export const CHECKPOINTS: CheckpointDef[] = [
  { id: 1, s: 600, label: 'BIG SUR OVERLOOK', bonusSec: 20 },
  { id: 2, s: 1220, label: 'BIXBY APPROACH', bonusSec: 21 },
  { id: 3, s: 1740, label: 'BIXBY CROSSING', bonusSec: 20 },
  { id: 4, s: 2360, label: 'COASTAL CREST', bonusSec: 21 },
  { id: 5, s: 2800, label: 'HEADLAND TUNNEL', bonusSec: 20 },
  { id: 6, s: 3420, label: 'PACIFIC HAIRPINS', bonusSec: 22 },
  { id: 7, s: 4080, label: 'SANTA LUCIA RUN', bonusSec: 22 },
  { id: 8, s: 4900, label: 'MALIBU BREAKOUT', bonusSec: 0, isFinish: true },
];

export interface TrackSample {
  s: number;
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  curvatureY: number; // vertical pitch curvature for crest jumps
  bankAngle: number;
  isBridge: boolean;
  isTunnel: boolean;
}

// Control points heading generally northbound (-Z), ocean on west (-X), cliffs on east (+X)
const WAYPOINTS: [number, number, number][] = [
  [0, 26, 360],        // Lead-in before start
  [0, 26, 180],
  [0, 26, 0],          // s ~ 0: Start Line (Big Sur Overlook)
  [-18, 25, -240],
  [-65, 29, -500],     // sweeping left coastal bend
  [-92, 34, -760],
  [-45, 31, -1040],    // sweeping right S-curve
  [18, 36, -1260],     // approach to Bixby Creek Bridge
  [16, 40, -1420],     // Bixby Creek Bridge start (straight & dramatic over cove)
  [8, 40, -1580],      // Bixby Creek Bridge center
  [2, 39, -1720],      // Bixby Creek Bridge north abutment
  [-48, 34, -1980],
  [-95, 32, -2220],    // approach to crest jump
  [-72, 46, -2380],    // high coastal crest
  [-32, 29, -2560],    // downhill drop after jump
  [18, 28, -2800],     // Tunnel south approach
  [24, 28, -3040],     // inside Granite Rock Tunnel
  [10, 30, -3260],     // Tunnel north exit
  [-58, 36, -3520],    // dramatic high cliff sweeper
  [-120, 32, -3820],   // wide Pacific drift bend
  [-60, 26, -4120],    // sweeping back right
  [5, 21, -4420],      // fast boardwalk descent
  [-12, 18, -4740],    // final sprint
  [-22, 17, -5060],    // past finish line
  [-26, 17, -5360],    // scenic tail
];

// Build smooth CatmullRom curve and arc-length map so s matches exact meters
const rawCurve = new THREE.CatmullRomCurve3(
  WAYPOINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'catmullrom',
  0.48
);

const RAW_LENGTH = rawCurve.getLength();
const START_POINT_REF = new THREE.Vector3(0, 26, 0);

// Find u corresponding to z = 0 (gameplay start line)
function findStartU(): number {
  let bestU = 0;
  let bestDist = Infinity;
  const steps = 1000;
  const tmp = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    rawCurve.getPointAt(u, tmp);
    const dist = Math.abs(tmp.z - START_POINT_REF.z);
    if (dist < bestDist) {
      bestDist = dist;
      bestU = u;
    }
  }
  return bestU;
}

const START_S_RAW = findStartU() * RAW_LENGTH;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const SAMPLE_COUNT = 1400;
const samples: TrackSample[] = [];
const scaleRatio = (TRACK_MAX_S - TRACK_MIN_S) / RAW_LENGTH;

// Build uniform arc-length samples mapped onto [TRACK_MIN_S, TRACK_MAX_S]
const rawPoints: THREE.Vector3[] = [];
for (let i = 0; i <= SAMPLE_COUNT; i++) {
  const frac = i / SAMPLE_COUNT;
  const u = Math.max(0, Math.min(1, frac));
  const pt = rawCurve.getPointAt(u);
  rawPoints.push(pt);
}

for (let i = 0; i <= SAMPLE_COUNT; i++) {
  const frac = i / SAMPLE_COUNT;
  const s = TRACK_MIN_S + frac * (TRACK_MAX_S - TRACK_MIN_S);
  const point = rawPoints[i].clone();

  const pPrev = rawPoints[Math.max(0, i - 1)];
  const pNext = rawPoints[Math.min(SAMPLE_COUNT, i + 1)];
  const tangent = new THREE.Vector3().subVectors(pNext, pPrev).normalize();

  // Horizontal right vector pointing east (cliff side)
  const flatRight = new THREE.Vector3().crossVectors(tangent, WORLD_UP).normalize();

  // Signed horizontal curvature
  const pPrev2 = rawPoints[Math.max(0, i - 6)];
  const pNext2 = rawPoints[Math.min(SAMPLE_COUNT, i + 6)];
  const t1 = new THREE.Vector3().subVectors(point, pPrev2).setY(0).normalize();
  const t2 = new THREE.Vector3().subVectors(pNext2, point).setY(0).normalize();
  const ds = Math.max(1, (12 / SAMPLE_COUNT) * RAW_LENGTH * scaleRatio);
  const crossY = t1.x * t2.z - t1.z * t2.x;
  const angle = Math.asin(THREE.MathUtils.clamp(crossY, -1, 1));
  const curvature = angle / ds; // positive = right bend, negative = left bend

  // Vertical pitch curvature for crests / jumps
  const slope1 = (point.y - pPrev2.y) / Math.max(1, ds * 0.5);
  const slope2 = (pNext2.y - point.y) / Math.max(1, ds * 0.5);
  const curvatureY = (slope2 - slope1) / Math.max(1, ds * 0.5);

  const isBridge = s >= BRIDGE_SPAN.start - 10 && s <= BRIDGE_SPAN.end + 10;
  const isTunnel = s >= TUNNEL_SPAN.start && s <= TUNNEL_SPAN.end;

  // Mild super-elevation (banking) on sweeping corners, flat on bridge/tunnel
  const targetBank = isBridge || isTunnel ? 0 : THREE.MathUtils.clamp(-curvature * 8.5, -0.075, 0.075);
  const bankAngle = targetBank;

  const right = flatRight.clone().applyAxisAngle(tangent, bankAngle).normalize();
  const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

  samples.push({
    s,
    point,
    tangent,
    right,
    up,
    curvature,
    curvatureY,
    bankAngle,
    isBridge,
    isTunnel,
  });
}

// Smooth banking slightly so roll transitions feel buttery
for (let pass = 0; pass < 4; pass++) {
  for (let i = 1; i < samples.length - 1; i++) {
    if (samples[i].isBridge || samples[i].isTunnel) continue;
    const avg = (samples[i - 1].bankAngle + samples[i].bankAngle * 2 + samples[i + 1].bankAngle) / 4;
    samples[i].bankAngle = avg;
    const flatRight = new THREE.Vector3().crossVectors(samples[i].tangent, WORLD_UP).normalize();
    samples[i].right.copy(flatRight).applyAxisAngle(samples[i].tangent, avg).normalize();
    samples[i].up.crossVectors(samples[i].right, samples[i].tangent).normalize();
  }
}

export const TRACK_SAMPLES = samples;
export const START_S_OFFSET = START_S_RAW;

const _tmpPt = new THREE.Vector3();
const _tmpTan = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();

export function sampleTrack(sInput: number, out?: TrackSample): TrackSample {
  const s = THREE.MathUtils.clamp(sInput, TRACK_MIN_S, TRACK_MAX_S);
  const t = ((s - TRACK_MIN_S) / (TRACK_MAX_S - TRACK_MIN_S)) * SAMPLE_COUNT;
  const idx = Math.min(SAMPLE_COUNT - 1, Math.max(0, Math.floor(t)));
  const frac = t - idx;

  const a = samples[idx];
  const b = samples[idx + 1];

  const point = out ? out.point : new THREE.Vector3();
  const tangent = out ? out.tangent : new THREE.Vector3();
  const right = out ? out.right : new THREE.Vector3();
  const up = out ? out.up : new THREE.Vector3();

  point.lerpVectors(a.point, b.point, frac);
  tangent.lerpVectors(a.tangent, b.tangent, frac).normalize();
  right.lerpVectors(a.right, b.right, frac).normalize();
  up.lerpVectors(a.up, b.up, frac).normalize();

  const res: TrackSample = out ?? {
    s,
    point,
    tangent,
    right,
    up,
    curvature: 0,
    curvatureY: 0,
    bankAngle: 0,
    isBridge: false,
    isTunnel: false,
  };
  res.s = s;
  res.curvature = THREE.MathUtils.lerp(a.curvature, b.curvature, frac);
  res.curvatureY = THREE.MathUtils.lerp(a.curvatureY, b.curvatureY, frac);
  res.bankAngle = THREE.MathUtils.lerp(a.bankAngle, b.bankAngle, frac);
  res.isBridge = s >= BRIDGE_SPAN.start - 5 && s <= BRIDGE_SPAN.end + 5;
  res.isTunnel = s >= TUNNEL_SPAN.start && s <= TUNNEL_SPAN.end;
  return res;
}

export function trackToWorld(
  s: number,
  d: number,
  yOffset: number,
  target: THREE.Vector3
): THREE.Vector3 {
  const samp = sampleTrack(s, {
    s,
    point: _tmpPt,
    tangent: _tmpTan,
    right: _tmpRight,
    up: _tmpUp,
    curvature: 0,
    curvatureY: 0,
    bankAngle: 0,
    isBridge: false,
    isTunnel: false,
  });
  return target
    .copy(samp.point)
    .addScaledVector(samp.right, d)
    .addScaledVector(samp.up, yOffset);
}

// Compute canyon depth factor for Bixby Creek cove (1 inside canyon, 0 outside)
export function bixbyCoveFactor(s: number): number {
  const center = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;
  const halfSpan = (BRIDGE_SPAN.end - BRIDGE_SPAN.start) * 0.5;
  const dist = Math.abs(s - center);
  if (dist >= halfSpan + 18) return 0;
  if (dist <= halfSpan - 36) return 1;
  const t = 1 - (dist - (halfSpan - 36)) / 54;
  return t * t * (3 - 2 * t);
}

export function tunnelHeadlandFactor(s: number): number {
  const center = (TUNNEL_SPAN.start + TUNNEL_SPAN.end) * 0.5;
  const halfSpan = (TUNNEL_SPAN.end - TUNNEL_SPAN.start) * 0.5;
  const dist = Math.abs(s - center);
  if (dist >= halfSpan + 70) return 0;
  if (dist <= halfSpan - 12) return 1;
  const t = 1 - (dist - (halfSpan - 12)) / 82;
  return t * t * (3 - 2 * t);
}

// Normalized minimap coordinates for HUD radar
export interface MinimapPoint {
  x: number;
  y: number;
  s: number;
}

let cachedMinimap: {
  points: MinimapPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} | null = null;

export function getMinimapData() {
  if (cachedMinimap) return cachedMinimap;
  const pts: { x: number; z: number; s: number }[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let s = 0; s <= TRACK_GAMEPLAY_END; s += 55) {
    const samp = sampleTrack(s);
    const x = samp.point.x;
    const z = samp.point.z;
    pts.push({ x, z, s });
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const pad = 260;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = Math.max(spanX, spanZ);
  const offX = (scale - spanX) * 0.5;
  const offZ = (scale - spanZ) * 0.5;

  cachedMinimap = {
    minX,
    maxX,
    minZ,
    maxZ,
    points: pts.map((p) => ({
      x: (p.x - minX + offX) / scale,
      y: (p.z - minZ + offZ) / scale,
      s: p.s,
    })),
  };
  return cachedMinimap;
}

export function worldToMinimap(x: number, z: number): { x: number; y: number } {
  const data = getMinimapData();
  const spanX = Math.max(1, data.maxX - data.minX);
  const spanZ = Math.max(1, data.maxZ - data.minZ);
  const scale = Math.max(spanX, spanZ);
  const offX = (scale - spanX) * 0.5;
  const offZ = (scale - spanZ) * 0.5;
  return {
    x: (x - data.minX + offX) / scale,
    y: (z - data.minZ + offZ) / scale,
  };
}
