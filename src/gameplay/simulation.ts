import * as THREE from 'three';
import type { CarManifestItem } from '../types/contracts';
import {
  LANE_CENTERS,
  PEDESTRIAN_PATHS,
  TOWN_BUILDINGS,
  TRACK_MAX_S,
  getGroundHeight,
  getZoneAt,
  projectToPCH,
  resolveWorldCollisions,
  sampleTrack,
} from '../world/worldMap';
import {
  MAX_PARTICLES,
  MAX_SKID_SEGMENTS,
  resetPlayerToSpawn,
  sim,
  useGameStore,
} from '../store/gameStore';

export interface ControlInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
  nitro: boolean;
}

const GEAR_RATIOS = [0, 0.22, 0.37, 0.54, 0.72, 0.87, 1.05];

const FALLBACK_SPECS: CarManifestItem['specs'] = {
  hp: 562,
  topSpeedKmh: 325,
  topSpeedMs: 91,
  accel: 94,
  drift: 88,
  handling: 96,
  mass: 1.0,
  accelRate: 25.0,
  brakeRate: 44,
  grip: 12.2,
  driftGrip: 4.6,
  nitroBonus: 18,
};

const FALLBACK_EXHAUST: [number, number, number][] = [
  [-0.14, 0.34, 2.22],
  [0.0, 0.34, 2.23],
  [0.14, 0.34, 2.22],
];

function getActiveCar(store: ReturnType<typeof useGameStore.getState>): {
  specs: CarManifestItem['specs'];
  exhaustOffsets: [number, number, number][];
} {
  const found =
    store.carsManifest.find((c) => c.id === store.carId) ?? store.carsManifest[0];
  return {
    specs: found?.specs ?? FALLBACK_SPECS,
    exhaustOffsets:
      found && found.exhaustOffsets.length > 0 ? found.exhaustOffsets : FALLBACK_EXHAUST,
  };
}

export function spawnParticle(
  kind: 'smoke' | 'spark',
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  size: number,
  maxLife: number
): void {
  const p = sim.particles[sim.particleCursor];
  sim.particleCursor = (sim.particleCursor + 1) % MAX_PARTICLES;
  p.active = true;
  p.kind = kind;
  p.x = x;
  p.y = y;
  p.z = z;
  p.vx = vx;
  p.vy = vy;
  p.vz = vz;
  p.size = size;
  p.life = maxLife;
  p.maxLife = maxLife;
}

function spawnSparkBurst(x: number, y: number, z: number, count: number, baseSpeed = 8): void {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = baseSpeed * (0.45 + Math.random() * 0.9);
    spawnParticle(
      'spark',
      x + (Math.random() - 0.5) * 0.4,
      y + 0.15 + Math.random() * 0.35,
      z + (Math.random() - 0.5) * 0.4,
      Math.cos(a) * sp + sim.vx * 0.25,
      2.5 + Math.random() * 5.2,
      Math.sin(a) * sp + sim.vz * 0.25,
      0.55 + Math.random() * 0.45,
      0.22 + Math.random() * 0.25
    );
  }
}

function awardSkill(label: string, points: number, nitroGain: number, multBump = 0.08): void {
  if (sim.chainBrokenTimer > 0.2) return;
  sim.skillChainScore += points;
  sim.skillMultiplier = Math.min(5.0, sim.skillMultiplier + multBump);
  sim.skillTimer = sim.skillMaxTimer;
  sim.activeSkillLabel = label;
  sim.nitro = Math.min(100, sim.nitro + nitroGain);
}

function bankSkillChain(): void {
  if (sim.skillChainScore > 0) {
    sim.score += Math.round(sim.skillChainScore * sim.skillMultiplier);
    sim.skillChainScore = 0;
    sim.skillMultiplier = 1.0;
    sim.activeSkillLabel = '';
  }
}

function breakSkillChain(): void {
  if (sim.skillChainScore > 20) sim.chainBrokenTimer = 1.1;
  sim.skillChainScore = 0;
  sim.skillMultiplier = 1.0;
  sim.skillTimer = 0;
  sim.activeSkillLabel = '';
}

