import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import {
  TIME_PRESETS,
  assetUrl,
  getCarSpec,
  getPaintPreset,
  type CarId,
  type PaintPreset,
} from '../game/assets';
import { sim, useGameStore } from '../game/store';

interface WheelRig {
  steerGroup: THREE.Group;
  spinGroup: THREE.Group;
  isFront: boolean;
}

interface NormalizedRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: WheelRig[];
  paintMats: THREE.MeshPhysicalMaterial[];
  brakeMats: THREE.MeshStandardMaterial[];
  headlightMats: THREE.MeshStandardMaterial[];
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);

  // Soft wide chassis shadow
  const grad = ctx.createRadialGradient(128, 256, 20, 128, 256, 175);
  grad.addColorStop(0, 'rgba(0,0,0,0.92)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.58)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.save();
  ctx.scale(0.76, 1.38);
  ctx.beginPath();
  ctx.arc(128 / 0.76, 256 / 1.38, 130, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Extra dark wheel contact patches
  const wheelCoords = [
    [48, 118],
    [208, 118],
    [48, 392],
    [208, 392],
  ];
  for (const [wx, wy] of wheelCoords) {
    const wg = ctx.createRadialGradient(wx, wy, 4, wx, wy, 36);
    wg.addColorStop(0, 'rgba(0,0,0,0.96)');
    wg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.arc(wx, wy, 36, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  return tex;
}

function upgradeMaterialLayer(
  origMat: THREE.Material | THREE.Material[],
  nodeName: string,
  paintMats: THREE.MeshPhysicalMaterial[],
  brakeMats: THREE.MeshStandardMaterial[],
  headlightMats: THREE.MeshStandardMaterial[],
  carId: CarId
): THREE.Material {
  const m = Array.isArray(origMat) ? origMat[0] : origMat;
  const matName = `${m?.name || ''} ${nodeName}`.toLowerCase();

  // Strict material separation: Body paint / Clearcoat
  if (
    /body_color|bodypaint|chasis$|^chasis\b/.test(matName) ||
    (carId === 'ferrari' && /body/.test(nodeName.toLowerCase()) && !/carbon|trim|interior|dark/.test(matName)) ||
    (carId === 'muscle' && matName.includes('bodypaint'))
  ) {
    const pMat = new THREE.MeshPhysicalMaterial({
      color: '#bf101b',
      metalness: 0.65,
      roughness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      envMapIntensity: 2.0,
    });
    paintMats.push(pMat);
    return pMat;
  }

  // Deep reflective tinted glass
  if (/glass|window/.test(matName)) {
    return new THREE.MeshPhysicalMaterial({
      color: '#080e16',
      metalness: 0.12,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 2.5,
    });
  }

  // Pure matte rubber tires (roughness >= 0.92, metalness = 0)
  if (/tire|tyre/.test(matName)) {
    return new THREE.MeshStandardMaterial({
      color: '#131518',
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.28,
    });
  }

  // Brake taillights & rear LED bar
  if (/taillight|brake.*light|lights_red|redlight/.test(matName)) {
    const bMat = new THREE.MeshStandardMaterial({
      color: '#5a060b',
      emissive: '#ff1224',
      emissiveIntensity: 1.8,
      roughness: 0.2,
      metalness: 0.2,
      toneMapped: false,
    });
    brakeMats.push(bMat);
    return bMat;
  }

  // Headlights
  if (/headlight|projector_glass|turn_signal|^light\b|\blights\b/.test(matName) && !/red|tail|interior/.test(matName)) {
    const hMat = new THREE.MeshStandardMaterial({
      color: '#eef6ff',
      emissive: '#fff4d8',
      emissiveIntensity: 2.2,
      roughness: 0.12,
      metalness: 0.2,
      toneMapped: false,
    });
    headlightMats.push(hMat);
    return hMat;
  }

  // Chrome / Rims / Exhaust metals
  if (/chrome|rim|wheel|metal|exhaust|brake/.test(matName)) {
    return new THREE.MeshStandardMaterial({
      color: /dark|gray/.test(matName) ? '#424750' : '#cdd3dc',
      metalness: 0.95,
      roughness: 0.13,
      envMapIntensity: 1.9,
    });
  }

  // Carbon fiber / dark trim / grilles / interior
  if (/carbon|plastic|grill|undercarriage|black|interior|carpet|leather/.test(matName)) {
    return new THREE.MeshStandardMaterial({
      color: /leather_red/.test(matName) ? '#6e1919' : '#181a20',
      roughness: /carbon/.test(matName) ? 0.3 : 0.78,
      metalness: /carbon/.test(matName) ? 0.35 : 0.08,
      envMapIntensity: /carbon/.test(matName) ? 1.0 : 0.4,
    });
  }

  // Keep original material tweaked cleanly
  if (m && 'clone' in m) {
    const cloned = (m as THREE.MeshStandardMaterial).clone();
    if ('roughness' in cloned && typeof cloned.roughness === 'number') {
      cloned.envMapIntensity = 1.0;
    }
    return cloned;
  }
  return m;
}

function applyPaint(mats: THREE.MeshPhysicalMaterial[], paint: PaintPreset) {
  for (const m of mats) {
    m.color.set(paint.color);
    m.metalness = paint.metalness;
    m.roughness = paint.roughness;
    m.clearcoat = paint.clearcoat;
    m.clearcoatRoughness = paint.clearcoatRoughness;
    m.envMapIntensity = paint.envMapIntensity;
    m.needsUpdate = true;
  }
}

// High-detail Ferrari 458 Corsa GT loader
function FerrariRig({ paint, isBraking, isNitro, headlightIntensity }: CarRigProps) {
  const gltf = useGLTF(assetUrl('assets/cars/ferrari.glb'));

  const rig = useMemo<NormalizedRig>(() => {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const cloned = gltf.scene.clone(true);
    const paintMats: THREE.MeshPhysicalMaterial[] = [];
    const brakeMats: THREE.MeshStandardMaterial[] = [];
    const headlightMats: THREE.MeshStandardMaterial[] = [];
    const wheels: WheelRig[] = [];

    const wheelNodes: { name: string; obj: THREE.Object3D; isFront: boolean }[] = [];

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const n = `${mesh.parent?.name || ''} ${mesh.name}`;
        mesh.material = upgradeMaterialLayer(
          mesh.material,
          n,
          paintMats,
          brakeMats,
          headlightMats,
          'ferrari'
        );
      }
      if (/^wheel_(fl|fr|rl|rr)$/i.test(obj.name)) {
        wheelNodes.push({
          name: obj.name,
          obj,
          isFront: /_f/i.test(obj.name),
        });
      }
    });

    // Reparent Ferrari wheels into steer->spin groups attached to root (non-tilting contact frame)
    cloned.updateMatrixWorld(true);
    for (const wn of wheelNodes) {
      const wp = new THREE.Vector3();
      wn.obj.getWorldPosition(wp);
      const steerGroup = new THREE.Group();
      steerGroup.position.copy(wp);
      const spinGroup = new THREE.Group();
      steerGroup.add(spinGroup);
      wn.obj.position.set(0, 0, 0);
      wn.obj.rotation.set(0, 0, 0);
      spinGroup.add(wn.obj);
      root.add(steerGroup);
      wheels.push({ steerGroup, spinGroup, isFront: wn.isFront });
    }

    bodyGroup.add(cloned);

    // Normalize overall length to ~4.55m and bottom strictly to y = 0
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const scale = 4.55 / Math.max(0.1, size.z);
    bodyGroup.scale.setScalar(scale);
    for (const w of wheels) {
      w.steerGroup.position.multiplyScalar(scale);
      w.steerGroup.scale.setScalar(scale);
    }
    root.updateMatrixWorld(true);
    const boxAfter = new THREE.Box3().setFromObject(root);
    const yShift = -boxAfter.min.y;
    bodyGroup.position.y += yShift;
    for (const w of wheels) {
      w.steerGroup.position.y += yShift;
    }

    return { root, bodyGroup, wheels, paintMats, brakeMats, headlightMats };
  }, [gltf.scene]);

  useEffect(() => {
    applyPaint(rig.paintMats, paint);
  }, [rig, paint]);

  return (
    <CarRuntimeShell
      rig={rig}
      carId="ferrari"
      isBraking={isBraking}
      isNitro={isNitro}
      headlightIntensity={headlightIntensity}
    />
  );
}

