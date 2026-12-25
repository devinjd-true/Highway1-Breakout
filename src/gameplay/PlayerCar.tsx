import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import {
  PAINT_PRESETS,
  TIME_PRESETS,
  assetUrl,
  type CarManifestItem,
  type CarPaintOption,
} from '../types/contracts';
import { sim, useGameStore } from '../store/gameStore';
import { createCaliforniaPlateTexture } from './licensePlate';

interface WheelNode {
  obj: THREE.Object3D;
  baseRotX: number;
  baseRotY: number;
  isFront: boolean;
}

interface NormalizedCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: WheelNode[];
  paintMats: THREE.MeshPhysicalMaterial[];
  brakeMats: THREE.MeshStandardMaterial[];
  headlightMats: THREE.MeshStandardMaterial[];
}

class CarErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error('[PlayerCar] Failed to load car GLB:', err);
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

let cachedContactShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);

  // Soft wide grounded chassis AO shadow
  const grad = ctx.createRadialGradient(128, 256, 18, 128, 256, 178);
  grad.addColorStop(0, 'rgba(0,0,0,0.94)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.58)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.save();
  ctx.scale(0.76, 1.38);
  ctx.beginPath();
  ctx.arc(128 / 0.76, 256 / 1.38, 130, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Four extra-dark tire contact patches so wheels never appear floating
  for (const [wx, wy] of [
    [50, 118],
    [206, 118],
    [50, 392],
    [206, 392],
  ]) {
    const wg = ctx.createRadialGradient(wx, wy, 4, wx, wy, 38);
    wg.addColorStop(0, 'rgba(0,0,0,0.97)');
    wg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.arc(wx, wy, 38, 0, Math.PI * 2);
    ctx.fill();
  }
  cachedContactShadowTex = new THREE.CanvasTexture(c);
  return cachedContactShadowTex;
}

// Subtle procedural automotive metallic flake micro-normal map (256x256, repeat 18x18, linear data)
let cachedFlakeNormalTex: THREE.CanvasTexture | null = null;
function getMetallicFlakeNormalTexture(): THREE.CanvasTexture {
  if (cachedFlakeNormalTex) return cachedFlakeNormalTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  // Deterministic PRNG for consistent shimmer across frames & reloads
  let seed = 0x51a7c3d1;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    const off = i * 4;
    // Fine metallic flake tilt around tangent-space up (0, 0, 1)
    const isFlake = rand() > 0.32;
    const amp = isFlake ? 34 : 10;
    const nx = (rand() - 0.5) * 2 * amp;
    const ny = (rand() - 0.5) * 2 * amp;
    d[off] = Math.round(128 + nx);
    d[off + 1] = Math.round(128 + ny);
    d[off + 2] = 248;
    d[off + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 18);
  tex.anisotropy = 4;
  cachedFlakeNormalTex = tex;
  return cachedFlakeNormalTex;
}

// Subtle procedural tire tread micro-bump texture for close-up matte rubber depth
let cachedTireBumpTex: THREE.CanvasTexture | null = null;
function getTireBumpTexture(): THREE.CanvasTexture {
  if (cachedTireBumpTex) return cachedTireBumpTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#242424';
  for (let y = 0; y < size; y += 16) {
    ctx.fillRect(0, y, size, 3);
  }
  ctx.fillStyle = '#404040';
  for (let x = 0; x < size; x += 24) {
    ctx.fillRect(x, 0, 4, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  cachedTireBumpTex = tex;
  return cachedTireBumpTex;
}

const FLAKE_NORMAL_SCALE = new THREE.Vector2(0.035, 0.035);

function createPaintMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: '#9e0a12',
    metalness: 0.48,
    roughness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.032,
    ior: 1.55,
    reflectivity: 0.96,
    envMapIntensity: 1.65,
    normalMap: getMetallicFlakeNormalTexture(),
    normalScale: FLAKE_NORMAL_SCALE.clone(),
  });
}

