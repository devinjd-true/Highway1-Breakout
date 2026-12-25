import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { assetUrl } from '../game/assets';
import { sampleTrack } from '../game/track';
import { sim, type PoliceEntity } from '../game/store';

function makePoliceShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 64, 6, 32, 64, 48);
  grad.addColorStop(0, 'rgba(0,0,0,0.86)');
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

function PoliceUnit({
  entity,
  gltfScene,
  shadowTex,
}: {
  entity: PoliceEntity;
  gltfScene: THREE.Object3D;
  shadowTex: THREE.CanvasTexture;
}) {
  const ref = useRef<THREE.Group>(null);
  const redBarRef = useRef<THREE.MeshBasicMaterial>(null);
  const blueBarRef = useRef<THREE.MeshBasicMaterial>(null);

  const { group, wheelNodes } = useMemo(() => {
    const g = new THREE.Group();
    const cloned = gltfScene.clone(true);
    cloned.rotation.y = Math.PI;
    const wheels: THREE.Object3D[] = [];
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        m.color.set('#b4bac4');
        m.roughness = 0.48;
        m.metalness = 0.12;
        m.envMapIntensity = 0.48;
        mesh.material = m;
      }
      if (/^wheel-/i.test(obj.name)) wheels.push(obj);
    });
    const box = new THREE.Box3().setFromObject(cloned);
    const size = box.getSize(new THREE.Vector3());
    const scale = 4.6 / Math.max(0.1, size.z);
    cloned.scale.setScalar(scale);
    cloned.updateMatrixWorld(true);
    const bAfter = new THREE.Box3().setFromObject(cloned);
    cloned.position.y -= bAfter.min.y;
    g.add(cloned);
    return { group: g, wheelNodes: wheels };
  }, [gltfScene]);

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
    ref.current.visible = entity.active;
    if (!entity.active) return;

    sampleTrack(entity.s, _samp);
    const wx = _samp.point.x + _samp.right.x * entity.d;
    const wy = _samp.point.y + _samp.right.y * entity.d;
    const wz = _samp.point.z + _samp.right.z * entity.d;
    ref.current.position.set(wx, wy, wz);
    const baseYaw = Math.atan2(-_samp.tangent.x, -_samp.tangent.z);
    ref.current.rotation.set(
      0,
      baseYaw + (entity.isRoadblock ? entity.roadblockAngle + Math.PI * 0.5 : entity.yaw),
      0
    );

    for (const w of wheelNodes) w.rotation.x = entity.wheelSpin;

    const flash = Math.sin(entity.strobePhase);
    if (redBarRef.current) {
      redBarRef.current.color.setRGB(flash > 0 ? 5.2 : 0.45, flash > 0 ? 0.14 : 0.02, flash > 0 ? 0.25 : 0.04);
    }
    if (blueBarRef.current) {
      blueBarRef.current.color.setRGB(flash <= 0 ? 0.1 : 0.02, flash <= 0 ? 2.4 : 0.12, flash <= 0 ? 6.2 : 0.45);
    }
  });

  return (
    <group ref={ref} visible={entity.active}>
      <primitive object={group} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <planeGeometry args={[2.35, 4.95]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.82}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>
      {/* CHP-style LED roof strobe bar */}
      <mesh position={[-0.36, 1.72, 0.08]}>
        <boxGeometry args={[0.56, 0.14, 0.28]} />
        <meshBasicMaterial ref={redBarRef} color="#ff1744" toneMapped={false} />
      </mesh>
      <mesh position={[0.36, 1.72, 0.08]}>
        <boxGeometry args={[0.56, 0.14, 0.28]} />
        <meshBasicMaterial ref={blueBarRef} color="#00b0ff" toneMapped={false} />
      </mesh>
      {/* Bright front interceptor LEDs */}
      <mesh position={[-0.64, 0.72, -2.28]}>
        <boxGeometry args={[0.34, 0.14, 0.06]} />
        <meshBasicMaterial color={[2.8, 2.7, 2.3]} toneMapped={false} />
      </mesh>
      <mesh position={[0.64, 0.72, -2.28]}>
        <boxGeometry args={[0.34, 0.14, 0.06]} />
        <meshBasicMaterial color={[2.8, 2.7, 2.3]} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function PoliceSystem() {
  const policeGltf = useGLTF(assetUrl('assets/traffic/police.glb'));
  const shadowTex = useMemo(() => makePoliceShadowTex(), []);

  return (
    <group name="police-system">
      {sim.police.map((p) => (
        <PoliceUnit key={p.id} entity={p} gltfScene={policeGltf.scene} shadowTex={shadowTex} />
      ))}
    </group>
  );
}
