import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { MAX_PARTICLES, MAX_SKID_SEGMENTS, sim } from '../store/gameStore';

function SkidMarks() {
  const leftGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(MAX_SKID_SEGMENTS * 6 * 3), 3)
    );
    g.setDrawRange(0, 0);
    return g;
  }, []);

  const rightGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(MAX_SKID_SEGMENTS * 6 * 3), 3)
    );
    g.setDrawRange(0, 0);
    return g;
  }, []);

  const updateRibbon = (
    geo: THREE.BufferGeometry,
    pts: { x: number; y: number; z: number; rx: number; rz: number }[]
  ) => {
    const arr = (geo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const hw = 0.145;
    let count = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if ((b.x - a.x) ** 2 + (b.z - a.z) ** 2 > 25) continue;
      const idx = count * 18;
      arr[idx] = a.x - a.rx * hw;
      arr[idx + 1] = a.y;
      arr[idx + 2] = a.z - a.rz * hw;
      arr[idx + 3] = a.x + a.rx * hw;
      arr[idx + 4] = a.y;
      arr[idx + 5] = a.z + a.rz * hw;
      arr[idx + 6] = b.x - b.rx * hw;
      arr[idx + 7] = b.y;
      arr[idx + 8] = b.z - b.rz * hw;
      arr[idx + 9] = a.x + a.rx * hw;
      arr[idx + 10] = a.y;
      arr[idx + 11] = a.z + a.rz * hw;
      arr[idx + 12] = b.x + b.rx * hw;
      arr[idx + 13] = b.y;
      arr[idx + 14] = b.z + b.rz * hw;
      arr[idx + 15] = b.x - b.rx * hw;
      arr[idx + 16] = b.y;
      arr[idx + 17] = b.z - b.rz * hw;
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
      <mesh geometry={leftGeo} material={mat} frustumCulled={false} renderOrder={2} />
      <mesh geometry={rightGeo} material={mat} frustumCulled={false} renderOrder={2} />
    </group>
  );
}

function makeSmokeSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  // Smooth Gaussian-like radial falloff
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(244, 246, 252, 0.80)');
  grad.addColorStop(0.28, 'rgba(232, 236, 244, 0.56)');
  grad.addColorStop(0.58, 'rgba(210, 216, 228, 0.22)');
  grad.addColorStop(0.82, 'rgba(196, 204, 218, 0.05)');
  grad.addColorStop(1.0, 'rgba(196, 204, 218, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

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
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const velVec = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    if (!sparkRef.current) return;
    const sArr = (smokeGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
    let sc = 0;
    let kc = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = sim.particles[i];
      if (!p.active) continue;
      const lifeNorm = Math.max(0, p.life / Math.max(0.001, p.maxLife));
      if (p.kind === 'smoke') {
        const idx = sc * 3;
        sArr[idx] = p.x;
        sArr[idx + 1] = p.y;
        sArr[idx + 2] = p.z;
        sc++;
      } else {
        dummy.position.set(p.x, p.y, p.z);
        const s = p.size * (0.45 + lifeNorm * 0.85);
        dummy.scale.set(s * 0.38, s * 2.6, s * 0.38);
        velVec.set(p.vx, p.vy, p.vz);
        if (velVec.lengthSq() > 0.01) {
          velVec.normalize();
          dummy.quaternion.setFromUnitVectors(upVec, velVec);
        } else {
          dummy.quaternion.identity();
        }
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
      <points geometry={smokeGeo} frustumCulled={false} renderOrder={3}>
        <pointsMaterial
          map={smokeTex}
          size={3.4}
          sizeAttenuation
          transparent
          opacity={0.68}
          depthWrite={false}
        />
      </points>
      <instancedMesh
        ref={sparkRef}
        args={[undefined, undefined, MAX_PARTICLES]}
        frustumCulled={false}
      >
        <boxGeometry args={[0.18, 0.24, 0.18]} />
        <meshBasicMaterial color={[4.8, 2.35, 0.45]} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

export function EffectsSystem() {
  return (
    <group name="effects-system">
      <SkidMarks />
      <ParticlePool />
    </group>
  );
}
