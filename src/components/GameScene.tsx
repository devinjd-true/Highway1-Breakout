import { Suspense, useEffect } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { initDracoDecoder } from '../game/assets';
import { SkyAndLighting } from './SkyAndLighting';
import { PacificOcean } from './PacificOcean';
import { CoastalWorld } from './CoastalWorld';
import { PlayerCar } from './PlayerCar';
import { TrafficSystem } from './TrafficSystem';
import { PoliceSystem } from './PoliceSystem';
import { EffectsSystem } from './EffectsSystem';
import { CameraRig } from './CameraRig';

export function GameScene() {
  useEffect(() => {
    initDracoDecoder();
  }, []);

  return (
    <Canvas
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ fov: 56, near: 0.25, far: 4500, position: [5, 29, 8] }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.NoToneMapping, // ACES Filmic handled once by EffectComposer
      }}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <SkyAndLighting />
      <PacificOcean />
      <Suspense fallback={null}>
        <CoastalWorld />
        <TrafficSystem />
        <PoliceSystem />
      </Suspense>
      <PlayerCar />
      <EffectsSystem />
      <CameraRig />
    </Canvas>
  );
}
