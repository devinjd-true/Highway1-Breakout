/**
 * Highway 1 Breakout 2.0 — Shared Data Contracts & Constants
 * Locked by Coordinator BEFORE parallel 6-worker /swarm execution.
 * Workers MUST import types/helpers from this file and MUST NOT modify it.
 */

export const WORLD_COMPASS = {
  north: '-Z',
  south: '+Z',
  westOcean: '-X',
  eastMountains: '+X',
} as const;

/**
 * Every Blender-polished car GLB exports with:
 * - Front nose facing +Z, rear tail facing -Z
 * - Exact wheel bottom contact grounded at Y = 0
 * - Centered on X = 0, Z = 0
 *
 * Three.js vehicle runtime uses yaw = 0 facing -Z (North),
 * fwd = (-sin(yaw), 0, -cos(yaw)), so PlayerCar mounts the GLB
 * inside an inner group with rotation={[0, Math.PI, 0]}.
 */
export const CAR_GLTF_FORWARD = '+Z' as const;

export const BASE_PATH = '/Highway1-Breakout/';

export function assetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relPath.replace(/^\/+/, '')}`;
}

export type CarId =
  | 'ferrari_458'
  | 'porsche_911_4s'
  | 'porsche_930_turbo'
  | 'lamborghini_urus'
  | 'bmw_m5_f90'
  | 'bmw_m3_gtr'
  | 'datsun_240z'
  | (string & {});

export type GamePhase = 'garage' | 'playing' | 'paused';
export type IgnitionState = 'off' | 'cranking' | 'running';
export type PaintId = 'rosso' | 'pacific' | 'obsidian' | 'sunset' | 'pearl';
export type TimeOfDay = 'sunset' | 'noon' | 'neon';
export type CameraMode = 'horizon' | 'chase' | 'hood';
export type TeleportSpotId = 'santa-monica' | 'pch-wide' | 'bixby-bridge' | 'carmel';

export interface CarPaintOption {
  id: PaintId;
  name: string;
  swatch: string;
  color: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  envMapIntensity: number;
}

export interface CarManifestItem {
  id: string;
  brand: string;
  model: string;
  name: string;
  year: number;
  subtitle: string;
  tag: string;
  plate: string; // Real California DMV plate matching model (e.g. '8FER458')
  modelPath: string; // Relative to public/, e.g. 'assets/cars/ferrari_458.glb'
  triangles: number;
  sizeBytes: number;
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
  wheelNodes: {
    fl: string[];
    fr: string[];
    rl: string[];
    rr: string[];
  };
  materialSlots: {
    paint: string[];
    glass: string[];
    tire: string[];
    rim: string[];
    headlight: string[];
    taillight: string[];
  };
  plateMount: {
    front: [number, number, number]; // +Z nose in polished GLB space
    rear: [number, number, number]; // -Z tail in polished GLB space
  };
  exhaustOffsets: [number, number, number][]; // Runtime car space (+Z rear tail)
  defaultPaint: PaintId;
  paints: PaintId[];
  specs: {
    hp: number;
    topSpeedKmh: number;
    topSpeedMs: number;
    accel: number;
    drift: number;
    handling: number;
    mass: number;
    accelRate: number;
    brakeRate: number;
    grip: number;
    driftGrip: number;
    nitroBonus: number;
  };
  sourceAttribution: string;
  blenderPolished: boolean;
}

export interface CarsManifest {
  version: string;
  generatedAt: string;
  blenderVersion: string;
  cars: CarManifestItem[];
}

export interface EnvManifestItem {
  id: string;
  category: 'landmark' | 'building' | 'vegetation' | 'prop';
  name: string;
  modelPath: string; // Relative to public/, e.g. 'assets/env/santa_monica_pier.glb'
  triangles: number;
  sizeBytes: number;
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
  animatedNodes?: string[]; // e.g. ['FerrisWheelRotor']
  blenderBuilt: boolean;
}

export interface EnvManifest {
  version: string;
  generatedAt: string;
  blenderVersion: string;
  assets: EnvManifestItem[];
}

export interface CaGeographyData {
  meta: {
    source: string;
    generatedAt: string;
    gpsSamples: { name: string; lat: number; lon: number; y: number; zone: string }[];
    totalLengthMeters?: number;
    compass: {
      north: string;
      south: string;
      westOcean: string;
      eastMountains: string;
    };
  };
  spine: [number, number, number][];
  coastline2D: [number, number][];
  zones: { id: string; title: string; subtitle: string; minS: number; maxS: number }[];
  landmarks: {
    santaMonicaPierS: number;
    bixbyBridgeSpan: { start: number; end: number };
    bigSurTunnelSpan: { start: number; end: number };
    carmelEntryS: number;
  };
  towns: {
    santaMonica: {
      name: string;
      originZ: number;
      plateauY: number;
      minS: number;
      maxS: number;
      avenuesX: number[];
      avenueNames: string[];
      streetsZ: number[];
      streetNames: string[];
      plaza: {
        centerX: number;
        centerZ: number;
        widthX: number;
        lengthZ: number;
        spawnX: number;
        spawnZ: number;
        spawnYaw: number;
      };
      pier: {
        startX: number;
        endX: number;
        z: number;
        width: number;
        deckY: number;
        ferrisX: number;
        ferrisZ: number;
      };
    };
    carmel: {
      name: string;
      plateauY: number;
      minS: number;
      maxS: number;
      centerXOffset: number;
      avenuesX: number[];
      avenueNames: string[];
      streetsZ: number[];
      streetNames: string[];
      plaza: {
        centerX: number;
        centerZ: number;
        widthX: number;
        lengthZ: number;
      };
    };
  };
}

export interface TimePreset {
  id: TimeOfDay;
  name: string;
  enName: string;
  hdri: string;
  envIntensity: number;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  skyGlow: string;
  cloudTint: string;
  sunDir: [number, number, number]; // STRICTLY West (-X) over Pacific Ocean!
  sunColor: string;
  sunIntensity: number;
  sunDiscColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  fogColor: string;
  fogDensity: number;
  oceanDeep: string;
  oceanShallow: string;
  oceanSpecular: string;
  oceanFoam: string;
  exposure: number;
  bloomIntensity: number;
  bloomThreshold: number;
  headlightIntensity: number;
  neonStrength: number;
}

export const PAINT_PRESETS: CarPaintOption[] = [
  {
    id: 'rosso',
    name: 'Rosso Corsa 红',
    swatch: '#c4101b',
    color: '#9e0a12',
    metalness: 0.42,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.35,
  },
  {
    id: 'pacific',
    name: '太平洋蓝',
    swatch: '#1062c4',
    color: '#0a4898',
    metalness: 0.52,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.4,
  },
  {
    id: 'obsidian',
    name: '曜石缎黑',
    swatch: '#20242c',
    color: '#11141a',
    metalness: 0.4,
    roughness: 0.34,
    clearcoat: 0.5,
    clearcoatRoughness: 0.22,
    envMapIntensity: 1.2,
  },
  {
    id: 'sunset',
    name: '加州日落橙',
    swatch: '#e84810',
    color: '#ca3508',
    metalness: 0.46,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.045,
    envMapIntensity: 1.38,
  },
  {
    id: 'pearl',
    name: '马里布钛银',
    swatch: '#d0d8e4',
    color: '#b4becb',
    metalness: 0.58,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.42,
  },
];

export const TIME_PRESETS: Record<TimeOfDay, TimePreset> = {
  sunset: {
    id: 'sunset',
    name: '黄金日落',
    enName: 'GOLDEN HOUR',
    hdri: 'assets/hdri/sunset.hdr',
    envIntensity: 0.85,
    skyZenith: '#182b52',
    skyMid: '#7d4166',
    skyHorizon: '#ea864e',
    skyGlow: '#ffc97d',
    cloudTint: '#ffa86e',
    sunDir: [-0.92, 0.16, -0.18], // True West over Pacific Ocean
    sunColor: '#ffad66',
    sunIntensity: 2.65,
    sunDiscColor: '#fff1cc',
    hemiSky: '#eb936c',
    hemiGround: '#32261e',
    hemiIntensity: 0.48,
    rimColor: '#8d64b8',
    rimIntensity: 0.52,
    fogColor: '#df885a',
    fogDensity: 0.00058,
    oceanDeep: '#071d36',
    oceanShallow: '#11415e',
    oceanSpecular: '#ffbc6e',
    oceanFoam: '#ffdfbe',
    exposure: 0.94,
    bloomIntensity: 0.28,
    bloomThreshold: 1.42,
    headlightIntensity: 0.9,
    neonStrength: 0.12,
  },
  noon: {
    id: 'noon',
    name: '晴空正午',
    enName: 'PACIFIC NOON',
    hdri: 'assets/hdri/noon.hdr',
    envIntensity: 0.92,
    skyZenith: '#1b54a0',
    skyMid: '#5596db',
    skyHorizon: '#b6dcf5',
    skyGlow: '#fff4de',
    cloudTint: '#ffffff',
    sunDir: [-0.56, 0.78, -0.24],
    sunColor: '#fff8ea',
    sunIntensity: 2.85,
    sunDiscColor: '#ffffff',
    hemiSky: '#8fc5f2',
    hemiGround: '#59503d',
    hemiIntensity: 0.62,
    rimColor: '#9bd1f7',
    rimIntensity: 0.28,
    fogColor: '#a8d3f0',
    fogDensity: 0.00052,
    oceanDeep: '#05335e',
    oceanShallow: '#0e7499',
    oceanSpecular: '#fff6e0',
    oceanFoam: '#eef9ff',
    exposure: 0.92,
    bloomIntensity: 0.18,
    bloomThreshold: 1.42,
    headlightIntensity: 0.12,
    neonStrength: 0.0,
  },
  neon: {
    id: 'neon',
    name: '暮色霓虹',
    enName: 'VICE TWILIGHT',
    hdri: 'assets/hdri/neon.hdr',
    envIntensity: 0.68,
    skyZenith: '#050819',
    skyMid: '#1d103c',
    skyHorizon: '#6b255f',
    skyGlow: '#e84c96',
    cloudTint: '#592561',
    sunDir: [-0.94, 0.08, -0.18],
    sunColor: '#ff5e9e',
    sunIntensity: 1.4,
    sunDiscColor: '#ff9ac0',
    hemiSky: '#293575',
    hemiGround: '#0e0b1a',
    hemiIntensity: 0.48,
    rimColor: '#2de2e6',
    rimIntensity: 1.12,
    fogColor: '#24143e',
    fogDensity: 0.0009,
    oceanDeep: '#04091b',
    oceanShallow: '#0c2344',
    oceanSpecular: '#ff4da6',
    oceanFoam: '#49d8ee',
    exposure: 1.0,
    bloomIntensity: 0.48,
    bloomThreshold: 1.16,
    headlightIntensity: 2.8,
    neonStrength: 1.0,
  },
};

export interface TrafficEntity {
  id: number;
  s: number;
  d: number;
  lane: number;
  dir: 1 | -1;
  speed: number;
  baseSpeed: number;
  kind: 'sedan' | 'suv' | 'coupe' | 'pickup';
  color: string;
  plate: string;
  swerveOffset: number;
  honkTimer: number;
  wheelSpin: number;
  nearMissAwarded: boolean;
  hitCooldown: number;
}

export interface PoliceEntity {
  id: number;
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  speed: number;
  strobePhase: number;
  hitCooldown: number;
  wheelSpin: number;
}

export interface PedestrianEntity {
  id: number;
  pathIndex: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  walkPhase: number;
  shirtColor: string;
  pantsColor: string;
  skinColor: string;
  knocked: boolean;
  knockTimer: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotZ: number;
}

export interface PropEntity {
  id: number;
  s: number;
  d: number;
  knocked: boolean;
  pos: [number, number, number];
  vel: [number, number, number];
  rot: [number, number, number];
  rotVel: [number, number, number];
}

export interface ParticleItem {
  active: boolean;
  kind: 'smoke' | 'spark';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

export interface HudSnapshot {
  speedKmh: number;
  gear: number;
  rpm: number;
  nitro: number;
  isNitro: boolean;
  isDrifting: boolean;
  ignitionState: IgnitionState;
  wantedStars: number;
  wantedFlash: boolean;
  isEscaping: boolean;
  escapeTimer: number;
  wantedClearedTimer: number;
  score: number;
  skillChainScore: number;
  skillMultiplier: number;
  skillTimerNorm: number;
  activeSkillLabel: string;
  chainBrokenFlash: number;
  hitFlash: number;
  zoneTitle: string;
  zoneSubtitle: string;
  zoneBannerAlpha: number;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  activePoliceCount: number;
  policeBlips: { x: number; z: number }[];
}

export interface GameStoreState {
  phase: GamePhase;
  carId: CarId;
  paintId: PaintId;
  timeOfDay: TimeOfDay;
  cameraMode: CameraMode;
  muted: boolean;
  assetsReady: boolean;
  carsManifest: CarManifestItem[];
  envManifest: EnvManifestItem[];
  hud: HudSnapshot;
  stageCameraOverride: {
    active: boolean;
    pos: [number, number, number];
    lookAt: [number, number, number];
    fov?: number;
  } | null;

  setPhase: (phase: GamePhase) => void;
  setCarId: (id: CarId) => void;
  setPaintId: (id: PaintId) => void;
  setTimeOfDay: (tod: TimeOfDay) => void;
  cycleCameraMode: () => void;
  setCameraMode: (mode: CameraMode) => void;
  toggleMute: () => void;
  setAssetsReady: (ready: boolean) => void;
  setCarsManifest: (cars: CarManifestItem[]) => void;
  setEnvManifest: (assets: EnvManifestItem[]) => void;
  setHud: (hud: HudSnapshot) => void;
  setStageCameraOverride: (ov: GameStoreState['stageCameraOverride']) => void;
  startGame: () => void;
  togglePause: () => void;
  resetToGarage: () => void;
  teleportTo: (spot: TeleportSpotId) => void;
}

export interface GameDebugBridge {
  isReady: () => boolean;
  getState: () => Record<string, unknown>;
  setStage: (stage: string) => void;
  triggerPedHit: () => void;
  escapePolice: () => void;
  ignite: () => void;
  setTimeOfDay: (tod: TimeOfDay) => void;
  setPaused: (paused: boolean) => void;
  stepSim?: (seconds: number) => void;
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugBridge;
  }
}