// High-detail Nissan GT-R R35 loader with automatic wheel bbox recentering!
function GtrRig({ paint, isBraking, isNitro, headlightIntensity }: CarRigProps) {
  const gltf = useGLTF(assetUrl('assets/cars/gtr.glb'));

  const rig = useMemo<NormalizedRig>(() => {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const cloned = gltf.scene.clone(true);
    // Rotate 180 deg if headlights sit on +Z instead of -Z (checked earlier: Circle.002/003 front/rear)
    cloned.rotation.y = Math.PI;
    cloned.updateMatrixWorld(true);

    const paintMats: THREE.MeshPhysicalMaterial[] = [];
    const brakeMats: THREE.MeshStandardMaterial[] = [];
    const headlightMats: THREE.MeshStandardMaterial[] = [];
    const wheels: WheelRig[] = [];

    const wheelMeshes: THREE.Object3D[] = [];

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((mm) =>
            upgradeMaterialLayer(mm, mesh.name, paintMats, brakeMats, headlightMats, 'gtr')
          );
        } else {
          mesh.material = upgradeMaterialLayer(
            mesh.material,
            mesh.name,
            paintMats,
            brakeMats,
            headlightMats,
            'gtr'
          );
        }
        if (/^circle/i.test(mesh.name)) {
          wheelMeshes.push(mesh);
        }
      }
    });

    // Compute full bbox first so we scale chassis + wheels identically
    const box = new THREE.Box3().setFromObject(cloned);
    const size = box.getSize(new THREE.Vector3());
    const scale = 4.55 / Math.max(0.1, size.z);
    cloned.scale.setScalar(scale);
    cloned.updateMatrixWorld(true);

    // Recenter each baked wheel mesh at its exact world bbox center for smooth rolling & steering
    for (const wm of wheelMeshes) {
      const wb = new THREE.Box3().setFromObject(wm);
      const center = wb.getCenter(new THREE.Vector3());
      const steerGroup = new THREE.Group();
      steerGroup.position.copy(center);
      const spinGroup = new THREE.Group();
      steerGroup.add(spinGroup);

      // Re-attach mesh offset inside spinGroup
      wm.updateMatrixWorld(true);
      const worldMat = wm.matrixWorld.clone();
      wm.removeFromParent();
      spinGroup.add(wm);
      const invCenter = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
      worldMat.premultiply(invCenter);
      worldMat.decompose(wm.position, wm.quaternion, wm.scale);

      root.add(steerGroup);
      wheels.push({ steerGroup, spinGroup, isFront: center.z < 0 });
    }

    bodyGroup.add(cloned);
    root.updateMatrixWorld(true);
    const finalBox = new THREE.Box3().setFromObject(root);
    const yShift = -finalBox.min.y;
    bodyGroup.position.y += yShift;
    for (const w of wheels) w.steerGroup.position.y += yShift;

    return { root, bodyGroup, wheels, paintMats, brakeMats, headlightMats };
  }, [gltf.scene]);

  useEffect(() => {
    applyPaint(rig.paintMats, paint);
  }, [rig, paint]);

  return (
    <CarRuntimeShell
      rig={rig}
      carId="gtr"
      isBraking={isBraking}
      isNitro={isNitro}
      headlightIntensity={headlightIntensity}
    />
  );
}