function classifyMaterial(
  origMat: THREE.Material,
  nodeName: string,
  paintSet: Set<string>,
  glassSet: Set<string>,
  tireSet: Set<string>,
  rimSet: Set<string>,
  headSet: Set<string>,
  tailSet: Set<string>,
  paintMats: THREE.MeshPhysicalMaterial[],
  brakeMats: THREE.MeshStandardMaterial[],
  headlightMats: THREE.MeshStandardMaterial[]
): THREE.Material {
  const mName = origMat.name || '';
  const ml = mName.toLowerCase();
  const combined = `${ml} ${nodeName.toLowerCase()}`;

  // Darken baked placeholder license plates so mounted CA DMV plate sits cleanly
  if (/\blicense\b|plate/.test(ml) && !ml.includes('mat_body')) {
    return new THREE.MeshStandardMaterial({
      color: '#1b1f26',
      roughness: 0.72,
      metalness: 0.25,
    });
  }

  // 1) Body clearcoat metallic flake paint (exact canonical mat_body_paint + manifest slot names)
  if (ml === 'mat_body_paint' || paintSet.has(ml)) {
    const pm = createPaintMaterial();
    paintMats.push(pm);
    return pm;
  }

  // 2) Brembo red brake calipers
  if (ml === 'mat_caliper_red' || /caliper/.test(combined)) {
    return new THREE.MeshPhysicalMaterial({
      color: '#c8141e',
      metalness: 0.4,
      roughness: 0.3,
      clearcoat: 0.8,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.2,
    });
  }

  // 3) Glass / Windows — deepened dark glossy NON-transmissive (no KHR_materials_transmission glitches!)
  if (
    ml === 'mat_glass_dark' ||
    glassSet.has(ml) ||
    (/glass|window|windscreen/.test(combined) &&
      !/light|red|orange|tail|brake/.test(combined))
  ) {
    return new THREE.MeshPhysicalMaterial({
      color: '#060a10',
      metalness: 0.2,
      roughness: 0.03,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transmission: 0,
      transparent: true,
      opacity: 0.9,
      depthWrite: true,
      envMapIntensity: 2.2,
    });
  }

  // 4) Taillights / Brake lights
  if (
    ml === 'mat_taillight_emissive' ||
    tailSet.has(ml) ||
    /taillight|brake.*light|emitbrake|red_glass|lightsglassback|outerred|lights_red|redlight/.test(
      combined
    )
  ) {
    const bm = new THREE.MeshStandardMaterial({
      color: '#4f060a',
      emissive: '#ff1626',
      emissiveIntensity: 0.08,
      roughness: 0.16,
      metalness: 0.12,
      toneMapped: false,
    });
    brakeMats.push(bm);
    return bm;
  }

  // 5) Headlights / DRLs
  if (
    ml === 'mat_headlight_emissive' ||
    headSet.has(ml) ||
    (/headlight|lightsfront|lights_refraction|lightglassnormal_clear|turn_signal|orange_glass|\blights\b/.test(
      combined
    ) &&
      !/interior|red|tail|brake/.test(combined))
  ) {
    const hm = new THREE.MeshStandardMaterial({
      color: '#c8d2de',
      emissive: '#fff4d6',
      emissiveIntensity: 0.05,
      roughness: 0.1,
      metalness: 0.14,
      toneMapped: false,
    });
    headlightMats.push(hm);
    return hm;
  }

  // 6) Pure matte grooved black rubber tires (roughness: 0.94, metalness: 0, envMapIntensity: 0.18)
  if (
    ml === 'mat_tire_rubber' ||
    tireSet.has(ml) ||
    (/tire|tyre|tiresgum|rubber/.test(combined) && !/brake|rim|disc|alloy/.test(combined))
  ) {
    return new THREE.MeshStandardMaterial({
      color: '#111316',
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.18,
      bumpMap: getTireBumpTexture(),
      bumpScale: 0.012,
    });
  }

  // 7) Machined satin gunmetal/silver alloy rims (sharp metallic glint without white bloom blowout)
  if (ml === 'mat_rim_alloy' || rimSet.has(ml)) {
    return new THREE.MeshStandardMaterial({
      color: '#9ba4b2',
      metalness: 0.88,
      roughness: 0.18,
      envMapIntensity: 1.25,
    });
  }

  if (
    /rim|alloy|chrome|exhaust|disc|universal_wheel/.test(combined) &&
    !/black/.test(ml)
  ) {
    return new THREE.MeshStandardMaterial({
      color: /disc/.test(combined) ? '#6e737b' : /chrome|exhaust/.test(combined) ? '#b2bac6' : '#9ba4b2',
      metalness: 0.88,
      roughness: /disc/.test(combined) ? 0.34 : 0.18,
      envMapIntensity: /disc/.test(combined) ? 1.0 : 1.25,
    });
  }

  // Preserve textured decals/stickers/carbon/interior safely with transmission stripped
  const cloned = origMat.clone();
  if (cloned instanceof THREE.MeshPhysicalMaterial) {
    cloned.transmission = 0;
    cloned.envMapIntensity = Math.min(cloned.envMapIntensity || 1, 1.0);
  }
  if (cloned instanceof THREE.MeshStandardMaterial) {
    cloned.flatShading = false;
  }
  return cloned;
}