export function resetPlayerToTrackCenter(): void {
  resetPlayerToSpawn(true);
}

export function syncPlayerWorldTransform(): void {
  sim.worldPos[0] = sim.x;
  sim.worldPos[1] = sim.y;
  sim.worldPos[2] = sim.z;
  sim.worldHeading = sim.yaw + sim.slipAngle;
}

function lineBlockedByBuilding(x0: number, z0: number, x1: number, z1: number): boolean {
  for (const b of TOWN_BUILDINGS) {
    for (const t of [0.25, 0.5, 0.75]) {
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      if (px > b.minX && px < b.maxX && pz > b.minZ && pz < b.maxZ) return true;
    }
  }
  return false;
}

export function triggerWantedFromPedestrianHit(): void {
  sim.pedsStruck++;
  sim.wantedStars = Math.min(5, Math.max(1, sim.wantedStars + 1));
  sim.isEscaping = false;
  sim.escapeTimer = 10.0;
  sim.wantedClearedTimer = 0;
  sim.pedHitTrigger = true;

  // Spawn ONLY the needed number of CHP M5 interceptors (1..4)
  const targetCount = Math.min(4, sim.wantedStars);
  let active = sim.police.filter((p) => p.active).length;
  for (const p of sim.police) {
    if (active >= targetCount) break;
    if (p.active) continue;
    p.active = true;
    const ang = sim.yaw + Math.PI + (p.id % 2 === 0 ? -0.45 : 0.45);
    const spawnDist = 52 + p.id * 16;
    p.x = sim.x - Math.sin(ang) * spawnDist;
    p.z = sim.z - Math.cos(ang) * spawnDist;
    p.y = getGroundHeight(p.x, p.z, sim.sHint);
    p.yaw = sim.yaw;
    p.speed = 22;
    p.vx = -Math.sin(p.yaw) * 22;
    p.vz = -Math.cos(p.yaw) * 22;
    active++;
  }
}

function updatePedestrians(dt: number): void {
  for (const ped of sim.pedestrians) {
    const path = PEDESTRIAN_PATHS[ped.pathIndex];
    if (!path) continue;

    if (ped.knocked) {
      ped.knockTimer -= dt;
      ped.vy -= 21 * dt;
      ped.x += ped.vx * dt;
      ped.y = Math.max(getGroundHeight(ped.x, ped.z, sim.sHint), ped.y + ped.vy * dt);
      ped.z += ped.vz * dt;
      ped.rotX += dt * 7;
      ped.rotZ += dt * 5;
      if (ped.knockTimer <= 0) {
        ped.knocked = false;
        ped.rotX = 0;
        ped.rotZ = 0;
        ped.t = Math.random() * 0.8 + 0.1;
        ped.x = path.x0 + (path.x1 - path.x0) * ped.t;
        ped.z = path.z0 + (path.z1 - path.z0) * ped.t;
        ped.y = path.y;
      }
      continue;
    }

    const segLen = Math.max(1, Math.hypot(path.x1 - path.x0, path.z1 - path.z0));
    ped.t += (ped.speed / segLen) * ped.dir * dt;
    if (ped.t >= 0.96) {
      ped.t = 0.96;
      ped.dir = -1;
    } else if (ped.t <= 0.04) {
      ped.t = 0.04;
      ped.dir = 1;
    }

    ped.x = path.x0 + (path.x1 - path.x0) * ped.t;
    ped.z = path.z0 + (path.z1 - path.z0) * ped.t;
    ped.y = path.y;
    ped.yaw = Math.atan2(-(path.x1 - path.x0) * ped.dir, -(path.z1 - path.z0) * ped.dir);
    ped.walkPhase += dt * (4.8 + ped.speed * 1.4);

    // Pedestrian <-> Player collision -> STRICT sole trigger for initial GTA Wanted Stars!
    const dx = ped.x - sim.x;
    const dz = ped.z - sim.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 2.25 && Math.abs(sim.speed) > 2.2) {
      ped.knocked = true;
      ped.knockTimer = 6.5;
      const spd = Math.max(8, Math.abs(sim.speed) * 0.72);
      const nx = dx / Math.max(0.1, dist);
      const nz = dz / Math.max(0.1, dist);
      ped.vx = nx * spd + sim.vx * 0.35;
      ped.vz = nz * spd + sim.vz * 0.35;
      ped.vy = 6.2 + Math.min(6, spd * 0.25);
      sim.cameraShake = Math.max(sim.cameraShake, 0.34);
      sim.hitFlash = 0.45;
      sim.impactTrigger = 0.5;
      spawnSparkBurst(ped.x, ped.y + 0.5, ped.z, 6, 5);
      breakSkillChain();
      triggerWantedFromPedestrianHit();
    }
  }
}

