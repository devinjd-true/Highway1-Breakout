import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TIME_PRESETS, type TrafficEntity } from '../types/contracts';
import { sampleTrack } from '../world/worldMap';
import { sim, useGameStore } from '../store/gameStore';
import { createCaliforniaPlateTexture } from './licensePlate';

let cachedTrafficShadow: THREE.CanvasTexture | null = null;
function getTrafficShadowTexture(): THREE.CanvasTexture {
  if (cachedTrafficShadow) return cachedTrafficShadow;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 128, 12, 64, 128, 92);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.save();
  ctx.scale(0.75, 1.35);
  ctx.beginPath();
  ctx.arc(64 / 0.75, 128 / 1.35, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  cachedTrafficShadow = new THREE.CanvasTexture(c);
  return cachedTrafficShadow;
}

function makeCarBodyShape(kind: TrafficEntity['kind']): THREE.Shape {
  const s = new THREE.Shape();
  if (kind === 'suv') {
    s.moveTo(-2.3, 0.25);
    s.lineTo(2.3, 0.25);
    s.quadraticCurveTo(2.38, 0.65, 2.24, 1.05);
    s.lineTo(1.2, 1.18);
    s.lineTo(0.65, 1.78);
    s.lineTo(-1.85, 1.78);
    s.quadraticCurveTo(-2.22, 1.72, -2.3, 1.05);
    s.closePath();
  } else if (kind === 'pickup') {
    s.moveTo(-2.45, 0.26);
    s.lineTo(2.45, 0.26);
    s.quadraticCurveTo(2.5, 0.72, 2.38, 1.06);
    s.lineTo(1.15, 1.12);
    s.lineTo(0.62, 1.76);
    s.lineTo(-0.55, 1.76);
    s.lineTo(-0.62, 1.02);
    s.lineTo(-2.4, 1.02);
    s.closePath();
  } else if (kind === 'coupe') {
    s.moveTo(-2.15, 0.2);
    s.lineTo(2.15, 0.2);
    s.quadraticCurveTo(2.26, 0.55, 2.02, 0.85);
    s.lineTo(0.95, 0.92);
    s.quadraticCurveTo(0.28, 1.38, -0.58, 1.36);
    s.lineTo(-1.45, 0.92);
    s.lineTo(-2.08, 0.86);
    s.closePath();
  } else {
    s.moveTo(-2.28, 0.22);
    s.lineTo(2.28, 0.22);
    s.quadraticCurveTo(2.36, 0.62, 2.15, 0.95);
    s.lineTo(1.15, 1.0);
    s.quadraticCurveTo(0.65, 1.48, 0.15, 1.5);
    s.lineTo(-1.05, 1.5);
    s.lineTo(-1.62, 0.98);
    s.lineTo(-2.22, 0.92);
    s.closePath();
  }
  return s;
}

