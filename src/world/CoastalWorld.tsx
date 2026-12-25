import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import { TIME_PRESETS, assetUrl, type EnvManifestItem } from '../types/contracts';
import { sim, useGameStore } from '../store/gameStore';
import {
  BRIDGE_SPAN,
  GUARDRAIL_OFFSET,
  ROAD_HALF_WIDTH,
  SANTA_MONICA,
  TRACK_MAX_S,
  TRACK_MIN_S,
  TUNNEL_SPAN,
  sampleTrack,
  terrainHeightAt,
} from './worldMap';
import {
  EnvErrorBoundary,
  SafeEnvAsset,
  extractInstancedParts,
  useClonedEnvGLB,
} from './envLoader';
import { Suspense } from 'react';

function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// 2048x2048 AAA wide 6-lane PCH asphalt diffuse + matte roughness maps (Botts' dots, sealed cracks, zero plastic glare!)
function buildPCHTextures(
  asphaltDiff: THREE.Texture,
  asphaltRough: THREE.Texture,
  asphaltNor: THREE.Texture,
  maxAniso: number
) {
  const w = 2048;
  const h = 2048;

  const dCanvas = document.createElement('canvas');
  dCanvas.width = w;
  dCanvas.height = h;
  const dCtx = dCanvas.getContext('2d')!;
  // Rich weathered California slate grey base (matches town asphalt seamlessly)
  dCtx.fillStyle = '#3b4049';
  dCtx.fillRect(0, 0, w, h);
  if (asphaltDiff.image) {
    dCtx.globalAlpha = 0.72;
    dCtx.drawImage(asphaltDiff.image as CanvasImageSource, 0, 0, w, h);
    dCtx.globalAlpha = 1.0;
  }

  // Slight evening cooling glaze without crushing shadows pitch-black
  dCtx.fillStyle = 'rgba(26, 30, 38, 0.24)';
  dCtx.fillRect(0, 0, w, h);

  // Crisp fine aggregate mineral grain speckle (micro-detail visible close-up behind car)
  for (let i = 0; i < 65000; i++) {
    const gx = (i * 197 + (i % 29) * 31) % w;
    const gy = (i * 353 + (i % 17) * 47) % h;
    const bright = (i & 3) === 0;
    dCtx.fillStyle = bright ? 'rgba(182, 188, 198, 0.085)' : 'rgba(16, 18, 22, 0.11)';
    dCtx.fillRect(gx, gy, (i & 1) ? 2 : 1, (i & 1) ? 2 : 1);
  }

  // Tire-wear tracks across all 6 lanes: d = -10.5,-6.5,-2.5,2.5,6.5,10.5 -> u = 0.5 + d/28
  const laneUs = [0.125, 0.268, 0.411, 0.589, 0.732, 0.875];
  for (const lu of laneUs) {
    for (const off of [-0.025, 0.025]) {
      const g = dCtx.createLinearGradient((lu + off - 0.02) * w, 0, (lu + off + 0.02) * w, 0);
      g.addColorStop(0, 'rgba(12,14,18,0)');
      g.addColorStop(0.5, 'rgba(12,14,18,0.28)');
      g.addColorStop(1, 'rgba(12,14,18,0)');
      dCtx.fillStyle = g;
      dCtx.fillRect((lu + off - 0.02) * w, 0, 0.04 * w, h);
    }
  }

  // Subtle organic sealed tar cracks (authentic sun-baked California Highway 1!)
  dCtx.strokeStyle = 'rgba(20, 22, 26, 0.58)';
  dCtx.lineCap = 'round';
  for (let c = 0; c < 14; c++) {
    let cx = (0.09 + seededRand(c * 13.7 + 1) * 0.82) * w;
    let cy = seededRand(c * 7.3 + 5) * h;
    dCtx.lineWidth = 2.2 + (c % 3) * 0.9;
    dCtx.beginPath();
    dCtx.moveTo(cx, cy);
    for (let seg = 0; seg < 10; seg++) {
      cx += (seededRand(c * 31 + seg * 5.1) - 0.5) * 44;
      cy += 18 + seededRand(c * 17 + seg * 9.3) * 34;
      dCtx.lineTo(cx, cy);
    }
    dCtx.stroke();
  }

  // Subtle coastal sand/dust drift on outer shoulders
  const lg = dCtx.createLinearGradient(0, 0, w * 0.052, 0);
  lg.addColorStop(0, 'rgba(148, 128, 102, 0.68)');
  lg.addColorStop(0.55, 'rgba(136, 118, 96, 0.28)');
  lg.addColorStop(1, 'rgba(136, 118, 96, 0)');
  dCtx.fillStyle = lg;
  dCtx.fillRect(0, 0, w * 0.052, h);

  const rg = dCtx.createLinearGradient(w * 0.948, 0, w, 0);
  rg.addColorStop(0, 'rgba(136, 118, 96, 0)');
  rg.addColorStop(0.45, 'rgba(136, 118, 96, 0.28)');
  rg.addColorStop(1, 'rgba(148, 128, 102, 0.68)');
  dCtx.fillStyle = rg;
  dCtx.fillRect(w * 0.948, 0, w * 0.052, h);

  // Double-double yellow painted median lines
  dCtx.fillStyle = '#dba62a';
  dCtx.fillRect(w * 0.483, 0, w * 0.007, h);
  dCtx.fillRect(w * 0.493, 0, w * 0.006, h);
  dCtx.fillRect(w * 0.501, 0, w * 0.006, h);
  dCtx.fillRect(w * 0.510, 0, w * 0.007, h);

  // Crisp white shoulder fog lines
  dCtx.fillStyle = 'rgba(234, 238, 242, 0.90)';
  dCtx.fillRect(w * 0.046, 0, w * 0.009, h);
  dCtx.fillRect(w * 0.945, 0, w * 0.009, h);

  // 4 dashed white lane dividers separating all 6 lanes
  const divUs = [0.196, 0.339, 0.661, 0.804];
  dCtx.fillStyle = 'rgba(236, 240, 246, 0.88)';
  for (let y = 0; y < h; y += 512) {
    for (const du of divUs) {
      dCtx.fillRect(w * du - w * 0.004, y + 48, w * 0.008, 216);
    }
  }

  // Authentic California Botts' dots raised ceramic lane reflectors (glint in roughness map!)
  for (let y = 0; y < h; y += 128) {
    for (const du of divUs) {
      dCtx.fillStyle = '#f2f5fa';
      dCtx.beginPath();
      dCtx.arc(w * du, y + 16, 4.5, 0, Math.PI * 2);
      dCtx.fill();
    }
    if (y % 256 === 0) {
      dCtx.fillStyle = '#ffd24a';
      dCtx.beginPath();
      dCtx.arc(w * 0.5, y + 24, 5.2, 0, Math.PI * 2);
      dCtx.fill();
    }
  }

  // MATTE roughness canvas (~0.85–0.92 base, ~0.74 subtle tire wear, low roughness on Botts' dots & tar seals!)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#e0e0e0';
  rCtx.fillRect(0, 0, w, h);
  if (asphaltRough.image) {
    rCtx.globalAlpha = 0.28;
    rCtx.drawImage(asphaltRough.image as CanvasImageSource, 0, 0, w, h);
    rCtx.globalAlpha = 1.0;
  }
  for (const lu of laneUs) {
    for (const off of [-0.025, 0.025]) {
      const g = rCtx.createLinearGradient((lu + off - 0.024) * w, 0, (lu + off + 0.024) * w, 0);
      g.addColorStop(0, 'rgba(155,155,155,0)');
      g.addColorStop(0.5, 'rgba(155,155,155,0.48)');
      g.addColorStop(1, 'rgba(155,155,155,0)');
      rCtx.fillStyle = g;
      rCtx.fillRect((lu + off - 0.024) * w, 0, 0.048 * w, h);
    }
  }
  // Slightly glossier sealed tar cracks & Botts' dot reflectors
  rCtx.fillStyle = '#4a4a4a';
  for (let y = 0; y < h; y += 128) {
    for (const du of divUs) {
      rCtx.beginPath();
      rCtx.arc(w * du, y + 16, 5.5, 0, Math.PI * 2);
      rCtx.fill();
    }
    if (y % 256 === 0) {
      rCtx.beginPath();
      rCtx.arc(w * 0.5, y + 24, 6.0, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  const diffTex = new THREE.CanvasTexture(dCanvas);
  diffTex.colorSpace = THREE.SRGBColorSpace;
  diffTex.wrapS = THREE.ClampToEdgeWrapping;
  diffTex.wrapT = THREE.RepeatWrapping;
  diffTex.anisotropy = maxAniso;

  const roughTex = new THREE.CanvasTexture(rCanvas);
  roughTex.wrapS = THREE.ClampToEdgeWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.anisotropy = maxAniso;

  const norTex = asphaltNor.clone();
  norTex.needsUpdate = true;
  norTex.wrapS = THREE.RepeatWrapping;
  norTex.wrapT = THREE.RepeatWrapping;
  norTex.repeat.set(3, 1);
  norTex.anisotropy = maxAniso;

  return { diffTex, roughTex, norTex };
}

// Caltrans Miner's Spade "CALIFORNIA 1" Highway Route Shield
function makeCA1ShieldTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  ctx.beginPath();
  ctx.moveTo(128, 12);
  ctx.quadraticCurveTo(222, 42, 232, 134);
  ctx.quadraticCurveTo(212, 214, 128, 244);
  ctx.quadraticCurveTo(44, 214, 24, 134);
  ctx.quadraticCurveTo(34, 42, 128, 12);
  ctx.closePath();
  ctx.fillStyle = '#0e6a40';
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#f2f4f2';
  ctx.stroke();

  ctx.fillStyle = '#f5f7f5';
  ctx.textAlign = 'center';
  ctx.font = '800 32px "Barlow Condensed", sans-serif';
  ctx.fillText('CALIFORNIA', 128, 86);
  ctx.font = '900 116px "Barlow Condensed", sans-serif';
  ctx.fillText('1', 128, 178);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Overhead Green Caltrans Freeway Gantry Sign Panel
function makeGantryTexture(line1: string, line2: string, exitTag?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b5d3b';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#eef4ee';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 1004, 236);

  if (exitTag) {
    ctx.fillStyle = '#f2c12e';
    ctx.fillRect(740, 10, 274, 62);
    ctx.fillStyle = '#111418';
    ctx.font = '900 34px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(exitTag, 877, 52);
  }

  ctx.fillStyle = '#eef4ee';
  ctx.fillRect(36, 46, 86, 98);
  ctx.fillStyle = '#0b5d3b';
  ctx.font = '800 20px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CA', 79, 72);
  ctx.font = '900 62px "Barlow Condensed", sans-serif';
  ctx.fillText('1', 79, 128);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 68px "Barlow Condensed", sans-serif';
  ctx.fillText(line1, 152, 108);
  ctx.fillStyle = '#d4e9dc';
  ctx.font = '700 44px "Barlow Condensed", sans-serif';
  ctx.fillText(line2, 152, 184);

  ctx.fillStyle = '#ffffff';
  for (const ax of [460, 740]) {
    ctx.beginPath();
    ctx.moveTo(ax, 236);
    ctx.lineTo(ax - 18, 206);
    ctx.lineTo(ax + 18, 206);
    ctx.closePath();
    ctx.fill();
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function makeYellowCurveSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#e8b322';
  ctx.fillRect(-84, -84, 168, 168);
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#181a1f';
  ctx.strokeRect(-76, -76, 152, 152);
  ctx.restore();
  ctx.strokeStyle = '#14161a';
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(106, 182);
  ctx.quadraticCurveTo(106, 104, 158, 92);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(138, 72);
  ctx.lineTo(172, 92);
  ctx.lineTo(144, 118);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createPerturbedGeo(radius: number, detail: number, amp: number, flattenY = 1.0, seed = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      Math.sin(x * 2.7 + seed) * Math.cos(z * 2.9 - seed * 0.7) * 0.55 +
      Math.sin(y * 4.1 + x * 1.9 + seed * 1.3) * 0.3 +
      Math.cos(z * 5.3 - y * 2.2) * 0.15;
    const sc = 1 + n * amp;
    pos.setXYZ(i, x * sc, y * sc * flattenY * (y < -0.2 * radius ? 0.7 : 1.0), z * sc);
  }
  geo.computeVertexNormals();
  return geo;
}

// =========================================================================
// Bixby Creek Bridge (Blender GLB + Procedural Fallback)
// =========================================================================

function BlenderBixbyBridge({ item }: { item: EnvManifestItem }) {
  const { clone } = useClonedEnvGLB(item.modelPath);
  const midS = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;
  const sp = useMemo(() => sampleTrack(midS), [midS]);

  useMemo(() => {
    clone.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.color.set('#9b948a');
            m.roughness = 0.9;
            m.metalness = 0.02;
            m.envMapIntensity = 0.42;
          }
        });
      }
    });
  }, [clone]);

  // env-manifest.json: exact 1:1 world scale (Z in [-200.43..200.43], carriageway X in [-14..14],
  // structural deck slab top Y=-0.06 flush under PCH Y=+0.01, arch footings down to Y=-44.0).
  return (
    <group name="bixby-creek-bridge">
      <primitive object={clone} position={[sp.point.x, sp.point.y, sp.point.z]} rotation={[0, 0, 0]} scale={[1, 1, 1]} />
    </group>
  );
}