function updatePoliceAI(dt: number, playerTopSpeedMs: number): void {
  // ZERO police while wantedStars === 0
  if (sim.wantedStars <= 0) {
    for (const p of sim.police) p.active = false;
    sim.nearestPoliceActive = [false, false];
    sim.isEscaping = false;
    sim.escapeTimer = 10.0;
    return;
  }

  // Police top speed strictly capped at 65%–74% of player car's top speed!
  const speedFraction = THREE.MathUtils.clamp(0.63 + sim.wantedStars * 0.022, 0.65, 0.74);
  const policeMaxSpeed = playerTopSpeedMs * speedFraction;
  let anySeeingPlayer = false;
  const activeList: { p: (typeof sim.police)[number]; dist: number }[] = [];

  for (const p of sim.police) {
    if (!p.active) continue;
    p.hitCooldown = Math.max(0, p.hitCooldown - dt);
    p.strobePhase += dt * (9.0 + sim.wantedStars * 1.2);

    const dx = sim.x - p.x;
    const dz = sim.z - p.z;
    const dist = Math.hypot(dx, dz);
    const occluded = dist > 72 && lineBlockedByBuilding(p.x, p.z, sim.x, sim.z);
    if (dist < 135 && !occluded) anySeeingPlayer = true;

    // Gentle steering toward player with capped speed & looser turn rate (player can juke into alleys!)
    const desiredYaw = Math.atan2(-dx, -dz);
    let diff = desiredYaw - p.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    p.yaw += THREE.MathUtils.clamp(diff, -dt * 1.75, dt * 1.75);

    const targetSpd = dist < 12 ? Math.max(12, Math.abs(sim.speed) * 0.92) : policeMaxSpeed;
    p.speed = THREE.MathUtils.lerp(p.speed, targetSpd, dt * 2.2);
    p.vx = -Math.sin(p.yaw) * p.speed;
    p.vz = -Math.cos(p.yaw) * p.speed;

    const pHint = projectToPCH(p.x, p.z, sim.sHint).s;
    const col = resolveWorldCollisions(p.x + p.vx * dt, p.z + p.vz * dt, p.vx, p.vz, pHint);
    p.x = col.x;
    p.z = col.z;
    p.y = getGroundHeight(p.x, p.z, pHint);
    p.wheelSpin += (p.speed * dt) / 0.35;

    // Ramming an active CHP interceptor escalates wanted stars (never triggers from 0!)
    if (dist < 4.1 && p.hitCooldown <= 0) {
      p.hitCooldown = 1.4;
      sim.wantedStars = Math.min(5, sim.wantedStars + 1);
      sim.escapeTimer = 10.0;
      sim.isEscaping = false;
      sim.cameraShake = 0.52;
      sim.hitFlash = 0.65;
      sim.impactTrigger = 0.75;
      const nx = dx / Math.max(0.1, dist);
      const nz = dz / Math.max(0.1, dist);
      sim.vx += nx * 9.5;
      sim.vz += nz * 9.5;
      spawnSparkBurst((sim.x + p.x) * 0.5, sim.y + 0.55, (sim.z + p.z) * 0.5, 14, 11);
      breakSkillChain();
    }
    activeList.push({ p, dist });
  }

  // 10.0-second Escape Cooldown when out of police sight!
  if (anySeeingPlayer) {
    sim.isEscaping = false;
    sim.escapeTimer = 10.0;
  } else {
    sim.isEscaping = true;
    sim.escapeTimer = Math.max(0, sim.escapeTimer - dt);
    if (sim.escapeTimer <= 0) {
      sim.wantedStars = 0;
      sim.isEscaping = false;
      sim.escapeTimer = 10.0;
      sim.wantedClearedTimer = 3.2;
      sim.wantedClearTrigger = true;
      for (const p of sim.police) p.active = false;
      sim.nearestPoliceActive = [false, false];
      return;
    }
  }

  // Update 2 closest active police cars for sweeping red/blue PointLights
  activeList.sort((a, b) => a.dist - b.dist);
  for (let slot = 0; slot < 2; slot++) {
    if (activeList[slot]) {
      const p = activeList[slot].p;
      sim.nearestPoliceActive[slot] = true;
      sim.nearestPolicePos[slot] = [p.x, p.y + 1.9, p.z];
      sim.nearestPoliceStrobe[slot] = Math.sin(p.strobePhase);
    } else {
      sim.nearestPoliceActive[slot] = false;
    }
  }
}

