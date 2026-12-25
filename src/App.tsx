import { Suspense, useEffect } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { assetUrl } from './types/contracts';
import { loadManifests, useGameStore } from './store/gameStore';
import {
  CoastalTowns,
  CoastalWorld,
  PacificOcean,
  SantaMonicaPier,
  SkyAndLighting,
} from './world';
import { PlayerCar } from './gameplay/PlayerCar';
import { TrafficSystem } from './gameplay/TrafficSystem';
import { PoliceSystem } from './gameplay/PoliceSystem';
import { PedestrianSystem } from './gameplay/PedestrianSystem';
import { EffectsSystem } from './gameplay/EffectsSystem';
import { CameraRig } from './gameplay/CameraRig';
import { GarageOverlay } from './ui/GarageOverlay';
import { HUD } from './ui/HUD';
import { PauseMenu } from './ui/PauseMenu';
import './ui/styles.css';

// Initialize Draco WASM decoder path early before any GLB loads
useGLTF.setDecoderPath(assetUrl('assets/draco/'));

function GameScene() {
  useEffect(() => {
    useGLTF.setDecoderPath(assetUrl('assets/draco/'));
    void loadManifests();
  }, []);

  return (
    <Canvas
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ fov: 54, near: 0.25, far: 4800, position: [62, 22, -206] }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.NoToneMapping,
      }}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <SkyAndLighting />
      <PacificOcean />
      <Suspense fallback={null}>
        <CoastalWorld />
        <CoastalTowns />
        <SantaMonicaPier />
        <PedestrianSystem />
        <TrafficSystem />
        <PoliceSystem />
      </Suspense>
      <PlayerCar />
      <EffectsSystem />
      <CameraRig />
    </Canvas>
  );
}

export default function App() {
  const phase = useGameStore((s) => s.phase);

  return (
    <div className="app-root">
      <div className="canvas-layer">
        <GameScene />
      </div>

      {phase === 'garage' && <GarageOverlay />}
      {(phase === 'playing' || phase === 'paused') && <HUD />}
      {phase === 'paused' && <PauseMenu />}
    </div>
  );
}