// Classic V8 Muscle GT (pmndrs chassis + 4 separate mounted wheels)
function MuscleRig({ paint, isBraking, isNitro, headlightIntensity }: CarRigProps) {
  const chassisGltf = useGLTF(assetUrl('assets/cars/muscle_chassis.glb'));
  const wheelGltf = useGLTF(assetUrl('assets/cars/muscle_wheel.glb'));

  const rig = useMemo<NormalizedRig>(() => {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const chassis = chassisGltf.scene.clone(true);
    chassis.rotation.y = Math.PI; // pmndrs classic muscle faces +Z originally -> orient to -Z
    const paintMats: THREE.MeshPhysicalMaterial[] = [];
    const brakeMats: THREE.MeshStandardMaterial[] = [];
    const headlightMats: THREE.MeshStandardMaterial[] = [];
    const wheels: WheelRig[] = [];

    chassis.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((mm) =>
            upgradeMaterialLayer(mm, mesh.name, paintMats, brakeMats, headlightMats, 'muscle')
          );
        } else {
          mesh.material = upgradeMaterialLayer(
            mesh.material,
            mesh.name,
            paintMats,
            brakeMats,
            headlightMats,
            'muscle'
          );
        }
      }
    });

    const box = new THREE.Box3().setFromObject(chassis);
    const size = box.getSize(new THREE.Vector3());
    const scale = 4.55 / Math.max(0.1, size.z);
    chassis.scale.setScalar(scale);
    bodyGroup.add(chassis);
    bodyGroup.position.y = 0.56;

    // Mount 4 separate spinning & steering wheels at exact scaled arch coordinates
    const wheelMounts: { pos: [number, number, number]; isLeft: boolean; isFront: boolean }[] = [
      { pos: [-0.88, 0.36, -1.36], isLeft: true, isFront: true },
      { pos: [0.88, 0.36, -1.36], isLeft: false, isFront: true },
      { pos: [-0.90, 0.36, 1.32], isLeft: true, isFront: false },
      { pos: [0.90, 0.36, 1.32], isLeft: false, isFront: false },
    ];

    for (const wm of wheelMounts) {
      const steerGroup = new THREE.Group();
      steerGroup.position.set(...wm.pos);
      const spinGroup = new THREE.Group();
      steerGroup.add(spinGroup);

      const wClone = wheelGltf.scene.clone(true);
      wClone.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          m.castShadow = true;
          m.material = upgradeMaterialLayer(
            m.material,
            /tire|002/i.test(m.name) ? 'tire' : 'rim',
            paintMats,
            brakeMats,
            headlightMats,
            'muscle'
          );
        }
      });
      // Center wheel bbox nicely
      const wb = new THREE.Box3().setFromObject(wClone);
      const ws = wb.getSize(new THREE.Vector3());
      const wScale = 0.72 / Math.max(0.1, ws.y);
      wClone.scale.setScalar(wScale);
      if (wm.isLeft) wClone.rotation.y = Math.PI;
      wClone.updateMatrixWorld(true);
      const wc = new THREE.Box3().setFromObject(wClone).getCenter(new THREE.Vector3());
      wClone.position.sub(wc);

      spinGroup.add(wClone);
      root.add(steerGroup);
      wheels.push({ steerGroup, spinGroup, isFront: wm.isFront });
    }

    // Ensure lowest point of wheels rests strictly at y = 0
    root.updateMatrixWorld(true);
    const fullBox = new THREE.Box3().setFromObject(root);
    const yShift = -fullBox.min.y;
    bodyGroup.position.y += yShift;
    for (const w of wheels) w.steerGroup.position.y += yShift;

    return { root, bodyGroup, wheels, paintMats, brakeMats, headlightMats };
  }, [chassisGltf.scene, wheelGltf.scene]);

  useEffect(() => {
    applyPaint(rig.paintMats, paint);
  }, [rig, paint]);

  return (
    <CarRuntimeShell
      rig={rig}
      carId="muscle"
      isBraking={isBraking}
      isNitro={isNitro}
      headlightIntensity={headlightIntensity}
    />
  );
}