function updateTrafficAI(dt: number): void {
  for (const t of sim.traffic) {
    t.hitCooldown = Math.max(0, t.hitCooldown - dt);
    t.honkTimer = Math.max(0, t.honkTimer - dt);

    if (t.s < sim.sHint - 260) {
      t.s = Math.min(TRACK_MAX_S - 300, sim.sHint + 520 + Math.random() * 680);
      t.nearMissAwarded = false;
    } else if (t.s > sim.sHint + 1150) {
      t.s = Math.max(320, sim.sHint + 280 + Math.random() * 480);
      t.nearMissAwarded = false;
    }

    t.s += t.baseSpeed * t.dir * dt;
    t.wheelSpin += (t.baseSpeed * dt) / 0.34;
    t.d = LANE_CENTERS[t.lane];

    const sp = sampleTrack(t.s);
    const tx = sp.point.x + sp.right.x * t.d;
    const tz = sp.point.z + sp.right.z * t.d;
    const dist = Math.hypot(tx - sim.x, tz - sim.z);

    // Near-miss skill bonus (NEVER raises wanted stars!)
    if (!t.nearMissAwarded && dist > 2.4 && dist < 4.7 && Math.abs(sim.speed) > 30) {
      t.nearMissAwarded = true;
      sim.nearMissTrigger = true;
      sim.nearMissPan = THREE.MathUtils.clamp((tx - sim.x) * 0.25, -1, 1);
      awardSkill(t.dir === -1 ? '逆行擦肩' : '贴身超车', t.dir === -1 ? 450 : 280, 10, 0.2);
    }

    // Elastic collision (NEVER raises wanted stars!)
    if (dist < 2.65 && t.hitCooldown <= 0) {
      t.hitCooldown = 0.85;
      sim.speed *= 0.72;
      const nx = (sim.x - tx) / Math.max(0.1, dist);
      const nz = (sim.z - tz) / Math.max(0.1, dist);
      sim.vx += nx * 11;
      sim.vz += nz * 11;
      sim.cameraShake = 0.55;
      sim.hitFlash = 0.6;
      sim.impactTrigger = 0.7;
      spawnSparkBurst((sim.x + tx) * 0.5, sim.y + 0.6, (sim.z + tz) * 0.5, 12, 10);
      breakSkillChain();
    }
  }
}

function updateProps(dt: number): void {
  for (const p of sim.props) {
    if (!p.knocked) {
      const sp = sampleTrack(p.s);
      const px = sp.point.x + sp.right.x * p.d;
      const pz = sp.point.z + sp.right.z * p.d;
      if (Math.hypot(px - sim.x, pz - sim.z) < 2.2) {
        p.knocked = true;
        sim.coneHitTrigger = true;
        p.pos = [px, sp.point.y + 0.3, pz];
        p.vel = [
          sim.vx * 0.9 + (Math.random() - 0.5) * 8,
          7 + Math.random() * 5,
          sim.vz * 0.9 + (Math.random() - 0.5) * 8,
        ];
        p.rotVel = [
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
        ];
        awardSkill('路障粉碎', 120, 4, 0.05);
      }
    } else {
      const gy = getGroundHeight(p.pos[0], p.pos[2], sim.sHint) + 0.16;
      p.vel[1] -= 21 * dt;
      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] += p.vel[2] * dt;
      if (p.pos[1] < gy) {
        p.pos[1] = gy;
        p.vel[1] *= -0.35;
        p.vel[0] *= 0.82;
        p.vel[2] *= 0.82;
        p.rotVel[0] *= 0.78;
        p.rotVel[1] *= 0.78;
        p.rotVel[2] *= 0.78;
      }
      p.rot[0] += p.rotVel[0] * dt;
      p.rot[1] += p.rotVel[1] * dt;
      p.rot[2] += p.rotVel[2] * dt;
    }
  }
}

