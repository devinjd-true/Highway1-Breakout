import { create } from 'zustand';
import type { CameraMode, CarId, PaintId, TimeOfDay } from './assets';
import { CHECKPOINTS, LANE_CENTERS, TRACK_GAMEPLAY_END } from './track';

export type GamePhase = 'garage' | 'playing' | 'paused' | 'finished' | 'failed';

export type TrafficType = 'sedan' | 'suv' | 'truck' | 'van' | 'taxi';

export interface TrafficEntity {
  id: number;
  s: number;
  d: number;
  lane: number;
  dir: 1 | -1; // +1 northbound (same as player), -1 southbound (oncoming)
  speed: number;
  baseSpeed: number;
  type: TrafficType;
  color: string;
  swerveOffset: number;
  honkTimer: number;
  wheelSpin: number;
  nearMissAwarded: boolean;
  hitCooldown: number;
}

export interface PoliceEntity {
  id: number;
  active: boolean;
  s: number;
  d: number;
  speed: number;
  yaw: number;
  laneOffset: number;
  strobePhase: number;
  pitTimer: number;
  isRoadblock: boolean;
  roadblockAngle: number;
  wheelSpin: number;
  hitCooldown: number;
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
  kind: 'cone' | 'bollard';
}

export interface HudSnapshot {
  speedKmh: number;
  gear: number;
  rpm: number; // 0..1
  nitro: number; // 0..100
  isNitro: boolean;
  isDrifting: boolean;
  timeLeft: number;
  elapsed: number;
  checkpointIndex: number;
  totalCheckpoints: number;
  checkpointLabel: string;
  checkpointFlash: number;
  distanceLeftM: number;
  progress: number; // 0..1
  wantedStars: number;
  wantedFlash: boolean;
  score: number;
  skillChainScore: number;
  skillMultiplier: number;
  skillTimerNorm: number; // 0..1
  activeSkillLabel: string;
  chainBrokenFlash: number;
  hitFlash: number;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  policeBlips: { x: number; z: number; isRoadblock: boolean }[];
}

export interface FinalStats {
  won: boolean;
  grade: 'S' | 'A' | 'B' | 'C';
  score: number;
  elapsed: number;
  maxSpeedKmh: number;
  maxMultiplier: number;
  longestDriftM: number;
  nearMissCount: number;
  conesSmashed: number;
  wantedStarsMax: number;
}

export interface GameStoreState {
  phase: GamePhase;
  carId: CarId;
  paintId: PaintId;
  timeOfDay: TimeOfDay;
  cameraMode: CameraMode;
  muted: boolean;
  assetsReady: boolean;
  hud: HudSnapshot;
  finalStats: FinalStats | null;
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
  setHud: (hud: HudSnapshot) => void;
  setFinalStats: (stats: FinalStats | null) => void;
  setStageCameraOverride: (ov: GameStoreState['stageCameraOverride']) => void;
  startGame: () => void;
  togglePause: () => void;
  resetToGarage: () => void;
}

const DEFAULT_HUD: HudSnapshot = {
  speedKmh: 0,
  gear: 1,
  rpm: 0.14,
  nitro: 100,
  isNitro: false,
  isDrifting: false,
  timeLeft: 46,
  elapsed: 0,
  checkpointIndex: 0,
  totalCheckpoints: CHECKPOINTS.length,
  checkpointLabel: CHECKPOINTS[0].label,
  checkpointFlash: 0,
  distanceLeftM: TRACK_GAMEPLAY_END,
  progress: 0,
  wantedStars: 1,
  wantedFlash: false,
  score: 0,
  skillChainScore: 0,
  skillMultiplier: 1,
  skillTimerNorm: 0,
  activeSkillLabel: '',
  chainBrokenFlash: 0,
  hitFlash: 0,
  playerX: 0,
  playerZ: 0,
  playerHeading: 0,
  policeBlips: [],
};

// Mutable high-frequency simulation state (read directly in R3F useFrame, zero React re-renders)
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

export interface SkidPoint {
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
  alpha: number;
}

export const TRAFFIC_COLORS = [
  '#e8eaee',
  '#232b36',
  '#8c99a8',
  '#b52a2a',
  '#1f548c',
  '#c9973e',
  '#2f614d',
  '#5d6470',
];

export const MAX_SKID_SEGMENTS = 260;
export const MAX_PARTICLES = 220;

