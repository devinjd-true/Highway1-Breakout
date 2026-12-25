import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CHECKPOINTS, sampleTrack } from '../game/track';
import { MAX_PARTICLES, MAX_SKID_SEGMENTS, sim, useGameStore } from '../game/store';

// Dynamic drift tire skidmark ribbons
function SkidMarks() {
  const leftGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SKID_SEGMENTS * 6 * 3), 3));
    g.setDrawRange(0, 0);
    return g;
  }, []);
  const rightGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SKID_SEGMENTS * 6 * 3), 3));
    g.setDrawRange(0, 0);
    return g;
  }, []);

  const updateRibbon = (
    geo: THREE.BufferGeometry,
    pts: { x: number; y: number; z: number; rx: number; rz: number }[]
  ) => {
    const arr = (geo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const hw = 0.14;
    let count = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const distSq = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
      if (distSq > 25) continue; // break ribbon cleanly on resets/gaps
      const idx = count * 18;
      const axL = a.x - a.rx * hw, azL = a.z - a.rz * hw;
      const axR = a.x + a.rx * hw, azR = a.z + a.rz * hw;
      const bxL = b.x - b.rx * hw, bzL = b.z - b.rz * hw;
      const bxR = b.x + b.rx * hw, bzR = b.z + b.rz * hw;
      arr[idx] = axL; arr[idx + 1] = a.y; arr[idx + 2] = azL;
      arr[idx + 3] = axR; arr[idx + 4] = a.y; arr[idx + 5] = azR;
      arr[idx + 6] = bxL; arr[idx + 7] = b.y; arr[idx + 8] = bzL;
      arr[idx + 9] = axR; arr[idx + 10] = a.y; arr[idx + 11] = azR;
      arr[idx + 12] = bxR; arr[idx + 13] = b.y; arr[idx + 14] = bzR;
      arr[idx + 15] = bxL; arr[idx + 16] = b.y; arr[idx + 17] = bzL;
      count++;
      if (count >= MAX_SKID_SEGMENTS - 1) break;
    }
    geo.attributes.position.needsUpdate = true;
    geo.setDrawRange(0, count * 6);
  };

  useFrame(() => {
    updateRibbon(leftGeo, sim.skidLeft);
    updateRibbon(rightGeo, sim.skidRight);
  });

  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#0c0d10',
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    []
  );

  return (
    <group>
      <mesh geometry={leftGeo} material={mat} frustumCulled={false} />
      <mesh geometry={rightGeo} material={mat} frustumCulled={false} />
    </group>
  );
}

function makeSmokeSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(240, 242, 248, 0.72)');
  grad.addColorStop(0.42, 'rgba(220, 224, 232, 0.42)');
  grad.addColorStop(0.75, 'rgba(200, 206, 218, 0.14)');
  grad.addColorStop(1, 'rgba(200, 206, 218, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Pooled soft feathery tire smoke cloud & glowing collision sparks
function ParticlePool() {
  const smokeGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3));
    g.setDrawRange(0, 0);
    return g;
  }, []);
  const smokeTex = useMemo(() => makeSmokeSpriteTexture(), []);
  const sparkRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    if (!sparkRef.current) return;
    const sArr = (smokeGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    let sc = 0;
    let kc = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = sim.particles[i];
      if (!p.active) continue;
      const lifeNorm = p.life / p.maxLife;
      if (p.kind === 'smoke') {
        const idx = sc * 3;
        sArr[idx] = p.x;
        sArr[idx + 1] = p.y;
        sArr[idx + 2] = p.z;
        sc++;
      } else {
        dummy.position.set(p.x, p.y, p.z);
        const s = p.size * (0.5 + lifeNorm * 0.8);
        dummy.scale.set(s * 0.6, s * 2.4, s * 0.6);
        dummy.rotation.set(p.vz * 0.08, 0, -p.vx * 0.08);
        dummy.updateMatrix();
        sparkRef.current.setMatrixAt(kc++, dummy.matrix);
      }
    }
    smokeGeo.attributes.position.needsUpdate = true;
    smokeGeo.setDrawRange(0, sc);
    sparkRef.current.count = kc;
    sparkRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <points geometry={smokeGeo} frustumCulled={false}>
        <pointsMaterial
          map={smokeTex}
          size={3.6}
          sizeAttenuation
          transparent
          opacity={0.7}
          depthWrite={false}
        />
      </points>
      <instancedMesh ref={sparkRef} args={[undefined, undefined, MAX_PARTICLES]} frustumCulled={false}>
        <boxGeometry args={[0.22, 0.22, 0.22]} />
        <meshBasicMaterial color={[4.5, 2.2, 0.45]} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