function updateParticles(dt: number): void {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const p = sim.particles[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.active = false;
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    if (p.kind === 'smoke') {
      p.vx *= 1 - dt * 2.1;
      p.vz *= 1 - dt * 2.1;
      p.vy += dt * 1.1;
    } else {
      p.vy -= 18 * dt;
    }
  }
}

export function stepSimulation(rawDt: number, input: ControlInput): void {
  const store = useGameStore.getState();
  if (store.phase !== 'playing' || sim.freezeForStage) return;

  const dt = Math.min(rawDt, 0.05);
  const { specs: spec, exhaustOffsets } = getActiveCar(store);

  sim.elapsed += dt;
  sim.cameraShake = Math.max(0, sim.cameraShake - dt * 2.0);
  sim.hitFlash = Math.max(0, sim.hitFlash - dt * 2.6);
  sim.chainBrokenTimer = Math.max(0, sim.chainBrokenTimer - dt);
  sim.backfireTimer = Math.max(0, sim.backfireTimer - dt);
  sim.wantedClearedTimer = Math.max(0, sim.wantedClearedTimer - dt);
  sim.zoneBannerTimer = Math.max(0, sim.zoneBannerTimer - dt);

  // ==================== 0.72s IGNITION STARTUP SEQUENCE ====================
  if (sim.ignitionState === 'off') {
    sim.speed = 0;
    sim.vx = 0;
    sim.vz = 0;
    sim.rpm = 0;
    sim.crankShake = 0;
    if (input.throttle) {
      sim.ignitionState = 'cranking';
      sim.ignitionDuration = 0.72;
      sim.ignitionTimer = sim.ignitionDuration;
      sim.ignitionAudioFired = true;
      // Immediate warm exhaust puff on crank
      const sinH = Math.sin(sim.yaw);
      const cosH = Math.cos(sim.yaw);
      for (const off of exhaustOffsets) {
        const ex = sim.x + cosH * off[0] + sinH * off[2];
        const ez = sim.z - sinH * off[0] + cosH * off[2];
        spawnParticle(
          'smoke',
          ex,
          sim.y + off[1],
          ez,
          sinH * 1.6,
          0.7,
          cosH * 1.6,
          0.7,
          0.75
        );
      }
    }
    syncPlayerWorldTransform();
    updatePedestrians(dt);
    updateTrafficAI(dt);
    // CRITICAL Round-1 fix: ALWAYS update police AI while wantedStars > 0 even when ignition is OFF!
    if (sim.wantedStars > 0) updatePoliceAI(dt, spec.topSpeedMs);
    updateProps(dt);
    updateParticles(dt);
    pushHud(dt, store);
    return;
  }

  if (sim.ignitionState === 'cranking') {
    sim.ignitionTimer -= dt;
    const p = 1 - Math.max(0, sim.ignitionTimer) / Math.max(0.01, sim.ignitionDuration);
    // Tachometer sweep 0 -> 0.94 -> 0.18 idle
    sim.rpm =
      p < 0.55
        ? (p / 0.55) * 0.94
        : THREE.MathUtils.lerp(0.94, 0.18, (p - 0.55) / 0.45);
    sim.crankShake = Math.sin(p * Math.PI * 16) * 0.018 * (1 - p * 0.5);
    if (p > 0.28 && p < 0.68 && Math.random() < 0.48) {
      const sinH = Math.sin(sim.yaw);
      const cosH = Math.cos(sim.yaw);
      const off = exhaustOffsets[Math.floor(Math.random() * exhaustOffsets.length)];
      const ex = sim.x + cosH * off[0] + sinH * off[2];
      const ez = sim.z - sinH * off[0] + cosH * off[2];
      spawnParticle(
        'smoke',
        ex,
        sim.y + off[1],
        ez,
        sinH * 2.8 + (Math.random() - 0.5) * 0.6,
        0.65,
        cosH * 2.8 + (Math.random() - 0.5) * 0.6,
        0.78,
        0.62
      );
    }
    if (sim.ignitionTimer <= 0) {
      sim.ignitionState = 'running';
      sim.crankShake = 0;
      sim.rpm = 0.18;
    }
    syncPlayerWorldTransform();
    updatePedestrians(dt);
    updateTrafficAI(dt);
    // CRITICAL Round-1 fix: ALWAYS update police AI while wantedStars > 0 even when cranking!
    if (sim.wantedStars > 0) updatePoliceAI(dt, spec.topSpeedMs);
    updateProps(dt);
    updateParticles(dt);
    pushHud(dt, store);
    return;
  }

  // ==================== RUNNING VEHICLE WORLD PHYSICS ====================
  const canNitro =
    input.nitro && sim.nitro > 4 && (input.throttle || Math.abs(sim.speed) > 12);
  sim.isNitro = canNitro;
  sim.nitro = canNitro
    ? Math.max(0, sim.nitro - dt * 26)
    : Math.min(100, sim.nitro + dt * 5.0);

  const maxSpeed = spec.topSpeedMs + (canNitro ? spec.nitroBonus : 0);
  sim.isBraking = input.brake && sim.speed > 2.5;

  const speedNorm = THREE.MathUtils.clamp(Math.abs(sim.speed) / spec.topSpeedMs, 0, 1.25);
  let targetGear = 1;
  for (let g = 1; g <= 6; g++) if (speedNorm > GEAR_RATIOS[g - 1]) targetGear = g;
  if (targetGear > sim.lastGear && sim.speed > 12) {
    sim.backfireTimer = 0.18;
    sim.shiftTrigger = true;
    const sinH = Math.sin(sim.yaw);
    const cosH = Math.cos(sim.yaw);
    const off = exhaustOffsets[0];
    const ex = sim.x + cosH * off[0] + sinH * off[2];
    const ez = sim.z - sinH * off[0] + cosH * off[2];
    spawnSparkBurst(ex, sim.y + off[1], ez, 5, 5.5);
  }
  sim.lastGear = targetGear;
  sim.gear = targetGear;
  const gMin = GEAR_RATIOS[targetGear - 1];
  const gMax = GEAR_RATIOS[targetGear];
  const localRpm = THREE.MathUtils.clamp(
    (speedNorm - gMin) / Math.max(0.08, gMax - gMin),
    0.16,
    0.98
  );
  sim.rpm = THREE.MathUtils.lerp(
    sim.rpm,
    input.throttle || canNitro ? localRpm : Math.max(0.16, localRpm * 0.72),
    dt * 10
  );

  let accel = 0;
  if (input.throttle)
    accel += spec.accelRate * Math.max(0.32, 1.0 - Math.pow(speedNorm * 0.85, 1.45));
  if (canNitro) accel += 19;
  if (input.brake) accel += sim.speed > 0.5 ? -spec.brakeRate : -14;
  if (!input.throttle && !input.brake && !canNitro) accel -= sim.speed * 0.65;
  accel -= sim.speed * Math.abs(sim.speed) * 0.0014;

  sim.prevSpeed = sim.speed;
  sim.speed = THREE.MathUtils.clamp(sim.speed + accel * dt, -14, maxSpeed);

  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  sim.steerAngle = THREE.MathUtils.lerp(sim.steerAngle, steerInput * 0.44, dt * 10);

  const wantsDrift =
    input.drift && Math.abs(sim.speed) > 15 && Math.abs(steerInput) > 0.05;
  if (sim.isDrifting && !wantsDrift && sim.currentDriftM > 14) {
    sim.speed = Math.min(maxSpeed, sim.speed + Math.min(6, sim.currentDriftM * 0.08));
    awardSkill('出弯弹射', 200, 8, 0.14);
  }
  sim.isDrifting = wantsDrift;

  const turnSign = sim.speed >= -0.2 ? 1 : -1;
  const speedTurnFactor =
    Math.min(1.0, Math.abs(sim.speed) / 14) *
    (1.0 - Math.min(0.45, Math.abs(sim.speed) / 160));
  const yawRate = steerInput * turnSign * (wantsDrift ? 2.5 : 1.95) * speedTurnFactor;
  sim.yaw += yawRate * dt;

  const targetSlip = wantsDrift
    ? THREE.MathUtils.clamp(steerInput * 0.46, -0.52, 0.52)
    : 0;
  sim.slipAngle = THREE.MathUtils.lerp(
    sim.slipAngle,
    targetSlip,
    dt * (wantsDrift ? 5.5 : 8.5)
  );

  // Forward velocity blend with drift momentum
  const fwdX = -Math.sin(sim.yaw);
  const fwdZ = -Math.cos(sim.yaw);
  const blendRate = wantsDrift ? 3.8 : 9.5;
  sim.vx = THREE.MathUtils.lerp(sim.vx, fwdX * sim.speed, 1 - Math.exp(-blendRate * dt));
  sim.vz = THREE.MathUtils.lerp(sim.vz, fwdZ * sim.speed, 1 - Math.exp(-blendRate * dt));

  const nextX = sim.x + sim.vx * dt;
  const nextZ = sim.z + sim.vz * dt;
  const col = resolveWorldCollisions(nextX, nextZ, sim.vx, sim.vz, sim.sHint);
  sim.x = col.x;
  sim.z = col.z;
  sim.vx = col.vx;
  sim.vz = col.vz;
  if (col.hitIntensity > 0.1) {
    // Elastic rebound without ever getting stuck against guardrails/buildings
    sim.speed *= Math.max(0.55, 0.88 - col.hitIntensity * 0.18);
    sim.cameraShake = Math.max(sim.cameraShake, col.hitIntensity * 0.5);
    sim.impactTrigger = Math.max(sim.impactTrigger, col.hitIntensity * 0.72);
    spawnSparkBurst(sim.x, sim.y + 0.45, sim.z, Math.ceil(6 + col.hitIntensity * 10), 10);
    breakSkillChain();
  }
  sim.y = getGroundHeight(sim.x, sim.z, sim.sHint);
  sim.sHint = projectToPCH(sim.x, sim.z, sim.sHint).s;
  sim.wheelSpin += (sim.speed * dt) / 0.34;

  // Suspension squat / dive / roll / subtle road heave
  const longAccel = (sim.speed - sim.prevSpeed) / Math.max(0.001, dt);
  const targetPitch = THREE.MathUtils.clamp(longAccel * 0.0024, -0.052, 0.045);
  const targetRoll = THREE.MathUtils.clamp(
    steerInput * (Math.abs(sim.speed) / 72) * 0.068,
    -0.088,
    0.088
  );
  const roadRipple =
    Math.abs(sim.speed) > 10
      ? Math.sin(sim.elapsed * 22) * 0.004 * Math.min(1, Math.abs(sim.speed) / 65)
      : 0;
  sim.pitchVel += ((targetPitch - sim.pitch) * 46 - sim.pitchVel * 9.2) * dt;
  sim.pitch += sim.pitchVel * dt;
  sim.rollVel += ((targetRoll - sim.roll) * 46 - sim.rollVel * 9.2) * dt;
  sim.roll += sim.rollVel * dt;
  sim.heaveVel += ((roadRipple - sim.heave) * 60 - sim.heaveVel * 11) * dt;
  sim.heave += sim.heaveVel * dt;

  // Drift smoke, sparks & skidmarks
  syncPlayerWorldTransform();
  if (wantsDrift && Math.abs(sim.speed) > 14) {
    sim.currentDriftM += Math.abs(sim.speed) * dt;
    sim.driftComboTimer += dt;
    if (sim.driftComboTimer > 0.15) {
      sim.driftComboTimer = 0;
      awardSkill('极限漂移', 90, 3.0, 0.05);
    }
    const cH = Math.cos(sim.worldHeading);
    const sH = Math.sin(sim.worldHeading);
    const lx = sim.x + sH * 1.4 - cH * 0.88;
    const lz = sim.z + cH * 1.4 + sH * 0.88;
    const rx = sim.x + sH * 1.4 + cH * 0.88;
    const rz = sim.z + cH * 1.4 - sH * 0.88;
    sim.skidLeft.push({ x: lx, y: sim.y + 0.04, z: lz, rx: cH, rz: -sH });
    sim.skidRight.push({ x: rx, y: sim.y + 0.04, z: rz, rx: cH, rz: -sH });
    if (sim.skidLeft.length > MAX_SKID_SEGMENTS) sim.skidLeft.shift();
    if (sim.skidRight.length > MAX_SKID_SEGMENTS) sim.skidRight.shift();
    spawnParticle(
      'smoke',
      lx,
      sim.y + 0.25,
      lz,
      (Math.random() - 0.5) * 1.5,
      0.7,
      (Math.random() - 0.5) * 1.5,
      0.75,
      0.65
    );
    spawnParticle(
      'smoke',
      rx,
      sim.y + 0.25,
      rz,
      (Math.random() - 0.5) * 1.5,
      0.7,
      (Math.random() - 0.5) * 1.5,
      0.75,
      0.65
    );
    if (Math.abs(sim.speed) > 36 && Math.random() < dt * 16) {
      spawnSparkBurst(Math.random() < 0.5 ? lx : rx, sim.y + 0.08, Math.random() < 0.5 ? lz : rz, 1, 5);
    }
  } else {
    sim.currentDriftM = 0;
  }

  // High speed cruise bonus (NEVER raises wanted stars!)
  if (Math.abs(sim.speed) > 68 && !sim.isDrifting && Math.random() < dt * 2.0) {
    awardSkill('海岸极速', 65, 0.8, 0.02);
  }
  if (sim.skillTimer > 0) {
    sim.skillTimer -= dt;
    if (sim.skillTimer <= 0) {
      sim.skillTimer = 0;
      bankSkillChain();
    }
  }

  // Zone transitions (GTA-style floating location name!)
  const zn = getZoneAt(sim.x, sim.z, sim.sHint);
  if (zn.id !== sim.currentZoneId) {
    sim.currentZoneId = zn.id;
    sim.zoneTitle = zn.title;
    sim.zoneSubtitle = zn.subtitle;
    sim.zoneBannerTimer = 3.6;
  }

  updatePedestrians(dt);
  updateTrafficAI(dt);
  updatePoliceAI(dt, spec.topSpeedMs);
  updateProps(dt);
  updateParticles(dt);

  pushHud(dt, store);
}