export const sim = {
  // Player kinematics (curvilinear road coordinates s, d)
  s: 12,
  d: 2.2,
  speed: 0, // m/s
  lateralVel: 0, // m/s
  yaw: 0, // heading offset relative to road tangent (radians, + = left, - = right)
  slipAngle: 0, // visual drift yaw
  steerAngle: 0, // wheel steering radians
  wheelSpin: 0,
  airY: 0,
  airVy: 0,

  // Suspension spring-damper dynamics
  pitch: 0, // + = squat (nose up), - = dive (nose down)
  pitchVel: 0,
  roll: 0, // + = lean right, - = lean left
  rollVel: 0,
  heave: 0,
  heaveVel: 0,

  // Control states
  isBraking: false,
  isDrifting: false,
  isNitro: false,
  isAirborne: false,
  nitro: 100,
  rpm: 0.14,
  gear: 1,
  lastGear: 1,
  backfireTimer: 0,

  // Juice / feedback
  cameraShake: 0,
  hitFlash: 0,
  invulnTimer: 0,
  checkpointFlashTimer: 0,
  lastCheckpointLabel: CHECKPOINTS[0].label,
  hornTrigger: false,
  nearMissTrigger: false,
  nearMissPan: 0,
  impactTrigger: 0, // intensity 0..1
  coneHitTrigger: false,
  checkpointTrigger: false,
  shiftTrigger: false,
  snapCamera: true,
  freezeForStage: false,

  // Run stats & loop
  timeLeft: 46,
  elapsed: 0,
  checkpointIndex: 0,
  wantedStars: 1,
  wantedProgress: 0,
  wantedStarsMax: 1,
  score: 0,
  skillChainScore: 0,
  skillMultiplier: 1.0,
  skillTimer: 0,
  skillMaxTimer: 3.4,
  activeSkillLabel: '',
  chainBrokenTimer: 0,
  driftComboTimer: 0,
  currentDriftM: 0,
  longestDriftM: 0,
  maxSpeedKmh: 0,
  maxMultiplier: 1.0,
  nearMissCount: 0,
  conesSmashed: 0,
  wrongWay: false,
  prevSpeed: 0,
  timeAccumulator: 0,

  // World position cache for camera/lights/particles
  worldPos: [0, 26, 0] as [number, number, number],
  worldHeading: 0,
  worldRight: [1, 0, 0] as [number, number, number],
  worldForward: [0, 0, -1] as [number, number, number],
  worldUp: [0, 1, 0] as [number, number, number],
  nearestPolicePos: [
    [0, -100, 0],
    [0, -100, 0],
  ] as [[number, number, number], [number, number, number]],
  nearestPoliceActive: [false, false] as [boolean, boolean],
  nearestPoliceStrobe: [0, 0] as [number, number],

  // Dynamic entities
  traffic: [] as TrafficEntity[],
  police: [] as PoliceEntity[],
  props: [] as PropEntity[],
  particles: [] as ParticleItem[],
  particleCursor: 0,
  skidLeft: [] as { x: number; y: number; z: number; rx: number; rz: number; alpha: number }[],
  skidRight: [] as { x: number; y: number; z: number; rx: number; rz: number; alpha: number }[],
  skidActive: false,
};

const TRAFFIC_TYPES: TrafficType[] = ['sedan', 'suv', 'sedan', 'truck', 'van', 'taxi', 'suv'];

