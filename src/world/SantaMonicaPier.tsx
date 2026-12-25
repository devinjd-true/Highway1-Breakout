import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TIME_PRESETS, type EnvManifestItem } from '../types/contracts';
import { useGameStore } from '../store/gameStore';
import { SANTA_MONICA } from './worldMap';
import { SafeEnvAsset, useClonedEnvGLB } from './envLoader';

function makeWoodDeckTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#6c533c';
  ctx.fillRect(0, 0, 512, 512);
  const planks = 16;
  const ph = 512 / planks;
  for (let i = 0; i < planks; i++) {
    const shade = 82 + ((i * 19) % 28);
    ctx.fillStyle = `rgb(${shade + 22}, ${shade + 2}, ${shade - 18})`;
    ctx.fillRect(0, i * ph + 2, 512, ph - 3);
    ctx.strokeStyle = 'rgba(42, 30, 18, 0.28)';
    ctx.lineWidth = 1.5;
    for (let g = 0; g < 6; g++) {
      const y = i * ph + 4 + ((g * 5 + i) % (ph - 6));
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(170, y + (i % 2 ? 2 : -2), 340, y - (i % 2 ? 2 : -2), 512, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#2d2116';
    ctx.fillRect(0, i * ph, 512, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 4);
  tex.anisotropy = 8;
  return tex;
}

function makePierSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#0f396d');
  grad.addColorStop(1, '#092347');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#ffdf85';
  ctx.lineWidth = 14;
  ctx.strokeRect(12, 12, 1000, 232);
  ctx.strokeStyle = '#5ee8ff';
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, 968, 200);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 84px "Barlow Condensed", sans-serif';
  ctx.fillStyle = '#fff5d1';
  ctx.shadowColor = '#ffaa3b';
  ctx.shadowBlur = 16;
  ctx.fillText('SANTA MONICA PIER', 512, 102);

  ctx.shadowColor = '#3de8ff';
  ctx.shadowBlur = 12;
  ctx.font = '700 44px "Inter", sans-serif';
  ctx.fillStyle = '#a8f0ff';
  ctx.fillText('YACHT HARBOR · SPORT FISHING · CAFE', 512, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function BlenderSantaMonicaPier({ item }: { item: EnvManifestItem }) {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const isLit = timeOfDay !== 'noon';
  const pier = SANTA_MONICA.pier;

  const { clone } = useClonedEnvGLB(item.modelPath);

  const { rotor, spinAxis, mountPos } = useMemo(() => {
    clone.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (/wood|plank|deck|piling/i.test(m.name)) {
              m.roughness = Math.max(m.roughness, 0.86);
              m.envMapIntensity = 0.28;
            } else if (!/emissive|neon|sign|bulb|glow|light|lamp/i.test(m.name) && m.emissiveIntensity < 0.2) {
              // Tone bright white arch/tower concrete slightly so sunset backlighting never washes it pale
              const lum = m.color.r * 0.299 + m.color.g * 0.587 + m.color.b * 0.114;
              if (lum > 0.72) {
                m.color.multiplyScalar(0.76);
              }
              m.envMapIntensity = Math.min(m.envMapIntensity ?? 1, 0.48);
              m.roughness = Math.max(m.roughness, 0.72);
            }
          }
        });
      }
    });

    // Find FerrisWheelRotor node (exact or case-insensitive fallback)
    let foundRotor: THREE.Object3D | null = clone.getObjectByName('FerrisWheelRotor') ?? null;
    if (!foundRotor) {
      clone.traverse((obj) => {
        if (!foundRotor && /ferriswheelrotor|ferris_wheel_rotor/i.test(obj.name)) {
          foundRotor = obj;
        }
      });
    }

    // Per env-manifest.json & Blender export: axle is along X, wheel lies in Y-Z plane
    let axis: 'x' | 'z' = 'x';
    if (foundRotor) {
      const rb = new THREE.Box3().setFromObject(foundRotor);
      const rSize = new THREE.Vector3();
      rb.getSize(rSize);
      axis = rSize.x <= rSize.z ? 'x' : 'z';
    }

    // env-manifest.json: entrance at X=0 extending West to X=-168, deck top strictly Y=0.0,
    // pilings down to Y=-22.0, FerrisWheelRotor pivot at [-131, 23, 0] -> world [-148, 40.8, -260].
    return {
      rotor: foundRotor,
      spinAxis: axis,
      mountPos: [pier.startX, pier.deckY, pier.z] as [number, number, number],
    };
  }, [clone, pier.startX, pier.deckY, pier.z]);

  const rotorRef = useRef<THREE.Object3D | null>(null);
  rotorRef.current = rotor;

  useFrame((_, dt) => {
    const r = rotorRef.current;
    if (!r) return;
    const step = Math.min(dt, 0.05) * 0.22;
    if (spinAxis === 'x') r.rotation.x += step;
    else r.rotation.z += step;
  });

  return (
    <group name="santa-monica-pier">
      {/* Smooth concrete transition ramp from PCH west edge (x=-14.0, y=18.0) down to pier deck (x=-17.0, y=17.8) */}
      <mesh position={[-15.5, 17.82, pier.z]} rotation={[0, 0, 0.065]} receiveShadow>
        <boxGeometry args={[3.4, 0.16, pier.width + 1.4]} />
        <meshStandardMaterial color="#968f84" roughness={0.9} metalness={0.02} envMapIntensity={0.22} />
      </mesh>

      <primitive object={clone} position={mountPos} />

      {isLit && (
        <pointLight
          position={[pier.ferrisX, pier.deckY + 18, pier.z + 4]}
          color={preset.neonStrength > 0.3 ? '#ff42b0' : '#ffaa55'}
          intensity={preset.neonStrength > 0.3 ? 42 : 24}
          distance={95}
          decay={1.4}
        />
      )}
    </group>
  );
}