function buildPolishedCarRig(
  rawScene: THREE.Group,
  car: CarManifestItem
): NormalizedCarRig {
  const paintMats: THREE.MeshPhysicalMaterial[] = [];
  const brakeMats: THREE.MeshStandardMaterial[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const wheels: WheelNode[] = [];

  const paintSet = new Set(car.materialSlots.paint.map((s) => s.toLowerCase()));
  const glassSet = new Set(car.materialSlots.glass.map((s) => s.toLowerCase()));
  const tireSet = new Set(car.materialSlots.tire.map((s) => s.toLowerCase()));
  const rimSet = new Set(car.materialSlots.rim.map((s) => s.toLowerCase()));
  const headSet = new Set(car.materialSlots.headlight.map((s) => s.toLowerCase()));
  const tailSet = new Set(car.materialSlots.taillight.map((s) => s.toLowerCase()));

  const frontWheelSet = new Set([
    ...car.wheelNodes.fl.map((n) => n.toLowerCase()),
    ...car.wheelNodes.fr.map((n) => n.toLowerCase()),
  ]);
  const rearWheelSet = new Set([
    ...car.wheelNodes.rl.map((n) => n.toLowerCase()),
    ...car.wheelNodes.rr.map((n) => n.toLowerCase()),
  ]);

  const cloned = rawScene.clone(true);
  cloned.updateMatrixWorld(true);

  // Per contracts.ts: every Blender-polished car GLB faces +Z with minY === 0.
  // Mount inside an inner group rotated 180 deg around Y so nose faces -Z forward!
  const orientWrap = new THREE.Group();
  orientWrap.rotation.y = Math.PI;
  orientWrap.add(cloned);
  orientWrap.updateMatrixWorld(true);

  // Safety ground nudge (no-op when Blender minY === 0)
  const box = new THREE.Box3().setFromObject(orientWrap);
  if (Math.abs(box.min.y) > 0.004) {
    orientWrap.position.y -= box.min.y;
  }

  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (obj.geometry && !obj.geometry.attributes.normal) {
      obj.geometry.computeVertexNormals();
    }
    const orig = obj.material;
    if (Array.isArray(orig)) {
      obj.material = orig.map((m) =>
        classifyMaterial(
          m,
          obj.name,
          paintSet,
          glassSet,
          tireSet,
          rimSet,
          headSet,
          tailSet,
          paintMats,
          brakeMats,
          headlightMats
        )
      );
    } else if (orig) {
      obj.material = classifyMaterial(
        orig,
        obj.name,
        paintSet,
        glassSet,
        tireSet,
        rimSet,
        headSet,
        tailSet,
        paintMats,
        brakeMats,
        headlightMats
      );
    }
  });

  // Fallback paint match if manifest slot list didn't catch any mesh
  if (paintMats.length === 0) {
    let bestMesh: THREE.Mesh | null = null;
    let bestVol = 0;
    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mn = `${obj.name} ${
        Array.isArray(obj.material) ? obj.material[0]?.name : obj.material?.name
      }`.toLowerCase();
      if (/glass|window|tire|tyre|wheel|rim|seat|interior|dark|black|chrome/.test(mn)) {
        return;
      }
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      const bb = obj.geometry.boundingBox;
      if (!bb) return;
      const sz = new THREE.Vector3();
      bb.getSize(sz);
      const vol = sz.x * sz.y * sz.z;
      if (vol > bestVol) {
        bestVol = vol;
        bestMesh = obj;
      }
    });
    if (bestMesh) {
      const bm = bestMesh as THREE.Mesh;
      const pm = createPaintMaterial();
      paintMats.push(pm);
      bm.material = pm;
    }
  }

  // Match wheel nodes from manifest (skipping descendants of already-matched wheel pivots)
  const matchedObjs = new Set<THREE.Object3D>();
  const hasAncestorMatched = (o: THREE.Object3D): boolean => {
    let cur = o.parent;
    while (cur) {
      if (matchedObjs.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  cloned.traverse((obj) => {
    const ln = obj.name.toLowerCase();
    const isFront = frontWheelSet.has(ln);
    const isRear = rearWheelSet.has(ln);
    if (!isFront && !isRear) return;
    if (hasAncestorMatched(obj)) return;
    matchedObjs.add(obj);

    const objBox = new THREE.Box3().setFromObject(obj);
    const objCenterWorld = new THREE.Vector3();
    const objPosWorld = new THREE.Vector3();
    objBox.getCenter(objCenterWorld);
    obj.getWorldPosition(objPosWorld);
    if (objCenterWorld.distanceTo(objPosWorld) < 0.35) {
      wheels.push({
        obj,
        baseRotX: obj.rotation.x,
        baseRotY: obj.rotation.y,
        isFront,
      });
    }
  });

  const bodyGroup = new THREE.Group();
  bodyGroup.add(orientWrap);

  const root = new THREE.Group();
  root.add(bodyGroup);

  return { root, bodyGroup, wheels, paintMats, brakeMats, headlightMats };
}

function applyPaint(mats: THREE.MeshPhysicalMaterial[], paint: CarPaintOption): void {
  const isSatin = paint.id === 'obsidian';
  for (const m of mats) {
    m.color.set(paint.color);
    m.metalness = paint.metalness;
    m.roughness = isSatin ? paint.roughness : Math.min(paint.roughness, 0.15);
    m.clearcoat = isSatin ? 0.65 : 1.0;
    m.clearcoatRoughness = isSatin ? 0.18 : 0.032;
    m.ior = 1.55;
    m.reflectivity = 0.96;
    m.envMapIntensity = isSatin ? 1.4 : 1.65;
    m.normalScale.copy(FLAKE_NORMAL_SCALE);
    m.needsUpdate = true;
  }
}

let cachedFlameGradTex: THREE.CanvasTexture | null = null;
function getExhaustFlameTexture(): THREE.CanvasTexture {
  if (cachedFlameGradTex) return cachedFlameGradTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  grad.addColorStop(0.32, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.78)');
  grad.addColorStop(0.88, 'rgba(255,255,255,1.0)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.45)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);
  cachedFlameGradTex = new THREE.CanvasTexture(c);
  return cachedFlameGradTex;
}

function RealCarInstance({ car }: { car: CarManifestItem }) {
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const paint =
    PAINT_PRESETS.find((p) => p.id === paintId) ?? PAINT_PRESETS[0];
  const preset = TIME_PRESETS[timeOfDay];

  const { scene } = useGLTF(assetUrl(car.modelPath));
  const holderRef = useRef<THREE.Group>(null);
  const headBeamRef = useRef<THREE.SpotLight>(null);
  const flameRefs = useRef<(THREE.Group | null)[]>([]);
  const flameOuterMats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const flameCoreMats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);

  const rig = useMemo(() => buildPolishedCarRig(scene, car), [scene, car]);
  const plateTex = useMemo(() => createCaliforniaPlateTexture(car.plate), [car.plate]);
  const flameTex = useMemo(() => getExhaustFlameTexture(), []);

  useEffect(() => {
    const h = holderRef.current;
    if (!h) return;
    h.add(rig.root);
    return () => {
      h.remove(rig.root);
    };
  }, [rig]);

  useEffect(() => {
    applyPaint(rig.paintMats, paint);
  }, [rig, paint]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const phase = useGameStore.getState().phase;
    const isGarage = phase === 'garage';
    const engineActive = sim.ignitionState !== 'off';
    const crankJitter = sim.ignitionState === 'cranking' ? sim.crankShake : 0;

    // Suspension squat / dive / roll + cold-start crank shake
    rig.bodyGroup.rotation.x = THREE.MathUtils.lerp(
      rig.bodyGroup.rotation.x,
      sim.pitch + crankJitter * 0.4,
      dt * 14
    );
    rig.bodyGroup.rotation.z = THREE.MathUtils.lerp(
      rig.bodyGroup.rotation.z,
      sim.roll + crankJitter,
      dt * 14
    );
    rig.bodyGroup.position.y = THREE.MathUtils.lerp(
      rig.bodyGroup.position.y,
      sim.heave + Math.abs(crankJitter) * 0.35,
      dt * 16
    );

    // Wheel steering & rolling (inside rotation=[0, Math.PI, 0] group -> +wheelSpin rolls forward toward GLB +Z / runtime -Z)
    for (const w of rig.wheels) {
      if (w.isFront) {
        w.obj.rotation.y = w.baseRotY + sim.steerAngle * 0.85;
      }
      w.obj.rotation.x = w.baseRotX + sim.wheelSpin;
    }

    // Taillights: restrained ruby glow in garage showroom (0.62), strictly dim when off in gameplay, bright on braking
    const brakeGlow = isGarage
      ? 0.62
      : !engineActive
        ? 0.08
        : sim.isBraking
          ? 4.8
          : preset.neonStrength > 0.3
            ? 1.85
            : 0.95;
    for (const bm of rig.brakeMats) {
      bm.emissiveIntensity = THREE.MathUtils.lerp(
        bm.emissiveIntensity,
        brakeGlow,
        dt * 18
      );
    }

    // Headlights / DRLs: crisp non-blown signature DRL glow (1.05) in garage showroom, strictly OFF when parked in spawn-plaza
    const headGlow = isGarage
      ? 1.05
      : !engineActive
        ? 0.05
        : sim.ignitionState === 'cranking'
          ? 2.8
          : Math.max(1.15, preset.headlightIntensity * 1.45);
    for (const hm of rig.headlightMats) {
      hm.emissiveIntensity = THREE.MathUtils.lerp(
        hm.emissiveIntensity,
        headGlow,
        dt * 15
      );
    }

    if (headBeamRef.current) {
      headBeamRef.current.intensity = !engineActive
        ? 0
        : preset.neonStrength > 0.3
          ? 36
          : timeOfDay === 'sunset'
            ? 16
            : 4;
    }

    // Realistic layered additive soft-gradient exhaust pop (ignition/shift) & blue nitro jet
    const isCrankPop = sim.ignitionState === 'cranking' && sim.rpm > 0.62;
    const showFlame = sim.isNitro || sim.backfireTimer > 0.02 || isCrankPop;
    const flicker = 0.88 + Math.sin(performance.now() * 0.065) * 0.16;
    const scaleZ = sim.isNitro ? 1.68 * flicker : 0.78 * flicker;
    const scaleXY = sim.isNitro ? 1.08 : 0.76;
    const outerColor = sim.isNitro ? '#1fd6ff' : '#ff8a24';
    const outerOpacity = sim.isNitro ? 0.46 : 0.36;
    const coreColor = sim.isNitro ? '#e6fbff' : '#cfe8ff';
    for (let i = 0; i < flameRefs.current.length; i++) {
      const grp = flameRefs.current[i];
      const om = flameOuterMats.current[i];
      const cm = flameCoreMats.current[i];
      if (grp) {
        grp.visible = showFlame;
        grp.scale.set(scaleXY, scaleXY, scaleZ);
      }
      if (om) {
        om.color.set(outerColor);
        om.opacity = outerOpacity;
      }
      if (cm) cm.color.set(coreColor);
    }
  });

  // Map GLB plateMount (+Z nose) into runtime vehicle space (-Z nose) via rotation Y=PI: (x, y, z) -> (-x, y, -z)
  const frontPos: [number, number, number] = [
    -car.plateMount.front[0],
    car.plateMount.front[1],
    -car.plateMount.front[2] - 0.009,
  ];
  const rearPos: [number, number, number] = [
    -car.plateMount.rear[0],
    car.plateMount.rear[1],
    -car.plateMount.rear[2] + 0.009,
  ];

  const plateW = 0.31;
  const plateH = 0.155;
  const halfLen = car.bounds.size[2] * 0.5;

  return (
    <group>
      <group ref={holderRef} />

      {/* Crisp Flush Front California Plate (-Z nose, matte aluminum finish preventing sunlight glare washout) */}
      <group position={frontPos} rotation={[0, Math.PI, 0]}>
        <mesh>
          <boxGeometry args={[plateW + 0.022, plateH + 0.022, 0.014]} />
          <meshStandardMaterial color="#181b21" roughness={0.62} metalness={0.35} />
        </mesh>
        <mesh position={[0, 0, 0.0085]}>
          <planeGeometry args={[plateW, plateH]} />
          <meshStandardMaterial
            map={plateTex}
            color="#d8dfe8"
            roughness={0.86}
            metalness={0.04}
            envMapIntensity={0.12}
          />
        </mesh>
      </group>

      {/* Crisp Flush Rear California Plate (+Z tail, matte aluminum finish) */}
      <group position={rearPos}>
        <mesh>
          <boxGeometry args={[plateW + 0.022, plateH + 0.022, 0.014]} />
          <meshStandardMaterial color="#181b21" roughness={0.62} metalness={0.35} />
        </mesh>
        <mesh position={[0, 0, 0.0085]}>
          <planeGeometry args={[plateW, plateH]} />
          <meshStandardMaterial
            map={plateTex}
            color="#d8dfe8"
            roughness={0.86}
            metalness={0.04}
            envMapIntensity={0.12}
          />
        </mesh>
      </group>

      {/* Layered Additive Exhaust Plumes (soft orange-amber outer + slim 0.26m blue-white core cone) */}
      {car.exhaustOffsets.map((off, i) => (
        <group
          key={i}
          ref={(el) => {
            flameRefs.current[i] = el;
          }}
          position={[off[0], off[1], off[2]]}
          visible={false}
        >
          <mesh position={[0, 0, 0.25]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.072, 0.54, 12, 1, true]} />
            <meshBasicMaterial
              ref={(el) => {
                flameOuterMats.current[i] = el;
              }}
              map={flameTex}
              color="#ff8a24"
              transparent
              opacity={0.36}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, 0, 0.125]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.03, 0.26, 10, 1, true]} />
            <meshBasicMaterial
              ref={(el) => {
                flameCoreMats.current[i] = el;
              }}
              map={flameTex}
              color="#cfe8ff"
              transparent
              opacity={0.78}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}

      {/* Subtle forward headlight beam cone */}
      <spotLight
        ref={headBeamRef}
        position={[0, 0.72, -halfLen + 0.1]}
        angle={0.56}
        penumbra={0.65}
        distance={60}
        color="#fff0d4"
        intensity={0}
      />
    </group>
  );
}

