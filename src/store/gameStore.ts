import { create } from 'zustand';
import {
  assetUrl,
  type CameraMode,
  type CarId,
  type CarManifestItem,
  type CarsManifest,
  type EnvManifest,
  type EnvManifestItem,
  type GameStoreState,
  type HudSnapshot,
  type IgnitionState,
  type PaintId,
  type ParticleItem,
  type PedestrianEntity,
  type PoliceEntity,
  type PropEntity,
  type TeleportSpotId,
  type TimeOfDay,
  type TrafficEntity,
} from '../types/contracts';
import { BRIDGE_SPAN, LANE_CENTERS, PEDESTRIAN_PATHS, SPAWN_POINT, TELEPORT_SPOTS } from '../world/worldMap';

const ALL_PAINTS: PaintId[] = ['rosso', 'pacific', 'obsidian', 'sunset', 'pearl'];

const CANONICAL_SLOTS = {
  paint: ['mat_body_paint'],
  glass: ['mat_glass_dark'],
  tire: ['mat_tire_rubber'],
  rim: ['mat_rim_alloy'],
  headlight: ['mat_headlight_emissive'],
  taillight: ['mat_taillight_emissive'],
};

const EMPTY_WHEELS = { fl: [], fr: [], rl: [], rr: [] };

const FALLBACK_CARS: CarManifestItem[] = [
  {
    id: 'ferrari_458',
    brand: 'Ferrari',
    model: '458 Italia',
    name: 'Ferrari 458 Italia',
    year: 2015,
    subtitle: '4.5L NA V8 · 中置后驱海岸超跑',
    tag: 'SUPERCAR',
    plate: '8FER458',
    modelPath: 'assets/cars/ferrari_458.glb',
    triangles: 112000,
    sizeBytes: 0,
    bounds: { min: [-0.97, 0, -2.265], max: [0.97, 1.21, 2.265], size: [1.94, 1.21, 4.53] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.42, 2.265], rear: [0, 0.54, -2.265] },
    exhaustOffsets: [
      [-0.14, 0.34, 2.22],
      [0.0, 0.34, 2.23],
      [0.14, 0.34, 2.22],
    ],
    defaultPaint: 'rosso',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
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
    modelPath: 'assets/cars/porsche_911_4s.glb',
    triangles: 124000,
    sizeBytes: 0,
    bounds: { min: [-0.93, 0, -2.26], max: [0.93, 1.3, 2.26], size: [1.86, 1.3, 4.52] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.38, 2.26], rear: [0, 0.48, -2.26] },
    exhaustOffsets: [
      [-0.58, 0.3, 2.18],
      [0.58, 0.3, 2.18],
    ],
    defaultPaint: 'pearl',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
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
    modelPath: 'assets/cars/porsche_930_turbo.glb',
    triangles: 39000,
    sizeBytes: 0,
    bounds: { min: [-0.89, 0, -2.145], max: [0.89, 1.28, 2.145], size: [1.78, 1.28, 4.29] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.4, 2.145], rear: [0, 0.48, -2.145] },
    exhaustOffsets: [[-0.48, 0.28, 2.08]],
    defaultPaint: 'sunset',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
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
    modelPath: 'assets/cars/lamborghini_urus.glb',
    triangles: 108000,
    sizeBytes: 0,
    bounds: { min: [-1.01, 0, -2.555], max: [1.01, 1.64, 2.555], size: [2.02, 1.64, 5.11] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.56, 2.555], rear: [0, 0.92, -2.555] },
    exhaustOffsets: [
      [-0.68, 0.36, 2.48],
      [-0.54, 0.36, 2.48],
      [0.54, 0.36, 2.48],
      [0.68, 0.36, 2.48],
    ],
    defaultPaint: 'obsidian',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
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
    modelPath: 'assets/cars/bmw_m5_f90.glb',
    triangles: 67000,
    sizeBytes: 0,
    bounds: { min: [-0.95, 0, -2.48], max: [0.95, 1.47, 2.48], size: [1.9, 1.47, 4.96] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.44, 2.48], rear: [0, 0.72, -2.48] },
    exhaustOffsets: [
      [-0.66, 0.32, 2.4],
      [0.66, 0.32, 2.4],
    ],
    defaultPaint: 'pacific',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
  },
  {
    id: 'bmw_m3_gtr',
    brand: 'BMW',
    model: 'M3 GTR (E46)',
    name: 'BMW M3 GTR (E46)',
    year: 2005,
    subtitle: '4.0L 赛车 V8 · 极品飞车传奇涂装原型',
    tag: 'RACE GT',
    plate: '9M3GTRE',
    modelPath: 'assets/cars/bmw_m3_gtr.glb',
    triangles: 84000,
    sizeBytes: 0,
    bounds: { min: [-0.92, 0, -2.305], max: [0.92, 1.35, 2.305], size: [1.84, 1.35, 4.61] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.38, 2.305], rear: [0, 0.62, -2.305] },
    exhaustOffsets: [
      [-0.52, 0.3, 2.24],
      [0.52, 0.3, 2.24],
    ],
    defaultPaint: 'pacific',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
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
    modelPath: 'assets/cars/datsun_240z.glb',
    triangles: 118000,
    sizeBytes: 0,
    bounds: { min: [-0.82, 0, -2.06], max: [0.82, 1.29, 2.06], size: [1.64, 1.29, 4.12] },
    wheelNodes: EMPTY_WHEELS,
    materialSlots: CANONICAL_SLOTS,
    plateMount: { front: [0, 0.36, 2.06], rear: [0, 0.46, -2.06] },
    exhaustOffsets: [[0.42, 0.25, 2.02]],
    defaultPaint: 'sunset',
    paints: ALL_PAINTS,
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
    sourceAttribution: 'Built-in fallback spec',
    blenderPolished: false,
  },
];

