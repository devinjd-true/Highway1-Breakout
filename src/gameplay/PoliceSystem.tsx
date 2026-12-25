import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { assetUrl, type CarManifestItem } from '../types/contracts';
import { sim, useGameStore } from '../store/gameStore';
import { createCaliforniaPlateTexture } from './licensePlate';

class PoliceErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error('[PoliceSystem] Failed to load CHP M5 GLB:', err);
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

let cachedChpShadow: THREE.CanvasTexture | null = null;
function getChpShadowTexture(): THREE.CanvasTexture {
  if (cachedChpShadow) return cachedChpShadow;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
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
  cachedChpShadow = new THREE.CanvasTexture(c);
  return cachedChpShadow;
}

let cachedStrobeGlowTex: THREE.CanvasTexture | null = null;
function getStrobeGlowTexture(): THREE.CanvasTexture {
  if (cachedStrobeGlowTex) return cachedStrobeGlowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.24, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.54, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.05)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  cachedStrobeGlowTex = new THREE.CanvasTexture(c);
  return cachedStrobeGlowTex;
}

const FALLBACK_M5: Pick<
  CarManifestItem,
  'modelPath' | 'bounds' | 'materialSlots' | 'wheelNodes' | 'plateMount'
> = {
  modelPath: 'assets/cars/bmw_m5_f90.glb',
  bounds: {
    min: [-1.05, 0, -2.48],
    max: [1.05, 1.47, 2.48],
    size: [2.1, 1.47, 4.96],
  },
  materialSlots: {
    paint: ['mat_body_paint', 'carpaint_max'],
    glass: ['mat_glass_dark'],
    tire: ['mat_tire_rubber'],
    rim: ['mat_rim_alloy'],
    headlight: ['mat_headlight_emissive'],
    taillight: ['mat_taillight_emissive'],
  },
  wheelNodes: { fl: [], fr: [], rl: [], rr: [] },
  plateMount: {
    front: [0, 0.44, 2.49],
    rear: [0, 0.72, -2.49],
  },
};