export function PlayerCar() {
  const carId = useGameStore((s) => s.carId);
  const carsManifest = useGameStore((s) => s.carsManifest);
  const car = useMemo(
    () => carsManifest.find((c) => c.id === carId) ?? carsManifest[0],
    [carsManifest, carId]
  );

  const rootRef = useRef<THREE.Group>(null);
  const shadowTex = useMemo(() => getContactShadowTexture(), []);

  useFrame(() => {
    const g = rootRef.current;
    if (!g) return;
    g.position.set(sim.worldPos[0], sim.worldPos[1], sim.worldPos[2]);
    g.rotation.set(0, sim.worldHeading, 0);
  });

  if (!car) return null;

  const shadowW = Math.max(2.3, car.bounds.size[0] * 1.32);
  const shadowL = Math.max(4.6, car.bounds.size[2] * 1.18);

  return (
    <group
      ref={rootRef}
      name="player-car"
      position={[sim.worldPos[0], sim.worldPos[1], sim.worldPos[2]]}
    >
      {/* Grounded feathered Contact Shadow under chassis & all 4 wheels */}
      <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[shadowW, shadowL]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.92}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      <CarErrorBoundary key={car.id}>
        <Suspense fallback={null}>
          <RealCarInstance car={car} />
        </Suspense>
      </CarErrorBoundary>
    </group>
  );
}