const DEFAULT_HUD: HudSnapshot = {
  speedKmh: 0,
  gear: 1,
  rpm: 0,
  nitro: 100,
  isNitro: false,
  isDrifting: false,
  ignitionState: 'off',
  wantedStars: 0,
  wantedFlash: false,
  isEscaping: false,
  escapeTimer: 10.0,
  wantedClearedTimer: 0,
  score: 0,
  skillChainScore: 0,
  skillMultiplier: 1,
  skillTimerNorm: 0,
  activeSkillLabel: '',
  chainBrokenFlash: 0,
  hitFlash: 0,
  zoneTitle: 'SANTA MONICA',
  zoneSubtitle: 'Ocean Ave · Santa Monica Pier',
  zoneBannerAlpha: 1,
  playerX: SPAWN_POINT.x,
  playerZ: SPAWN_POINT.z,
  playerHeading: SPAWN_POINT.yaw,
  activePoliceCount: 0,
  policeBlips: [],
};

const TELEPORT_ZONE_META: Record<
  TeleportSpotId,
  { sHint: number; id: string; title: string; subtitle: string }
> = {
  'santa-monica': {
    sHint: 215,
    id: 'santa-monica',
    title: 'SANTA MONICA',
    subtitle: 'Ocean Ave · Santa Monica Pier',
  },
  'pch-wide': {
    sHint: 1680,
    id: 'malibu',
    title: 'MALIBU COAST',
    subtitle: 'Pacific Coast Highway · 6-Lane Coastal Run',
  },
  'bixby-bridge': {
    sHint: Math.round((BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5 - 50),
    id: 'bixby',
    title: 'BIXBY CREEK BRIDGE',
    subtitle: 'Big Sur · Historic 1932 Arch',
  },
  carmel: {
    sHint: 9200,
    id: 'carmel',
    title: 'CARMEL-BY-THE-SEA',
    subtitle: 'Scenic Road · Cypress Village',
  },
};

export const MAX_SKID_SEGMENTS = 260;
export const MAX_PARTICLES = 240;

const TRAFFIC_COLORS = [
  '#d8dde4',
  '#1d222b',
  '#7b8794',
  '#9e2626',
  '#1e4e7a',
  '#b6893a',
  '#2c5442',
  '#525964',
];
const SHIRT_COLORS = [
  '#e05a47',
  '#2b7bb9',
  '#f2c14e',
  '#468966',
  '#d8d8d8',
  '#8a5a96',
  '#2e3340',
  '#ec8f44',
];
const PANTS_COLORS = ['#222c3c', '#3c4a5e', '#b8ab95', '#1d1e22', '#4a3d33'];
const SKIN_COLORS = ['#f0c7a0', '#d8a47f', '#b57b52', '#8a5638', '#f5d7bc'];

export const sim = {
  // World-space player state (starts stationary & OFF in Santa Monica Oceanfront Parking Plaza)
  x: SPAWN_POINT.x,
  y: SPAWN_POINT.y,
  z: SPAWN_POINT.z,
  vx: 0,
  vz: 0,
  yaw: SPAWN_POINT.yaw,
  speed: 0,
  lateralVel: 0,
  slipAngle: 0,
  steerAngle: 0,
  wheelSpin: 0,
  sHint: 215,

  // Ignition sequence (strictly OFF on spawn/reset/car switch/teleport)
  ignitionState: 'off' as IgnitionState,
  ignitionTimer: 0,
  ignitionDuration: 0.72,
  ignitionAudioFired: false,
  crankShake: 0,

  // Suspension dynamics
  pitch: 0,
  pitchVel: 0,
  roll: 0,
  rollVel: 0,
  heave: 0,
  heaveVel: 0,

  // States
  isBraking: false,
  isDrifting: false,
  isNitro: false,
  nitro: 100,
  rpm: 0,
  gear: 1,
  lastGear: 1,
  backfireTimer: 0,

  // Feedback
  cameraShake: 0,
  hitFlash: 0,
  chainBrokenTimer: 0,
  impactTrigger: 0,
  nearMissTrigger: false,
  nearMissPan: 0,
  hornTrigger: false,
  coneHitTrigger: false,
  shiftTrigger: false,
  pedHitTrigger: false,
  wantedClearTrigger: false,
  snapCamera: true,
  freezeForStage: false,

  // GTA Wanted system: ZERO initial police, triggered ONLY by hitting pedestrians
  wantedStars: 0,
  isEscaping: false,
  escapeTimer: 10.0,
  wantedClearedTimer: 0,
  pedsStruck: 0,

  // Score, Skill Chain & Zone Banner
  score: 0,
  skillChainScore: 0,
  skillMultiplier: 1.0,
  skillTimer: 0,
  skillMaxTimer: 3.4,
  activeSkillLabel: '',
  driftComboTimer: 0,
  currentDriftM: 0,
  prevSpeed: 0,
  currentZoneId: 'santa-monica',
  zoneTitle: 'SANTA MONICA',
  zoneSubtitle: 'Ocean Ave · Santa Monica Pier',
  zoneBannerTimer: 3.5,
  elapsed: 0,
  timeAccumulator: 0,

  // World cache for CameraRig & Police lights
  worldPos: [SPAWN_POINT.x, SPAWN_POINT.y, SPAWN_POINT.z] as [number, number, number],
  worldHeading: SPAWN_POINT.yaw,
  nearestPolicePos: [
    [0, -100, 0],
    [0, -100, 0],
  ] as [[number, number, number], [number, number, number]],
  nearestPoliceActive: [false, false] as [boolean, boolean],
  nearestPoliceStrobe: [0, 0] as [number, number],

  // Entities
  traffic: [] as TrafficEntity[],
  police: [] as PoliceEntity[],
  pedestrians: [] as PedestrianEntity[],
  props: [] as PropEntity[],
  particles: [] as ParticleItem[],
  particleCursor: 0,
  skidLeft: [] as { x: number; y: number; z: number; rx: number; rz: number }[],
  skidRight: [] as { x: number; y: number; z: number; rx: number; rz: number }[],
};

export function createInitialTraffic(): TrafficEntity[] {
  const kinds: TrafficEntity['kind'][] = ['sedan', 'suv', 'coupe', 'pickup'];
  const plates = [
    '8KLM492',
    '9RJV218',
    '7TXQ804',
    '8BNC517',
    '9WPD663',
    '7HGS341',
    '8ZMR925',
    '9FKA108',
  ];
  const list: TrafficEntity[] = [];
  for (let i = 0; i < 34; i++) {
    const lane = i % 6;
    const isSouthbound = lane < 3;
    const dir: 1 | -1 = isSouthbound ? -1 : 1;
    const s = 380 + i * 265 + ((i * 53) % 85);
    list.push({
      id: i,
      s,
      d: LANE_CENTERS[lane],
      lane,
      dir,
      speed: 19 + (i % 5) * 2.4,
      baseSpeed: 19 + (i % 5) * 2.4,
      kind: kinds[i % kinds.length],
      color: TRAFFIC_COLORS[i % TRAFFIC_COLORS.length],
      plate: plates[i % plates.length],
      swerveOffset: 0,
      honkTimer: 0,
      wheelSpin: 0,
      nearMissAwarded: false,
      hitCooldown: 0,
    });
  }
  return list;
}

export function createInitialPolice(): PoliceEntity[] {
  // ZERO initial police; activated strictly when wantedStars >= 1
  return Array.from({ length: 4 }, (_, i) => ({
    id: i,
    active: false,
    x: 0,
    y: -100,
    z: 0,
    vx: 0,
    vz: 0,
    yaw: 0,
    speed: 0,
    strobePhase: i * 1.5,
    hitCooldown: 0,
    wheelSpin: 0,
  }));
}

export function createInitialPedestrians(): PedestrianEntity[] {
  const list: PedestrianEntity[] = [];
  for (let i = 0; i < 56; i++) {
    const pathIndex = i % PEDESTRIAN_PATHS.length;
    const p = PEDESTRIAN_PATHS[pathIndex];
    const t = ((i * 0.27) % 0.88) + 0.06;
    const x = p.x0 + (p.x1 - p.x0) * t;
    const z = p.z0 + (p.z1 - p.z0) * t;
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const yaw = Math.atan2(-(p.x1 - p.x0) * dir, -(p.z1 - p.z0) * dir);
    list.push({
      id: i,
      pathIndex,
      t,
      dir,
      speed: 1.25 + (i % 4) * 0.22,
      x,
      y: p.y,
      z,
      yaw,
      walkPhase: i * 1.3,
      shirtColor: SHIRT_COLORS[i % SHIRT_COLORS.length],
      pantsColor: PANTS_COLORS[i % PANTS_COLORS.length],
      skinColor: SKIN_COLORS[i % SKIN_COLORS.length],
      knocked: false,
      knockTimer: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
    });
  }
  return list;
}

export function createInitialProps(): PropEntity[] {
  const list: PropEntity[] = [];
  let id = 0;
  const spots = [1250, 1850, 2550, 3300, 4100, 5200, 6100, 7200, 8100];
  for (const s of spots) {
    for (let k = 0; k < 4; k++) {
      list.push({
        id: id++,
        s: s + k * 8,
        d: (id % 2 === 0 ? 1 : -1) * 13.6,
        knocked: false,
        pos: [0, 0, 0],
        vel: [0, 0, 0],
        rot: [0, 0, 0],
        rotVel: [0, 0, 0],
      });
    }
  }
  return list;
}

export function initParticles(): ParticleItem[] {
  return Array.from({ length: MAX_PARTICLES }, () => ({
    active: false,
    kind: 'smoke',
    x: 0,
    y: -100,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    size: 0.4,
  }));
}

function resetIgnitionAndMotion(): void {
  sim.vx = 0;
  sim.vz = 0;
  sim.speed = 0;
  sim.prevSpeed = 0;
  sim.lateralVel = 0;
  sim.slipAngle = 0;
  sim.steerAngle = 0;
  sim.ignitionState = 'off';
  sim.ignitionTimer = 0;
  sim.ignitionAudioFired = false;
  sim.crankShake = 0;
  sim.rpm = 0;
  sim.gear = 1;
  sim.lastGear = 1;
  sim.isBraking = false;
  sim.isDrifting = false;
  sim.isNitro = false;
  sim.backfireTimer = 0;
}

export function resetPlayerToSpawn(keepEntities = false): void {
  sim.x = SPAWN_POINT.x;
  sim.y = SPAWN_POINT.y;
  sim.z = SPAWN_POINT.z;
  sim.yaw = SPAWN_POINT.yaw;
  sim.wheelSpin = 0;
  sim.sHint = 215;
  resetIgnitionAndMotion();
  sim.pitch = 0;
  sim.pitchVel = 0;
  sim.roll = 0;
  sim.rollVel = 0;
  sim.heave = 0;
  sim.heaveVel = 0;
  sim.nitro = 100;
  sim.cameraShake = 0;
  sim.hitFlash = 0;
  sim.chainBrokenTimer = 0;
  sim.impactTrigger = 0;
  sim.nearMissTrigger = false;
  sim.nearMissPan = 0;
  sim.hornTrigger = false;
  sim.coneHitTrigger = false;
  sim.shiftTrigger = false;
  sim.pedHitTrigger = false;
  sim.wantedClearTrigger = false;
  sim.wantedStars = 0;
  sim.isEscaping = false;
  sim.escapeTimer = 10.0;
  sim.wantedClearedTimer = 0;
  sim.pedsStruck = 0;
  sim.score = 0;
  sim.skillChainScore = 0;
  sim.skillMultiplier = 1.0;
  sim.skillTimer = 0;
  sim.activeSkillLabel = '';
  sim.driftComboTimer = 0;
  sim.currentDriftM = 0;
  sim.currentZoneId = 'santa-monica';
  sim.zoneTitle = 'SANTA MONICA';
  sim.zoneSubtitle = 'Ocean Ave · Santa Monica Pier';
  sim.zoneBannerTimer = 3.2;
  sim.worldPos = [sim.x, sim.y, sim.z];
  sim.worldHeading = sim.yaw;
  sim.nearestPolicePos = [
    [0, -100, 0],
    [0, -100, 0],
  ];
  sim.nearestPoliceActive = [false, false];
  sim.nearestPoliceStrobe = [0, 0];
  sim.skidLeft = [];
  sim.skidRight = [];
  sim.snapCamera = true;
  sim.freezeForStage = false;
  if (!keepEntities) {
    sim.traffic = createInitialTraffic();
    sim.police = createInitialPolice();
    sim.pedestrians = createInitialPedestrians();
    sim.props = createInitialProps();
    sim.particles = initParticles();
    sim.particleCursor = 0;
  } else {
    for (const p of sim.police) p.active = false;
  }
}

resetPlayerToSpawn(false);

export const useGameStore = create<GameStoreState>((set) => ({
  phase: 'garage',
  carId: 'ferrari_458',
  paintId: 'rosso',
  timeOfDay: 'sunset',
  cameraMode: 'horizon',
  muted: false,
  assetsReady: false,
  carsManifest: FALLBACK_CARS,
  envManifest: [],
  hud: DEFAULT_HUD,
  stageCameraOverride: null,

  setPhase: (phase) => set({ phase }),
  setCarId: (carId: CarId) => {
    resetIgnitionAndMotion();
    set((st) => ({
      carId,
      hud: {
        ...st.hud,
        ignitionState: 'off',
        speedKmh: 0,
        rpm: 0,
        gear: 1,
        isNitro: false,
        isDrifting: false,
      },
    }));
  },
  setPaintId: (paintId: PaintId) => set({ paintId }),
  setTimeOfDay: (timeOfDay: TimeOfDay) => set({ timeOfDay }),
  cycleCameraMode: () =>
    set((st) => {
      const order: CameraMode[] = ['horizon', 'chase', 'hood'];
      return { cameraMode: order[(order.indexOf(st.cameraMode) + 1) % order.length] };
    }),
  setCameraMode: (cameraMode: CameraMode) => set({ cameraMode }),
  toggleMute: () => set((st) => ({ muted: !st.muted })),
  setAssetsReady: (assetsReady: boolean) => set({ assetsReady }),
  setCarsManifest: (carsManifest: CarManifestItem[]) => set({ carsManifest }),
  setEnvManifest: (envManifest: EnvManifestItem[]) => set({ envManifest }),
  setHud: (hud: HudSnapshot) => set({ hud }),
  setStageCameraOverride: (stageCameraOverride) => set({ stageCameraOverride }),

  startGame: () => {
    resetPlayerToSpawn(false);
    set({
      phase: 'playing',
      stageCameraOverride: null,
      hud: { ...DEFAULT_HUD },
    });
  },
  togglePause: () =>
    set((st) => {
      if (st.phase === 'playing') return { phase: 'paused' };
      if (st.phase === 'paused') return { phase: 'playing' };
      return st;
    }),
  resetToGarage: () => {
    resetPlayerToSpawn(false);
    set({
      phase: 'garage',
      stageCameraOverride: null,
      hud: { ...DEFAULT_HUD },
    });
  },
  teleportTo: (spot: TeleportSpotId) => {
    const t = TELEPORT_SPOTS[spot];
    const meta = TELEPORT_ZONE_META[spot];
    sim.x = t.x;
    sim.y = t.y;
    sim.z = t.z;
    sim.yaw = t.yaw;
    sim.sHint = meta.sHint;
    resetIgnitionAndMotion();
    sim.currentZoneId = meta.id;
    sim.zoneTitle = meta.title;
    sim.zoneSubtitle = meta.subtitle;
    sim.zoneBannerTimer = 3.2;
    sim.snapCamera = true;
    sim.freezeForStage = false;
    sim.worldPos = [sim.x, sim.y, sim.z];
    sim.worldHeading = sim.yaw;
    set((st) => ({
      phase: 'playing',
      stageCameraOverride: null,
      hud: {
        ...st.hud,
        ignitionState: 'off',
        speedKmh: 0,
        rpm: 0,
        gear: 1,
        isNitro: false,
        isDrifting: false,
        playerX: t.x,
        playerZ: t.z,
        playerHeading: t.yaw,
        zoneTitle: meta.title,
        zoneSubtitle: meta.subtitle,
        zoneBannerAlpha: 1,
      },
    }));
  },
}));

let manifestsPromise: Promise<void> | null = null;

/**
 * Fetches runtime car & environment manifests with graceful fallback to built-in 7-car specs.
 */
export function loadManifests(): Promise<void> {
  if (manifestsPromise) return manifestsPromise;

  manifestsPromise = (async () => {
    const [carsRes, envRes] = await Promise.allSettled([
      fetch(assetUrl('assets/cars-manifest.json'), { cache: 'no-cache' }),
      fetch(assetUrl('assets/env-manifest.json'), { cache: 'no-cache' }),
    ]);

    const store = useGameStore.getState();

    if (carsRes.status === 'fulfilled' && carsRes.value.ok) {
      try {
        const parsed = (await carsRes.value.json()) as Partial<CarsManifest>;
        if (Array.isArray(parsed.cars) && parsed.cars.length > 0) {
          store.setCarsManifest(parsed.cars);
        }
      } catch {
        // Keep built-in fallback cars manifest
      }
    }

    if (envRes.status === 'fulfilled' && envRes.value.ok) {
      try {
        const parsed = (await envRes.value.json()) as Partial<EnvManifest>;
        if (Array.isArray(parsed.assets)) {
          store.setEnvManifest(parsed.assets);
        }
      } catch {
        // Leave env manifest empty when unavailable
      }
    }

    useGameStore.getState().setAssetsReady(true);
  })();

  return manifestsPromise;
}