const WHEEL_RADIUS = 16.5;
const SPOKE_COUNT = 16;
const GONDOLA_COUNT = 16;

function ProceduralSantaMonicaPier() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const wheelRef = useRef<THREE.Group>(null);
  const pier = SANTA_MONICA.pier;

  const startX = -13.5;
  const endX = pier.endX;
  const pierLen = startX - endX;
  const centerX = (startX + endX) * 0.5;
  const deckY = pier.deckY;
  const z = pier.z;
  const w = pier.width;

  const woodTex = useMemo(() => makeWoodDeckTexture(), []);
  const signTex = useMemo(() => makePierSignTexture(), []);
  const isLit = timeOfDay !== 'noon';

  const pilings = useMemo(() => {
    const arr: [number, number][] = [];
    for (let x = startX - 8; x >= endX + 4; x -= 14) {
      arr.push([x, -w * 0.44]);
      arr.push([x, 0]);
      arr.push([x, w * 0.44]);
    }
    return arr;
  }, [startX, endX, w]);

  const lampXs = useMemo(() => {
    const arr: number[] = [];
    for (let x = startX - 18; x >= endX + 12; x -= 24) arr.push(x);
    return arr;
  }, [startX, endX]);

  const gondolas = useMemo(() => {
    const colors = ['#ff3b6b', '#ffd140', '#2ee6ff', '#ff7c38', '#9dff5a'];
    return Array.from({ length: GONDOLA_COUNT }, (_, i) => {
      const a = (i / GONDOLA_COUNT) * Math.PI * 2;
      return {
        x: Math.cos(a) * WHEEL_RADIUS,
        y: Math.sin(a) * WHEEL_RADIUS,
        color: colors[i % colors.length],
      };
    });
  }, []);

  const rimBulbs = useMemo(() => {
    return Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * Math.PI * 2;
      return {
        x: Math.cos(a) * (WHEEL_RADIUS + 0.35),
        y: Math.sin(a) * (WHEEL_RADIUS + 0.35),
        color: i % 2 === 0 ? '#ffd85a' : '#ff3c9e',
      };
    });
  }, []);

  useFrame((_, dt) => {
    if (wheelRef.current) {
      wheelRef.current.rotation.z += Math.min(dt, 0.05) * 0.22;
    }
  });

  return (
    <group name="santa-monica-pier-fallback">
      <mesh position={[centerX, deckY - 0.55, z]} receiveShadow castShadow>
        <boxGeometry args={[pierLen, 1.1, w]} />
        <meshStandardMaterial map={woodTex} roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh position={[pier.ferrisX, deckY - 0.58, z]} receiveShadow castShadow>
        <boxGeometry args={[52, 1.1, w + 16]} />
        <meshStandardMaterial map={woodTex} roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh position={[startX - 1.7, 17.84, z]} rotation={[0, 0, 0.055]} receiveShadow>
        <boxGeometry args={[4.2, 0.16, w + 2]} />
        <meshStandardMaterial color="#968f84" roughness={0.9} metalness={0.02} />
      </mesh>
      {pilings.map(([px, dz], i) => (
        <mesh key={i} position={[px, deckY * 0.5 - 3.5, z + dz]} castShadow receiveShadow>
          <cylinderGeometry args={[0.46, 0.52, deckY + 7, 8]} />
          <meshStandardMaterial color="#3c2f24" roughness={0.94} metalness={0.0} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <group key={`rail-${side}`}>
          <mesh position={[centerX, deckY + 1.08, z + side * (w * 0.5 - 0.25)]}>
            <boxGeometry args={[pierLen, 0.16, 0.24]} />
            <meshStandardMaterial color="#d8d4cc" roughness={0.78} />
          </mesh>
          {lampXs.map((lx, idx) => (
            <group key={idx} position={[lx, deckY, z + side * (w * 0.5 - 0.35)]}>
              <mesh position={[0, 2.3, 0]} castShadow>
                <cylinderGeometry args={[0.09, 0.13, 4.6, 8]} />
                <meshStandardMaterial color="#252c36" metalness={0.62} roughness={0.44} />
              </mesh>
              <mesh position={[0, 4.65, 0]}>
                <sphereGeometry args={[0.32, 12, 10]} />
                <meshStandardMaterial color="#fff3cf" emissive="#ffbd59" emissiveIntensity={isLit ? 2.4 : 0.35} toneMapped={false} />
              </mesh>
            </group>
          ))}
        </group>
      ))}
      <group position={[startX - 5, deckY, z]}>
        <mesh position={[0, 4.8, -w * 0.44]} castShadow>
          <cylinderGeometry args={[0.45, 0.55, 9.6, 12]} />
          <meshStandardMaterial color="#1f2d42" metalness={0.55} roughness={0.45} />
        </mesh>
        <mesh position={[0, 4.8, w * 0.44]} castShadow>
          <cylinderGeometry args={[0.45, 0.55, 9.6, 12]} />
          <meshStandardMaterial color="#1f2d42" metalness={0.55} roughness={0.45} />
        </mesh>
        <mesh position={[0, 9.2, 0]} castShadow>
          <boxGeometry args={[1.1, 4.1, w * 0.92]} />
          <meshStandardMaterial color="#132642" roughness={0.48} metalness={0.4} />
        </mesh>
        <mesh position={[0.58, 9.2, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[w * 0.86, 3.6]} />
          <meshBasicMaterial map={signTex} toneMapped={false} />
        </mesh>
        <mesh position={[-0.58, 9.2, 0]} rotation={[0, -Math.PI / 2, 0]}>
          <planeGeometry args={[w * 0.86, 3.6]} />
          <meshBasicMaterial map={signTex} toneMapped={false} />
        </mesh>
      </group>
      <group position={[pier.ferrisX, deckY, z - 10.5]} rotation={[0, Math.PI * 0.04, 0]}>
        {[-1, 1].map((sz) => (
          <group key={`leg-${sz}`} position={[0, 0, sz * 3.1]}>
            <mesh position={[-5.4, 9.8, 0]} rotation={[0, 0, -0.26]} castShadow>
              <boxGeometry args={[0.95, 20.5, 0.95]} />
              <meshStandardMaterial color="#dce4ee" metalness={0.42} roughness={0.45} />
            </mesh>
            <mesh position={[5.4, 9.8, 0]} rotation={[0, 0, 0.26]} castShadow>
              <boxGeometry args={[0.95, 20.5, 0.95]} />
              <meshStandardMaterial color="#dce4ee" metalness={0.42} roughness={0.45} />
            </mesh>
          </group>
        ))}
        <group ref={wheelRef} name="FerrisWheelRotor" position={[0, 19.8, 0]}>
          <mesh position={[0, 0, -1.6]}>
            <torusGeometry args={[WHEEL_RADIUS, 0.36, 10, 48]} />
            <meshStandardMaterial color="#e8edf5" metalness={0.45} roughness={0.35} />
          </mesh>
          <mesh position={[0, 0, 1.6]}>
            <torusGeometry args={[WHEEL_RADIUS, 0.36, 10, 48]} />
            <meshStandardMaterial color="#e8edf5" metalness={0.45} roughness={0.35} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[2.1, 2.1, 4.6, 20]} />
            <meshStandardMaterial color="#ffd659" emissive={timeOfDay === 'neon' ? '#ff2c99' : '#ff9933'} emissiveIntensity={isLit ? 1.5 : 0.2} toneMapped={false} />
          </mesh>
          {Array.from({ length: SPOKE_COUNT }, (_, i) => (
            <mesh key={`sp-${i}`} rotation={[0, 0, (i / SPOKE_COUNT) * Math.PI * 2]}>
              <boxGeometry args={[0.18, WHEEL_RADIUS * 2, 0.24]} />
              <meshStandardMaterial color={isLit ? '#ffedf4' : '#cbd4e0'} emissive={isLit ? (i % 2 === 0 ? '#ff6a8f' : '#3eeeff') : '#000000'} emissiveIntensity={isLit ? 0.95 : 0} />
            </mesh>
          ))}
          {rimBulbs.map((b, i) => (
            <mesh key={`bulb-${i}`} position={[b.x, b.y, 2.05]}>
              <sphereGeometry args={[0.38, 8, 8]} />
              <meshBasicMaterial color={b.color} toneMapped={false} />
            </mesh>
          ))}
          {gondolas.map((g, i) => (
            <group key={`gon-${i}`} position={[g.x, g.y, 0]}>
              <mesh castShadow>
                <boxGeometry args={[1.9, 1.75, 2.3]} />
                <meshStandardMaterial color={g.color} roughness={0.42} metalness={0.2} />
              </mesh>
            </group>
          ))}
        </group>
        {isLit && (
          <pointLight
            position={[0, 14, 6]}
            color={preset.neonStrength > 0.3 ? '#ff42b0' : '#ffaa55'}
            intensity={preset.neonStrength > 0.3 ? 34 : 18}
            distance={85}
            decay={1.4}
          />
        )}
      </group>
    </group>
  );
}

export function SantaMonicaPier() {
  return (
    <SafeEnvAsset id="santa_monica_pier" fallback={<ProceduralSantaMonicaPier />}>
      {(item) => <BlenderSantaMonicaPier item={item} />}
    </SafeEnvAsset>
  );
}