export function createInitialTraffic(): TrafficEntity[] {
  const list: TrafficEntity[] = [];
  for (let i = 0; i < 28; i++) {
    const lane = i % 4;
    const isOncoming = lane < 2;
    const dir: 1 | -1 = isOncoming ? -1 : 1;
    const baseSpeed = isOncoming ? 20 + ((i * 7) % 10) : 22 + ((i * 5) % 11);
    const s = 120 + i * 165 + ((i * 37) % 55);
    list.push({
      id: i,
      s,
      d: LANE_CENTERS[lane],
      lane,
      dir,
      speed: baseSpeed,
      baseSpeed,
      type: TRAFFIC_TYPES[i % TRAFFIC_TYPES.length],
      color: TRAFFIC_COLORS[(i * 3) % TRAFFIC_COLORS.length],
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
  const list: PoliceEntity[] = [];
  for (let i = 0; i < 5; i++) {
    list.push({
      id: i,
      active: i === 0,
      s: i === 0 ? -24 : -100,
      d: i === 0 ? 1.8 : -2.0,
      speed: 20,
      yaw: 0,
      laneOffset: i % 2 === 0 ? -2.8 : 2.8,
      strobePhase: i * 1.4,
      pitTimer: 0,
      isRoadblock: false,
      roadblockAngle: 0,
      wheelSpin: 0,
      hitCooldown: 0,
    });
  }
  return list;
}

export function createInitialProps(): PropEntity[] {
  const list: PropEntity[] = [];
  let id = 0;
  // Clusters of destructible cones & bollards on shoulders & scenic curves
  const coneSpots = [
    180, 420, 680, 960, 1280, 1680, 1980, 2440, 2760, 3140, 3560, 3920, 4340, 4660,
  ];
  for (const baseS of coneSpots) {
    const side = id % 2 === 0 ? 1 : -1;
    const dBase = side * 8.15;
    for (let k = 0; k < 4; k++) {
      list.push({
        id: id++,
        s: baseS + k * 7.5,
        d: dBase + (k % 2 === 0 ? -0.18 : 0.18) * side,
        knocked: false,
        pos: [0, 0, 0],
        vel: [0, 0, 0],
        rot: [0, 0, 0],
        rotVel: [0, 0, 0],
        kind: k % 3 === 2 ? 'bollard' : 'cone',
      });
    }
  }
  return list;
}

export function initParticlePool(): ParticleItem[] {
  const pool: ParticleItem[] = [];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    pool.push({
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
    });
  }
  return pool;
}

export function resetSimulation(): void {
  sim.s = 12;
  sim.d = 2.0;
  sim.speed = 18; // rolling launch feel when hitting Start
  sim.lateralVel = 0;
  sim.yaw = 0;
  sim.slipAngle = 0;
  sim.steerAngle = 0;
  sim.wheelSpin = 0;
  sim.airY = 0;
  sim.airVy = 0;
  sim.pitch = 0;
  sim.pitchVel = 0;
  sim.roll = 0;
  sim.rollVel = 0;
  sim.heave = 0;
  sim.heaveVel = 0;
  sim.isBraking = false;
  sim.isDrifting = false;
  sim.isNitro = false;
  sim.isAirborne = false;
  sim.nitro = 100;
  sim.rpm = 0.42;
  sim.gear = 2;
  sim.lastGear = 2;
  sim.backfireTimer = 0;
  sim.cameraShake = 0;
  sim.hitFlash = 0;
  sim.invulnTimer = 0;
  sim.checkpointFlashTimer = 0;
  sim.lastCheckpointLabel = CHECKPOINTS[0].label;
  sim.timeLeft = 46;
  sim.elapsed = 0;
  sim.checkpointIndex = 0;
  sim.wantedStars = 1;
  sim.wantedProgress = 0.2;
  sim.wantedStarsMax = 1;
  sim.score = 0;
  sim.skillChainScore = 0;
  sim.skillMultiplier = 1.0;
  sim.skillTimer = 0;
  sim.activeSkillLabel = '';
  sim.chainBrokenTimer = 0;
  sim.driftComboTimer = 0;
  sim.currentDriftM = 0;
  sim.longestDriftM = 0;
  sim.maxSpeedKmh = 0;
  sim.maxMultiplier = 1.0;
  sim.nearMissCount = 0;
  sim.conesSmashed = 0;
  sim.wrongWay = false;
  sim.prevSpeed = 18;
  sim.timeAccumulator = 0;
  sim.traffic = createInitialTraffic();
  sim.police = createInitialPolice();
  sim.props = createInitialProps();
  sim.particles = initParticlePool();
  sim.particleCursor = 0;
  sim.skidLeft = [];
  sim.skidRight = [];
  sim.skidActive = false;
  sim.nearestPoliceActive = [false, false];
  sim.snapCamera = true;
  sim.freezeForStage = false;
}

// Initialize entities once on module load so garage backdrop shows populated scene
resetSimulation();
sim.speed = 0;

export const useGameStore = create<GameStoreState>((set) => ({
  phase: 'garage',
  carId: 'ferrari',
  paintId: 'rosso',
  timeOfDay: 'sunset',
  cameraMode: 'horizon',
  muted: false,
  assetsReady: false,
  hud: DEFAULT_HUD,
  finalStats: null,
  stageCameraOverride: null,

  setPhase: (phase) => set({ phase }),
  setCarId: (carId) => set({ carId }),
  setPaintId: (paintId) => set({ paintId }),
  setTimeOfDay: (timeOfDay) => set({ timeOfDay }),
  cycleCameraMode: () =>
    set((st) => {
      const order: CameraMode[] = ['horizon', 'chase', 'hood'];
      const next = order[(order.indexOf(st.cameraMode) + 1) % order.length];
      return { cameraMode: next };
    }),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  toggleMute: () => set((st) => ({ muted: !st.muted })),
  setAssetsReady: (assetsReady) => set({ assetsReady }),
  setHud: (hud) => set({ hud }),
  setFinalStats: (finalStats) => set({ finalStats }),
  setStageCameraOverride: (stageCameraOverride) => set({ stageCameraOverride }),

  startGame: () => {
    resetSimulation();
    set({
      phase: 'playing',
      finalStats: null,
      stageCameraOverride: null,
      hud: {
        ...DEFAULT_HUD,
        speedKmh: Math.round(sim.speed * 3.6),
      },
    });
  },
  togglePause: () =>
    set((st) => {
      if (st.phase === 'playing') return { phase: 'paused' };
      if (st.phase === 'paused') return { phase: 'playing' };
      return st;
    }),
  resetToGarage: () => {
    resetSimulation();
    sim.speed = 0;
    set({
      phase: 'garage',
      finalStats: null,
      stageCameraOverride: null,
    });
  },
}));