function TrafficCar({ entity }: { entity: TrafficEntity }) {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const grpRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<(THREE.Group | null)[]>([]);
  const plateTex = useMemo(
    () => createCaliforniaPlateTexture(entity.plate),
    [entity.plate]
  );
  const shadowTex = useMemo(() => getTrafficShadowTexture(), []);

  const bodyGeo = useMemo(() => {
    const shape = makeCarBodyShape(entity.kind);
    const width = entity.kind === 'suv' || entity.kind === 'pickup' ? 1.88 : 1.76;
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: width,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.08,
      bevelSegments: 3,
      curveSegments: 10,
    });
    g.center();
    g.rotateY(Math.PI / 2);
    g.computeBoundingBox();
    if (g.boundingBox) {
      g.translate(0, 0.22 - g.boundingBox.min.y, 0);
    }
    return g;
  }, [entity.kind]);

  const wheelGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.35, 0.35, 0.26, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  }, []);

  const rimGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 0.275, 10);
    g.rotateZ(Math.PI / 2);
    return g;
  }, []);

  const winY =
    entity.kind === 'suv' || entity.kind === 'pickup'
      ? 1.38
      : entity.kind === 'coupe'
        ? 1.05
        : 1.18;
  const halfLen =
    entity.kind === 'pickup' ? 2.48 : entity.kind === 'coupe' ? 2.22 : 2.34;
  const lightGlow =
    timeOfDay === 'noon' ? 0.35 : preset.neonStrength > 0.3 ? 2.6 : 1.4;

  useFrame(() => {
    const g = grpRef.current;
    if (!g) return;
    const sp = sampleTrack(entity.s);
    const x = sp.point.x + sp.right.x * entity.d;
    const y = sp.point.y;
    const z = sp.point.z + sp.right.z * entity.d;
    g.position.set(x, y, z);

    const tx = sp.tangent.x * entity.dir;
    const tz = sp.tangent.z * entity.dir;
    g.rotation.set(0, Math.atan2(-tx, -tz), 0);

    for (const w of wheelRefs.current) {
      if (w) w.rotation.x = -entity.wheelSpin;
    }
  });

  return (
    <group ref={grpRef}>
      {/* Soft feathered grounded contact shadow */}
      <mesh position={[0, 0.036, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.4, halfLen * 2.2]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.78}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Beveled curved car shell with realistic clearcoat paint */}
      <mesh geometry={bodyGeo} castShadow receiveShadow>
        <meshPhysicalMaterial
          color={entity.color}
          metalness={0.42}
          roughness={0.22}
          clearcoat={0.95}
          clearcoatRoughness={0.08}
          envMapIntensity={1.15}
        />
      </mesh>

      {/* Dark glossy tinted cabin glass (non-transmissive) */}
      <mesh position={[0, winY, entity.kind === 'pickup' ? -0.35 : 0.05]}>
        <boxGeometry
          args={[
            1.66,
            entity.kind === 'coupe' ? 0.34 : 0.42,
            entity.kind === 'pickup' ? 1.35 : entity.kind === 'suv' ? 2.85 : 2.15,
          ]}
        />
        <meshPhysicalMaterial
          color="#0a111a"
          metalness={0.18}
          roughness={0.06}
          clearcoat={1.0}
          transmission={0}
          envMapIntensity={1.6}
        />
      </mesh>

      {/* Matte rubber tires + alloy rims with rotating spoke */}
      {[
        [-0.86, 0.35, -1.42],
        [0.86, 0.35, -1.42],
        [-0.86, 0.35, 1.42],
        [0.86, 0.35, 1.42],
      ].map(([wx, wy, wz], i) => (
        <group
          key={i}
          ref={(el) => {
            wheelRefs.current[i] = el;
          }}
          position={[wx, wy, wz]}
        >
          <mesh geometry={wheelGeo} castShadow>
            <meshStandardMaterial color="#141619" roughness={0.94} metalness={0} />
          </mesh>
          <mesh geometry={rimGeo}>
            <meshStandardMaterial color="#b6bec9" roughness={0.22} metalness={0.84} />
          </mesh>
          <mesh>
            <boxGeometry args={[0.29, 0.34, 0.045]} />
            <meshStandardMaterial color="#6d7582" roughness={0.32} metalness={0.78} />
          </mesh>
        </group>
      ))}

      {/* Headlights (-Z front) */}
      {[-0.64, 0.64].map((lx, i) => (
        <mesh key={`hl-${i}`} position={[lx, 0.68, -halfLen + 0.02]}>
          <boxGeometry args={[0.38, 0.16, 0.08]} />
          <meshBasicMaterial
            color={lightGlow > 0.8 ? '#fff4d4' : '#e4ebf5'}
            toneMapped={false}
          />
        </mesh>
      ))}

      {/* Taillights (+Z rear) */}
      {[-0.62, 0.62].map((lx, i) => (
        <mesh key={`tl-${i}`} position={[lx, 0.72, halfLen - 0.02]}>
          <boxGeometry args={[0.42, 0.15, 0.08]} />
          <meshBasicMaterial color="#ff2030" toneMapped={false} />
        </mesh>
      ))}

      {/* Front & Rear California license plates (matte aluminum, zero glare washout) */}
      <mesh position={[0, 0.44, -halfLen - 0.02]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[0.3, 0.15]} />
        <meshStandardMaterial
          map={plateTex}
          color="#d8dfe8"
          roughness={0.86}
          metalness={0.04}
          envMapIntensity={0.12}
        />
      </mesh>
      <mesh position={[0, 0.56, halfLen + 0.02]}>
        <planeGeometry args={[0.3, 0.15]} />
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

export function TrafficSystem() {
  return (
    <group name="traffic-system">
      {sim.traffic.map((t) => (
        <TrafficCar key={t.id} entity={t} />
      ))}
    </group>
  );
}
