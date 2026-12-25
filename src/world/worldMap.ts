import * as THREE from 'three';
import caGeoRaw from '../data/ca-geography.json';
import type { CaGeographyData } from '../types/contracts';

const caGeo = caGeoRaw as unknown as CaGeographyData;

export const ROAD_HALF_WIDTH = 14.0; // Wide 6-lane Pacific Coast Highway (28m asphalt!)
export const LANE_CENTERS = [-10.5, -6.5, -2.5, 2.5, 6.5, 10.5]; // 3 wide lanes Southbound (-X), 3 wide lanes Northbound (+X)
export const GUARDRAIL_OFFSET = 14.8;
export const MEDIAN_HALF_WIDTH = 0.65;

export const BRIDGE_SPAN = caGeo.landmarks.bixbyBridgeSpan;
export const TUNNEL_SPAN = caGeo.landmarks.bigSurTunnelSpan;
export const SANTA_MONICA = caGeo.towns.santaMonica;
export const CARMEL = caGeo.towns.carmel;
export const CA_ZONES = caGeo.zones;

export interface TrackSample {
  s: number;
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  bankAngle: number;
  isBridge: boolean;
  isTunnel: boolean;
  isTownEdge: boolean; // open east edge (no guardrail) where town streets join PCH
}

const rawCurve = new THREE.CatmullRomCurve3(
  caGeo.spine.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'catmullrom',
  0.46
);

const RAW_LEN = rawCurve.getLength();
export const TRACK_MIN_S = 0;
export const TRACK_MAX_S = RAW_LEN;
const SAMPLE_COUNT = 2000;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const samples: TrackSample[] = [];
const rawPts: THREE.Vector3[] = [];
for (let i = 0; i <= SAMPLE_COUNT; i++) {
  rawPts.push(rawCurve.getPointAt(i / SAMPLE_COUNT));
}

for (let i = 0; i <= SAMPLE_COUNT; i++) {
  const frac = i / SAMPLE_COUNT;
  const s = frac * TRACK_MAX_S;
  const point = rawPts[i].clone();
  const prev = rawPts[Math.max(0, i - 1)];
  const next = rawPts[Math.min(SAMPLE_COUNT, i + 1)];
  const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
  const flatRight = new THREE.Vector3().crossVectors(tangent, WORLD_UP).normalize();

  const p2 = rawPts[Math.max(0, i - 10)];
  const n2 = rawPts[Math.min(SAMPLE_COUNT, i + 10)];
  const t1 = new THREE.Vector3().subVectors(point, p2).setY(0).normalize();
  const t2 = new THREE.Vector3().subVectors(n2, point).setY(0).normalize();
  const ds = Math.max(1, (20 / SAMPLE_COUNT) * TRACK_MAX_S);
  const crossY = t1.x * t2.z - t1.z * t2.x;
  const curvature = Math.asin(THREE.MathUtils.clamp(crossY, -1, 1)) / ds;

  const isBridge = s >= BRIDGE_SPAN.start - 10 && s <= BRIDGE_SPAN.end + 10;
  const isTunnel = s >= TUNNEL_SPAN.start && s <= TUNNEL_SPAN.end;
  const isTownEdge =
    (s >= SANTA_MONICA.minS && s <= SANTA_MONICA.maxS) ||
    (s >= CARMEL.minS && s <= CARMEL.maxS);

  const bankAngle =
    isBridge || isTunnel || isTownEdge ? 0 : THREE.MathUtils.clamp(-curvature * 8.0, -0.045, 0.045);
  const right = flatRight.clone().applyAxisAngle(tangent, bankAngle).normalize();
  const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

  samples.push({ s, point, tangent, right, up, curvature, bankAngle, isBridge, isTunnel, isTownEdge });
}

export const TRACK_SAMPLES = samples;