// Glowing Checkpoint Arches & Grand Checkered Finish Gantry
function CheckpointArches() {
  const cpIdx = useGameStore((s) => s.hud.checkpointIndex);
  const timeOfDay = useGameStore((s) => s.timeOfDay);

  const arches = useMemo(() => {
    return CHECKPOINTS.map((cp) => {
      const sp = sampleTrack(cp.s);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        sp.tangent.clone().setY(0).normalize()
      );
      return {
        ...cp,
        pos: [sp.point.x, sp.point.y, sp.point.z] as [number, number, number],
        quat: q,
      };
    });
  }, []);

  const finishTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const sq = 32;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 16; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#ffffff' : '#111318';
        ctx.fillRect(x * sq, y * sq, sq, sq);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);

  return (
    <group name="checkpoint-arches">
      {arches.map((a, idx) => {
        const isCurrent = idx === cpIdx;
        const passed = idx < cpIdx;
        const accent = a.isFinish
          ? '#ffd140'
          : isCurrent
            ? timeOfDay === 'neon'
              ? '#2ef2ff'
              : '#ff9036'
            : passed
              ? '#34d399'
              : '#60a5fa';
        return (
          <group key={a.id} position={a.pos} quaternion={a.quat}>
            {/* Twin steel truss gantry pylons anchored outside road */}
            <mesh position={[-10.4, 4.9, 0]}>
              <boxGeometry args={[1.05, 11.2, 1.05]} />
              <meshStandardMaterial color="#1d2129" metalness={0.62} roughness={0.42} />
            </mesh>
            <mesh position={[10.4, 4.9, 0]}>
              <boxGeometry args={[1.05, 11.2, 1.05]} />
              <meshStandardMaterial color="#1d2129" metalness={0.62} roughness={0.42} />
            </mesh>
            {/* Crossbeam header */}
            <mesh position={[0, 9.8, 0]}>
              <boxGeometry args={[22.2, a.isFinish ? 2.1 : 1.35, 1.15]} />
              {a.isFinish ? (
                <meshBasicMaterial map={finishTex} />
              ) : (
                <meshStandardMaterial color="#141820" metalness={0.65} roughness={0.38} />
              )}
            </mesh>
            {/* Upper & lower glowing LED racing accent bars */}
            <mesh position={[0, 9.0, 0.62]}>
              <boxGeometry args={[20.6, 0.28, 0.16]} />
              <meshBasicMaterial color={accent} toneMapped={false} />
            </mesh>
            <mesh position={[0, 10.55, 0.62]}>
              <boxGeometry args={[20.6, 0.18, 0.14]} />
              <meshBasicMaterial color={accent} toneMapped={false} />
            </mesh>
            {/* Vertical light curtains flanking the lanes */}
            <mesh position={[-9.55, 4.6, 0.15]}>
              <boxGeometry args={[0.24, 9.2, 0.22]} />
              <meshBasicMaterial color={accent} toneMapped={false} />
            </mesh>
            <mesh position={[9.55, 4.6, 0.15]}>
              <boxGeometry args={[0.24, 9.2, 0.22]} />
              <meshBasicMaterial color={accent} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

export function EffectsSystem() {
  return (
    <group name="effects-system">
      <SkidMarks />
      <ParticlePool />
      <CheckpointArches />
    </group>
  );
}