function pushHud(dt: number, store: ReturnType<typeof useGameStore.getState>): void {
  sim.timeAccumulator += dt;
  if (sim.timeAccumulator < 0.05) return;
  sim.timeAccumulator = 0;
  const activePolice = sim.police.filter((p) => p.active);
  store.setHud({
    speedKmh: Math.round(Math.abs(sim.speed) * 3.6),
    gear: sim.gear,
    rpm: sim.rpm,
    nitro: Math.round(sim.nitro),
    isNitro: sim.isNitro,
    isDrifting: sim.isDrifting,
    ignitionState: sim.ignitionState,
    wantedStars: sim.wantedStars,
    wantedFlash: Math.sin(sim.elapsed * (sim.isEscaping ? 12 : 7)) > 0,
    isEscaping: sim.isEscaping,
    escapeTimer: sim.escapeTimer,
    wantedClearedTimer: sim.wantedClearedTimer,
    score: sim.score,
    skillChainScore: Math.round(sim.skillChainScore),
    skillMultiplier: Number(sim.skillMultiplier.toFixed(1)),
    skillTimerNorm: sim.skillTimer / sim.skillMaxTimer,
    activeSkillLabel: sim.activeSkillLabel,
    chainBrokenFlash: sim.chainBrokenTimer,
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
}