export function sampleTrack(sInput: number, out?: TrackSample): TrackSample {
  const s = THREE.MathUtils.clamp(sInput, TRACK_MIN_S, TRACK_MAX_S);
  const t = (s / TRACK_MAX_S) * SAMPLE_COUNT;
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
    bankAngle: 0,
    isBridge: false,
    isTunnel: false,
    isTownEdge: false,
  };
  res.s = s;
  res.curvature = THREE.MathUtils.lerp(a.curvature, b.curvature, frac);
  res.bankAngle = THREE.MathUtils.lerp(a.bankAngle, b.bankAngle, frac);
  res.isBridge = s >= BRIDGE_SPAN.start - 5 && s <= BRIDGE_SPAN.end + 5;
  res.isTunnel = s >= TUNNEL_SPAN.start && s <= TUNNEL_SPAN.end;
  res.isTownEdge =
    (s >= SANTA_MONICA.minS && s <= SANTA_MONICA.maxS) ||
    (s >= CARMEL.minS && s <= CARMEL.maxS);
  return res;
}

const _projTmp: TrackSample = {
  s: 0,
  point: new THREE.Vector3(),
  tangent: new THREE.Vector3(),
  right: new THREE.Vector3(),
  up: new THREE.Vector3(),
  curvature: 0,
  bankAngle: 0,
  isBridge: false,
  isTunnel: false,
  isTownEdge: false,
};

/**
 * Fast closest-point projection of any world (x,z) onto the PCH highway spline.
 */
