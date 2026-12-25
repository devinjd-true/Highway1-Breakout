import { useGLTF } from '@react-three/drei';

export function assetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relPath.replace(/^\/+/, '')}`;
}

export function initDracoDecoder(): void {
  useGLTF.setDecoderPath(assetUrl('assets/draco/'));
}

export type CarId = 'ferrari' | 'gtr' | 'muscle';
export type PaintId = 'rosso' | 'pacific' | 'obsidian' | 'sunset' | 'pearl';
export type TimeOfDay = 'sunset' | 'noon' | 'neon';
export type CameraMode = 'horizon' | 'chase' | 'hood';

export interface CarSpec {
  id: CarId;
  name: string;
  subtitle: string;
  tag: string;
  topSpeedMs: number; // m/s
  topSpeedKmh: number;
  accel: number; // 0-100 display & physics scaling
  drift: number; // 0-100 display & drift responsiveness
  handling: number; // 0-100
  mass: number;
  accelRate: number; // m/s^2 baseline low gear
  brakeRate: number; // m/s^2
  grip: number;
  driftGrip: number;
  nitroBonus: number; // m/s extra top speed
  modelPath: string;
  wheelPath?: string;
  exhaustOffsets: [number, number, number][]; // local coordinates (car faces -Z)
}

export const PLAYER_CARS: CarSpec[] = [
  {
    id: 'ferrari',
    name: '458 CORSA GT',
    subtitle: '中置 V8 海岸超跑 · 锐利极速',
    tag: 'SUPERCAR',
    topSpeedMs: 96, // 345 km/h
    topSpeedKmh: 345,
    accel: 94,
    drift: 86,
    handling: 95,
    mass: 1.0,
    accelRate: 25.5,
    brakeRate: 44,
    grip: 12.2,
    driftGrip: 4.5,
    nitroBonus: 19,
    modelPath: 'assets/cars/ferrari.glb',
    exhaustOffsets: [
      [-0.14, 0.34, 2.22],
      [0.0, 0.34, 2.23],
      [0.14, 0.34, 2.22],
    ],
  },
  {
    id: 'gtr',
    name: 'SKYLINE R35 PACIFIC',
    subtitle: '双涡轮四驱 · 闪电贴弯',
    tag: 'AWD COUPE',
    topSpeedMs: 92, // 331 km/h
    topSpeedKmh: 331,
    accel: 98,
    drift: 91,
    handling: 92,
    mass: 1.15,
    accelRate: 27.5,
    brakeRate: 42,
    grip: 13.0,
    driftGrip: 4.8,
    nitroBonus: 18,
    modelPath: 'assets/cars/gtr.glb',
    exhaustOffsets: [
      [-0.45, 0.28, 2.08],
      [0.45, 0.28, 2.08],
    ],
  },
  {
    id: 'muscle',
    name: 'BIG SUR V8 INTERCEPTOR',
    subtitle: '美式宽体肌肉 · 暴力横甩',
    tag: 'MUSCLE GT',
    topSpeedMs: 89, // 320 km/h
    topSpeedKmh: 320,
    accel: 90,
    drift: 98,
    handling: 82,
    mass: 1.42,
    accelRate: 24.0,
    brakeRate: 38,
    grip: 10.6,
    driftGrip: 3.6,
    nitroBonus: 21,
    modelPath: 'assets/cars/muscle_chassis.glb',
    wheelPath: 'assets/cars/muscle_wheel.glb',
    exhaustOffsets: [
      [-0.48, 0.28, 2.2],
      [0.48, 0.28, 2.2],
    ],
  },
];

export function getCarSpec(id: CarId): CarSpec {
  return PLAYER_CARS.find((c) => c.id === id) || PLAYER_CARS[0];
}

export interface PaintPreset {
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

export const PAINT_PRESETS: PaintPreset[] = [
  {
    id: 'rosso',
    name: '法拉利红',
    swatch: '#c4101b',
    color: '#9b0810',
    metalness: 0.34,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.45,
  },
  {
    id: 'pacific',
    name: '太平洋蓝',
    swatch: '#1062c4',
    color: '#07408f',
    metalness: 0.48,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.55,
  },
  {
    id: 'obsidian',
    name: '哑光曜石黑',
    swatch: '#20242c',
    color: '#0f1116',
    metalness: 0.35,
    roughness: 0.38,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.25,
  },
  {
    id: 'sunset',
    name: '加州日落橙',
    swatch: '#e84810',
    color: '#c83406',
    metalness: 0.45,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.045,
    envMapIntensity: 1.5,
  },
  {
    id: 'pearl',
    name: '马里布钛银',
    swatch: '#d0d8e4',
    color: '#bac4d2',
    metalness: 0.62,
    roughness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.65,
  },
];

export function getPaintPreset(id: PaintId): PaintPreset {
  return PAINT_PRESETS.find((p) => p.id === id) || PAINT_PRESETS[0];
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
  sunDir: [number, number, number]; // normalized roughly west-northwest over Pacific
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
  asphaltWetness: number; // 0 = dry, 1 = glossy twilight damp
  headlightIntensity: number;
  neonStrength: number;
}

export const TIME_PRESETS: Record<TimeOfDay, TimePreset> = {
  sunset: {
    id: 'sunset',
    name: '黄金日落',
    enName: 'GOLDEN HOUR',
    hdri: 'assets/hdri/sunset.hdr',
    envIntensity: 0.95,
    skyZenith: '#16284d',
    skyMid: '#763e65',
    skyHorizon: '#e9844e',
    skyGlow: '#ffc97d',
    cloudTint: '#ffa86e',
    sunDir: [-0.88, 0.17, -0.44],
    sunColor: '#ffaa62',
    sunIntensity: 2.85,
    sunDiscColor: '#fff1c9',
    hemiSky: '#f0946c',
    hemiGround: '#32241c',
    hemiIntensity: 0.48,
    rimColor: '#8d64b8',
    rimIntensity: 0.65,
    fogColor: '#df8557',
    fogDensity: 0.00085,
    oceanDeep: '#061a32',
    oceanShallow: '#0e3c56',
    oceanSpecular: '#ffbc6b',
    oceanFoam: '#ffdfbe',
    exposure: 0.96,
    bloomIntensity: 0.36,
    bloomThreshold: 1.32,
    asphaltWetness: 0.38,
    headlightIntensity: 0.85,
    neonStrength: 0.15,
  },
  noon: {
    id: 'noon',
    name: '晴空正午',
    enName: 'PACIFIC NOON',
    hdri: 'assets/hdri/noon.hdr',
    envIntensity: 1.0,
    skyZenith: '#1b54a0',
    skyMid: '#5596db',
    skyHorizon: '#b6dcf5',
    skyGlow: '#fff4de',
    cloudTint: '#ffffff',
    sunDir: [-0.52, 0.74, -0.42],
    sunColor: '#fff7e8',
    sunIntensity: 3.1,
    sunDiscColor: '#ffffff',
    hemiSky: '#8fc5f2',
    hemiGround: '#59503d',
    hemiIntensity: 0.65,
    rimColor: '#9bd1f7',
    rimIntensity: 0.35,
    fogColor: '#a8d3f0',
    fogDensity: 0.00068,
    oceanDeep: '#04335e',
    oceanShallow: '#0e7499',
    oceanSpecular: '#fff6e0',
    oceanFoam: '#eef9ff',
    exposure: 0.96,
    bloomIntensity: 0.22,
    bloomThreshold: 1.3,
    asphaltWetness: 0.1,
    headlightIntensity: 0.12,
    neonStrength: 0.0,
  },
  neon: {
    id: 'neon',
    name: '暮色霓虹',
    enName: 'VICE TWILIGHT',
    hdri: 'assets/hdri/neon.hdr',
    envIntensity: 0.72,
    skyZenith: '#050819',
    skyMid: '#1d103c',
    skyHorizon: '#6b255f',
    skyGlow: '#e84c96',
    cloudTint: '#592561',
    sunDir: [-0.91, 0.08, -0.40],
    sunColor: '#ff5e9e',
    sunIntensity: 1.45,
    sunDiscColor: '#ff9ac0',
    hemiSky: '#293575',
    hemiGround: '#0e0b1a',
    hemiIntensity: 0.48,
    rimColor: '#2de2e6',
    rimIntensity: 1.2,
    fogColor: '#24143e',
    fogDensity: 0.00125,
    oceanDeep: '#04091b',
    oceanShallow: '#0c2344',
    oceanSpecular: '#ff4da6',
    oceanFoam: '#49d8ee',
    exposure: 1.04,
    bloomIntensity: 0.58,
    bloomThreshold: 1.05,
    asphaltWetness: 0.95,
    headlightIntensity: 3.0,
    neonStrength: 1.0,
  },
};
