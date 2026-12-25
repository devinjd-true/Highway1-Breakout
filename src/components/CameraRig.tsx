import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { audioEngine } from '../game/audio';
import {
  resetPlayerToTrackCenter,
  stepSimulation,
  syncPlayerWorldTransform,
  type ControlInput,
} from '../game/simulation';
import { BRIDGE_SPAN, sampleTrack } from '../game/track';
import { spawnParticle } from '../game/simulation';
import { sim, useGameStore } from '../game/store';

declare global {
  interface Window {
    __GAME_DEBUG__?: {
      isReady: () => boolean;
      getState: () => Record<string, unknown>;
      setStage: (stage: string) => void;
    };
  }
}

export function CameraRig() {
  const { camera } = useThree();
  const keys = useRef<ControlInput>({
    throttle: false,
    brake: false,
    left: false,
    right: false,
    drift: false,
    nitro: false,
  });

  const smoothPos = useRef(new THREE.Vector3(6, 29, 8));
  const smoothLook = useRef(new THREE.Vector3(0, 27, 0));
  const smoothFov = useRef(54);
  const smoothRoll = useRef(0);
  const orbitAngle = useRef(0.55);

  useEffect(() => {
    const setKey = (code: string, down: boolean) => {
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          keys.current.throttle = down;
          break;
        case 'KeyS':
        case 'ArrowDown':
          keys.current.brake = down;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          keys.current.left = down;
          break;
        case 'KeyD':
        case 'ArrowRight':
          keys.current.right = down;
          break;
        case 'Space':
          keys.current.drift = down;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          keys.current.nitro = down;
          break;
        default:
          break;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      audioEngine.unlock();
      sim.freezeForStage = false;
      if (e.repeat) {
        setKey(e.code, true);
        return;
      }
      const st = useGameStore.getState();
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (st.phase === 'playing' || st.phase === 'paused') st.togglePause();
        return;
      }
      if (e.code === 'KeyC') {
        st.cycleCameraMode();
        return;
      }
      if (e.code === 'KeyR' && st.phase === 'playing') {
        resetPlayerToTrackCenter();
        return;
      }
      if (e.code === 'KeyM') {
        st.toggleMute();
        return;
      }
      setKey(e.code, true);
    };

    const onKeyUp = (e: KeyboardEvent) => setKey(e.code, false);
    const onBlur = () => {
      keys.current = { throttle: false, brake: false, left: false, right: false, drift: false, nitro: false };
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Sync mute flag with AudioEngine
  const muted = useGameStore((s) => s.muted);
  useEffect(() => {
    audioEngine.setMuted(muted);
  }, [muted]);

  // Register deterministic debug/screenshot staging hook for Playwright visual self-critique
  useEffect(() => {
    syncPlayerWorldTransform();
    useGameStore.getState().setAssetsReady(true);

    window.__GAME_DEBUG__ = {
      isReady: () => useGameStore.getState().assetsReady,
      getState: () => {
        const st = useGameStore.getState();
        return {
          phase: st.phase,
          carId: st.carId,
          paintId: st.paintId,
          timeOfDay: st.timeOfDay,
          s: sim.s,
          d: sim.d,
          speedKmh: Math.round(sim.speed * 3.6),
          wantedStars: sim.wantedStars,
        };
      },
      setStage: (stage: string) => {
        const st = useGameStore.getState();
        st.setStageCameraOverride(null);
        // Helper to push HUD cleanly for screenshots
        const pushHud = () => {
          const sp = sampleTrack(sim.s);
          st.setHud({
            ...st.hud,
            speedKmh: Math.round(sim.speed * 3.6),
            gear: sim.gear,
            rpm: sim.rpm,
            nitro: Math.round(sim.nitro),
            isNitro: sim.isNitro,
            isDrifting: sim.isDrifting,
            timeLeft: sim.timeLeft,
            checkpointIndex: sim.checkpointIndex,
            distanceLeftM: Math.max(0, Math.round(4900 - sim.s)),
            progress: Math.min(1, Math.max(0, sim.s / 4900)),
            wantedStars: sim.wantedStars,
            wantedFlash: true,
            score: sim.score,
            skillChainScore: Math.round(sim.skillChainScore),
            skillMultiplier: sim.skillMultiplier,
            skillTimerNorm: 0.78,
            activeSkillLabel: sim.activeSkillLabel,
            playerX: sp.point.x + sp.right.x * sim.d,
            playerZ: sp.point.z + sp.right.z * sim.d,
            playerHeading: sim.worldHeading,
            policeBlips: sim.police
              .filter((p) => p.active)
              .map((p) => {
                const ps = sampleTrack(p.s);
                return {
                  x: ps.point.x + ps.right.x * p.d,
                  z: ps.point.z + ps.right.z * p.d,
                  isRoadblock: p.isRoadblock,
                };
              }),
          });
        };

        if (stage === 'garage') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari');
          st.setPaintId('rosso');
          st.setPhase('garage');
          sim.s = 12;
          sim.d = 1.6;
          sim.speed = 0;
          sim.yaw = -0.22;
          sim.slipAngle = 0;
          sim.steerAngle = 0.28;
          sim.isDrifting = false;
          sim.isNitro = false;
          sim.isBraking = false;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          const wx = sim.worldPos[0];
          const wy = sim.worldPos[1];
          const wz = sim.worldPos[2];
          st.setStageCameraOverride({
            active: true,
            pos: [wx + 4.1, wy + 1.32, wz - 4.35],
            lookAt: [wx - 0.65, wy + 0.65, wz + 0.1],
            fov: 38,
          });
        } else if (stage === 'sunset-curve') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari');
          st.setPaintId('rosso');
          st.setPhase('playing');
          sim.s = 535;
          sim.d = 2.4;
          sim.speed = 66;
          sim.gear = 5;
          sim.rpm = 0.84;
          sim.yaw = 0.04;
          sim.slipAngle = -0.05;
          sim.steerAngle = 0.12;
          sim.isDrifting = false;
          sim.isNitro = false;
          sim.isBraking = false;
          sim.wantedStars = 2;
          sim.chainBrokenTimer = 0;
          sim.skillChainScore = 1480;
          sim.skillMultiplier = 2.5;
          sim.activeSkillLabel = '极速突围';
          sim.police[0].active = true;
          sim.police[0].s = sim.s - 20;
          sim.police[0].d = -1.6;
          sim.police[1].active = false;
          sim.police[2].active = false;
          sim.police[3].active = false;
          sim.police[4].active = false;
          sim.traffic[0].s = sim.s + 26;
          sim.traffic[0].d = -1.9;
          sim.traffic[1].s = sim.s + 44;
          sim.traffic[1].d = 5.7;
          sim.nearestPoliceActive = [false, false];
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushHud();
        } else if (stage === 'bixby-bridge') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari');
          st.setPaintId('rosso');
          st.setPhase('playing');
          const bridgeMid = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;
          sim.s = bridgeMid - 12;
          sim.d = 2.1;
          sim.speed = 70;
          sim.gear = 5;
          sim.rpm = 0.85;
          sim.isDrifting = false;
          sim.isNitro = false;
          sim.wantedStars = 2;
          sim.chainBrokenTimer = 0;
          sim.skillChainScore = 2100;
          sim.skillMultiplier = 2.8;
          sim.activeSkillLabel = '比克斯比大桥';
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          const bCenter = sampleTrack(bridgeMid);
          st.setStageCameraOverride({
            active: true,
            // Dramatic coastal panorama overlooking open canyon cove, white parabolic arch, surf & sunset!
            pos: [bCenter.point.x - 165, bCenter.point.y - 12, bCenter.point.z + 115],
            lookAt: [bCenter.point.x + 8, bCenter.point.y - 14, bCenter.point.z - 8],
            fov: 45,
          });
          pushHud();
        } else if (stage === 'drift-nitro') {
          st.setTimeOfDay('sunset');
          st.setCarId('gtr');
          st.setPaintId('pacific');
          st.setPhase('playing');
          sim.s = 690;
          sim.d = 1.6;
          sim.speed = 78;
          sim.gear = 5;
          sim.rpm = 0.94;
          sim.yaw = 0.1;
          sim.slipAngle = 0.36;
          sim.steerAngle = 0.36;
          sim.roll = -0.068;
          sim.pitch = 0.036;
          sim.isDrifting = true;
          sim.isNitro = true;
          sim.isBraking = true;
          sim.nitro = 68;
          sim.wantedStars = 3;
          sim.chainBrokenTimer = 0;
          sim.skillChainScore = 3650;
          sim.skillMultiplier = 3.8;
          sim.activeSkillLabel = '极限漂移';
          sim.police[0].active = false;
          sim.police[1].active = false;
          sim.police[2].active = false;
          sim.police[3].active = false;
          sim.police[4].active = false;
          sim.nearestPoliceActive = [false, false];
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          // Seed visible tire smoke & skid trail for action frame
          sim.skidLeft = [];
          sim.skidRight = [];
          for (let i = 0; i < sim.particles.length; i++) sim.particles[i].active = false;
          for (let k = 14; k >= 0; k--) {
            const ps = sampleTrack(sim.s - k * 1.35);
            const h = Math.atan2(-ps.tangent.x, -ps.tangent.z) + 0.28;
            const cH = Math.cos(h);
            const sH = Math.sin(h);
            const cx = ps.point.x + ps.right.x * (sim.d + k * 0.05);
            const cy = ps.point.y + 0.04;
            const cz = ps.point.z + ps.right.z * (sim.d + k * 0.05);
            sim.skidLeft.push({ x: cx - cH * 0.86, y: cy, z: cz + sH * 0.86, rx: cH, rz: -sH, alpha: 0.78 });
            sim.skidRight.push({ x: cx + cH * 0.86, y: cy, z: cz - sH * 0.86, rx: cH, rz: -sH, alpha: 0.78 });
            if (k < 9) {
              spawnParticle('smoke', cx - cH * 0.9, cy + 0.35, cz + sH * 0.9, 0.0, 0.0, 0.0, 0.85 + k * 0.16, 10);
              spawnParticle('smoke', cx + cH * 0.9, cy + 0.35, cz - sH * 0.9, 0.0, 0.0, 0.0, 0.85 + k * 0.16, 10);
            }
          }
          pushHud();
        } else if (stage === 'neon-police') {
          st.setTimeOfDay('neon');
          st.setCarId('muscle');
          st.setPaintId('pearl');
          st.setPhase('playing');
          sim.s = 3600;
          sim.d = 1.6;
          sim.speed = 82;
          sim.gear = 6;
          sim.rpm = 0.89;
          sim.yaw = -0.02;
          sim.slipAngle = -0.08;
          sim.steerAngle = -0.14;
          sim.isDrifting = false;
          sim.isNitro = true;
          sim.isBraking = false;
          sim.wantedStars = 5;
          sim.chainBrokenTimer = 0;
          sim.skillChainScore = 6200;
          sim.skillMultiplier = 5.0;
          sim.activeSkillLabel = '极速突围';
          sim.skidLeft = [];
          sim.skidRight = [];
          for (let i = 0; i < sim.particles.length; i++) sim.particles[i].active = false;
          // Move any stray traffic out of the hero police pursuit frame
          for (const tr of sim.traffic) {
            if (tr.s > sim.s - 50 && tr.s < sim.s + 90) {
              tr.s = sim.s + 140 + tr.id * 8;
            }
          }
          // Frame two black-and-white CHP cruisers tightly flanking left & right behind player!
          sim.police[0].active = true;
          sim.police[0].isRoadblock = false;
          sim.police[0].s = sim.s - 5.6;
          sim.police[0].d = -2.6;
          sim.police[0].yaw = 0.04;
          sim.police[0].strobePhase = 1.2; // crimson peak
          sim.police[1].active = true;
          sim.police[1].isRoadblock = false;
          sim.police[1].s = sim.s - 6.8;
          sim.police[1].d = 5.1;
          sim.police[1].yaw = -0.04;
          sim.police[1].strobePhase = 4.6; // electric blue peak
          sim.police[2].active = true;
          sim.police[2].isRoadblock = false;
          sim.police[2].s = sim.s + 42;
          sim.police[2].d = -1.9;
          sim.police[3].active = false;
          sim.police[4].active = true;
          sim.police[4].isRoadblock = true;
          sim.police[4].s = sim.s + 95;
          sim.police[4].d = -2.8;
          sim.police[4].roadblockAngle = 0.42;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          const p0 = sampleTrack(sim.police[0].s);
          const p1 = sampleTrack(sim.police[1].s);
          sim.nearestPoliceActive = [true, true];
          sim.nearestPolicePos[0] = [p0.point.x + p0.right.x * sim.police[0].d, p0.point.y + 1.9, p0.point.z + p0.right.z * sim.police[0].d];
          sim.nearestPolicePos[1] = [p1.point.x + p1.right.x * sim.police[1].d, p1.point.y + 1.9, p1.point.z + p1.right.z * sim.police[1].d];
          sim.nearestPoliceStrobe = [1, 1];
          // Pull chase camera slightly back & elevated so flanking cruisers + player car + roadblock all fit cleanly!
          const spNow = sampleTrack(sim.s);
          const bH = Math.atan2(-spNow.tangent.x, -spNow.tangent.z);
          st.setStageCameraOverride({
            active: true,
            pos: [
              sim.worldPos[0] + Math.sin(bH) * 14.5 + spNow.right.x * 0.4,
              sim.worldPos[1] + 3.4,
              sim.worldPos[2] + Math.cos(bH) * 14.5 + spNow.right.z * 0.4,
            ],
            lookAt: [
              sim.worldPos[0] - Math.sin(bH) * 16,
              sim.worldPos[1] + 1.0,
              sim.worldPos[2] - Math.cos(bH) * 16,
            ],
            fov: 60,
          });
          pushHud();
        } else if (stage === 'pause-menu') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari');
          st.setPaintId('sunset');
          st.setPhase('paused');
          sim.s = 535;
          sim.d = 2.1;
          sim.speed = 62;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushHud();
        }
      },
    };
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const st = useGameStore.getState();

    // Simulation ticks strictly while playing and NOT frozen for screenshot staging
    if (st.phase === 'playing' && !sim.freezeForStage) {
      stepSimulation(dt, keys.current);
      audioEngine.update(dt, true);
    } else {
      audioEngine.update(dt, false);
      syncPlayerWorldTransform();
    }

    const persp = camera as THREE.PerspectiveCamera;

    // 1) Explicit snapshot/debug camera override
    if (st.stageCameraOverride?.active) {
      const ov = st.stageCameraOverride;
      persp.position.set(...ov.pos);
      persp.lookAt(...ov.lookAt);
      if (ov.fov && Math.abs(persp.fov - ov.fov) > 0.1) {
        persp.fov = ov.fov;
        persp.updateProjectionMatrix();
      }
      return;
    }

    // 2) Live 3D Garage showcase orbit highlighting clearcoat & Pacific sunset
    if (st.phase === 'garage') {
      orbitAngle.current += dt * 0.14;
      const wx = sim.worldPos[0];
      const wy = sim.worldPos[1];
      const wz = sim.worldPos[2];
      const radius = 5.4;
      const a = 0.65 + Math.sin(orbitAngle.current) * 0.55;
      smoothPos.current.set(wx + Math.sin(a) * radius, wy + 1.45, wz - Math.cos(a) * radius);
      smoothLook.current.set(wx, wy + 0.72, wz + 0.25);
      persp.position.copy(smoothPos.current);
      persp.lookAt(smoothLook.current);
      if (Math.abs(persp.fov - 42) > 0.1) {
        persp.fov = 42;
        persp.updateProjectionMatrix();
      }
      return;
    }

    // 3) Finished / Timeout slow victory orbit
    if (st.phase === 'finished' || st.phase === 'failed') {
      orbitAngle.current += dt * 0.35;
      const wx = sim.worldPos[0];
      const wy = sim.worldPos[1];
      const wz = sim.worldPos[2];
      persp.position.set(
        wx + Math.cos(orbitAngle.current) * 7.2,
        wy + 2.4,
        wz + Math.sin(orbitAngle.current) * 7.2
      );
      persp.lookAt(wx, wy + 0.9, wz);
      return;
    }

    // 4) Dynamic Spring-Damped Pursuit Cameras (Horizon / Chase / Hood)
    const wx = sim.worldPos[0];
    const wy = sim.worldPos[1];
    const wz = sim.worldPos[2];
    const h = sim.worldHeading - sim.slipAngle * 0.52;
    const sinH = Math.sin(h);
    const cosH = Math.cos(h);

    const speedRatio = THREE.MathUtils.clamp(sim.speed / 95, 0, 1.25);
    const mode = st.cameraMode;
    const dist = mode === 'horizon' ? 6.1 + speedRatio * 0.75 : mode === 'chase' ? 4.9 + speedRatio * 0.55 : -0.65;
    const height = mode === 'horizon' ? 2.08 + speedRatio * 0.2 : mode === 'chase' ? 1.72 : 1.06;
    const lookAhead = mode === 'hood' ? 26 : 14;

    const desiredPos = new THREE.Vector3(wx + sinH * dist, wy + height, wz + cosH * dist);
    const desiredLook = new THREE.Vector3(wx - sinH * lookAhead, wy + (mode === 'hood' ? 0.96 : 1.05), wz - cosH * lookAhead);

    if (st.phase === 'paused' || sim.snapCamera) {
      smoothPos.current.copy(desiredPos);
      smoothLook.current.copy(desiredLook);
      sim.snapCamera = false;
    } else {
      const followRate = 1 - Math.exp(-dt * (mode === 'hood' ? 24 : 9.5));
      smoothPos.current.lerp(desiredPos, followRate);
      smoothLook.current.lerp(desiredLook, followRate * 1.15);
    }

    // Collision camera shake
    const shake = sim.cameraShake * 0.42;
    const sx = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;
    const sy = shake > 0.01 ? (Math.random() - 0.5) * shake : 0;

    persp.position.set(smoothPos.current.x + sx, smoothPos.current.y + sy, smoothPos.current.z);
    persp.lookAt(smoothLook.current);

    // Subtle corner Dutch Roll
    const targetRoll = mode === 'hood' ? sim.roll * 0.5 : THREE.MathUtils.clamp(-sim.steerAngle * 0.065 * speedRatio, -0.042, 0.042);
    smoothRoll.current = THREE.MathUtils.lerp(smoothRoll.current, targetRoll, 1 - Math.exp(-dt * 8));
    persp.rotation.z += smoothRoll.current;

    // Cinematic speed / Nitro FOV pull-back
    const baseFov = mode === 'hood' ? 68 : 56;
    const targetFov = baseFov + speedRatio * 11 + (sim.isNitro ? 7 : 0);
    smoothFov.current = sim.snapCamera
      ? targetFov
      : THREE.MathUtils.lerp(smoothFov.current, targetFov, 1 - Math.exp(-dt * 6));
    if (Math.abs(persp.fov - smoothFov.current) > 0.05) {
      persp.fov = smoothFov.current;
      persp.updateProjectionMatrix();
    }
  });

  return null;
}