export function projectToPCH(x: number, z: number, hintS?: number): { s: number; d: number; sample: TrackSample } {
  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintS !== undefined) {
    const center = Math.round((THREE.MathUtils.clamp(hintS, 0, TRACK_MAX_S) / TRACK_MAX_S) * SAMPLE_COUNT);
    const start = Math.max(0, center - 100);
    const end = Math.min(SAMPLE_COUNT, center + 100);
    for (let i = start; i <= end; i += 2) {
      const p = samples[i].point;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }
  if (bestDistSq > 160 * 160 || hintS === undefined) {
    for (let i = 0; i <= SAMPLE_COUNT; i += 10) {
      const p = samples[i].point;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    const refineStart = Math.max(0, bestIdx - 10);
    const refineEnd = Math.min(SAMPLE_COUNT, bestIdx + 10);
    for (let i = refineStart; i <= refineEnd; i++) {
      const p = samples[i].point;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  const sp = samples[bestIdx];
  const dx = x - sp.point.x;
  const dz = z - sp.point.z;
  const d = dx * sp.right.x + dz * sp.right.z;
  _projTmp.s = sp.s;
  _projTmp.point.copy(sp.point);
  _projTmp.tangent.copy(sp.tangent);
  _projTmp.right.copy(sp.right);
  _projTmp.up.copy(sp.up);
  _projTmp.curvature = sp.curvature;
  _projTmp.bankAngle = sp.bankAngle;
  _projTmp.isBridge = sp.isBridge;
  _projTmp.isTunnel = sp.isTunnel;
  _projTmp.isTownEdge = sp.isTownEdge;
  return { s: sp.s, d, sample: _projTmp };
}

function smoothstep01(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Steep Bixby Creek gorge factor: 1.0 across the main parabolic arch span,
 * dropping cleanly to 0 outside the bridge abutment pylons.
 */
export function bixbyCoveFactor(s: number): number {
  const center = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;
  const halfSpan = (BRIDGE_SPAN.end - BRIDGE_SPAN.start) * 0.5; // ~200m
  const dist = Math.abs(s - center);
  const fullCut = halfSpan - 32; // ~168m: deep open canyon across arch ribs & spandrels
  const fadeEnd = halfSpan + 38; // ~238m: blends smoothly into headlands past pylons
  if (dist >= fadeEnd) return 0;
  if (dist <= fullCut) return 1;
  return 1 - smoothstep01((dist - fullCut) / (fadeEnd - fullCut));
}

export function tunnelHeadlandFactor(s: number): number {
  const center = (TUNNEL_SPAN.start + TUNNEL_SPAN.end) * 0.5;
  const halfSpan = (TUNNEL_SPAN.end - TUNNEL_SPAN.start) * 0.5;
  const dist = Math.abs(s - center);
  if (dist >= halfSpan + 80) return 0;
  if (dist <= halfSpan - 12) return 1;
  return 1 - smoothstep01((dist - (halfSpan - 12)) / 92);
}

/**
 * Smooth basin factor keeping hills pushed well behind Santa Monica & Carmel
 * with zero vertical brown cliff wall looming directly behind town streets.
 */
function townBasinMask(worldZ: number, minZ: number, maxZ: number, fade = 150): number {
  if (worldZ < minZ - fade || worldZ > maxZ + fade) return 0;
  const southFade = smoothstep01((maxZ + fade - worldZ) / fade);
  const northFade = smoothstep01((worldZ - (minZ - fade)) / fade);
  return Math.min(southFade, northFade);
}

/**
 * Unified terrain elevation formula shared by CoastalWorld terrain mesh,
 * coastal trees/shrubs/boulders, and roadside props (zero floating!).
 */
export function terrainHeightAt(s: number, d: number, roadY: number, worldX: number, worldZ: number): number {
  const cove = bixbyCoveFactor(s);
  const tunnel = tunnelHeadlandFactor(s);

  // Smooth flat basin masks for Santa Monica (z in [-1050..-100]) & Carmel (z in [-9650..-8750])
  // Wide 420m coastal headland fade eliminates abrupt ramp walls right behind town blocks!
  const smZMask = townBasinMask(worldZ, -1080, -80, 420);
  const cmZMask = townBasinMask(worldZ, -9720, -8680, 420);
  const basinZMask = Math.max(smZMask, cmZMask);

  // Smooth horizontal extent behind towns (flat to x=270 for SM, x=310 for Carmel)
  const smXFlat = 270;
  const cmXFlat = 310;
  const activeXFlat = smZMask >= cmZMask ? smXFlat : cmXFlat;
  const basinFloorY = roadY - 0.58; // Safely below y=18.00 concrete/asphalt town slabs

  let h: number;

  if (d < -ROAD_HALF_WIDTH) {
    // West oceanfront drop into Pacific Ocean (-X)
    const distOut = -d - ROAD_HALF_WIDTH;
    if (distOut < 3.2) {
      h = roadY - 0.16;
    } else {
      const drop = (distOut - 3.2) * 0.54 + Math.pow(distOut - 3.2, 1.22) * 0.082;
      const rug = Math.sin(s * 0.039 + d * 0.16) * 2.4 + Math.cos(s * 0.084 - d * 0.11) * 1.4;
      const headlandBump = tunnel * Math.exp(-Math.pow((distOut - 24) / 18, 2)) * 16;
      h = Math.max(-16, roadY - 0.65 - drop + rug + headlandBump);
    }

    // Gentle sandy cove below Santa Monica Pier so beach never clips deck
    const pierDistZ = Math.abs(worldZ - SANTA_MONICA.pier.z);
    if (pierDistZ < 68) {
      const pierMask = 1 - smoothstep01((pierDistZ - 24) / 44);
      const beachY = distOut < 28 ? THREE.MathUtils.lerp(roadY - 0.6, 2.2, distOut / 28) : THREE.MathUtils.lerp(2.2, -10, (distOut - 28) / 80);
      h = THREE.MathUtils.lerp(h, Math.min(h, beachY), pierMask);
    }

    // Deep Bixby Canyon ocean inlet carve on west side
    if (cove > 0.001) {
      const westFloor = -8.5 + Math.sin(s * 0.08) * 1.0;
      h = THREE.MathUtils.lerp(h, Math.min(h, westFloor), cove);
    }
    return h;
  }

  if (d <= ROAD_HALF_WIDTH) {
    // Directly beneath road corridor (plunges -47m under Bixby Creek Bridge!)
    const baseUnder = roadY - 0.34;
    if (cove > 0.001) {
      const gorgeFloor = -7.5 + Math.cos(s * 0.05) * 0.8;
      return THREE.MathUtils.lerp(baseUnder, gorgeFloor, cove);
    }
    return baseUnder;
  }

  // East mountain / coastal town side (+X)
  const distIn = d - ROAD_HALF_WIDTH;

  // Dramatic Big Sur / Malibu cliffs (sculpted natural Santa Lucia slope)
  let cliffY: number;
  if (distIn < 4.5) {
    cliffY = roadY - 0.14;
  } else {
    const riseBase = (distIn - 4.5) * 0.36 + Math.pow(Math.max(0, distIn - 14), 1.12) * 0.064;
    const ridgeNoise =
      Math.sin(s * 0.016 + distIn * 0.04) * 10.0 +
      Math.cos(s * 0.041 - distIn * 0.062) * 5.2 +
      Math.sin(s * 0.088 + distIn * 0.11) * 2.0;
    cliffY = roadY + riseBase + Math.max(0, ridgeNoise) * Math.min(1, distIn / 34) + tunnel * 20;
  }

  // Gentle rolling foothills behind pushed-back Santa Monica & Carmel basins
  let townSideY = basinFloorY;
  const distPastBasin = Math.max(0, Math.max(worldX - activeXFlat, distIn - (cmZMask > smZMask ? 300 : 270)));
  if (distPastBasin > 0) {
    const hillScale = cmZMask > smZMask ? 10.0 : 12.5;
    const hillSlope = Math.pow(distPastBasin / 135, 1.18) * hillScale;
    const rolling =
      (Math.sin(worldZ * 0.008 + worldX * 0.01) * 5.2 +
        Math.cos(worldZ * 0.017 - worldX * 0.012) * 3.0 +
        4.2) *
      smoothstep01(distPastBasin / 130);
    townSideY = basinFloorY + hillSlope + rolling;
  }

  h = THREE.MathUtils.lerp(cliffY, townSideY, basinZMask);

  // Deep Bixby Creek canyon carving: plunges cleanly -47m under bridge and rises smoothly East beyond d=120m
  if (cove > 0.001) {
    const eastGorgeFade = 1 - smoothstep01((distIn - 65) / 195);
    const gorgeFloor = -7.0 + Math.sin(s * 0.07) * 1.1;
    const carved = THREE.MathUtils.lerp(h, Math.min(h, gorgeFloor), cove * eastGorgeFade);
    // Keep dramatic steep Santa Lucia canyon wall rising far behind the gorge for the overlook vista
    return carved - cove * (1 - eastGorgeFade) * 14;
  }

  return h;
}

// Building AABBs for collision, line-of-sight occlusion, and Blender GLB mounting
export interface BuildingBox {
  id: string;
  modelId:
    | 'building_cafe'
    | 'building_motel'
    | 'building_gas_station'
    | 'building_carmel_cottage'
    | 'building_beach_hotel';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  color: string;
  awningColor: string;
  signText?: string;
  town: 'santa-monica' | 'carmel';
  isGasStation?: boolean;
}

export const TOWN_BUILDINGS: BuildingBox[] = [
  // Santa Monica Oceanfront Cafe & Motel row (East of Ocean Ave, clear of Spawn Plaza at x=[42..94], z=[-243..-187])
  { id: 'sm-cafe', modelId: 'building_cafe', minX: 64, maxX: 102, minZ: -395, maxZ: -320, height: 11, color: '#e8dec8', awningColor: '#1a6b78', signText: 'PACIFIC CAFE', town: 'santa-monica' },
  { id: 'sm-surf', modelId: 'building_cafe', minX: 64, maxX: 102, minZ: -555, maxZ: -468, height: 9.5, color: '#d9ecf2', awningColor: '#e05a2b', signText: 'SANTA MONICA SURF', town: 'santa-monica' },
  { id: 'sm-gas', modelId: 'building_gas_station', minX: 136, maxX: 174, minZ: -390, maxZ: -320, height: 6.5, color: '#f2f3f5', awningColor: '#c41e2e', signText: 'COASTAL FUEL', town: 'santa-monica', isGasStation: true },
  { id: 'sm-motel', modelId: 'building_motel', minX: 136, maxX: 174, minZ: -560, maxZ: -468, height: 13, color: '#f0cbb2', awningColor: '#1c5a8a', signText: 'OCEAN PALMS MOTEL', town: 'santa-monica' },
  { id: 'sm-boutique-1', modelId: 'building_motel', minX: 64, maxX: 102, minZ: -718, maxZ: -626, height: 14, color: '#f3efe6', awningColor: '#22384c', signText: 'COAST BOUTIQUE', town: 'santa-monica' },
  { id: 'sm-hotel-1', modelId: 'building_beach_hotel', minX: 136, maxX: 174, minZ: -718, maxZ: -626, height: 22, color: '#e2d7c5', awningColor: '#b5542b', signText: 'PALISADES SUITES', town: 'santa-monica' },
  { id: 'sm-market', modelId: 'building_cafe', minX: 64, maxX: 102, minZ: -876, maxZ: -788, height: 12, color: '#cfdbe0', awningColor: '#205b46', signText: 'BAY MARKET', town: 'santa-monica' },
  { id: 'sm-lofts', modelId: 'building_beach_hotel', minX: 136, maxX: 174, minZ: -876, maxZ: -788, height: 19, color: '#e9c89f', awningColor: '#3a3f4a', signText: 'BEACH LOFTS', town: 'santa-monica' },

  // Carmel-by-the-Sea charming village cottages & boutiques
  { id: 'cm-bakery', modelId: 'building_carmel_cottage', minX: 46, maxX: 82, minZ: -9096, maxZ: -8980, height: 7.5, color: '#ede3cf', awningColor: '#4c6642', signText: 'CARMEL BAKERY', town: 'carmel' },
  { id: 'cm-inn', modelId: 'building_carmel_cottage', minX: 112, maxX: 146, minZ: -9096, maxZ: -8980, height: 9.0, color: '#e3d5be', awningColor: '#2c4c63', signText: 'CYPRESS INN', town: 'carmel' },
  { id: 'cm-gallery', modelId: 'building_carmel_cottage', minX: 46, maxX: 82, minZ: -9276, maxZ: -9170, height: 8.2, color: '#f0ece1', awningColor: '#8f4f33', signText: 'OCEAN GALLERY', town: 'carmel' },
  { id: 'cm-wine', modelId: 'building_carmel_cottage', minX: 112, maxX: 146, minZ: -9276, maxZ: -9170, height: 8.5, color: '#d9cbb8', awningColor: '#5c2d38', signText: 'MONTEREY CELLAR', town: 'carmel' },
  { id: 'cm-cafe', modelId: 'building_carmel_cottage', minX: 46, maxX: 82, minZ: -9456, maxZ: -9350, height: 7.2, color: '#e7e2d5', awningColor: '#295748', signText: 'PINE CAFE', town: 'carmel' },
  { id: 'cm-lodge', modelId: 'building_carmel_cottage', minX: 112, maxX: 146, minZ: -9456, maxZ: -9350, height: 10.5, color: '#d2c8ba', awningColor: '#364152', signText: 'POINT LOBOS LODGE', town: 'carmel' },
];

// Default spawn point strictly inside Santa Monica Oceanfront Parking Plaza (flush y = 18.00!)
export const SPAWN_POINT = {
  x: SANTA_MONICA.plaza.spawnX,
  y: SANTA_MONICA.plateauY,
  z: SANTA_MONICA.plaza.spawnZ,
  yaw: SANTA_MONICA.plaza.spawnYaw, // facing West (-X) toward Ocean Ave, PCH & Santa Monica Pier Ferris Wheel
};

export const TELEPORT_SPOTS = {
  'santa-monica': { x: SPAWN_POINT.x, y: SPAWN_POINT.y, z: SPAWN_POINT.z, yaw: SPAWN_POINT.yaw },
  'pch-wide': (() => {
    const sp = sampleTrack(1680);
    return {
      x: sp.point.x + sp.right.x * 6.5,
      y: sp.point.y,
      z: sp.point.z + sp.right.z * 6.5,
      yaw: Math.atan2(-sp.tangent.x, -sp.tangent.z),
    };
  })(),
  'bixby-bridge': (() => {
    const sp = sampleTrack(Math.round((BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5 - 50));
    return {
      x: sp.point.x + sp.right.x * 6.5,
      y: sp.point.y,
      z: sp.point.z + sp.right.z * 6.5,
      yaw: Math.atan2(-sp.tangent.x, -sp.tangent.z),
    };
  })(),
  carmel: {
    x: 28,
    y: CARMEL.plateauY,
    z: -9190,
    yaw: 0, // facing north along Scenic Rd through Carmel village
  },
};

export function isOnSantaMonicaPier(x: number, z: number): boolean {
  const pier = SANTA_MONICA.pier;
  return x <= pier.startX + 4 && x >= pier.endX + 4 && Math.abs(z - pier.z) <= pier.width * 0.5;
}

export function isInTownDriveableArea(x: number, z: number): boolean {
  // Santa Monica plateau & streets + Oceanfront Parking Plaza
  if (x >= 12 && x <= 212 && z <= -150 && z >= -960) return true;
  // Carmel plateau & streets
  if (x >= -10 && x <= 185 && z <= -8800 && z >= -9600) return true;
  return false;
}

/**
 * Returns exact continuous ground Y across PCH, Santa Monica Pier (with smooth 20cm ramp),
 * and strictly flush y = 18.00 coastal town plateaus/plazas.
 */
export function getGroundHeight(x: number, z: number, hintS?: number): number {
  const pier = SANTA_MONICA.pier;
  if (isOnSantaMonicaPier(x, z)) {
    // Smooth entry ramp from PCH (x=-13.5, y=18.0) onto pier timber deck (x=-17.5, y=17.8)
    if (x > -17.5 && x < -13.5) {
      const t = (-13.5 - x) / 4.0;
      return THREE.MathUtils.lerp(SANTA_MONICA.plateauY, pier.deckY, smoothstep01(t));
    }
    return pier.deckY;
  }
  if (isInTownDriveableArea(x, z)) return SANTA_MONICA.plateauY;
  const proj = projectToPCH(x, z, hintS);
  return proj.sample.point.y;
}

/**
 * Resolves drivable world boundaries & building collisions (open freedom in towns & pier).
 */
export function resolveWorldCollisions(
  x: number,
  z: number,
  vx: number,
  vz: number,
  hintS?: number
): { x: number; z: number; vx: number; vz: number; hitIntensity: number } {
  let rx = x;
  let rz = z;
  let rvx = vx;
  let rvz = vz;
  let hitIntensity = 0;

  // 1) Building box collisions in Santa Monica & Carmel
  const pad = 1.6;
  for (const b of TOWN_BUILDINGS) {
    if (rx > b.minX - pad && rx < b.maxX + pad && rz > b.minZ - pad && rz < b.maxZ + pad) {
      const penL = rx - (b.minX - pad);
      const penR = b.maxX + pad - rx;
      const penT = rz - (b.minZ - pad);
      const penB = b.maxZ + pad - rz;
      const m = Math.min(penL, penR, penT, penB);
      if (m === penL) { rx = b.minX - pad; if (rvx > 0) rvx *= -0.4; }
      else if (m === penR) { rx = b.maxX + pad; if (rvx < 0) rvx *= -0.4; }
      else if (m === penT) { rz = b.minZ - pad; if (rvz > 0) rvz *= -0.4; }
      else { rz = b.maxZ + pad; if (rvz < 0) rvz *= -0.4; }
      hitIntensity = Math.max(hitIntensity, Math.min(1, Math.hypot(vx, vz) * 0.03));
    }
  }

  // 2) Santa Monica Pier railings
  if (x < SANTA_MONICA.pier.startX - 2 && Math.abs(z - SANTA_MONICA.pier.z) < 40) {
    const pier = SANTA_MONICA.pier;
    const minZ = pier.z - pier.width * 0.5 + 1.8;
    const maxZ = pier.z + pier.width * 0.5 - 1.8;
    if (rz < minZ) { rz = minZ; if (rvz < 0) rvz *= -0.45; hitIntensity = Math.max(hitIntensity, 0.25); }
    if (rz > maxZ) { rz = maxZ; if (rvz > 0) rvz *= -0.45; hitIntensity = Math.max(hitIntensity, 0.25); }
    if (rx < pier.endX + 8) { rx = pier.endX + 8; if (rvx < 0) rvx *= -0.45; hitIntensity = Math.max(hitIntensity, 0.3); }
    return { x: rx, z: rz, vx: rvx, vz: rvz, hitIntensity };
  }

  // 3) Town outer perimeter bounds vs PCH guardrails
  const inSM = z <= -150 && z >= -960 && rx >= 10;
  const inCM = z <= -8800 && z >= -9600 && rx >= -10;
  if (inSM) {
    if (rx > 210) { rx = 210; if (rvx > 0) rvx *= -0.4; hitIntensity = 0.25; }
    if (rz > -152) { rz = -152; if (rvz > 0) rvz *= -0.4; hitIntensity = 0.25; }
    if (rz < -958) { rz = -958; if (rvz < 0) rvz *= -0.4; hitIntensity = 0.25; }
    return { x: rx, z: rz, vx: rvx, vz: rvz, hitIntensity };
  }
  if (inCM) {
    if (rx > 184) { rx = 184; if (rvx > 0) rvx *= -0.4; hitIntensity = 0.25; }
    if (rz > -8802) { rz = -8802; if (rvz > 0) rvz *= -0.4; hitIntensity = 0.25; }
    if (rz < -9598) { rz = -9598; if (rvz < 0) rvz *= -0.4; hitIntensity = 0.25; }
    return { x: rx, z: rz, vx: rvx, vz: rvz, hitIntensity };
  }

  // 4) On Highway 1 outside towns: clamp smoothly against West/East guardrails
  const proj = projectToPCH(rx, rz, hintS);
  const sp = proj.sample;
  const maxWest = -ROAD_HALF_WIDTH + 1.15;
  const maxEast = ROAD_HALF_WIDTH - 1.15;

  const atPierEntry = Math.abs(rz - SANTA_MONICA.pier.z) < 12;
  if (proj.d < maxWest && !atPierEntry) {
    rx = sp.point.x + sp.right.x * maxWest;
    rz = sp.point.z + sp.right.z * maxWest;
    const vn = rvx * sp.right.x + rvz * sp.right.z;
    if (vn < 0) {
      rvx -= sp.right.x * vn * 1.45;
      rvz -= sp.right.z * vn * 1.45;
      hitIntensity = Math.max(hitIntensity, Math.min(0.8, Math.abs(vn) * 0.04));
    }
  } else if (proj.d > maxEast && !sp.isTownEdge) {
    rx = sp.point.x + sp.right.x * maxEast;
    rz = sp.point.z + sp.right.z * maxEast;
    const vn = rvx * sp.right.x + rvz * sp.right.z;
    if (vn > 0) {
      rvx -= sp.right.x * vn * 1.45;
      rvz -= sp.right.z * vn * 1.45;
      hitIntensity = Math.max(hitIntensity, Math.min(0.8, Math.abs(vn) * 0.04));
    }
  }

  // Clamp north/south ends of CA-1 cleanly
  if (rz > -20) { rz = -20; if (rvz > 0) rvz *= -0.4; }
  if (rz < -10200) { rz = -10200; if (rvz < 0) rvz *= -0.4; }

  return { x: rx, z: rz, vx: rvx, vz: rvz, hitIntensity };
}

export function getZoneAt(x: number, z: number, sHint?: number): { id: string; title: string; subtitle: string } {
  const proj = projectToPCH(x, z, sHint);
  for (const zn of CA_ZONES) {
    if (proj.s >= zn.minS && proj.s < zn.maxS) {
      return { id: zn.id, title: zn.title, subtitle: zn.subtitle };
    }
  }
  return { id: 'santa-monica', title: 'SANTA MONICA', subtitle: 'Ocean Ave · Santa Monica Pier' };
}

// Pedestrian sidewalk walk paths across Santa Monica & Carmel
export interface PedPath {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
}

export const PEDESTRIAN_PATHS: PedPath[] = [
  // Santa Monica Oceanfront Parking Plaza & Pier Promenade (visible right at spawn)
  { x0: 36, z0: -252, x1: 88, z1: -252, y: 18 },
  { x0: 36, z0: -188, x1: 88, z1: -188, y: 18 },
  { x0: 34, z0: -245, x1: 34, z1: -195, y: 18 },
  { x0: 60, z0: -392, x1: 60, z1: -322, y: 18 },
  { x0: 60, z0: -552, x1: 60, z1: -472, y: 18 },
  { x0: 132, z0: -390, x1: 132, z1: -322, y: 18 },
  { x0: 132, z0: -555, x1: 132, z1: -470, y: 18 },
  // Crosswalks across Ocean Ave
  { x0: 32, z0: -272, x1: 62, z1: -272, y: 18 },
  { x0: 32, z0: -412, x1: 62, z1: -412, y: 18 },
  { x0: 32, z0: -572, x1: 62, z1: -572, y: 18 },
  // Carmel-by-the-Sea sidewalks
  { x0: 42, z0: -9090, x1: 42, z1: -8985, y: 18 },
  { x0: 108, z0: -9090, x1: 108, z1: -8985, y: 18 },
  { x0: 42, z0: -9270, x1: 42, z1: -9175, y: 18 },
  { x0: 108, z0: -9270, x1: 108, z1: -9175, y: 18 },
  { x0: 16, z0: -9120, x1: 50, z1: -9120, y: 18 },
  // Santa Monica Pier walkers
  { x0: -28, z0: -252, x1: -140, z1: -252, y: 17.8 },
  { x0: -28, z0: -268, x1: -140, z1: -268, y: 17.8 },
];

// Normalized California coastal landmass & PCH points for real HUD minimap
let cachedMinimap: {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; scale: number; offX: number; offZ: number };
  pchPath: { x: number; y: number }[];
  landPoly: { x: number; y: number }[];
  pierPts: { x: number; y: number }[];
} | null = null;

export function getRealMinimapData() {
  if (cachedMinimap) return cachedMinimap;
  const minX = -320;
  const maxX = 480;
  const minZ = -10340;
  const maxZ = 120;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const scale = Math.max(spanX, spanZ);
  const offX = (scale - spanX) * 0.5;
  const offZ = (scale - spanZ) * 0.5;

  // Stretch X slightly for crisp readable coastal strip aspect ratio on square minimap
  const stretch = (x: number, z: number) => ({
    x: THREE.MathUtils.clamp((x + 280) / 920, 0.04, 0.96),
    y: THREE.MathUtils.clamp((z + 10200) / 10360, 0.04, 0.96),
  });

  const pchPath: { x: number; y: number }[] = [];
  for (let s = 0; s <= TRACK_MAX_S; s += 160) {
    const sp = sampleTrack(s);
    pchPath.push(stretch(sp.point.x, sp.point.z));
  }

  const landPoly = [
    ...caGeo.coastline2D.map(([x, z]) => stretch(x, z)),
    { x: 1.0, y: 0.0 },
    { x: 1.0, y: 1.0 },
  ];

  const pierPts = [
    stretch(SANTA_MONICA.pier.startX, SANTA_MONICA.pier.z),
    stretch(SANTA_MONICA.pier.endX, SANTA_MONICA.pier.z),
  ];

  cachedMinimap = { bounds: { minX, maxX, minZ, maxZ, scale, offX, offZ }, pchPath, landPoly, pierPts };
  return cachedMinimap;
}

export function worldToMinimap(x: number, z: number): { x: number; y: number } {
  return {
    x: THREE.MathUtils.clamp((x + 280) / 920, 0.03, 0.97),
    y: THREE.MathUtils.clamp((z + 10200) / 10360, 0.03, 0.97),
  };
}