function CHPInterceptor({
  index,
  m5Spec,
}: {
  index: number;
  m5Spec: typeof FALLBACK_M5;
}) {
  const { scene } = useGLTF(assetUrl(m5Spec.modelPath));
  const grpRef = useRef<THREE.Group>(null);
  const holderRef = useRef<THREE.Group>(null);
  const redBarRef = useRef<THREE.MeshBasicMaterial>(null);
  const blueBarRef = useRef<THREE.MeshBasicMaterial>(null);
  const redHaloRef = useRef<THREE.SpriteMaterial>(null);
  const blueHaloRef = useRef<THREE.SpriteMaterial>(null);
  const plateTex = useMemo(
    () => createCaliforniaPlateTexture(`10${index}CHP`, true),
    [index]
  );
  const shadowTex = useMemo(() => getChpShadowTexture(), []);
  const glowTex = useMemo(() => getStrobeGlowTexture(), []);

  const livery = useMemo(() => {
    const paintSet = new Set(m5Spec.materialSlots.paint.map((s) => s.toLowerCase()));
    const glassSet = new Set(m5Spec.materialSlots.glass.map((s) => s.toLowerCase()));
    const tireSet = new Set(m5Spec.materialSlots.tire.map((s) => s.toLowerCase()));
    const rimSet = new Set(m5Spec.materialSlots.rim.map((s) => s.toLowerCase()));
    const headSet = new Set(m5Spec.materialSlots.headlight.map((s) => s.toLowerCase()));
    const tailSet = new Set(m5Spec.materialSlots.taillight.map((s) => s.toLowerCase()));

    const clone = scene.clone(true);
    clone.updateMatrixWorld(true);

    // CRITICAL orientation: Blender-polished M5 faces +Z nose -> rotate Y by PI so nose faces -Z forward!
    const wrap = new THREE.Group();
    wrap.rotation.y = Math.PI;
    wrap.add(clone);
    wrap.updateMatrixWorld(true);

    const b = new THREE.Box3().setFromObject(wrap);
    if (Math.abs(b.min.y) > 0.004) wrap.position.y -= b.min.y;
    const sz = new THREE.Vector3();
    b.getSize(sz);

    clone.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const mapped = mats.map((m) => {
        const ml = (m?.name || '').toLowerCase();
        const combined = `${ml} ${obj.name.toLowerCase()}`;
        if (ml === 'mat_body_paint' || paintSet.has(ml) || /carpaint_max/.test(ml)) {
          return new THREE.MeshPhysicalMaterial({
            color: '#0d1118',
            metalness: 0.48,
            roughness: 0.12,
            clearcoat: 1.0,
            clearcoatRoughness: 0.032,
            ior: 1.55,
            reflectivity: 0.96,
            envMapIntensity: 1.6,
          });
        }
        if (ml === 'mat_caliper_red' || /caliper/.test(combined)) {
          return new THREE.MeshPhysicalMaterial({
            color: '#c8141e',
            metalness: 0.4,
            roughness: 0.3,
            clearcoat: 0.8,
          });
        }
        if (ml === 'mat_glass_dark' || glassSet.has(ml) || /glass|window/.test(combined)) {
          return new THREE.MeshPhysicalMaterial({
            color: '#060a10',
            metalness: 0.2,
            roughness: 0.03,
            clearcoat: 1.0,
            transmission: 0,
            transparent: true,
            opacity: 0.9,
            depthWrite: true,
            envMapIntensity: 2.2,
          });
        }
        if (
          ml === 'mat_tire_rubber' ||
          tireSet.has(ml) ||
          /tire|tyre|rubber/.test(combined)
        ) {
          return new THREE.MeshStandardMaterial({
            color: '#111316',
            roughness: 0.94,
            metalness: 0,
            envMapIntensity: 0.18,
          });
        }
        if (ml === 'mat_rim_alloy' || rimSet.has(ml)) {
          return new THREE.MeshStandardMaterial({
            color: '#9ba4b2',
            metalness: 0.88,
            roughness: 0.18,
            envMapIntensity: 1.25,
          });
        }
        if (
          ml === 'mat_headlight_emissive' ||
          headSet.has(ml) ||
          /headlight|lightsfront/.test(combined)
        ) {
          return new THREE.MeshStandardMaterial({
            color: '#ffffff',
            emissive: '#fff4d8',
            emissiveIntensity: 3.4,
            toneMapped: false,
          });
        }
        if (
          ml === 'mat_taillight_emissive' ||
          tailSet.has(ml) ||
          /taillight|brake.*light|lightsglassback/.test(combined)
        ) {
          return new THREE.MeshStandardMaterial({
            color: '#50060a',
            emissive: '#ff1a2c',
            emissiveIntensity: 2.8,
            toneMapped: false,
          });
        }
        const cl = m.clone();
        if (cl instanceof THREE.MeshPhysicalMaterial) cl.transmission = 0;
        return cl;
      });
      obj.material = Array.isArray(obj.material) ? mapped : mapped[0];
    });

    return {
      wrap,
      halfW: sz.x * 0.5 || 1.02,
      roofY: sz.y || 1.46,
      halfL: sz.z * 0.5 || 2.48,
    };
  }, [scene, m5Spec]);

  useEffect(() => {
    const h = holderRef.current;
    if (!h) return;
    h.add(livery.wrap);
    return () => {
      h.remove(livery.wrap);
    };
  }, [livery]);

  useFrame(() => {
    const p = sim.police[index];
    const g = grpRef.current;
    if (!p || !g) return;
    g.visible = p.active;
    if (!p.active) return;

    g.position.set(p.x, p.y, p.z);
    g.rotation.set(0, p.yaw, 0);

    const flash = Math.sin(p.strobePhase) > 0;
    if (redBarRef.current)
      redBarRef.current.color.set(flash ? '#ff203c' : '#3a080e');
    if (blueBarRef.current)
      blueBarRef.current.color.set(!flash ? '#26c8ff' : '#08203c');
    if (redHaloRef.current)
      redHaloRef.current.opacity = flash ? 0.55 : 0.04;
    if (blueHaloRef.current)
      blueHaloRef.current.opacity = !flash ? 0.58 : 0.04;
  });

  // Map GLB plateMount (+Z nose) into runtime space (-Z nose)
  const frontPlatePos: [number, number, number] = [
    -m5Spec.plateMount.front[0],
    m5Spec.plateMount.front[1],
    -Math.max(m5Spec.plateMount.front[2], livery.halfL) - 0.012,
  ];
  const rearPlatePos: [number, number, number] = [
    -m5Spec.plateMount.rear[0],
    m5Spec.plateMount.rear[1],
    Math.max(-m5Spec.plateMount.rear[2], livery.halfL) + 0.012,
  ];
  const doorOffsetX = livery.halfW * 0.9;
  const roofY = livery.roofY;

  return (
    <group ref={grpRef} visible={false}>
      {/* Feathered contact shadow */}
      <mesh position={[0, 0.032, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[livery.halfW * 2.55, livery.halfL * 2.25]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.88}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      <group ref={holderRef} />

      {/* White CHP door livery panels flanking left & right + gold CHP badge stripe */}
      <mesh position={[-doorOffsetX, 0.63, -0.05]}>
        <boxGeometry args={[0.04, 0.56, 1.98]} />
        <meshPhysicalMaterial
          color="#f2f4f7"
          roughness={0.18}
          clearcoat={1.0}
          clearcoatRoughness={0.04}
        />
      </mesh>
      <mesh position={[-doorOffsetX - 0.022, 0.66, -0.05]}>
        <boxGeometry args={[0.01, 0.14, 0.34]} />
        <meshStandardMaterial color="#e0b53e" metalness={0.68} roughness={0.26} />
      </mesh>
      <mesh position={[doorOffsetX, 0.63, -0.05]}>
        <boxGeometry args={[0.04, 0.56, 1.98]} />
        <meshPhysicalMaterial
          color="#f2f4f7"
          roughness={0.18}
          clearcoat={1.0}
          clearcoatRoughness={0.04}
        />
      </mesh>
      <mesh position={[doorOffsetX + 0.022, 0.66, -0.05]}>
        <boxGeometry args={[0.01, 0.14, 0.34]} />
        <meshStandardMaterial color="#e0b53e" metalness={0.68} roughness={0.26} />
      </mesh>

      {/* White CHP roof panel */}
      <mesh position={[0, roofY - 0.01, -0.08]}>
        <boxGeometry args={[livery.halfW * 1.32, 0.045, 1.56]} />
        <meshPhysicalMaterial
          color="#f2f4f7"
          roughness={0.18}
          clearcoat={1.0}
          clearcoatRoughness={0.04}
        />
      </mesh>

      {/* Heavy steel CHP Front Pushbar at -Z nose */}
      <group position={[0, 0.44, -livery.halfL - 0.08]}>
        <mesh position={[-0.42, 0, 0]}>
          <boxGeometry args={[0.1, 0.46, 0.22]} />
          <meshStandardMaterial color="#181b22" metalness={0.72} roughness={0.44} />
        </mesh>
        <mesh position={[0.42, 0, 0]}>
          <boxGeometry args={[0.1, 0.46, 0.22]} />
          <meshStandardMaterial color="#181b22" metalness={0.72} roughness={0.44} />
        </mesh>
        <mesh position={[0, 0.14, -0.06]}>
          <boxGeometry args={[0.98, 0.08, 0.1]} />
          <meshStandardMaterial color="#181b22" metalness={0.72} roughness={0.44} />
        </mesh>
        <mesh position={[0, -0.12, -0.06]}>
          <boxGeometry args={[0.98, 0.08, 0.1]} />
          <meshStandardMaterial color="#181b22" metalness={0.72} roughness={0.44} />
        </mesh>
      </group>

      {/* Alternating Red / Blue Roof LED Strobe Lightbar with soft bloom halos */}
      <group position={[0, roofY + 0.08, -0.04]}>
        <mesh>
          <boxGeometry args={[1.24, 0.12, 0.3]} />
          <meshStandardMaterial color="#1a1e26" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[-0.4, 0.02, 0]}>
          <boxGeometry args={[0.48, 0.17, 0.36]} />
          <meshBasicMaterial ref={redBarRef} color="#ff203c" toneMapped={false} />
        </mesh>
        <sprite position={[-0.4, 0.04, 0]} scale={[1.35, 1.35, 1]}>
          <spriteMaterial
            ref={redHaloRef}
            map={glowTex}
            color="#ff1f3e"
            transparent
            opacity={0.5}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
        <mesh position={[0.4, 0.02, 0]}>
          <boxGeometry args={[0.48, 0.17, 0.36]} />
          <meshBasicMaterial ref={blueBarRef} color="#26c8ff" toneMapped={false} />
        </mesh>
        <sprite position={[0.4, 0.04, 0]} scale={[1.35, 1.35, 1]}>
          <spriteMaterial
            ref={blueHaloRef}
            map={glowTex}
            color="#1cc4ff"
            transparent
            opacity={0.52}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      </group>

      {/* CA EXEMPT Front & Rear Plates (matte aluminum, crisp readable text) */}
      <mesh position={frontPlatePos} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[0.31, 0.155]} />
        <meshStandardMaterial
          map={plateTex}
          color="#d8dfe8"
          roughness={0.86}
          metalness={0.04}
          envMapIntensity={0.12}
        />
      </mesh>
      <mesh position={rearPlatePos}>
        <planeGeometry args={[0.31, 0.155]} />
        <meshStandardMaterial
          map={plateTex}
          color="#d8dfe8"
          roughness={0.86}
          metalness={0.04}
          envMapIntensity={0.12}
        />
      </mesh>
    </group>
  );
}

export function PoliceSystem() {
  const wantedStars = useGameStore((s) => s.hud.wantedStars);
  const carsManifest = useGameStore((s) => s.carsManifest);
  const m5Spec = useMemo(
    () => carsManifest.find((c) => c.id === 'bmw_m5_f90') ?? FALLBACK_M5,
    [carsManifest]
  );

  // Strictly render ZERO police units when wantedStars <= 0!
  if (wantedStars <= 0) return null;

  return (
    <group name="police-system">
      <PoliceErrorBoundary>
        <Suspense fallback={null}>
          {sim.police.map((p) => (
            <CHPInterceptor key={p.id} index={p.id} m5Spec={m5Spec} />
          ))}
        </Suspense>
      </PoliceErrorBoundary>
    </group>
  );
}
