import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { CarId, GameDebugBridge, TimeOfDay } from '../types/contracts';
import {
  BRIDGE_SPAN,
  SANTA_MONICA,
  SPAWN_POINT,
  TELEPORT_SPOTS,
  getGroundHeight,
  projectToPCH,
  sampleTrack,
} from '../world/worldMap';
import { sim, useGameStore } from '../store/gameStore';
import { audioEngine } from '../audio/audioEngine';
import {
  resetPlayerToTrackCenter,
  stepSimulation,
  syncPlayerWorldTransform,
  triggerWantedFromPedestrianHit,
  type ControlInput,
} from './simulation';

// Dramatic low-slung Forza 3/4 front hero angle (fov: 35, height y + 1.15):
// Car sits cleanly RIGHT of the 276px left spec card, framing front grille + glowing DRLs +
// crisp readable front CA plate + Santa Monica Pier Ferris wheel & golden Pacific sunset behind!
const GARAGE_SHOWCASE_YAW = -2.52;
const GARAGE_CAM_BASE: [number, number, number] = [
  SPAWN_POINT.x + 7.55,
  SPAWN_POINT.y + 1.18,
  SPAWN_POINT.z + 2.05,
];
// Shifted slightly screen-LEFT (South +Z) of car center so full car + rear wheel clear left spec card & bottom-right DRIVE button!
const GARAGE_CAM_LOOK: [number, number, number] = [
  SPAWN_POINT.x - 0.18,
  SPAWN_POINT.y + 0.72,
  SPAWN_POINT.z + 1.25,
];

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

  const smoothPos = useRef(new THREE.Vector3(...GARAGE_CAM_BASE));
  const smoothLook = useRef(new THREE.Vector3(...GARAGE_CAM_LOOK));
  const smoothFov = useRef(35);
  const smoothRoll = useRef(0);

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
      keys.current = {
        throttle: false,
        brake: false,
        left: false,
        right: false,
        drift: false,
        nitro: false,
      };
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

  const muted = useGameStore((s) => s.muted);
  useEffect(() => {
    audioEngine.setMuted(muted);
  }, [muted]);

  // Deterministic Playwright / QA verification bridge strictly matching GameDebugBridge
  useEffect(() => {
    syncPlayerWorldTransform();
    useGameStore.getState().setAssetsReady(true);

    const pushDebugHud = () => {
      const st = useGameStore.getState();
      const activePolice = sim.police.filter((p) => p.active);
      st.setHud({
        speedKmh: Math.round(Math.abs(sim.speed) * 3.6),
        gear: sim.gear,
        rpm: sim.rpm,
        nitro: Math.round(sim.nitro),
        isNitro: sim.isNitro,
        isDrifting: sim.isDrifting,
        ignitionState: sim.ignitionState,
        wantedStars: sim.wantedStars,
        wantedFlash: true,
        isEscaping: sim.isEscaping,
        escapeTimer: sim.escapeTimer,
        wantedClearedTimer: sim.wantedClearedTimer,
        score: sim.score,
        skillChainScore: Math.round(sim.skillChainScore),
        skillMultiplier: sim.skillMultiplier,
        skillTimerNorm: 0.72,
        activeSkillLabel: sim.activeSkillLabel,
        chainBrokenFlash: 0,
        hitFlash: sim.hitFlash,
        zoneTitle: sim.zoneTitle,
        zoneSubtitle: sim.zoneSubtitle,
        zoneBannerAlpha: Math.min(1, sim.zoneBannerTimer / 0.8),
        playerX: sim.x,
        playerZ: sim.z,
        playerHeading: sim.worldHeading,
        activePoliceCount: activePolice.length,
        policeBlips: activePolice.map((p) => ({ x: p.x, z: p.z })),
      });
    };

    const bridge: GameDebugBridge = {
      isReady: () => useGameStore.getState().assetsReady,
      getState: () => {
        const st = useGameStore.getState();
        return {
          phase: st.phase,
          carId: st.carId,
          paintId: st.paintId,
          timeOfDay: st.timeOfDay,
          cameraMode: st.cameraMode,
          x: sim.x,
          y: sim.y,
          z: sim.z,
          speedKmh: Math.round(Math.abs(sim.speed) * 3.6),
          ignitionState: sim.ignitionState,
          rpm: sim.rpm,
          wantedStars: sim.wantedStars,
          isEscaping: sim.isEscaping,
          escapeTimer: sim.escapeTimer,
          wantedClearedTimer: sim.wantedClearedTimer,
          activePoliceCount: sim.police.filter((p) => p.active).length,
          zoneTitle: sim.zoneTitle,
        };
      },
      triggerPedHit: () => {
        sim.freezeForStage = false;
        triggerWantedFromPedestrianHit();
        pushDebugHud();
      },
      escapePolice: () => {
        sim.freezeForStage = false;
        sim.x = -20;
        sim.z = -4800;
        sim.sHint = projectToPCH(sim.x, sim.z).s;
        sim.y = getGroundHeight(sim.x, sim.z, sim.sHint);
        syncPlayerWorldTransform();
        pushDebugHud();
      },
      ignite: () => {
        sim.freezeForStage = false;
        sim.ignitionState = 'cranking';
        sim.ignitionDuration = 0.72;
        sim.ignitionTimer = sim.ignitionDuration;
        sim.ignitionAudioFired = true;
        sim.rpm = 0.72;
        pushDebugHud();
      },
      setTimeOfDay: (tod: TimeOfDay) => {
        useGameStore.getState().setTimeOfDay(tod);
      },
      setPaused: (paused: boolean) => {
        useGameStore.getState().setPhase(paused ? 'paused' : 'playing');
      },
      stepSim: (seconds: number) => {
        const total = Math.max(0.01, seconds);
        const steps = Math.max(1, Math.ceil(total / 0.05));
        const subDt = Math.min(0.05, total / steps);
        sim.freezeForStage = false;
        for (let i = 0; i < steps; i++) {
          stepSimulation(subDt, keys.current);
        }
        pushDebugHud();
      },
      setStage: (stage: string) => {
        const st = useGameStore.getState();
        st.setStageCameraOverride(null);

        if (stage.startsWith('car:')) {
          const cid = stage.slice(4) as CarId;
          st.setTimeOfDay('sunset');
          st.setCarId(cid);
          st.setPaintId(
            cid === 'datsun_240z'
              ? 'pacific'
              : cid === 'lamborghini_urus'
                ? 'sunset'
                : cid === 'bmw_m3_gtr'
                  ? 'pearl'
                  : cid === 'porsche_930_turbo'
                    ? 'obsidian'
                    : 'rosso'
          );
          st.setPhase('garage');
          sim.x = SPAWN_POINT.x;
          sim.y = SPAWN_POINT.y;
          sim.z = SPAWN_POINT.z;
          sim.yaw = GARAGE_SHOWCASE_YAW;
          sim.slipAngle = 0;
          sim.speed = 0;
          sim.rpm = 0;
          sim.ignitionState = 'off';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          // Dramatic low-slung Forza 3/4 front hero angle (fov 35, height y+1.15) right of left spec card!
          st.setStageCameraOverride({
            active: true,
            pos: [...GARAGE_CAM_BASE],
            lookAt: [...GARAGE_CAM_LOOK],
            fov: 35,
          });
          pushDebugHud();
        } else if (stage === 'spawn-plaza') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari_458');
          st.setPaintId('rosso');
          st.setPhase('playing');
          sim.x = SPAWN_POINT.x;
          sim.y = SPAWN_POINT.y;
          sim.z = SPAWN_POINT.z;
          sim.yaw = SPAWN_POINT.yaw;
          sim.slipAngle = 0;
          sim.speed = 0;
          sim.vx = 0;
          sim.vz = 0;
          sim.rpm = 0;
          sim.ignitionState = 'off';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.zoneTitle = 'SANTA MONICA';
          sim.zoneSubtitle = 'Ocean Ave · Santa Monica Pier';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          // Behind & slightly right-elevated showing Santa Monica Plaza, cafe, palms, PCH & unobstructed Pier Ferris wheel!
          st.setStageCameraOverride({
            active: true,
            pos: [sim.x + 9.4, sim.y + 3.9, sim.z + 5.8],
            lookAt: [
              SANTA_MONICA.pier.ferrisX * 0.35,
              sim.y + 2.2,
              SANTA_MONICA.pier.z + 10,
            ],
            fov: 58,
          });
          pushDebugHud();
        } else if (stage === 'ignition-startup') {
          st.setTimeOfDay('sunset');
          st.setPhase('playing');
          sim.x = SPAWN_POINT.x;
          sim.y = SPAWN_POINT.y;
          sim.z = SPAWN_POINT.z;
          sim.yaw = SPAWN_POINT.yaw;
          sim.slipAngle = 0;
          sim.speed = 0;
          sim.ignitionState = 'cranking';
          sim.ignitionDuration = 0.72;
          sim.ignitionTimer = 0.36;
          sim.rpm = 0.86;
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushDebugHud();
        } else if (stage === 'pch-wide') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari_458');
          st.setPaintId('rosso');
          st.setPhase('playing');
          const sp = sampleTrack(1375);
          sim.x = sp.point.x + sp.right.x * 6.5;
          sim.y = sp.point.y;
          sim.z = sp.point.z + sp.right.z * 6.5;
          sim.yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
          sim.slipAngle = 0;
          sim.speed = 54;
          sim.gear = 4;
          sim.rpm = 0.78;
          sim.ignitionState = 'running';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.zoneTitle = 'MALIBU COAST';
          sim.zoneSubtitle = 'Pacific Coast Highway · CA-1';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushDebugHud();
        } else if (stage === 'bixby-bridge') {
          st.setTimeOfDay('sunset');
          st.setCarId('porsche_911_4s');
          st.setPaintId('pearl');
          st.setPhase('playing');
          // Sample live BRIDGE_SPAN midpoint (laser-straight flat 400m arch!)
          const midS = (BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5;
          const sp = sampleTrack(midS);
          sim.x = sp.point.x + sp.right.x * 6.5;
          sim.y = sp.point.y;
          sim.z = sp.point.z + sp.right.z * 6.5;
          sim.yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
          sim.slipAngle = 0;
          sim.speed = 46;
          sim.gear = 4;
          sim.rpm = 0.7;
          sim.ignitionState = 'running';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.zoneTitle = 'BIXBY CREEK BRIDGE';
          sim.zoneSubtitle = 'Historic 1932 Arch · Elev 260 FT';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          // Dramatic West-South offshore panorama framing entire Art-Deco arch, deep canyon, sunset ocean & East Santa Lucia mountains!
          st.setStageCameraOverride({
            active: true,
            pos: [sp.point.x - 108, sp.point.y + 2, sp.point.z + 168],
            lookAt: [sp.point.x + 4, sp.point.y - 10, sp.point.z - 4],
            fov: 50,
          });
          pushDebugHud();
        } else if (stage === 'carmel-town') {
          st.setTimeOfDay('noon');
          st.setCarId('bmw_m3_gtr');
          st.setPaintId('pacific');
          st.setPhase('playing');
          const t = TELEPORT_SPOTS.carmel;
          sim.x = t.x;
          sim.y = t.y;
          sim.z = t.z;
          sim.yaw = t.yaw;
          sim.slipAngle = 0;
          sim.speed = 26;
          sim.gear = 3;
          sim.rpm = 0.56;
          sim.ignitionState = 'running';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.zoneTitle = 'CARMEL-BY-THE-SEA';
          sim.zoneSubtitle = 'Monterey Cypress Village';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushDebugHud();
        } else if (stage === 'police-pursuit') {
          st.setTimeOfDay('neon');
          st.setCarId('ferrari_458');
          st.setPaintId('rosso');
          st.setPhase('playing');
          sim.x = 46;
          sim.y = 18;
          sim.z = -515;
          sim.yaw = 0;
          sim.slipAngle = 0;
          sim.speed = 42;
          sim.gear = 3;
          sim.rpm = 0.82;
          sim.ignitionState = 'running';
          sim.wantedStars = 0;
          for (const p of sim.police) p.active = false;
          triggerWantedFromPedestrianHit();
          triggerWantedFromPedestrianHit();
          // Both active CHP BMW M5 interceptors VISIBLY ahead-flanking the Ferrari with intense red/blue strobes!
          sim.police[0].active = true;
          sim.police[0].x = 41.6;
          sim.police[0].y = 18;
          sim.police[0].z = -526.5;
          sim.police[0].yaw = 0;
          sim.police[0].strobePhase = Math.PI * 0.5; // blazing red

          sim.police[1].active = true;
          sim.police[1].x = 50.6;
          sim.police[1].y = 18;
          sim.police[1].z = -523.5;
          sim.police[1].yaw = 0;
          sim.police[1].strobePhase = -Math.PI * 0.5; // blazing blue

          sim.nearestPoliceActive = [true, true];
          sim.nearestPolicePos = [
            [41.6, 20.1, -526.5],
            [50.6, 20.1, -523.5],
          ];
          sim.nearestPoliceStrobe = [1, -1];
          sim.zoneTitle = 'SANTA MONICA';
          sim.zoneSubtitle = 'Ocean Ave · CHASE ACTIVE';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          pushDebugHud();
        } else if (stage === 'pause-menu') {
          st.setTimeOfDay('sunset');
          st.setCarId('ferrari_458');
          st.setPaintId('rosso');
          const sp = sampleTrack(1375);
          sim.x = sp.point.x + sp.right.x * 6.5;
          sim.y = sp.point.y;
          sim.z = sp.point.z + sp.right.z * 6.5;
          sim.yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
          sim.slipAngle = 0;
          sim.speed = 44;
          sim.gear = 4;
          sim.rpm = 0.72;
          sim.ignitionState = 'running';
          sim.wantedStars = 0;
          sim.isEscaping = false;
          for (const p of sim.police) p.active = false;
          sim.nearestPoliceActive = [false, false];
          sim.zoneTitle = 'MALIBU COAST';
          sim.zoneSubtitle = 'Pacific Coast Highway · CA-1';
          sim.zoneBannerTimer = 3.5;
          sim.freezeForStage = true;
          sim.snapCamera = true;
          syncPlayerWorldTransform();
          st.setPhase('paused');
          pushDebugHud();
        }
      },
    };

    window.__GAME_DEBUG__ = bridge;
  }, []);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const st = useGameStore.getState();

    stepSimulation(dt, keys.current);
    audioEngine.update(dt, st.phase === 'playing', st.carId);

    const persp = camera as THREE.PerspectiveCamera;
    if (st.stageCameraOverride?.active) {
      persp.position.set(...st.stageCameraOverride.pos);
      persp.lookAt(...st.stageCameraOverride.lookAt);
      if (st.stageCameraOverride.fov) persp.fov = st.stageCameraOverride.fov;
      persp.updateProjectionMatrix();
      return;
    }

    if (st.phase === 'garage') {
      if (!sim.freezeForStage) {
        sim.yaw = GARAGE_SHOWCASE_YAW;
        syncPlayerWorldTransform();
      }
      const sway = Math.sin(state.clock.elapsedTime * 0.25) * 0.45;
      const targetPos = new THREE.Vector3(
        GARAGE_CAM_BASE[0],
        GARAGE_CAM_BASE[1] + sway * 0.06,
        GARAGE_CAM_BASE[2] + sway * 0.4
      );
      const targetLook = new THREE.Vector3(...GARAGE_CAM_LOOK);
      const damp = 1 - Math.exp(-3.5 * dt);
      smoothPos.current.lerp(targetPos, damp);
      smoothLook.current.lerp(targetLook, damp);
      smoothFov.current = THREE.MathUtils.lerp(smoothFov.current, 35, dt * 4);
      persp.position.copy(smoothPos.current);
      persp.lookAt(smoothLook.current);
      persp.fov = smoothFov.current;
      persp.updateProjectionMatrix();
      return;
    }

    const px = sim.worldPos[0];
    const py = sim.worldPos[1];
    const pz = sim.worldPos[2];
    const h = sim.worldHeading;
    const fwdX = -Math.sin(h);
    const fwdZ = -Math.cos(h);

    const speedRatio = THREE.MathUtils.clamp(Math.abs(sim.speed) / 85, 0, 1.2);
    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();
    let targetFov = 60;

    if (st.cameraMode === 'hood') {
      targetPos.set(px + fwdX * 0.45, py + 1.38, pz + fwdZ * 0.45);
      targetLook.set(px + fwdX * 26, py + 1.12, pz + fwdZ * 26);
      targetFov = Math.min(76, 64 + speedRatio * 10 + (sim.isNitro ? 5 : 0));
    } else if (st.cameraMode === 'chase') {
      const dist = 6.2 + speedRatio * 0.9;
      targetPos.set(px - fwdX * dist, py + 2.35, pz - fwdZ * dist);
      targetLook.set(px + fwdX * 14, py + 1.0, pz + fwdZ * 14);
      targetFov = Math.min(72, 58 + speedRatio * 9 + (sim.isNitro ? 5 : 0));
    } else {
      const dist = 9.4 + speedRatio * 1.5 + (sim.isNitro ? 0.85 : 0);
      const height = 3.55 + speedRatio * 0.32;
      targetPos.set(px - fwdX * dist, py + height, pz - fwdZ * dist);
      targetLook.set(px + fwdX * 17, py + 1.25, pz + fwdZ * 17);
      targetFov = Math.min(74, 60 + speedRatio * 10 + (sim.isNitro ? 5 : 0));
    }

    if (sim.cameraShake > 0.01) {
      targetPos.x += (Math.random() - 0.5) * sim.cameraShake * 0.55;
      targetPos.y += (Math.random() - 0.5) * sim.cameraShake * 0.35;
    }

    if (sim.snapCamera) {
      smoothPos.current.copy(targetPos);
      smoothLook.current.copy(targetLook);
      smoothFov.current = targetFov;
      sim.snapCamera = false;
    } else {
      const damp = 1 - Math.exp(-8.5 * dt);
      smoothPos.current.lerp(targetPos, damp);
      smoothLook.current.lerp(targetLook, damp);
      smoothFov.current = THREE.MathUtils.lerp(
        smoothFov.current,
        targetFov,
        1 - Math.exp(-5 * dt)
      );
    }

    persp.position.copy(smoothPos.current);
    persp.lookAt(smoothLook.current);
    smoothRoll.current = THREE.MathUtils.lerp(
      smoothRoll.current,
      -sim.steerAngle * 0.035 * speedRatio,
      dt * 6
    );
    persp.rotation.z += smoothRoll.current;
    persp.fov = smoothFov.current;
    persp.updateProjectionMatrix();
  });

  return null;
}
