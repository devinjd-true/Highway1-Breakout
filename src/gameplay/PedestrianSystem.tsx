import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { sim } from '../store/gameStore';

function makePedShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const HAIR_COLORS = ['#1d1b1a', '#573b26', '#8a6c45', '#2c231c', '#b8945a'];

function PedFigure({
  index,
  shadowTex,
}: {
  index: number;
  shadowTex: THREE.CanvasTexture;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const armLPivot = useRef<THREE.Group>(null);
  const armRPivot = useRef<THREE.Group>(null);
  const legLPivot = useRef<THREE.Group>(null);
  const legRPivot = useRef<THREE.Group>(null);
  const ped = sim.pedestrians[index];

  useFrame(() => {
    const p = sim.pedestrians[index];
    const g = rootRef.current;
    if (!p || !g) return;
    g.position.set(p.x, p.y, p.z);
    if (p.knocked) {
      g.rotation.set(p.rotX, p.yaw, p.rotZ);
      if (armLPivot.current) armLPivot.current.rotation.x = -0.8;
      if (armRPivot.current) armRPivot.current.rotation.x = -0.5;
      if (legLPivot.current) legLPivot.current.rotation.x = 0.4;
      if (legRPivot.current) legRPivot.current.rotation.x = -0.4;
    } else {
      g.rotation.set(0, p.yaw, 0);
      const swing = Math.sin(p.walkPhase) * 0.44;
      if (armLPivot.current) armLPivot.current.rotation.x = swing;
      if (armRPivot.current) armRPivot.current.rotation.x = -swing;
      if (legLPivot.current) legLPivot.current.rotation.x = -swing * 0.85;
      if (legRPivot.current) legRPivot.current.rotation.x = swing * 0.85;
    }
  });

  if (!ped) return null;
  const hairColor = HAIR_COLORS[index % HAIR_COLORS.length];

  return (
    <group ref={rootRef} position={[ped.x, ped.y, ped.z]}>
      {/* Soft feathered contact shadow disc */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.92, 0.92]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.75}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Left leg pivoting at hip */}
      <group ref={legLPivot} position={[-0.105, 0.80, 0]}>
        <mesh position={[0, -0.35, 0]} castShadow>
          <boxGeometry args={[0.135, 0.68, 0.14]} />
          <meshStandardMaterial color={ped.pantsColor} roughness={0.92} />
        </mesh>
        <mesh position={[0, -0.73, -0.035]} castShadow>
          <boxGeometry args={[0.14, 0.10, 0.22]} />
          <meshStandardMaterial color="#1f2126" roughness={0.86} />
        </mesh>
      </group>

      {/* Right leg pivoting at hip */}
      <group ref={legRPivot} position={[0.105, 0.80, 0]}>
        <mesh position={[0, -0.35, 0]} castShadow>
          <boxGeometry args={[0.135, 0.68, 0.14]} />
          <meshStandardMaterial color={ped.pantsColor} roughness={0.92} />
        </mesh>
        <mesh position={[0, -0.73, -0.035]} castShadow>
          <boxGeometry args={[0.14, 0.10, 0.22]} />
          <meshStandardMaterial color="#1f2126" roughness={0.86} />
        </mesh>
      </group>

      {/* Torso */}
      <mesh position={[0, 1.09, 0]} castShadow>
        <boxGeometry args={[0.37, 0.58, 0.21]} />
        <meshStandardMaterial color={ped.shirtColor} roughness={0.86} />
      </mesh>

      {/* Left arm pivoting at shoulder */}
      <group ref={armLPivot} position={[-0.245, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <boxGeometry args={[0.105, 0.44, 0.105]} />
          <meshStandardMaterial color={ped.shirtColor} roughness={0.86} />
        </mesh>
        <mesh position={[0, -0.47, 0]}>
          <sphereGeometry args={[0.055, 8, 8]} />
          <meshStandardMaterial color={ped.skinColor} roughness={0.78} />
        </mesh>
      </group>

      {/* Right arm pivoting at shoulder */}
      <group ref={armRPivot} position={[0.245, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <boxGeometry args={[0.105, 0.44, 0.105]} />
          <meshStandardMaterial color={ped.shirtColor} roughness={0.86} />
        </mesh>
        <mesh position={[0, -0.47, 0]}>
          <sphereGeometry args={[0.055, 8, 8]} />
          <meshStandardMaterial color={ped.skinColor} roughness={0.78} />
        </mesh>
      </group>

      {/* Head + hair cap */}
      <mesh position={[0, 1.56, 0]} castShadow>
        <sphereGeometry args={[0.155, 10, 10]} />
        <meshStandardMaterial color={ped.skinColor} roughness={0.78} />
      </mesh>
      <mesh position={[0, 1.635, 0.01]}>
        <sphereGeometry args={[0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.56]} />
        <meshStandardMaterial color={hairColor} roughness={0.9} />
      </mesh>
    </group>
  );
}

export function PedestrianSystem() {
  const shadowTex = useMemo(() => makePedShadowTexture(), []);

  return (
    <group name="pedestrians">
      {sim.pedestrians.map((p) => (
        <PedFigure key={p.id} index={p.id} shadowTex={shadowTex} />
      ))}
    </group>
  );
}
