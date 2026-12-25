import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import {
  TIME_PRESETS,
  assetUrl,
  type CarId,
  type EnvManifestItem,
} from '../types/contracts';
import { useGameStore } from '../store/gameStore';
import { CARMEL, SANTA_MONICA, TOWN_BUILDINGS, type BuildingBox } from './worldMap';
import {
  EnvErrorBoundary,
  SafeEnvAsset,
  extractInstancedParts,
  useClonedEnvGLB,
} from './envLoader';
import { Suspense } from 'react';

const plateTexCache = new Map<string, THREE.CanvasTexture>();
function createPlateTex(plateText: string): THREE.CanvasTexture {
  const cached = plateTexCache.get(plateText);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f1f4f8';
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#253966';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 488, 232);
  ctx.fillStyle = '#c41624';
  ctx.font = 'italic bold 62px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('California', 256, 58);
  ctx.fillStyle = '#142d6e';
  ctx.font = '900 112px "Barlow Condensed", sans-serif';
  ctx.fillText(plateText.toUpperCase(), 256, 162);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  plateTexCache.set(plateText, t);
  return t;
}

function makeBuildingSignTex(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = 'rgba(255,255,255,0.48)';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = fg;
  ctx.font = '800 50px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function makeStuccoTex(baseHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4200; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(20,16,12,0.055)';
    ctx.fillRect(x, y, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  return t;
}

/**
 * Weathered slate-grey coastal town asphalt (#3e434c final brightness).
 * IMPORTANT: Always pair with material color="#ffffff" (never darken twice!).
 */
function makeTownAsphaltTex(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#434852';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 42000; i++) {
    const x = (i * 173 + (i % 19) * 29) % 1024;
    const y = (i * 317 + (i % 13) * 41) % 1024;
    const v = 54 + (i % 30);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 11})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Subtle oil & sun-bleached weathering blotches
  for (let i = 0; i < 36; i++) {
    const x = (i * 181 + 43) % 1024;
    const y = (i * 257 + 91) % 1024;
    const r = 48 + (i % 5) * 16;
    const g = ctx.createRadialGradient(x, y, 6, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(98, 102, 112, 0.09)' : 'rgba(34, 38, 46, 0.13)');
    g.addColorStop(1, 'rgba(67, 72, 82, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Subtle sealed tar cracks
  ctx.strokeStyle = 'rgba(24, 27, 33, 0.44)';
  ctx.lineWidth = 2;
  for (let k = 0; k < 8; k++) {
    let cx = ((k * 137 + 80) % 900) + 60;
    let cy = ((k * 241 + 40) % 900) + 60;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += ((k + s * 7) % 2 === 0 ? 1 : -1) * (14 + ((k * 11 + s * 17) % 24));
      cy += 18 + ((k * 5 + s * 13) % 26);
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(14, 14);
  t.anisotropy = maxAniso;
  return t;
}

/**
 * Warm textured coastal concrete sidewalk pavers (#b2a99c base, subtle expansion joint grid).
 * Zero glaring pure white!
 */
function makeCoastalConcreteTex(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#b2a99c';
  ctx.fillRect(0, 0, 1024, 1024);

  const tile = 256;
  for (let gx = 0; gx < 4; gx++) {
    for (let gy = 0; gy < 4; gy++) {
      const shift = ((gx * 7 + gy * 13) % 5) - 2;
      ctx.fillStyle = `rgb(${178 + shift * 3}, ${169 + shift * 2}, ${156 + shift * 2})`;
      ctx.fillRect(gx * tile, gy * tile, tile, tile);
    }
  }

  for (let i = 0; i < 32000; i++) {
    const x = (i * 197 + (i % 17) * 13) % 1024;
    const y = (i * 293 + (i % 23) * 11) % 1024;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,250,240,0.065)' : 'rgba(65,58,48,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle AO weathering along expansion joint seams
  for (let p = 0; p <= 1024; p += tile) {
    const gv = ctx.createLinearGradient(p - 12, 0, p + 12, 0);
    gv.addColorStop(0, 'rgba(72,65,55,0)');
    gv.addColorStop(0.5, 'rgba(72,65,55,0.20)');
    gv.addColorStop(1, 'rgba(72,65,55,0)');
    ctx.fillStyle = gv;
    ctx.fillRect(p - 12, 0, 24, 1024);

    const gh = ctx.createLinearGradient(0, p - 12, 0, p + 12);
    gh.addColorStop(0, 'rgba(72,65,55,0)');
    gh.addColorStop(0.5, 'rgba(72,65,55,0.20)');
    gh.addColorStop(1, 'rgba(72,65,55,0)');
    ctx.fillStyle = gh;
    ctx.fillRect(0, p - 12, 1024, 24);

    ctx.strokeStyle = 'rgba(102, 94, 82, 0.5)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(1024, p);
    ctx.stroke();
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(16, 48);
  t.anisotropy = maxAniso;
  return t;
}

function makeGasPriceBoardTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#182230';
  ctx.fillRect(0, 0, 256, 384);
  ctx.fillStyle = '#c41e2e';
  ctx.fillRect(0, 0, 256, 92);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 42px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('COASTAL', 128, 42);
  ctx.font = '700 26px "Inter", sans-serif';
  ctx.fillText('FUEL', 128, 76);

  const rows: [string, string, string][] = [
    ['REG 87', '$5.49', '#6ef094'],
    ['PLUS 89', '$5.79', '#ffd45e'],
    ['PREM 91', '$5.99', '#ff646e'],
  ];
  rows.forEach(([label, price, col], i) => {
    const y = 152 + i * 76;
    ctx.fillStyle = '#cfd6e0';
    ctx.font = '700 26px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, 24, y);
    ctx.fillStyle = col;
    ctx.font = '800 38px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(price, 232, y + 4);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// =========================================================================
// Instanced Blender Botanicals & Props (with clean procedural fallbacks)
// =========================================================================

function InstancedEnvBatch({
  item,
  transforms,
  castShadow = true,
  yOffset = -0.18,
}: {
  item: EnvManifestItem;
  transforms: { x: number; y: number; z: number; yaw: number; scale: number; leanX?: number; leanZ?: number }[];
  castShadow?: boolean;
  yOffset?: number;
}) {
  const { gltfScene, bounds } = useClonedEnvGLB(item.modelPath);
  const parts = useMemo(() => extractInstancedParts(gltfScene, castShadow), [gltfScene, castShadow]);
  const meshRefs = useRef<(THREE.InstancedMesh | null)[]>([]);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const minY = bounds.min.y;
    for (let p = 0; p < parts.length; p++) {
      const im = meshRefs.current[p];
      if (!im) continue;
      transforms.forEach((tr, i) => {
        // Preserve buried root bevels (minY < 0) so trunks sit solidly grounded with zero float
        dummy.position.set(tr.x, tr.y - Math.max(0, minY) * tr.scale + yOffset, tr.z);
        dummy.rotation.set(tr.leanX ?? 0, tr.yaw, tr.leanZ ?? 0);
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
    }
  }, [parts, transforms, bounds.min.y, yOffset]);

  if (transforms.length === 0) return null;
  return (
    <group>
      {parts.map((part, idx) => (
        <instancedMesh
          key={idx}
          ref={(el) => { meshRefs.current[idx] = el; }}
          args={[part.geometry, part.material, transforms.length]}
          castShadow={part.castShadow}
          receiveShadow
        />
      ))}
    </group>
  );
}

function ProceduralPalmFallback({
  transforms,
}: {
  transforms: { x: number; y: number; z: number; yaw: number; scale: number; leanZ?: number }[];
}) {
  return (
    <group>
      {transforms.map((t, idx) => (
        <group key={idx} position={[t.x, t.y - 0.12, t.z]} scale={t.scale} rotation={[0, t.yaw, t.leanZ ?? 0.05]}>
          <mesh position={[0, 4.6, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.17, 0.3, 9.2, 7]} />
            <meshStandardMaterial color="#6e5b49" roughness={0.94} />
          </mesh>
          <group position={[0, 9.2, 0]}>
            {Array.from({ length: 12 }, (_, i) => {
              const a = (i / 12) * Math.PI * 2;
              return (
                <group key={i} rotation={[0, a, 0]}>
                  <mesh position={[1.45, -0.15, 0]} rotation={[0, 0, -0.36]} castShadow>
                    <coneGeometry args={[0.38, 3.2, 4]} />
                    <meshStandardMaterial color={i % 2 === 0 ? '#3a5d2e' : '#4a6e37'} roughness={0.86} />
                  </mesh>
                </group>
              );
            })}
          </group>
        </group>
      ))}
    </group>
  );
}

function ProceduralCypressFallback({
  transforms,
}: {
  transforms: { x: number; y: number; z: number; yaw: number; scale: number }[];
}) {
  return (
    <group>
      {transforms.map((t, idx) => (
        <group key={idx} position={[t.x, t.y - 0.18, t.z]} scale={t.scale} rotation={[0, t.yaw, 0]}>
          <mesh position={[0, 2.4, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.24, 0.42, 4.8, 7]} />
            <meshStandardMaterial color="#594a3f" roughness={0.95} />
          </mesh>
          <mesh position={[0.2, 5.1, 0]} scale={[1.8, 0.68, 1.4]} castShadow>
            <icosahedronGeometry args={[1.85, 1]} />
            <meshStandardMaterial color="#2f4a32" roughness={0.92} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function ProceduralTrafficSignals({
  positions,
  isLit,
}: {
  positions: { x: number; y: number; z: number; yaw: number; green: boolean }[];
  isLit: boolean;
}) {
  return (
    <group>
      {positions.map((s, i) => (
        <group key={i} position={[s.x, s.y, s.z]} rotation={[0, s.yaw, 0]}>
          <mesh position={[0, 3.6, 0]} castShadow>
            <cylinderGeometry args={[0.14, 0.18, 7.2, 8]} />
            <meshStandardMaterial color="#2a313c" metalness={0.6} roughness={0.45} />
          </mesh>
          <mesh position={[3.8, 6.7, 0]}>
            <boxGeometry args={[7.6, 0.22, 0.22]} />
            <meshStandardMaterial color="#2a313c" metalness={0.6} roughness={0.45} />
          </mesh>
          <mesh position={[5.6, 6.3, 0]}>
            <boxGeometry args={[0.5, 1.35, 0.45]} />
            <meshStandardMaterial color="#181b20" roughness={0.6} />
          </mesh>
          <mesh position={[5.6, 6.0, 0.24]}>
            <sphereGeometry args={[0.16, 8, 8]} />
            <meshBasicMaterial color={s.green ? '#2ef28a' : '#ff3c46'} toneMapped={false} />
          </mesh>
          <mesh position={[0, 7.35, 0]}>
            <sphereGeometry args={[0.26, 8, 8]} />
            <meshStandardMaterial color="#fff0c9" emissive="#ffbd5c" emissiveIntensity={isLit ? 2.0 : 0.2} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

// =========================================================================
// Building Renderer (Blender GLB scaled cleanly without distortion + sign)
// =========================================================================

function BlenderBuildingInstance({
  item,
  b,
  isLit,
}: {
  item: EnvManifestItem;
  b: BuildingBox;
  isLit: boolean;
}) {
  const { clone, bounds, size } = useClonedEnvGLB(item.modelPath);
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const w = b.maxX - b.minX;
  const l = b.maxZ - b.minZ;
  const y = b.town === 'santa-monica' ? SANTA_MONICA.plateauY : CARMEL.plateauY;

  const signTex = useMemo(
    () => (b.signText ? makeBuildingSignTex(b.signText, b.awningColor, '#fff6e0') : null),
    [b.signText, b.awningColor]
  );

  // Place 1, 2, or 3 proportionally-scaled instances so doors/windows never distort
  const placements = useMemo(() => {
    const sx = Math.max(0.1, size.x);
    const sz = Math.max(0.1, size.z);
    let count = 1;
    if (!b.isGasStation) {
      if (b.town === 'carmel' && l > 90 && sz * 1.45 * 2.5 < l) count = 3;
      else if (l > w * 1.45 && sz * (w / sx) < l * 0.65) count = 2;
    }
    const slotLen = count === 1 ? l : l / count;
    const scaleFit = Math.min((w * 0.92) / sx, (slotLen * 0.92) / sz);
    const scale = THREE.MathUtils.clamp(scaleFit, 0.55, b.isGasStation ? 1.65 : 1.75);
    const minY = bounds.min.y;
    const midX = (bounds.min.x + bounds.max.x) * 0.5;
    const midZ = (bounds.min.z + bounds.max.z) * 0.5;

    const list =
      count === 3
        ? [-l * 0.33, 0, l * 0.33]
        : count === 2
          ? [-l * 0.245, l * 0.245]
          : [0];
    return list.map((dz, i) => {
      const inst = i === 0 ? clone : clone.clone(true);
      inst.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (/window|glass/i.test(m.name) && isLit) {
              m.emissive.set('#ffb860');
              m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.35);
            } else if (/stucco|wall|roof|wood|stone|brick/i.test(m.name)) {
              m.roughness = Math.max(m.roughness, 0.82);
              m.envMapIntensity = 0.28;
            }
          }
        });
      });
      return {
        inst,
        scale,
        pos: [-midX * scale, -minY * scale, dz - midZ * scale] as [number, number, number],
      };
    });
  }, [clone, bounds, size, w, l, b.isGasStation, isLit]);

  return (
    <group position={[cx, y, cz]}>
      {/* Warm textured apron pad under building footprint */}
      <mesh position={[0, -0.008, 0]} receiveShadow>
        <boxGeometry args={[w, 0.016, l]} />
        <meshStandardMaterial color={b.isGasStation ? '#7a7873' : '#aba193'} roughness={0.93} metalness={0.0} envMapIntensity={0.2} />
      </mesh>
      {placements.map((pl, idx) => (
        <primitive key={idx} object={pl.inst} position={pl.pos} scale={pl.scale} />
      ))}
      {signTex && !b.isGasStation && (
        <mesh position={[-w * 0.44, Math.min(b.height * 0.62, 5.8), 0]} rotation={[0, -Math.PI / 2, 0]}>
          <boxGeometry args={[Math.min(l * 0.42, 13.5), 2.3, 0.22]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
      )}
    </group>
  );
}

function ProceduralBuildingFallback({ b, isLit }: { b: BuildingBox; isLit: boolean }) {
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const w = b.maxX - b.minX;
  const l = b.maxZ - b.minZ;
  const y = b.town === 'santa-monica' ? SANTA_MONICA.plateauY : CARMEL.plateauY;

  const stuccoTex = useMemo(() => makeStuccoTex(b.color), [b.color]);
  const signTex = useMemo(
    () => (b.signText ? makeBuildingSignTex(b.signText, b.awningColor, '#fff6e0') : null),
    [b.signText, b.awningColor]
  );
  const priceTex = useMemo(() => (b.isGasStation ? makeGasPriceBoardTex() : null), [b.isGasStation]);

  if (b.isGasStation) {
    return (
      <group position={[cx, y, cz]}>
        <mesh position={[0, -0.005, 0]} receiveShadow>
          <boxGeometry args={[w, 0.02, l]} />
          <meshStandardMaterial color="#7d7c78" roughness={0.92} metalness={0.02} />
        </mesh>
        <mesh position={[w * 0.25, 2.8, 0]} castShadow receiveShadow>
          <boxGeometry args={[w * 0.42, 5.6, l * 0.72]} />
          <meshStandardMaterial map={stuccoTex} roughness={0.86} />
        </mesh>
        <mesh position={[-w * 0.16, 5.4, 0]} castShadow receiveShadow>
          <boxGeometry args={[w * 0.52, 0.95, l * 0.8]} />
          <meshStandardMaterial color="#eceef2" roughness={0.55} />
        </mesh>
        <mesh position={[-w * 0.16, 5.65, 0]}>
          <boxGeometry args={[w * 0.53, 0.34, l * 0.81]} />
          <meshStandardMaterial color="#c41e2e" emissive="#c41e2e" emissiveIntensity={isLit ? 0.55 : 0.06} />
        </mesh>
        {[-12, 0, 12].map((dz, i) => (
          <group key={i} position={[-w * 0.16, 0, dz]}>
            <mesh position={[0, 2.7, 0]} castShadow>
              <cylinderGeometry args={[0.22, 0.22, 5.4, 10]} />
              <meshStandardMaterial color="#e0e2e6" metalness={0.45} roughness={0.42} />
            </mesh>
            <mesh position={[-2.2, 1.15, 0]} castShadow>
              <boxGeometry args={[0.95, 1.8, 1.6]} />
              <meshStandardMaterial color="#c41e2e" roughness={0.45} />
            </mesh>
          </group>
        ))}
        {priceTex && (
          <group position={[-w * 0.44, 0, l * 0.42]}>
            <mesh position={[0, 4.2, 0]} castShadow>
              <boxGeometry args={[0.45, 8.4, 0.45]} />
              <meshStandardMaterial color="#2a313b" metalness={0.5} roughness={0.45} />
            </mesh>
            <mesh position={[0, 6.2, 0]} rotation={[0, -Math.PI / 2, 0]}>
              <boxGeometry args={[3.2, 4.8, 0.4]} />
              <meshBasicMaterial map={priceTex} />
            </mesh>
          </group>
        )}
      </group>
    );
  }

  const floors = Math.max(1, Math.round(b.height / 3.8));
  const winCols = Math.max(3, Math.floor(l / 9));

  return (
    <group position={[cx, y, cz]}>
      <mesh position={[0, b.height * 0.5, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, b.height, l]} />
        <meshStandardMaterial map={stuccoTex} roughness={0.88} metalness={0.02} />
      </mesh>
      <mesh position={[0, b.height + 0.38, 0]} castShadow>
        <boxGeometry args={[w + 0.5, 0.76, l + 0.5]} />
        <meshStandardMaterial color="#d2c7b8" roughness={0.84} />
      </mesh>
      {b.town === 'carmel' && (
        <mesh position={[0, b.height + 2.2, 0]} rotation={[0, 0, Math.PI / 4]} scale={[0.72, 0.72, 1]} castShadow>
          <boxGeometry args={[w * 0.96, w * 0.96, l * 0.98]} />
          <meshStandardMaterial color="#594235" roughness={0.9} />
        </mesh>
      )}
      <mesh position={[-w * 0.5 - 1.25, 3.65, 0]} rotation={[0, 0, 0.24]} castShadow>
        <boxGeometry args={[2.8, 0.16, l * 0.88]} />
        <meshStandardMaterial color={b.awningColor} roughness={0.86} />
      </mesh>
      {Array.from({ length: floors }, (_, fl) =>
        Array.from({ length: winCols }, (_, wc) => {
          const wz = -l * 0.4 + (wc / Math.max(1, winCols - 1)) * (l * 0.8);
          const wy = fl === 0 ? 1.85 : 3.9 + (fl - 1) * 3.6;
          const litWin = isLit && (fl + wc) % 3 !== 0;
          return (
            <group key={`w-${fl}-${wc}`}>
              <mesh position={[-w * 0.5 - 0.06, wy, wz]}>
                <boxGeometry args={[0.14, fl === 0 ? 2.5 : 1.7, 3.8]} />
                <meshPhysicalMaterial
                  color={litWin ? '#ffd998' : '#101c28'}
                  emissive={litWin ? '#ffb559' : '#000000'}
                  emissiveIntensity={litWin ? 0.65 : 0}
                  metalness={0.2}
                  roughness={0.14}
                  clearcoat={0.9}
                />
              </mesh>
            </group>
          );
        })
      )}
      {signTex && (
        <mesh position={[-w * 0.5 - 0.14, Math.min(b.height - 1.2, 5.2), 0]} rotation={[0, -Math.PI / 2, 0]}>
          <boxGeometry args={[Math.min(l * 0.65, 16), 2.8, 0.24]} />
          <meshBasicMaterial map={signTex} />
        </mesh>
      )}
    </group>
  );
}

// =========================================================================
// Parked Showcase Cars in Adjacent Parking Bays (facing +Z in Blender GLB!)
// =========================================================================

function ParkedShowcaseCarInner({
  modelPath,
  plate,
  paintHex,
  targetLength,
  position,
  yaw,
}: {
  modelPath: string;
  plate: string;
  paintHex: string;
  targetLength: number;
  position: [number, number, number];
  yaw: number;
}) {
  const { scene } = useGLTF(assetUrl(modelPath));

  const { wrap, minZ, maxZ } = useMemo(() => {
    const clone = scene.clone(true);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const w = new THREE.Group();
    if (sz.x > sz.z) clone.rotation.y = Math.PI / 2;
    w.add(clone);
    w.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(w);
    const s2 = new THREE.Vector3();
    b2.getSize(s2);
    const sc = targetLength / Math.max(0.01, s2.z);
    w.scale.setScalar(sc);
    w.updateMatrixWorld(true);
    const b3 = new THREE.Box3().setFromObject(w);
    const c3 = new THREE.Vector3();
    b3.getCenter(c3);
    w.position.set(-c3.x, -b3.min.y, -c3.z);

    clone.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const next = mats.map((m) => {
        const mn = `${m?.name || ''} ${obj.name}`.toLowerCase();
        if (/mat_body_paint|carpaint|body_paint|paint/i.test(m?.name || '')) {
          return new THREE.MeshPhysicalMaterial({
            color: paintHex,
            metalness: 0.45,
            roughness: 0.16,
            clearcoat: 1.0,
            clearcoatRoughness: 0.05,
            envMapIntensity: 1.35,
          });
        }
        if (/mat_glass_dark|glass|window/i.test(mn)) {
          return new THREE.MeshPhysicalMaterial({
            color: '#080e16',
            metalness: 0.15,
            roughness: 0.05,
            clearcoat: 1.0,
            transparent: true,
            opacity: 0.88,
            depthWrite: true,
          });
        }
        if (/mat_tire_rubber|tire|tyre|gum|rubber/i.test(mn)) {
          return new THREE.MeshStandardMaterial({ color: '#14161a', roughness: 0.93, metalness: 0 });
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? next : next[0];
    });

    return { wrap: w, minZ: -targetLength * 0.5, maxZ: targetLength * 0.5 };
  }, [scene, paintHex, targetLength]);

  const plateTex = useMemo(() => createPlateTex(plate), [plate]);

  // Polished Blender cars export nose +Z, so rotate inner group Math.PI to face runtime -Z forward!
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <group rotation={[0, Math.PI, 0]}>
        <primitive object={wrap} />
      </group>
      <mesh position={[0, 0.44, minZ + 0.02]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[0.31, 0.155]} />
        <meshStandardMaterial map={plateTex} roughness={0.45} metalness={0.2} />
      </mesh>
      <mesh position={[0, 0.48, maxZ - 0.02]}>
        <planeGeometry args={[0.31, 0.155]} />
        <meshStandardMaterial map={plateTex} roughness={0.45} metalness={0.2} />
      </mesh>
    </group>
  );
}

function ParkedCar({
  carId,
  position,
  yaw,
  paintHex,
}: {
  carId: CarId;
  position: [number, number, number];
  yaw: number;
  paintHex: string;
}) {
  const carsManifest = useGameStore((s) => s.carsManifest);
  const item = useMemo(() => carsManifest.find((c) => c.id === carId), [carsManifest, carId]);
  if (!item || !item.blenderPolished) return null;
  return (
    <EnvErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <ParkedShowcaseCarInner
          modelPath={item.modelPath}
          plate={item.plate}
          paintHex={paintHex}
          targetLength={Math.max(3.8, item.bounds.size[2])}
          position={position}
          yaw={yaw}
        />
      </Suspense>
    </EnvErrorBoundary>
  );
}

// =========================================================================
// Main CoastalTowns Export (Flush y = 18.00 Surfaces + Sightline Clear!)
// =========================================================================

export function CoastalTowns() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const isLit = timeOfDay !== 'noon';
  const { gl } = useThree();
  const maxAniso = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  const townAsphaltTex = useMemo(() => makeTownAsphaltTex(maxAniso), [maxAniso]);
  const concreteTex = useMemo(() => makeCoastalConcreteTex(maxAniso), [maxAniso]);

  // Palms placed strictly CLEAR of Spawn Plaza camera sightline [54, 18, -214] -> Pier [-148, z=-260]!
  const smPalms = useMemo(() => {
    const arr: { x: number; y: number; z: number; yaw: number; scale: number; leanZ: number }[] = [];
    for (let z = -310; z >= -920; z -= 44) {
      arr.push({ x: 31, y: SANTA_MONICA.plateauY, z, yaw: (Math.abs(z) * 0.7) % 6.28, scale: 1.0 + ((Math.abs(z) * 7) % 5) * 0.09, leanZ: -0.06 });
      arr.push({ x: 60, y: SANTA_MONICA.plateauY, z: z - 18, yaw: (Math.abs(z) * 0.3) % 6.28, scale: 0.96 + ((Math.abs(z) * 3) % 5) * 0.08, leanZ: 0.05 });
    }
    // Frame east/south edges of the parking plaza without ever blocking the western Pier view!
    arr.push({ x: 96, y: SANTA_MONICA.plateauY, z: -244, yaw: 1.2, scale: 1.15, leanZ: 0.06 });
    arr.push({ x: 96, y: SANTA_MONICA.plateauY, z: -190, yaw: 2.5, scale: 1.12, leanZ: 0.05 });
    arr.push({ x: 62, y: SANTA_MONICA.plateauY, z: -176, yaw: 4.1, scale: 1.08, leanZ: -0.04 });
    return arr;
  }, []);

  const carmelCypress = useMemo(() => {
    const arr: { x: number; y: number; z: number; yaw: number; scale: number }[] = [];
    for (let z = -8880; z >= -9520; z -= 54) {
      arr.push({ x: 39, y: CARMEL.plateauY, z, yaw: (Math.abs(z) * 0.7) % 6.28, scale: 1.05 + ((Math.abs(z) * 5) % 4) * 0.14 });
      arr.push({ x: 103, y: CARMEL.plateauY, z: z - 24, yaw: (Math.abs(z) * 0.3) % 6.28, scale: 1.0 + ((Math.abs(z) * 3) % 5) * 0.12 });
    }
    return arr;
  }, []);

  const trafficSignalPositions = useMemo(
    () =>
      [-290, -420, -580, -740].map((sz, i) => ({
        x: 54.5, // East sidewalk: traffic_signal.glb mast-arm extends West (-X) 7.8m over Ocean Ave (x=46)
        y: SANTA_MONICA.plateauY,
        z: sz - 9.5,
        yaw: 0,
        green: i % 2 === 0,
      })),
    []
  );

  const parkingLampPositions = useMemo(
    () => [
      { x: 90, y: SANTA_MONICA.plateauY, z: -228, yaw: Math.PI, scale: 1 },
      { x: 90, y: SANTA_MONICA.plateauY, z: -202, yaw: Math.PI, scale: 1 },
      { x: 62, y: SANTA_MONICA.plateauY, z: -189, yaw: Math.PI * 0.5, scale: 1 },
      { x: 74, y: SANTA_MONICA.plateauY, z: -242, yaw: -Math.PI * 0.5, scale: 1 },
    ],
    []
  );

  // Aspect-correct weathered slate asphalt textures (rich dark #323740 slate matching PCH)
  const { matNS, matEW, matPlaza } = useMemo(() => {
    const mk = (rx: number, ry: number) => {
      const t = townAsphaltTex.clone();
      t.needsUpdate = true;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = maxAniso;
      return new THREE.MeshStandardMaterial({
        map: t,
        color: '#b8bec8', // soft slate calibration against canvas #434852 -> ~#343942 final
        roughness: timeOfDay === 'neon' ? 0.62 : 0.9,
        metalness: timeOfDay === 'neon' ? 0.06 : 0.02,
        envMapIntensity: timeOfDay === 'neon' ? 0.52 : 0.22,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
    };
    return {
      matNS: mk(1, 36),
      matEW: mk(12, 1),
      matPlaza: mk(3, 3),
    };
  }, [townAsphaltTex, maxAniso, timeOfDay]);

  const concreteMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: concreteTex,
        color: '#e8e2d9', // warm textured coastal concrete, zero glare
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.16,
      }),
    [concreteTex]
  );

  return (
    <group name="coastal-towns">
      {/* ==================== SANTA MONICA PLATEAU & STREET GRID ==================== */}
      <group position={[0, SANTA_MONICA.plateauY, 0]}>
        {/* Textured warm coastal concrete base (TOP strictly at y = 17.920 -> 8cm below asphalt! Zero z-fighting!) */}
        <mesh position={[124, -0.4, -560]} material={concreteMat} receiveShadow>
          <boxGeometry args={[224, 0.7, 830]} />
        </mesh>

        {/* Cross-town East-West Asphalt Streets (TOP = 17.992m, 7.2cm above concrete!) */}
        {SANTA_MONICA.streetsZ.map((sz, i) => (
          <group key={`sm-st-${i}`} position={[114, -0.088, sz]}>
            <mesh material={matEW} receiveShadow>
              <boxGeometry args={[204, 0.16, 16]} />
            </mesh>
            {/* Flush yellow centerline decal at y = 18.014 */}
            <mesh position={[0, 0.102, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[196, 0.3]} />
              <meshStandardMaterial color="#dfa628" roughness={0.85} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
            {/* Crosswalk zebra bars at Ocean Ave intersection */}
            {[-4, -2, 0, 2, 4].map((dz, k) => (
              <mesh key={`zw-${k}`} position={[-80, 0.103, dz * 1.4]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[3.4, 0.72]} />
                <meshStandardMaterial color="#dfe2e4" roughness={0.86} polygonOffset polygonOffsetFactor={-5} polygonOffsetUnits={-5} />
              </mesh>
            ))}
          </group>
        ))}

        {/* North-South Town Avenues (TOP strictly at y = 18.000m!) */}
        {SANTA_MONICA.avenuesX.map((ax, i) => (
          <group key={`sm-av-${i}`} position={[ax, -0.08, -555]}>
            <mesh material={matNS} receiveShadow>
              <boxGeometry args={[16, 0.16, 800]} />
            </mesh>
            {/* Double yellow centerline at y = 18.014 */}
            <mesh position={[-0.22, 0.094, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.18, 790]} />
              <meshStandardMaterial color="#dfa628" roughness={0.85} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
            <mesh position={[0.22, 0.094, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.18, 790]} />
              <meshStandardMaterial color="#dfa628" roughness={0.85} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
          </group>
        ))}

        {/* SANTA MONICA OCEANFRONT PARKING PLAZA — TOP STRICTLY AT y = 18.000m (ZERO TIRE SINK!) */}
        <group position={[SANTA_MONICA.plaza.centerX, 0, SANTA_MONICA.plaza.centerZ]}>
          <mesh position={[0, -0.1, 0]} material={matPlaza} receiveShadow>
            <boxGeometry args={[SANTA_MONICA.plaza.widthX, 0.2, SANTA_MONICA.plaza.lengthZ]} />
          </mesh>
          {/* Painted white parking bay lines strictly at y = 18.014 */}
          {[-20, -14, -8, -2, 4, 10, 16, 22].map((dz, i) => (
            <mesh key={`bay-${i}`} position={[-12, 0.014, dz]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[7.2, 0.16]} />
              <meshStandardMaterial color="#dfe3e8" roughness={0.86} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
          ))}
          {[-20, -14, -8, -2, 4, 10, 16, 22].map((dz, i) => (
            <mesh key={`bay2-${i}`} position={[10, 0.014, dz]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[7.2, 0.16]} />
              <meshStandardMaterial color="#dfe3e8" roughness={0.86} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
          ))}
          {/* Concrete wheel stops ONLY inside adjacent bays (east column, clear of hero car!) */}
          {[-17, -11, 13, 19].map((dz, i) => (
            <mesh key={`stop-${i}`} position={[12.8, 0.07, dz]}>
              <boxGeometry args={[0.24, 0.14, 2.2]} />
              <meshStandardMaterial color="#c4bdb0" roughness={0.91} />
            </mesh>
          ))}
          {/* Subtle sidewalk curb-base AO shading strip for GTA 6 grounded contact feel */}
          <mesh position={[SANTA_MONICA.plaza.widthX * 0.5 - 1.1, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.6, SANTA_MONICA.plaza.lengthZ]} />
            <meshBasicMaterial color="#181512" transparent opacity={0.28} depthWrite={false} polygonOffset polygonOffsetFactor={-3} />
          </mesh>
          <mesh position={[0, 0.012, -SANTA_MONICA.plaza.lengthZ * 0.5 + 0.9]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[SANTA_MONICA.plaza.widthX, 1.8]} />
            <meshBasicMaterial color="#181512" transparent opacity={0.18} depthWrite={false} polygonOffset polygonOffsetFactor={-3} />
          </mesh>
          {/* Low textured coastal curb wall along East edge */}
          <mesh position={[SANTA_MONICA.plaza.widthX * 0.5 - 0.3, 0.32, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.6, 0.64, SANTA_MONICA.plaza.lengthZ]} />
            <meshStandardMaterial color="#c8c0b3" roughness={0.9} />
          </mesh>
        </group>

        {/* Parking Pergola & Lamps (Blender GLB when available) */}
        <SafeEnvAsset id="parking_canopy_lamp" fallback={null}>
          {(item) => <InstancedEnvBatch item={item} transforms={parkingLampPositions} yOffset={-0.07} />}
        </SafeEnvAsset>

        {/* Traffic signal masts along Ocean Ave */}
        <SafeEnvAsset
          id="traffic_signal"
          fallback={<ProceduralTrafficSignals positions={trafficSignalPositions.map((p) => ({ ...p, y: 0 }))} isLit={isLit} />}
        >
          {(item) => (
            <InstancedEnvBatch
              item={item}
              transforms={trafficSignalPositions.map((p) => ({ x: p.x, y: 0, z: p.z, yaw: p.yaw, scale: 1 }))}
              yOffset={-0.08}
            />
          )}
        </SafeEnvAsset>
      </group>

      {/* ==================== CARMEL-BY-THE-SEA VILLAGE (TOP FLUSH AT y = 18.00) ==================== */}
      <group position={[0, CARMEL.plateauY, 0]}>
        {/* Concrete sidewalk base TOP strictly at y = 17.950 (5cm below asphalt!) */}
        <mesh position={[96, -0.4, -9200]} material={concreteMat} receiveShadow>
          <boxGeometry args={[210, 0.7, 810]} />
        </mesh>
        {CARMEL.streetsZ.map((sz, i) => (
          <group key={`cm-st-${i}`} position={[86, -0.088, sz]}>
            <mesh material={matEW} receiveShadow>
              <boxGeometry args={[196, 0.16, 13.5]} />
            </mesh>
            <mesh position={[0, 0.102, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[188, 0.26]} />
              <meshStandardMaterial color="#dfa628" roughness={0.86} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
            {[-3, -1, 1, 3].map((dz, k) => (
              <mesh key={`czw-${k}`} position={[-68, 0.103, dz * 1.4]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[3.0, 0.65]} />
                <meshStandardMaterial color="#dfe2e4" roughness={0.86} polygonOffset polygonOffsetFactor={-5} polygonOffsetUnits={-5} />
              </mesh>
            ))}
          </group>
        ))}
        {CARMEL.avenuesX.map((ax, i) => (
          <group key={`cm-av-${i}`} position={[ax, -0.08, -9200]}>
            <mesh material={matNS} receiveShadow>
              <boxGeometry args={[13.5, 0.16, 760]} />
            </mesh>
            <mesh position={[0, 0.094, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.24, 750]} />
              <meshStandardMaterial color="#dfa628" roughness={0.86} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
            </mesh>
          </group>
        ))}
        <mesh position={[CARMEL.plaza.centerX, -0.1, CARMEL.plaza.centerZ]} material={matPlaza} receiveShadow>
          <boxGeometry args={[CARMEL.plaza.widthX, 0.2, CARMEL.plaza.lengthZ]} />
        </mesh>
      </group>

      {/* ==================== ALL TOWN BUILDINGS (SANTA MONICA + CARMEL) ==================== */}
      {TOWN_BUILDINGS.map((b) => (
        <SafeEnvAsset key={b.id} id={b.modelId} fallback={<ProceduralBuildingFallback b={b} isLit={isLit} />}>
          {(item) => <BlenderBuildingInstance item={item} b={b} isLit={isLit} />}
        </SafeEnvAsset>
      ))}

      {/* ==================== PARKED SHOWCASE CARS IN ADJACENT BAYS (FLUSH AT y = 18.00) ==================== */}
      <ParkedCar carId="porsche_930_turbo" position={[65, SANTA_MONICA.plateauY, -200]} yaw={Math.PI * 0.5} paintHex="#d0d8e4" />
      <ParkedCar carId="lamborghini_urus" position={[65, SANTA_MONICA.plateauY, -230]} yaw={Math.PI * 0.5} paintHex="#e85814" />
      <ParkedCar carId="datsun_240z" position={[79, SANTA_MONICA.plateauY, -201]} yaw={Math.PI * 0.5} paintHex="#125ec4" />

      {/* ==================== CALIFORNIA FAN PALMS & MONTEREY CYPRESS ==================== */}
      <SafeEnvAsset id="palm_california_fan" fallback={<ProceduralPalmFallback transforms={smPalms} />}>
        {(item) => <InstancedEnvBatch item={item} transforms={smPalms} yOffset={-0.18} />}
      </SafeEnvAsset>
      <SafeEnvAsset id="cypress_monterey" fallback={<ProceduralCypressFallback transforms={carmelCypress} />}>
        {(item) => <InstancedEnvBatch item={item} transforms={carmelCypress} yOffset={-0.25} />}
      </SafeEnvAsset>

      {/* Warm dusk streetlamp light pools (capped at 2 to keep PBR fragment shaders lean) */}
      {isLit && (
        <>
          <pointLight
            position={[56, SANTA_MONICA.plateauY + 9, -214]}
            color={preset.neonStrength > 0.3 ? '#ff55b8' : '#ffb86e'}
            intensity={preset.neonStrength > 0.3 ? 34 : 24}
            distance={72}
            decay={1.35}
          />
          <pointLight
            position={[54, SANTA_MONICA.plateauY + 8.5, -365]}
            color={preset.neonStrength > 0.3 ? '#2de2e6' : '#ffba70'}
            intensity={preset.neonStrength > 0.3 ? 30 : 18}
            distance={64}
            decay={1.45}
          />
        </>
      )}
    </group>
  );
}
