import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { TIME_PRESETS, assetUrl } from '../game/assets';
import { sampleTrack } from '../game/track';
import { sim, useGameStore, type TrafficEntity, type TrafficType } from '../game/store';

function makeSoftShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 64, 6, 32, 64, 48);
  grad.addColorStop(0, 'rgba(0,0,0,0.78)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.save();
  ctx.scale(0.65, 1.25);
  ctx.beginPath();
  ctx.arc(32 / 0.65, 64 / 1.25, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return new THREE.CanvasTexture(c);
}

function normalizeTrafficClone(src: THREE.Object3D, targetLen: number, bodyTint: string) {
  const group = new THREE.Group();
  const cloned = src.clone(true);
  // Kenney Car Kit faces +Z -> rotate to -Z forward!
  cloned.rotation.y = Math.PI;
  const wheelNodes: THREE.Object3D[] = [];

  cloned.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const oldMat = mesh.material as THREE.MeshStandardMaterial;
      const m = oldMat.clone();
      if (m.map) {
        m.color = new THREE.Color('#ffffff').lerp(new THREE.Color(bodyTint), 0.25);
      } else {
        m.color = new THREE.Color(bodyTint);
      }
      m.roughness = 0.34;
      m.metalness = 0.25;
      m.envMapIntensity = 0.92;
      mesh.material = m;
    }
    if (/^wheel-/i.test(obj.name)) {
      wheelNodes.push(obj);
    }
  });

  const box = new THREE.Box3().setFromObject(cloned);
  const size = box.getSize(new THREE.Vector3());
  const scale = targetLen / Math.max(0.1, size.z);
  cloned.scale.setScalar(scale);
  cloned.updateMatrixWorld(true);
  const boxAfter = new THREE.Box3().setFromObject(cloned);
  cloned.position.y -= boxAfter.min.y;
  group.add(cloned);

  return { group, wheelNodes };
}

function TrafficCar({
  entity,
  gltfScene,
  shadowTex,
  neonStrength,
}: {
  entity: TrafficEntity;
  gltfScene: THREE.Object3D;
  shadowTex: THREE.CanvasTexture;
  neonStrength: number;
}) {
  const ref = useRef<THREE.Group>(null);
  const targetLen =
    entity.type === 'truck' ? 5.2 : entity.type === 'van' ? 4.9 : entity.type === 'suv' ? 4.7 : 4.35;

  const { group, wheelNodes } = useMemo(
    () => normalizeTrafficClone(gltfScene, targetLen, entity.color),
    [gltfScene, targetLen, entity.color]
  );

  const _samp = useMemo(
    () => ({
      s: 0,
      point: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      curvature: 0,
      curvatureY: 0,
      bankAngle: 0,
      isBridge: false,
      isTunnel: false,
    }),
    []
  );

  useFrame(() => {
    if (!ref.current) return;
    sampleTrack(entity.s, _samp);
    const wx = _samp.point.x + _samp.right.x * entity.d;
    const wy = _samp.point.y + _samp.right.y * entity.d;
    const wz = _samp.point.z + _samp.right.z * entity.d;
    ref.current.position.set(wx, wy, wz);
    const baseYaw = Math.atan2(-_samp.tangent.x, -_samp.tangent.z);
    ref.current.rotation.set(0, baseYaw + (entity.dir === -1 ? Math.PI : 0), 0);
    for (const w of wheelNodes) {
      w.rotation.x = entity.wheelSpin;
    }
  });

  const lightScale = neonStrength > 0.3 ? 3.5 : 1.6;

  return (
    <group ref={ref}>
      <primitive object={group} />
      {/* Grounded contact shadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <planeGeometry args={[2.3, targetLen * 1.1]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.78}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>
      {/* Front headlights */}
      <mesh position={[-0.64, 0.72, -targetLen * 0.48]}>
        <boxGeometry args={[0.32, 0.14, 0.06]} />
        <meshBasicMaterial color={new THREE.Color(1.0 * lightScale, 0.94 * lightScale, 0.8 * lightScale)} toneMapped={false} />
      </mesh>
      <mesh position={[0.64, 0.72, -targetLen * 0.48]}>
        <boxGeometry args={[0.32, 0.14, 0.06]} />
        <meshBasicMaterial color={new THREE.Color(1.0 * lightScale, 0.94 * lightScale, 0.8 * lightScale)} toneMapped={false} />
      </mesh>
      {/* Rear red taillights */}
      <mesh position={[-0.62, 0.76, targetLen * 0.48]}>
        <boxGeometry args={[0.36, 0.12, 0.06]} />
        <meshBasicMaterial color={new THREE.Color(1.4 * lightScale, 0.12, 0.14)} toneMapped={false} />
      </mesh>
      <mesh position={[0.62, 0.76, targetLen * 0.48]}>
        <boxGeometry args={[0.36, 0.12, 0.06]} />
        <meshBasicMaterial color={new THREE.Color(1.4 * lightScale, 0.12, 0.14)} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function TrafficSystem() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];

  const sedan = useGLTF(assetUrl('assets/traffic/sedan.glb'));
  const suv = useGLTF(assetUrl('assets/traffic/suv.glb'));
  const truck = useGLTF(assetUrl('assets/traffic/truck.glb'));
  const van = useGLTF(assetUrl('assets/traffic/van.glb'));
  const taxi = useGLTF(assetUrl('assets/traffic/taxi.glb'));

  const shadowTex = useMemo(() => makeSoftShadowTex(), []);

  const modelMap: Record<TrafficType, THREE.Object3D> = {
    sedan: sedan.scene,
    suv: suv.scene,
    truck: truck.scene,
    van: van.scene,
    taxi: taxi.scene,
  };

  return (
    <group name="traffic-system">
      {sim.traffic.map((t) => (
        <TrafficCar
          key={t.id}
          entity={t}
          gltfScene={modelMap[t.type]}
          shadowTex={shadowTex}
          neonStrength={preset.neonStrength}
        />
      ))}
    </group>
  );
}