function ProceduralBixbyBridge({ neonStrength }: { neonStrength: number }) {
  const { archGeo, pillars, parapets, deckUnderGeo } = useMemo(() => {
    const startS = BRIDGE_SPAN.start;
    const endS = BRIDGE_SPAN.end;
    const span = endS - startS;
    const archSteps = 36;
    const ribPtsL: THREE.Vector3[] = [];
    const ribPtsR: THREE.Vector3[] = [];
    const pillarList: { pos: [number, number, number]; h: number; quat: THREE.Quaternion }[] = [];
    const parapetList: { pos: [number, number, number]; len: number; quat: THREE.Quaternion }[] = [];

    for (let i = 0; i <= archSteps; i++) {
      const frac = i / archSteps;
      const s = startS + frac * span;
      const sp = sampleTrack(s);
      const u = (frac - 0.5) * 2;
      const archY = 2.0 + (1 - u * u) * (sp.point.y - 6.0);
      const offW = ROAD_HALF_WIDTH - 2.6;
      ribPtsL.push(new THREE.Vector3(sp.point.x + sp.right.x * -offW, archY, sp.point.z + sp.right.z * -offW));
      ribPtsR.push(new THREE.Vector3(sp.point.x + sp.right.x * offW, archY, sp.point.z + sp.right.z * offW));

      if (i % 3 === 0 && i > 0 && i < archSteps) {
        const h = Math.max(1.5, sp.point.y - archY);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
        for (const side of [-1, 1]) {
          pillarList.push({
            pos: [sp.point.x + sp.right.x * side * offW, archY + h * 0.5, sp.point.z + sp.right.z * side * offW],
            h,
            quat: q,
          });
        }
      }
    }

    for (let s = startS; s < endS; s += 16) {
      const sp = sampleTrack(s + 8);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      for (const side of [-1, 1]) {
        parapetList.push({
          pos: [
            sp.point.x + sp.right.x * side * (ROAD_HALF_WIDTH + 0.5),
            sp.point.y + 0.72,
            sp.point.z + sp.right.z * side * (ROAD_HALF_WIDTH + 0.5),
          ],
          len: 16.4,
          quat: q,
        });
      }
    }

    const sA = sampleTrack(startS);
    const sB = sampleTrack(endS);
    const qA = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sA.tangent.clone().setY(0).normalize());
    const qB = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sB.tangent.clone().setY(0).normalize());

    const deckPos: number[] = [];
    const deckIdx: number[] = [];
    let dStep = 0;
    for (let s = startS; s <= endS; s += 10) {
      const sp = sampleTrack(s);
      const pL = sp.point.clone().addScaledVector(sp.right, -(ROAD_HALF_WIDTH + 1.2)).add(new THREE.Vector3(0, -1.2, 0));
      const pR = sp.point.clone().addScaledVector(sp.right, ROAD_HALF_WIDTH + 1.2).add(new THREE.Vector3(0, -1.2, 0));
      deckPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
      if (dStep > 0) {
        const b = (dStep - 1) * 2;
        deckIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
      dStep++;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();

    return {
      archGeo: [
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPtsL), 36, 1.85, 8, false),
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPtsR), 36, 1.85, 8, false),
      ],
      pillars: [
        ...pillarList,
        { pos: [sA.point.x + sA.right.x * -15.2, sA.point.y * 0.55, sA.point.z + sA.right.z * -15.2] as [number, number, number], h: sA.point.y * 1.15 + 14, quat: qA },
        { pos: [sA.point.x + sA.right.x * 15.2, sA.point.y * 0.55, sA.point.z + sA.right.z * 15.2] as [number, number, number], h: sA.point.y * 1.15 + 14, quat: qA },
        { pos: [sB.point.x + sB.right.x * -15.2, sB.point.y * 0.55, sB.point.z + sB.right.z * -15.2] as [number, number, number], h: sB.point.y * 1.15 + 14, quat: qB },
        { pos: [sB.point.x + sB.right.x * 15.2, sB.point.y * 0.55, sB.point.z + sB.right.z * 15.2] as [number, number, number], h: sB.point.y * 1.15 + 14, quat: qB },
      ],
      parapets: parapetList,
      deckUnderGeo: dGeo,
    };
  }, []);

  const concreteMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#cbc4b7', roughness: 0.9, metalness: 0.02 }),
    []
  );

  return (
    <group name="bixby-creek-bridge-fallback">
      <mesh geometry={archGeo[0]} material={concreteMat} castShadow receiveShadow />
      <mesh geometry={archGeo[1]} material={concreteMat} castShadow receiveShadow />
      <mesh geometry={deckUnderGeo} material={concreteMat} receiveShadow />
      {pillars.map((p, idx) => (
        <mesh key={idx} position={p.pos} quaternion={p.quat} material={concreteMat} castShadow receiveShadow>
          <boxGeometry args={[idx >= pillars.length - 4 ? 4.8 : 1.85, p.h, idx >= pillars.length - 4 ? 5.8 : 2.0]} />
        </mesh>
      ))}
      {parapets.map((p, idx) => (
        <mesh key={`par-${idx}`} position={p.pos} quaternion={p.quat} material={concreteMat} receiveShadow castShadow>
          <boxGeometry args={[1.0, 1.5, p.len]} />
        </mesh>
      ))}
      {neonStrength > 0.1 && (
        <mesh geometry={archGeo[0]}>
          <meshBasicMaterial color="#2be4ff" wireframe transparent opacity={0.16} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

function BixbyBridge({ neonStrength }: { neonStrength: number }) {
  return (
    <SafeEnvAsset id="bixby_bridge" fallback={<ProceduralBixbyBridge neonStrength={neonStrength} />}>
      {(item) => <BlenderBixbyBridge item={item} />}
    </SafeEnvAsset>
  );
}

function RockTunnel() {
  const lampRef = useRef<THREE.PointLight>(null);
  const { segments, midPos, minZ, maxZ } = useMemo(() => {
    const segs: { pos: [number, number, number]; quat: THREE.Quaternion; isPortal: boolean }[] = [];
    for (let s = TUNNEL_SPAN.start; s < TUNNEL_SPAN.end; s += 20) {
      const sp = sampleTrack(s + 10);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      segs.push({
        pos: [sp.point.x, sp.point.y, sp.point.z],
        quat: q,
        isPortal: s === TUNNEL_SPAN.start || s + 20 >= TUNNEL_SPAN.end,
      });
    }
    const mid = sampleTrack((TUNNEL_SPAN.start + TUNNEL_SPAN.end) * 0.5);
    const sA = sampleTrack(TUNNEL_SPAN.start);
    const sB = sampleTrack(TUNNEL_SPAN.end);
    return {
      segments: segs,
      midPos: [mid.point.x, mid.point.y + 10.2, mid.point.z] as [number, number, number],
      minZ: Math.min(sA.point.z, sB.point.z),
      maxZ: Math.max(sA.point.z, sB.point.z),
    };
  }, []);

  useFrame(() => {
    const l = lampRef.current;
    if (!l) return;
    const pz = sim.worldPos[2];
    const distZ = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;
    if (distZ > 180) {
      l.intensity = 0;
    } else {
      l.position.set(midPos[0], midPos[1], THREE.MathUtils.clamp(pz, minZ, maxZ));
      l.intensity = 42;
    }
  });

  return (
    <group name="big-sur-tunnel">
      {segments.map((seg, i) => (
        <group key={i} position={seg.pos} quaternion={seg.quat}>
          <mesh position={[0, 0.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[16.4, 16.4, 21.5, 24, 1, true, 0, Math.PI]} />
            <meshStandardMaterial color={seg.isPortal ? '#8d877e' : '#32353b'} roughness={0.94} metalness={0.02} side={THREE.DoubleSide} />
          </mesh>
          {seg.isPortal && (
            <mesh position={[0, 14.5, 0]}>
              <boxGeometry args={[38, 8.2, 2.4]} />
              <meshStandardMaterial color="#878074" roughness={0.95} metalness={0} />
            </mesh>
          )}
          <mesh position={[0, 11.2, 0]}>
            <boxGeometry args={[3.6, 0.2, 0.6]} />
            <meshBasicMaterial color="#ffb74d" toneMapped={false} />
          </mesh>
        </group>
      ))}
      <pointLight ref={lampRef} position={midPos} color="#ffad42" intensity={0} distance={78} decay={1.45} />
    </group>
  );
}

// Caltrans CALIFORNIA 1 route shields & overhead green freeway gantries
// First gantry placed at s=680 (200m NORTH of Santa Monica Pier at s=480!)
function CaltransSignage() {
  const shieldTex = useMemo(() => makeCA1ShieldTexture(), []);
  const curveTex = useMemo(() => makeYellowCurveSignTexture(), []);
  const gantries = useMemo(
    () => [
      {
        s: 680,
        tex: makeGantryTexture('PACIFIC COAST HWY NORTH', 'MALIBU · BIG SUR', 'SANTA MONICA EXIT'),
      },
      {
        s: 1450,
        tex: makeGantryTexture('BIG SUR COASTLINE  5 MI', 'SCENIC CORRIDOR · 6 LANES'),
      },
      {
        s: 4220,
        tex: makeGantryTexture('BIXBY CREEK BRIDGE  1/3 MI', 'HISTORIC 1932 ARCH · ELEV 260 FT'),
      },
      {
        s: 8420,
        tex: makeGantryTexture('CARMEL-BY-THE-SEA', 'SCENIC RD · VILLAGE EXIT', 'NEXT RIGHT'),
      },
    ],
    []
  );

  const shields = useMemo(() => {
    const arr: { pos: [number, number, number]; quat: THREE.Quaternion }[] = [];
    const shieldSs = [620, 1300, 1398];
    for (let s = 1980; s < TRACK_MAX_S - 200; s += 680) shieldSs.push(s);
    for (const s of shieldSs) {
      const sp = sampleTrack(s);
      if (sp.isBridge || sp.isTunnel) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), sp.tangent.clone().multiplyScalar(-1).setY(0).normalize());
      arr.push({
        pos: [sp.point.x + sp.right.x * (ROAD_HALF_WIDTH + 2.2), sp.point.y, sp.point.z + sp.right.z * (ROAD_HALF_WIDTH + 2.2)],
        quat: q,
      });
    }
    return arr;
  }, []);

  const curveSigns = useMemo(() => {
    const arr: { pos: [number, number, number]; quat: THREE.Quaternion }[] = [];
    for (let s = 1220; s < TRACK_MAX_S - 500; s += 260) {
      const sp = sampleTrack(s);
      if (sp.isBridge || sp.isTunnel || sp.isTownEdge) continue;
      if (Math.abs(sp.curvature) < 0.00055) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), sp.tangent.clone().multiplyScalar(-1).setY(0).normalize());
      const side = sp.curvature > 0 ? -1 : 1;
      arr.push({
        pos: [sp.point.x + sp.right.x * side * (ROAD_HALF_WIDTH + 2.4), sp.point.y, sp.point.z + sp.right.z * side * (ROAD_HALF_WIDTH + 2.4)],
        quat: q,
      });
    }
    return arr;
  }, []);

  return (
    <group name="caltrans-signage">
      {gantries.map((g, i) => {
        const sp = sampleTrack(g.s);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
        return (
          <group key={i} position={[sp.point.x, sp.point.y, sp.point.z]} quaternion={q}>
            {[-15.8, 15.8].map((ox, k) => (
              <mesh key={k} position={[ox, 5.2, 0]} castShadow>
                <cylinderGeometry args={[0.38, 0.44, 10.6, 10]} />
                <meshStandardMaterial color="#6e7680" metalness={0.62} roughness={0.48} />
              </mesh>
            ))}
            <mesh position={[0, 9.8, 0]} castShadow>
              <boxGeometry args={[32.8, 0.65, 0.65]} />
              <meshStandardMaterial color="#6e7680" metalness={0.6} roughness={0.48} />
            </mesh>
            <mesh position={[0, 9.3, 0.45]}>
              <boxGeometry args={[18.8, 4.7, 0.22]} />
              <meshStandardMaterial color="#0b4f33" roughness={0.6} />
            </mesh>
            <mesh position={[0, 9.3, 0.58]}>
              <planeGeometry args={[18.4, 4.4]} />
              <meshBasicMaterial map={g.tex} />
            </mesh>
          </group>
        );
      })}

      {shields.map((sh, i) => (
        <group key={`sh-${i}`} position={sh.pos} quaternion={sh.quat}>
          <mesh position={[0, 1.9, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.08, 3.8, 6]} />
            <meshStandardMaterial color="#5c646d" metalness={0.55} roughness={0.55} />
          </mesh>
          <mesh position={[0, 3.6, 0.08]}>
            <planeGeometry args={[1.65, 1.65]} />
            <meshBasicMaterial map={shieldTex} transparent alphaTest={0.25} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}

      {curveSigns.map((cs, i) => (
        <group key={`cv-${i}`} position={cs.pos} quaternion={cs.quat}>
          <mesh position={[0, 1.6, 0]}>
            <cylinderGeometry args={[0.06, 0.07, 3.2, 6]} />
            <meshStandardMaterial color="#59616a" metalness={0.55} roughness={0.55} />
          </mesh>
          <mesh position={[0, 3.0, 0.08]}>
            <planeGeometry args={[1.5, 1.5]} />
            <meshBasicMaterial map={curveTex} transparent alphaTest={0.2} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

// =========================================================================
// Instanced Env Props (Cypress, Shrubs, Sea Stacks, Delineators, Cones)
// =========================================================================

interface PropTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  leanZ?: number;
}

function InstancedGLBProps({
  item,
  transforms,
  yOffset = -0.25,
  castShadow = true,
}: {
  item: EnvManifestItem;
  transforms: PropTransform[];
  yOffset?: number;
  castShadow?: boolean;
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
        // Preserve buried root bevels (minY < 0) so trunks sit solidly grounded
        dummy.position.set(tr.x, tr.y - Math.max(0, minY) * tr.scaleY + yOffset, tr.z);
        dummy.rotation.set(0, tr.yaw, tr.leanZ ?? 0);
        dummy.scale.set(tr.scaleX, tr.scaleY, tr.scaleZ);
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

function TrafficConesGLB({ modelPath }: { modelPath: string }) {
  const gltf = useGLTF(assetUrl(modelPath));
  const clones = useMemo(() => {
    return sim.props.map(() => {
      const c = gltf.scene.clone(true);
      c.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      return c;
    });
  }, [gltf]);
  const coneRefs = useRef<(THREE.Group | null)[]>([]);

  useFrame(() => {
    for (let i = 0; i < sim.props.length; i++) {
      const g = coneRefs.current[i];
      const p = sim.props[i];
      if (!g || !p) continue;
      if (!p.knocked) {
        const sp = sampleTrack(p.s);
        g.position.set(sp.point.x + sp.right.x * p.d, sp.point.y, sp.point.z + sp.right.z * p.d);
        g.rotation.set(0, 0, 0);
      } else {
        g.position.set(p.pos[0], p.pos[1], p.pos[2]);
        g.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
      }
    }
  });

  return (
    <group>
      {sim.props.map((p, idx) => (
        <group
          key={p.id}
          ref={(el) => { coneRefs.current[p.id] = el; }}
          scale={1.08}
        >
          <primitive object={clones[idx]} />
        </group>
      ))}
    </group>
  );
}

function TrafficConesFallback() {
  const coneRefs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(() => {
    for (let i = 0; i < sim.props.length; i++) {
      const m = coneRefs.current[i];
      const p = sim.props[i];
      if (!m || !p) continue;
      if (!p.knocked) {
        const sp = sampleTrack(p.s);
        m.position.set(sp.point.x + sp.right.x * p.d, sp.point.y + 0.36, sp.point.z + sp.right.z * p.d);
        m.rotation.set(0, 0, 0);
      } else {
        m.position.set(p.pos[0], p.pos[1] + 0.36, p.pos[2]);
        m.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
      }
    }
  });
  return (
    <group>
      {sim.props.map((p) => (
        <mesh key={p.id} ref={(el) => { coneRefs.current[p.id] = el; }} castShadow>
          <coneGeometry args={[0.28, 0.72, 10]} />
          <meshStandardMaterial color="#eb601a" roughness={0.62} />
        </mesh>
      ))}
    </group>
  );
}

function CoastalProps({ terrainMat }: { terrainMat: THREE.MeshStandardMaterial }) {
  const foliageGeo = useMemo(() => createPerturbedGeo(1.0, 1, 0.24, 0.58, 3.1), []);
  const bushGeo = useMemo(() => createPerturbedGeo(1.0, 1, 0.28, 0.65, 8.7), []);
  const seaStackGeo = useMemo(() => createPerturbedGeo(1.0, 2, 0.34, 1.0, 14.2), []);

  const bixbyMidS = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;

  const { cypressTransforms, shrubTransforms, rockTransforms, delineatorTransforms, lampPosts } = useMemo(() => {
    const cypress: PropTransform[] = [];
    const shrubs: PropTransform[] = [];
    const rocks: PropTransform[] = [];
    const delineators: PropTransform[] = [];
    const lamps: [number, number, number][] = [];

    for (let s = 120; s < TRACK_MAX_S - 180; s += 44) {
      const sp = sampleTrack(s);
      if (sp.isBridge || sp.isTunnel) continue;

      if (!sp.isTownEdge && s % 176 === 0) {
        lamps.push([sp.point.x + sp.right.x * -15.6, sp.point.y, sp.point.z + sp.right.z * -15.6]);
      }

      // Roadside delineator posts along coastal curves
      if (!sp.isTownEdge && s % 88 === 0 && Math.abs(sp.point.z - SANTA_MONICA.pier.z) > 26) {
        delineators.push({
          x: sp.point.x + sp.right.x * -(ROAD_HALF_WIDTH + 1.0),
          y: sp.point.y,
          z: sp.point.z + sp.right.z * -(ROAD_HALF_WIDTH + 1.0),
          yaw: Math.atan2(sp.tangent.x, sp.tangent.z),
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
        });
      }

      // Lush coastal shrubs, granite boulder clusters & Monterey Cypress on East slopes (outside flat towns!)
      if (!sp.isTownEdge) {
        const isHeroCorridor =
          (s >= 1180 && s <= 2100) || (s >= 4500 && s <= 5450) || (s >= 8300 && s <= 9100);
        const shrubCount = isHeroCorridor ? 2 : 1;
        for (let k = 0; k < shrubCount; k++) {
          const d = 18.5 + seededRand(s + k * 19.3) * 44;
          const x = sp.point.x + sp.right.x * d;
          const z = sp.point.z + sp.right.z * d;
          const gy = terrainHeightAt(s, d, sp.point.y, x, z);
          if (gy < 6) continue;
          const sc = 1.05 + seededRand(s * 2.1 + k) * 1.45;
          shrubs.push({
            x,
            y: gy,
            z,
            yaw: seededRand(s + k) * Math.PI * 2,
            scaleX: sc * 1.3,
            scaleY: sc * 0.95,
            scaleZ: sc * 1.2,
          });
        }
        // Grounded granite cliff boulder outcrops hugging road cut slopes
        if (seededRand(s * 0.53) > (isHeroCorridor ? 0.38 : 0.62)) {
          const d = 19.5 + seededRand(s * 2.7) * 26;
          const x = sp.point.x + sp.right.x * d;
          const z = sp.point.z + sp.right.z * d;
          const gy = terrainHeightAt(s, d, sp.point.y, x, z);
          if (gy >= 10) {
            const sc = 0.9 + seededRand(s * 1.3) * 1.45;
            rocks.push({
              x,
              y: gy - 0.15,
              z,
              yaw: seededRand(s + 9) * Math.PI * 2,
              scaleX: sc * 1.4,
              scaleY: sc * 1.05,
              scaleZ: sc * 1.25,
            });
          }
        }
        if (s > 1250 && Math.abs(s - 1450) > 70 && seededRand(s * 0.71) > (isHeroCorridor ? 0.34 : 0.62)) {
          const d = 22 + seededRand(s * 1.9) * 52;
          const x = sp.point.x + sp.right.x * d;
          const z = sp.point.z + sp.right.z * d;
          const gy = terrainHeightAt(s, d, sp.point.y, x, z);
          const gyIn = terrainHeightAt(s, d + 2, sp.point.y, sp.point.x + sp.right.x * (d + 2), sp.point.z + sp.right.z * (d + 2));
          const gyOut = terrainHeightAt(s, d - 2, sp.point.y, sp.point.x + sp.right.x * (d - 2), sp.point.z + sp.right.z * (d - 2));
          const slope = Math.abs(gyIn - gyOut) / 4.0;
          if (gy >= 8 && slope <= 0.65) {
            const sc = 0.88 + seededRand(s * 3.3) * 0.82;
            cypress.push({
              x,
              y: gy,
              z,
              yaw: seededRand(s) * Math.PI * 2,
              scaleX: sc,
              scaleY: sc,
              scaleZ: sc,
              leanZ: (seededRand(s + 2) - 0.5) * 0.14,
            });
          }
        }
      }

      // Craggy offshore Pacific sea stacks (clear of Santa Monica Pier & Bixby Creek Bridge west-south overlook!)
      if (s > 780 && Math.abs(s - bixbyMidS) > 360 && seededRand(s * 0.37) > 0.72) {
        const d = -58 - seededRand(s * 4.1) * 98;
        const x = sp.point.x + sp.right.x * d;
        const z = sp.point.z + sp.right.z * d;
        const sc = 2.8 + seededRand(s * 1.7) * 4.6;
        rocks.push({
          x,
          y: -1.6,
          z,
          yaw: seededRand(s) * Math.PI * 2,
          scaleX: sc * 1.35,
          scaleY: sc * 0.95,
          scaleZ: sc * 1.15,
        });
      }
    }
    return {
      cypressTransforms: cypress,
      shrubTransforms: shrubs,
      rockTransforms: rocks,
      delineatorTransforms: delineators,
      lampPosts: lamps,
    };
  }, [bixbyMidS]);

  const fallbackTrunkRef = useRef<THREE.InstancedMesh>(null);
  const fallbackCrownRef = useRef<THREE.InstancedMesh>(null);
  const fallbackShrubRef = useRef<THREE.InstancedMesh>(null);
  const fallbackRockRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (fallbackTrunkRef.current && fallbackCrownRef.current) {
      cypressTransforms.forEach((tr, i) => {
        dummy.position.set(tr.x, tr.y + 2.4 * tr.scaleY - 0.85, tr.z);
        dummy.rotation.set(0, tr.yaw, tr.leanZ ?? 0);
        dummy.scale.set(0.4 * tr.scaleX, 4.8 * tr.scaleY, 0.4 * tr.scaleZ);
        dummy.updateMatrix();
        fallbackTrunkRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, tr.y + 4.9 * tr.scaleY - 0.85, tr.z);
        dummy.scale.set(3.2 * tr.scaleX, 1.8 * tr.scaleY, 2.8 * tr.scaleZ);
        dummy.updateMatrix();
        fallbackCrownRef.current!.setMatrixAt(i, dummy.matrix);
      });
      fallbackTrunkRef.current.instanceMatrix.needsUpdate = true;
      fallbackCrownRef.current.instanceMatrix.needsUpdate = true;
    }
    if (fallbackShrubRef.current) {
      shrubTransforms.forEach((b, i) => {
        dummy.position.set(b.x, b.y - 0.45, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.scaleX * 1.4, b.scaleY * 0.72, b.scaleZ * 1.3);
        dummy.updateMatrix();
        fallbackShrubRef.current!.setMatrixAt(i, dummy.matrix);
      });
      fallbackShrubRef.current.instanceMatrix.needsUpdate = true;
    }
    if (fallbackRockRef.current) {
      rockTransforms.forEach((r, i) => {
        dummy.position.set(r.x, r.y + r.scaleY * 0.6, r.z);
        dummy.rotation.set(0, r.yaw, 0);
        dummy.scale.set(r.scaleX * 2.2, r.scaleY * 1.6, r.scaleZ * 2.0);
        dummy.updateMatrix();
        fallbackRockRef.current!.setMatrixAt(i, dummy.matrix);
      });
      fallbackRockRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [cypressTransforms, shrubTransforms, rockTransforms]);

  return (
    <group>
      <SafeEnvAsset
        id="cypress_monterey"
        fallback={
          <>
            <instancedMesh ref={fallbackTrunkRef} args={[undefined, undefined, cypressTransforms.length]}>
              <cylinderGeometry args={[0.6, 1.0, 1.0, 6]} />
              <meshStandardMaterial color="#5c4a3d" roughness={0.95} metalness={0} />
            </instancedMesh>
            <instancedMesh ref={fallbackCrownRef} args={[foliageGeo, undefined, cypressTransforms.length]}>
              <meshStandardMaterial color="#2e4a31" roughness={0.93} flatShading />
            </instancedMesh>
          </>
        }
      >
        {(item) => <InstancedGLBProps item={item} transforms={cypressTransforms} yOffset={-0.85} castShadow={false} />}
      </SafeEnvAsset>

      <SafeEnvAsset
        id="coastal_shrub"
        fallback={
          <instancedMesh ref={fallbackShrubRef} args={[bushGeo, undefined, shrubTransforms.length]} receiveShadow>
            <meshStandardMaterial color="#4e5d38" roughness={0.94} flatShading />
          </instancedMesh>
        }
      >
        {(item) => <InstancedGLBProps item={item} transforms={shrubTransforms} yOffset={-0.45} castShadow={false} />}
      </SafeEnvAsset>

      <SafeEnvAsset
        id="coastal_rock_cluster"
        fallback={
          <instancedMesh ref={fallbackRockRef} args={[seaStackGeo, terrainMat, rockTransforms.length]} receiveShadow />
        }
      >
        {(item) => <InstancedGLBProps item={item} transforms={rockTransforms} yOffset={-0.6} castShadow={false} />}
      </SafeEnvAsset>

      <SafeEnvAsset id="delineator_post" fallback={null}>
        {(item) => <InstancedGLBProps item={item} transforms={delineatorTransforms} yOffset={-0.08} castShadow={false} />}
      </SafeEnvAsset>

      {lampPosts.map(([lx, ly, lz], i) => (
        <group key={`lamp-${i}`} position={[lx, ly, lz]}>
          <mesh position={[0, 4.1, 0]}>
            <cylinderGeometry args={[0.09, 0.14, 8.2, 6]} />
            <meshStandardMaterial color="#2a313a" metalness={0.55} roughness={0.5} />
          </mesh>
          <mesh position={[1.1, 8.1, 0]}>
            <boxGeometry args={[2.3, 0.16, 0.28]} />
            <meshStandardMaterial color="#2a313a" metalness={0.55} roughness={0.5} />
          </mesh>
        </group>
      ))}

      {/* Knockable Caltrans Orange Traffic Cones (Blender road_cone.glb -> legacy cone.glb -> primitive fallback) */}
      <SafeEnvAsset
        id="road_cone"
        fallback={
          <EnvErrorBoundary fallback={<TrafficConesFallback />}>
            <Suspense fallback={<TrafficConesFallback />}>
              <TrafficConesGLB modelPath="assets/traffic/cone.glb" />
            </Suspense>
          </EnvErrorBoundary>
        }
      >
        {(item) => <TrafficConesGLB modelPath={item.modelPath} />}
      </SafeEnvAsset>
    </group>
  );
}

export function CoastalWorld() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const { gl } = useThree();
  const maxAniso = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  const [asphaltDiff, asphaltRough, asphaltNor, cliffDiff, cliffNor] = useTexture([
    assetUrl('assets/textures/asphalt_diff.jpg'),
    assetUrl('assets/textures/asphalt_rough.jpg'),
    assetUrl('assets/textures/asphalt_nor.jpg'),
    assetUrl('assets/textures/cliff_diff.jpg'),
    assetUrl('assets/textures/cliff_nor.jpg'),
  ]);

  const { diffTex, roughTex, norTex } = useMemo(
    () => buildPCHTextures(asphaltDiff, asphaltRough, asphaltNor, maxAniso),
    [asphaltDiff, asphaltRough, asphaltNor, maxAniso]
  );

  // Build 28m wide continuous 6-lane PCH + raised curbs + guardrails + HIGH-RES terrain (sStepCount = 680!)
  const { roadGeo, curbGeo, railGeoW, railGeoE, postMatrices, terrainGeo } = useMemo(() => {
    const rPos: number[] = [];
    const rUv: number[] = [];
    const rIdx: number[] = [];

    const cPos: number[] = [];
    const cIdx: number[] = [];

    const railPosW: number[] = [];
    const railIdxW: number[] = [];
    const railPosE: number[] = [];
    const railIdxE: number[] = [];
    const posts: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    const step = 12;
    let rVert = 0;
    let cVert = 0;
    let gVertW = 0;
    let gVertE = 0;
    const totalLen = TRACK_MAX_S - TRACK_MIN_S;
    let prevWestOpen = true;
    let prevEastOpen = true;
    let prevBridge = false;

    for (let s = TRACK_MIN_S; s <= totalLen; s += step) {
      const sp = sampleTrack(s);
      const pL = sp.point.clone().addScaledVector(sp.right, -ROAD_HALF_WIDTH);
      const pR = sp.point.clone().addScaledVector(sp.right, ROAD_HALF_WIDTH);
      rPos.push(pL.x, pL.y + 0.01, pL.z, pR.x, pR.y + 0.01, pR.z);
      const v = s / 26;
      rUv.push(0, v, 1, v);
      if (rVert > 0) {
        const b = (rVert - 1) * 2;
        rIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
      rVert++;

      // Concrete curb ribbon slightly outside road edges (skip Bixby Bridge — GLB has sculpted Art-Deco curbs!)
      if (!sp.isBridge) {
        const curL = sp.point.clone().addScaledVector(sp.right, -(ROAD_HALF_WIDTH + 0.55));
        const curR = sp.point.clone().addScaledVector(sp.right, ROAD_HALF_WIDTH + 0.55);
        cPos.push(curL.x, curL.y + 0.14, curL.z, pL.x, pL.y - 0.1, pL.z, pR.x, pR.y - 0.1, pR.z, curR.x, curR.y + 0.14, curR.z);
        if (!prevBridge && cVert > 0) {
          const b = (cVert - 1) * 4;
          cIdx.push(b, b + 1, b + 4, b + 1, b + 5, b + 4, b + 2, b + 3, b + 6, b + 3, b + 7, b + 6);
        }
        cVert++;
      }
      prevBridge = sp.isBridge;

      // Clean guardrail openings: Santa Monica Pier on West, Town streets on East!
      const westOpen = sp.isBridge || sp.isTunnel || Math.abs(sp.point.z - SANTA_MONICA.pier.z) < 18;
      const eastOpen = sp.isBridge || sp.isTunnel || sp.isTownEdge;

      if (!westOpen) {
        const base = sp.point.clone().addScaledVector(sp.right, -GUARDRAIL_OFFSET);
        railPosW.push(base.x, base.y + 0.55, base.z, base.x, base.y + 0.92, base.z);
        if (!prevWestOpen && gVertW > 0) {
          const b = (gVertW - 1) * 2;
          railIdxW.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
        if (s % 24 === 0) {
          dummy.position.set(base.x, base.y + 0.35, base.z);
          dummy.rotation.set(0, Math.atan2(sp.tangent.x, sp.tangent.z), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          posts.push(dummy.matrix.clone());
        }
        gVertW++;
      }

      if (!eastOpen) {
        const base = sp.point.clone().addScaledVector(sp.right, GUARDRAIL_OFFSET);
        railPosE.push(base.x, base.y + 0.55, base.z, base.x, base.y + 0.92, base.z);
        if (!prevEastOpen && gVertE > 0) {
          const b = (gVertE - 1) * 2;
          railIdxE.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
        if (s % 24 === 0) {
          dummy.position.set(base.x, base.y + 0.35, base.z);
          dummy.rotation.set(0, Math.atan2(sp.tangent.x, sp.tangent.z), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          posts.push(dummy.matrix.clone());
        }
        gVertE++;
      }

      prevWestOpen = westOpen;
      prevEastOpen = eastOpen;
    }

    // High-resolution longitudinal coastal terrain (sStepCount = 680 -> ~15.6m step!)
    // Eliminates coarse diagonal cliff triangles slicing through Bixby Creek Bridge!
    const dOffsets = [-130, -85, -50, -28, -18, -14.8, -6, 0, 6, 14.8, 18, 28, 56, 98, 160, 240, 320, 420, 520];
    const tPos: number[] = [];
    const tCol: number[] = [];
    const tUv: number[] = [];
    const tIdx: number[] = [];
    const sStepCount = 680;
    const cols = dOffsets.length;

    const cSand = new THREE.Color('#bda684');
    const cRock = new THREE.Color('#746c62');
    const cChaparral = new THREE.Color('#5a6443');
    const cFoothill = new THREE.Color('#656d49');
    const tmpCol = new THREE.Color();

    for (let i = 0; i <= sStepCount; i++) {
      const s = (i / sStepCount) * TRACK_MAX_S;
      const sp = sampleTrack(s);
      for (let j = 0; j < cols; j++) {
        const d = dOffsets[j];
        const x = sp.point.x + sp.right.x * d;
        const z = sp.point.z + sp.right.z * d;
        const y = terrainHeightAt(s, d, sp.point.y, x, z);
        tPos.push(x, y, z);
        tUv.push(d * 0.025, s * 0.02);

        const rockMix = THREE.MathUtils.clamp((Math.abs(d) - 22) / 60, 0, 1);
        const behindTown = (z <= -100 && z >= -1080) || (z <= -8700 && z >= -9650);
        if (d < -18 && y < 7.5) tmpCol.copy(cSand).lerp(cRock, 0.28);
        else if (d < -16) tmpCol.copy(cRock).lerp(cSand, 0.25);
        else if (behindTown && d > 200) tmpCol.copy(cFoothill).lerp(cChaparral, 0.45);
        else if (y > 68) tmpCol.copy(cRock).lerp(cChaparral, 0.35);
        else tmpCol.copy(cChaparral).lerp(cRock, rockMix * 0.4);
        tCol.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }
    for (let i = 0; i < sStepCount; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const e = c + 1;
        tIdx.push(a, b, c, b, e, c);
      }
    }

    const rG = new THREE.BufferGeometry();
    rG.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    rG.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
    rG.setIndex(rIdx);
    rG.computeVertexNormals();

    const cG = new THREE.BufferGeometry();
    cG.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
    cG.setIndex(cIdx);
    cG.computeVertexNormals();

    const gGW = new THREE.BufferGeometry();
    gGW.setAttribute('position', new THREE.Float32BufferAttribute(railPosW, 3));
    gGW.setIndex(railIdxW);
    gGW.computeVertexNormals();

    const gGE = new THREE.BufferGeometry();
    gGE.setAttribute('position', new THREE.Float32BufferAttribute(railPosE, 3));
    gGE.setIndex(railIdxE);
    gGE.computeVertexNormals();

    const tG = new THREE.BufferGeometry();
    tG.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    tG.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
    tG.setIndex(tIdx);
    tG.computeVertexNormals();

    // Slope-aware coastal PBR vertex coloration (stratified granite cliffs vs golden grass & olive sage!)
    const posAttr = tG.attributes.position as THREE.BufferAttribute;
    const normAttr = tG.attributes.normal as THREE.BufferAttribute;
    const cWetSand = new THREE.Color('#7a6b55');
    const cDryGrass = new THREE.Color('#9c8a5b');
    const cGraniteDark = new THREE.Color('#5f584f');
    const cGraniteLight = new THREE.Color('#867c6e');
    const cSage = new THREE.Color('#4f5c3a');
    for (let i = 0; i <= sStepCount; i++) {
      for (let j = 0; j < cols; j++) {
        const vi = i * cols + j;
        const d = dOffsets[j];
        const y = posAttr.getY(vi);
        const z = posAttr.getZ(vi);
        const ny = normAttr.getY(vi);
        const steep = THREE.MathUtils.clamp((0.86 - ny) / 0.36, 0, 1);
        const behindTown = (z <= -100 && z >= -1080) || (z <= -8700 && z >= -9650);

        // Subtle horizontal stratified granite band variation
        const strata = 0.5 + 0.5 * Math.sin(y * 0.42 + z * 0.015);
        const rockCol = tmpCol.copy(cGraniteDark).lerp(cGraniteLight, strata * 0.65);

        if (d < -18 && y < 2.2) {
          tmpCol.copy(cWetSand).lerp(cSand, THREE.MathUtils.clamp(y / 2.2, 0, 1));
        } else if (d < -18 && y < 8.5) {
          tmpCol.copy(cSand).lerp(rockCol, steep * 0.55);
        } else if (behindTown && d > 190) {
          // Push back soft golden-olive Santa Monica Mountains & Monterey foothills
          const hillMix = 0.5 + 0.5 * Math.sin(z * 0.011 + d * 0.017);
          tmpCol.copy(cFoothill).lerp(cDryGrass, hillMix * 0.42).lerp(cSage, 0.25).lerp(rockCol, steep * 0.22);
        } else {
          // Big Sur / Malibu: steep faces = granite rock, gentle slopes = dry golden grass + olive chaparral sage
          const vegMix = 0.5 + 0.5 * Math.cos(z * 0.022 + y * 0.08);
          const vegColor = new THREE.Color().copy(cChaparral).lerp(cDryGrass, vegMix * 0.46).lerp(cSage, 0.2);
          const rockFactor = Math.max(steep, THREE.MathUtils.clamp((y - 78) / 65, 0, 0.65));
          tmpCol.copy(vegColor).lerp(rockCol, rockFactor);
        }
        tCol[vi * 3] = tmpCol.r;
        tCol[vi * 3 + 1] = tmpCol.g;
        tCol[vi * 3 + 2] = tmpCol.b;
      }
    }
    tG.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));

    return { roadGeo: rG, curbGeo: cG, railGeoW: gGW, railGeoE: gGE, postMatrices: posts, terrainGeo: tG };
  }, []);

  const postRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    if (!postRef.current) return;
    postMatrices.forEach((m, i) => postRef.current!.setMatrixAt(i, m));
    postRef.current.instanceMatrix.needsUpdate = true;
  }, [postMatrices]);

  const cliffTex = useMemo(() => {
    const t = cliffDiff.clone();
    t.needsUpdate = true;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [cliffDiff, maxAniso]);

  const cliffNorTex = useMemo(() => {
    const t = cliffNor.clone();
    t.needsUpdate = true;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [cliffNor, maxAniso]);

  const terrainMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: cliffTex,
        normalMap: cliffNorTex,
        normalScale: new THREE.Vector2(1.1, 1.1),
        vertexColors: true,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.22,
      }),
    [cliffTex, cliffNorTex]
  );

  return (
    <group name="coastal-world-pch">
      {/* Wide 6-lane California Highway 1 Matte Asphalt (NO plastic glare!) */}
      <mesh geometry={roadGeo} receiveShadow>
        <meshStandardMaterial
          map={diffTex}
          roughnessMap={roughTex}
          normalMap={norTex}
          normalScale={new THREE.Vector2(0.36, 0.36)}
          roughness={timeOfDay === 'neon' ? 0.66 : 0.9}
          metalness={0.02}
          envMapIntensity={timeOfDay === 'neon' ? 0.48 : 0.24}
        />
      </mesh>

      {/* Raised Concrete Shoulder Curbs */}
      <mesh geometry={curbGeo} receiveShadow>
        <meshStandardMaterial color="#aba498" roughness={0.92} metalness={0.0} envMapIntensity={0.2} />
      </mesh>

      {/* Weathered Steel Guardrails (West & East with clean gaps for Pier & Town streets) */}
      <mesh geometry={railGeoW} castShadow receiveShadow>
        <meshStandardMaterial color="#6b727c" metalness={0.38} roughness={0.62} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={railGeoE} castShadow receiveShadow>
        <meshStandardMaterial color="#6b727c" metalness={0.38} roughness={0.62} side={THREE.DoubleSide} />
      </mesh>
      <instancedMesh ref={postRef} args={[undefined, undefined, postMatrices.length]} castShadow>
        <boxGeometry args={[0.16, 1.15, 0.16]} />
        <meshStandardMaterial color="#4e545c" metalness={0.3} roughness={0.72} />
      </instancedMesh>

      {/* High-resolution Santa Lucia Coastal Mountains, Deep Bixby Canyon & Pushed-Back Basins */}
      <mesh geometry={terrainGeo} material={terrainMat} receiveShadow />

      {/* Landmarks & Authentic Caltrans Signage */}
      <BixbyBridge neonStrength={preset.neonStrength} />
      <RockTunnel />
      <CaltransSignage />
      <CoastalProps terrainMat={terrainMat} />
    </group>
  );
}