interface CarRigProps {
  paint: PaintPreset;
  isBraking: boolean;
  isNitro: boolean;
  headlightIntensity: number;
}

function CarRuntimeShell({
  rig,
  carId,
  isBraking,
  isNitro,
  headlightIntensity,
  aoTexture,
}: {
  rig: NormalizedRig;
  carId: CarId;
  isBraking: boolean;
  isNitro: boolean;
  headlightIntensity: number;
  aoTexture?: THREE.Texture;
}) {
  const spec = getCarSpec(carId);
  const shadowTex = useMemo(() => aoTexture || makeContactShadowTexture(), [aoTexture]);
  const brakeLightRef = useRef<THREE.PointLight>(null);
  const nitroLightRef = useRef<THREE.PointLight>(null);
  const flameRefs = useRef<(THREE.Mesh | null)[]>([]);
  const baseBodyY = useRef<number>(rig.bodyGroup.position.y);

  useEffect(() => {
    baseBodyY.current = rig.bodyGroup.position.y;
  }, [rig]);

  useFrame((state) => {
    // Suspension squat / dive / body roll / heave
    rig.bodyGroup.rotation.x = sim.pitch;
    rig.bodyGroup.rotation.z = sim.roll;
    rig.bodyGroup.position.y = baseBodyY.current + sim.heave;

    // Front wheel steering & 4-wheel spin
    for (const w of rig.wheels) {
      w.spinGroup.rotation.x = -sim.wheelSpin;
      if (w.isFront) {
        w.steerGroup.rotation.y = sim.steerAngle;
      }
    }

    // Dynamic brake taillight flare + rear light wash
    const brakeActive = sim.isBraking || sim.isDrifting || isBraking;
    const brakeInt = brakeActive ? 7.2 : 1.75;
    for (const bm of rig.brakeMats) {
      bm.emissiveIntensity = brakeInt;
    }
    if (brakeLightRef.current) {
      brakeLightRef.current.intensity = brakeActive ? 14 : 2.2;
    }

    // Headlight emissive adjustment per time-of-day
    for (const hm of rig.headlightMats) {
      hm.emissiveIntensity = headlightIntensity > 1.5 ? 5.2 : 2.0;
    }

    // Nitro exhaust flames + rear blue-violet glow
    const nitroOn = sim.isNitro || isNitro;
    const pulse = 0.85 + Math.sin(state.clock.elapsedTime * 58) * 0.25;
    flameRefs.current.forEach((fm) => {
      if (!fm) return;
      fm.visible = nitroOn;
      if (nitroOn) {
        fm.scale.set(0.95 + pulse * 0.15, 0.8 + pulse * 0.85, 0.95 + pulse * 0.15);
      }
    });
    if (nitroLightRef.current) {
      nitroLightRef.current.intensity = nitroOn ? 24 * pulse : 0;
    }
  });

  return (
    <group>
      <primitive object={rig.root} />

      {/* Grounded soft Contact Shadow hugging asphalt (eliminates floating wheel illusion) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.025, 0.08]}
        renderOrder={1}
      >
        <planeGeometry args={[2.55, 5.25]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={aoTexture ? 0.72 : 0.86}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* High-mount 3rd brake LED bar & taillight ground glow */}
      <mesh position={[0, 1.08, 1.85]}>
        <boxGeometry args={[0.72, 0.035, 0.04]} />
        <meshBasicMaterial color={sim.isBraking || isBraking ? '#ff1e2d' : '#7a0c12'} toneMapped={false} />
      </mesh>
      <pointLight
        ref={brakeLightRef}
        position={[0, 0.72, 2.75]}
        color="#ff1a2c"
        intensity={2.2}
        distance={14}
        decay={1.8}
      />

      {/* Forward headlight illumination wash */}
      {headlightIntensity > 0.4 && (
        <pointLight
          position={[0, 0.9, -4.6]}
          color="#fff1d1"
          intensity={headlightIntensity * 11}
          distance={38}
          decay={1.5}
        />
      )}

      {/* Dual/Triple Nitro Exhaust Flame Cones */}
      {spec.exhaustOffsets.map((off, i) => (
        <mesh
          key={i}
          ref={(el) => {
            flameRefs.current[i] = el;
          }}
          position={[off[0], off[1], off[2] + 0.55]}
          rotation={[Math.PI / 2, 0, 0]}
          visible={false}
        >
          <coneGeometry args={[0.11, 1.15, 10]} />
          <meshBasicMaterial
            color="#3bb6ff"
            transparent
            opacity={0.9}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
      <pointLight
        ref={nitroLightRef}
        position={[0, 0.45, 3.0]}
        color="#4396ff"
        intensity={0}
        distance={16}
        decay={1.8}
      />
    </group>
  );
}

// Sleek procedural supercar fallback ONLY if GLB ever fails loading
function ProceduralFallbackCar({ paint }: { paint: PaintPreset }) {
  return (
    <group>
      <mesh position={[0, 0.52, 0]} castShadow>
        <boxGeometry args={[1.9, 0.46, 4.4]} />
        <meshPhysicalMaterial
          color={paint.color}
          metalness={paint.metalness}
          roughness={paint.roughness}
          clearcoat={1.0}
          clearcoatRoughness={0.05}
        />
      </mesh>
      <mesh position={[0, 0.92, -0.15]} castShadow>
        <boxGeometry args={[1.45, 0.42, 2.0]} />
        <meshPhysicalMaterial color="#0b1018" roughness={0.05} clearcoat={1.0} transparent opacity={0.86} />
      </mesh>
      {[
        [-0.95, 0.34, -1.35],
        [0.95, 0.34, -1.35],
        [-0.95, 0.34, 1.35],
        [0.95, 0.34, 1.35],
      ].map((p, i) => (
        <mesh key={i} position={p as [number, number, number]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.34, 0.34, 0.28, 18]} />
          <meshStandardMaterial color="#17191d" roughness={0.93} metalness={0} />
        </mesh>
      ))}
    </group>
  );
}

export function PlayerCar() {
  const carId = useGameStore((s) => s.carId);
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const paint = getPaintPreset(paintId);
  const preset = TIME_PRESETS[timeOfDay];

  const groupRef = useRef<THREE.Group>(null);
  const phase = useGameStore((s) => s.phase);

  useFrame(() => {
    if (!groupRef.current) return;
    groupRef.current.position.set(sim.worldPos[0], sim.worldPos[1], sim.worldPos[2]);
    groupRef.current.rotation.set(0, sim.worldHeading, 0);
  });

  const isBraking = phase === 'playing' && sim.isBraking;
  const isNitro = phase === 'playing' && sim.isNitro;

  return (
    <group ref={groupRef} name="player-car">
      <Suspense fallback={<ProceduralFallbackCar paint={paint} />}>
        {carId === 'ferrari' && (
          <FerrariRig
            paint={paint}
            isBraking={isBraking}
            isNitro={isNitro}
            headlightIntensity={preset.headlightIntensity}
          />
        )}
        {carId === 'gtr' && (
          <GtrRig
            paint={paint}
            isBraking={isBraking}
            isNitro={isNitro}
            headlightIntensity={preset.headlightIntensity}
          />
        )}
        {carId === 'muscle' && (
          <MuscleRig
            paint={paint}
            isBraking={isBraking}
            isNitro={isNitro}
            headlightIntensity={preset.headlightIntensity}
          />
        )}
      </Suspense>
    </group>
  );
}
