import * as THREE from 'three';
import { getCarSpec } from './assets';
import {
  CHECKPOINTS,
  GUARDRAIL_OFFSET,
  LANE_CENTERS,
  TRACK_GAMEPLAY_END,
  TRACK_MAX_S,
  sampleTrack,
} from './track';
import {
  MAX_PARTICLES,
  MAX_SKID_SEGMENTS,
  sim,
  useGameStore,
  type FinalStats,
  type PoliceEntity,
} from './store';

export interface ControlInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
  nitro: boolean;
}

const _samp = {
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
};

const _tmpVec = new THREE.Vector3();

const GEAR_RATIOS = [0, 0.22, 0.37, 0.54, 0.72, 0.87, 1.04];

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

function awardSkill(label: string, points: number, nitroGain: number, multBump = 0.08): void {
  if (sim.chainBrokenTimer > 0.2) return;
  sim.skillChainScore += points;
  sim.skillMultiplier = Math.min(5.0, sim.skillMultiplier + multBump);
  sim.maxMultiplier = Math.max(sim.maxMultiplier, sim.skillMultiplier);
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
  if (sim.skillChainScore > 20) {
    sim.chainBrokenTimer = 1.15;
  }
  sim.skillChainScore = 0;
  sim.skillMultiplier = 1.0;
  sim.skillTimer = 0;
  sim.activeSkillLabel = '';
}

function computeFinalStats(won: boolean): FinalStats {
  const score = sim.score + Math.round(sim.skillChainScore * sim.skillMultiplier);
  let grade: FinalStats['grade'] = 'C';
  if (won) {
    if (score >= 42000 && sim.elapsed < 76) grade = 'S';
    else if (score >= 22000 || sim.elapsed < 86) grade = 'A';
    else grade = 'B';
  }
  return {
    won,
    grade,
    score,
    elapsed: sim.elapsed,
    maxSpeedKmh: Math.round(sim.maxSpeedKmh),
    maxMultiplier: Number(sim.maxMultiplier.toFixed(1)),
    longestDriftM: Math.round(sim.longestDriftM),
    nearMissCount: sim.nearMissCount,
    conesSmashed: sim.conesSmashed,
    wantedStarsMax: sim.wantedStarsMax,
  };
}

export function resetPlayerToTrackCenter(): void {
  sim.d = 2.0;
  sim.yaw = 0;
  sim.slipAngle = 0;
  sim.lateralVel = 0;
  sim.airY = 0;
  sim.airVy = 0;
  sim.speed = Math.max(20, sim.speed * 0.65);
  sim.cameraShake = 0.25;
  sim.snapCamera = true;
}

export function syncPlayerWorldTransform(): void {
  sampleTrack(sim.s, _samp);
  const wx = _samp.point.x + _samp.right.x * sim.d + _samp.up.x * sim.airY;
  const wy = _samp.point.y + _samp.right.y * sim.d + _samp.up.y * sim.airY;
  const wz = _samp.point.z + _samp.right.z * sim.d + _samp.up.z * sim.airY;

  sim.worldPos[0] = wx;
  sim.worldPos[1] = wy;
  sim.worldPos[2] = wz;

  const baseYaw = Math.atan2(-_samp.tangent.x, -_samp.tangent.z);
  sim.worldHeading = baseYaw + sim.yaw + sim.slipAngle;
  sim.worldRight[0] = _samp.right.x;
  sim.worldRight[1] = _samp.right.y;
  sim.worldRight[2] = _samp.right.z;
  sim.worldForward[0] = _samp.tangent.x;
  sim.worldForward[1] = _samp.tangent.y;
  sim.worldForward[2] = _samp.tangent.z;
  sim.worldUp[0] = _samp.up.x;
  sim.worldUp[1] = _samp.up.y;
  sim.worldUp[2] = _samp.up.z;
}

function updatePoliceAI(dt: number, wanted: number): void {
  const activeCount = Math.min(4, wanted); // 1..4 active pursuers + optional roadblock pair
  const roadblockNeeded = wanted >= 3;

  let nearestIdx = 0;
  const distPairs: { idx: number; dist: number; p: PoliceEntity }[] = [];

  for (let i = 0; i < sim.police.length; i++) {
    const p = sim.police[i];
    p.hitCooldown = Math.max(0, p.hitCooldown - dt);
    p.strobePhase += dt * (9.5 + wanted * 1.4);

    // Slot 4 becomes an angled highway roadblock ahead of the player at 3+ stars
    if (i === 4) {
      if (roadblockNeeded) {
        if (!p.active || p.s < sim.s - 35 || p.s > sim.s + 650) {
          p.active = true;
          p.isRoadblock = true;
          p.s = Math.min(TRACK_GAMEPLAY_END - 220, sim.s + 260 + Math.random() * 110);
          p.d = Math.random() > 0.5 ? -3.0 : 2.8;
          p.roadblockAngle = p.d > 0 ? -0.42 : 0.42;
          p.speed = 0;
        }
      } else {
        p.active = false;
      }
      if (p.active) {
        const ds = Math.abs(p.s - sim.s);
        distPairs.push({ idx: i, dist: ds, p });
      }
      continue;
    }

    p.isRoadblock = false;
    const shouldBeActive = i < activeCount;
    if (!shouldBeActive) {
      p.active = false;
      continue;
    }

    if (!p.active || p.s < sim.s - 140 || p.s > sim.s + 160) {
      p.active = true;
      p.s = sim.s - (26 + i * 24);
      p.d = i % 2 === 0 ? Math.max(-6, sim.d - 3.6) : Math.min(6, sim.d + 3.6);
      p.speed = Math.max(28, sim.speed * 0.92);
    }

    // Dynamic rubber-banding chase + flanking PIT maneuver
    const desiredLead = i === 0 ? -11.5 : i === 1 ? -19 : i === 2 ? 7.5 : -28;
    const gap = sim.s + desiredLead - p.s;
    const targetSpeed = THREE.MathUtils.clamp(
      sim.speed + gap * 1.45 + wanted * 1.4,
      18,
      110
    );
    p.speed = THREE.MathUtils.lerp(p.speed, targetSpeed, dt * 3.0);
    p.s += p.speed * dt;
    p.wheelSpin += (p.speed * dt) / 0.36;

    // Lateral steering toward flanking or PIT intercept line
    p.pitTimer += dt;
    const wantsPit = wanted >= 2 && i <= 1 && Math.abs(p.s - sim.s) < 9.0 && Math.sin(p.pitTimer * 0.9 + i) > 0.35;
    const targetD = wantsPit
      ? sim.d + (p.d > sim.d ? 1.7 : -1.7)
      : THREE.MathUtils.clamp(sim.d + p.laneOffset + Math.sin(p.pitTimer * 0.7 + i * 2) * 1.1, -6.8, 6.8);

    const prevD = p.d;
    p.d = THREE.MathUtils.lerp(p.d, targetD, dt * (wantsPit ? 3.8 : 2.1));
    const latRate = (p.d - prevD) / Math.max(0.001, dt);
    p.yaw = THREE.MathUtils.clamp(-latRate * 0.045, -0.25, 0.25);

    // Police <-> Player collision check
    const ds = Math.abs(p.s - sim.s);
    const dd = p.d - sim.d;
    if (ds < 4.5 && Math.abs(dd) < 2.2 && p.hitCooldown <= 0 && sim.airY < 1.2) {
      p.hitCooldown = 0.75;
      const pushDir = dd > 0 ? -1 : 1;
      sim.lateralVel += pushDir * (7.5 + wanted * 1.2);
      sim.speed *= 0.88;
      sim.cameraShake = Math.max(sim.cameraShake, 0.55);
      sim.hitFlash = 0.75;
      sim.impactTrigger = 0.8;
      breakSkillChain();

      // Emit impact sparks
      sampleTrack(sim.s, _samp);
      const sx = _samp.point.x + _samp.right.x * ((sim.d + p.d) * 0.5);
      const sy = _samp.point.y + 0.7;
      const sz = _samp.point.z + _samp.right.z * ((sim.d + p.d) * 0.5);
      for (let k = 0; k < 12; k++) {
        spawnParticle(
          'spark',
          sx,
          sy,
          sz,
          (Math.random() - 0.5) * 14,
          2 + Math.random() * 6,
          (Math.random() - 0.5) * 14,
          0.16,
          0.32 + Math.random() * 0.25
        );
      }
    }

    distPairs.push({ idx: i, dist: ds, p });
  }

  // Check roadblock collision too
  const rb = sim.police[4];
  if (rb?.active && rb.isRoadblock && rb.hitCooldown <= 0) {
    const ds = Math.abs(rb.s - sim.s);
    const dd = rb.d - sim.d;
    if (ds < 3.4 && Math.abs(dd) < 3.1 && sim.airY < 1.5) {
      rb.hitCooldown = 1.2;
      sim.speed *= 0.58;
      sim.lateralVel += dd > 0 ? -11 : 11;
      sim.cameraShake = 0.85;
      sim.hitFlash = 1.0;
      sim.impactTrigger = 1.0;
      breakSkillChain();
    }
  }

  // Publish 2 closest active police cars for real-time dynamic red/blue PointLights
  distPairs.sort((a, b) => a.dist - b.dist);
  for (let slot = 0; slot < 2; slot++) {
    if (distPairs[slot]) {
      const p = distPairs[slot].p;
      sampleTrack(p.s, _samp);
      sim.nearestPoliceActive[slot] = true;
      sim.nearestPolicePos[slot][0] = _samp.point.x + _samp.right.x * p.d + _samp.up.x * 1.9;
      sim.nearestPolicePos[slot][1] = _samp.point.y + _samp.right.y * p.d + _samp.up.y * 1.9;
      sim.nearestPolicePos[slot][2] = _samp.point.z + _samp.right.z * p.d + _samp.up.z * 1.9;
      sim.nearestPoliceStrobe[slot] = Math.sin(p.strobePhase);
    } else {
      sim.nearestPoliceActive[slot] = false;
      nearestIdx++;
    }
  }
  void nearestIdx;
}

function updateTrafficAI(dt: number): void {
  for (const t of sim.traffic) {
    t.hitCooldown = Math.max(0, t.hitCooldown - dt);
    t.honkTimer = Math.max(0, t.honkTimer - dt);

    // Recycle traffic smoothly ahead of player
    if (t.s < sim.s - 180) {
      t.s = Math.min(TRACK_MAX_S - 150, sim.s + 360 + Math.random() * 480);
      t.nearMissAwarded = false;
      t.swerveOffset = 0;
    } else if (t.s > sim.s + 880) {
      t.s = Math.max(100, sim.s + 220 + Math.random() * 240);
      t.nearMissAwarded = false;
      t.swerveOffset = 0;
    }

    // Simple headway keeping against same-lane vehicles
    let targetSpeed = t.baseSpeed;
    for (const o of sim.traffic) {
      if (o.id === t.id || o.lane !== t.lane) continue;
      const ahead = (o.s - t.s) * t.dir;
      if (ahead > 0 && ahead < 22) {
        targetSpeed = Math.min(targetSpeed, o.speed * 0.9);
      }
    }
    t.speed = THREE.MathUtils.lerp(t.speed, targetSpeed, dt * 2.5);
    t.s += t.speed * t.dir * dt;
    t.wheelSpin += (t.speed * dt) / 0.34;

    // Slight reactive swerve & honk if player screams close behind
    const ds = t.s - sim.s;
    const dd = t.d - sim.d;
    let targetSwerve = 0;
    if (ds > 2 && ds < 36 && Math.abs(dd) < 2.9 && sim.speed > 34) {
      const awaySign = dd >= 0 ? 1 : -1;
      targetSwerve = awaySign * 0.65;
      if (t.honkTimer <= 0 && ds < 24) {
        t.honkTimer = 3.0;
        if (Math.random() < 0.35) sim.hornTrigger = true;
      }
    }
    t.swerveOffset = THREE.MathUtils.lerp(t.swerveOffset, targetSwerve, dt * 4.0);
    t.d = LANE_CENTERS[t.lane] + t.swerveOffset;

    // Near Miss detection
    const absDs = Math.abs(t.s - sim.s);
    const absDd = Math.abs(t.d - sim.d);
    if (!t.nearMissAwarded && absDs < 4.8 && absDd >= 2.15 && absDd < 3.65 && sim.speed > 36) {
      t.nearMissAwarded = true;
      sim.nearMissCount++;
      sim.nearMissTrigger = true;
      sim.nearMissPan = THREE.MathUtils.clamp((t.d - sim.d) * 0.4, -1, 1);
      awardSkill(t.dir === -1 ? '逆行擦肩' : '贴身超车', t.dir === -1 ? 480 : 320, 12, 0.25);
      sim.wantedProgress += 0.14;
    }

    // Traffic <-> Player Collision
    if (absDs < 4.3 && absDd < 2.08 && t.hitCooldown <= 0 && sim.airY < 1.3) {
      t.hitCooldown = 0.85;
      sim.speed *= 0.68;
      const bounceDir = sim.d < t.d ? -1 : 1;
      sim.lateralVel += bounceDir * 9.5;
      sim.cameraShake = 0.72;
      sim.hitFlash = 0.85;
      sim.impactTrigger = 0.9;
      sim.wantedProgress += 0.25;
      breakSkillChain();

      sampleTrack(sim.s, _samp);
      const cx = _samp.point.x + _samp.right.x * ((sim.d + t.d) * 0.5);
      const cy = _samp.point.y + 0.8;
      const cz = _samp.point.z + _samp.right.z * ((sim.d + t.d) * 0.5);
      for (let k = 0; k < 14; k++) {
        spawnParticle(
          'spark',
          cx,
          cy,
          cz,
          (Math.random() - 0.5) * 16,
          2.5 + Math.random() * 6,
          (Math.random() - 0.5) * 16,
          0.16,
          0.35 + Math.random() * 0.25
        );
      }
    }
  }
}

function updatePropsPhysics(dt: number): void {
  for (const p of sim.props) {
    if (!p.knocked) {
      const ds = Math.abs(p.s - sim.s);
      const dd = Math.abs(p.d - sim.d);
      if (ds < 2.7 && dd < 1.45 && sim.airY < 1.0) {
        p.knocked = true;
        sim.conesSmashed++;
        sim.coneHitTrigger = true;
        awardSkill('路障粉碎', 140, 4, 0.06);

        sampleTrack(p.s, _samp);
        p.pos[0] = _samp.point.x + _samp.right.x * p.d;
        p.pos[1] = _samp.point.y + 0.3;
        p.pos[2] = _samp.point.z + _samp.right.z * p.d;

        const outSign = p.d >= 0 ? 1 : -1;
        const speedBoost = Math.max(18, sim.speed * 0.85);
        p.vel[0] = _samp.tangent.x * speedBoost + _samp.right.x * outSign * (6 + Math.random() * 5);
        p.vel[1] = 8.5 + Math.random() * 5.5;
        p.vel[2] = _samp.tangent.z * speedBoost + _samp.right.z * outSign * (6 + Math.random() * 5);
        p.rotVel[0] = (Math.random() - 0.5) * 16;
        p.rotVel[1] = (Math.random() - 0.5) * 14;
        p.rotVel[2] = (Math.random() - 0.5) * 16;

        for (let k = 0; k < 5; k++) {
          spawnParticle(
            'spark',
            p.pos[0],
            p.pos[1],
            p.pos[2],
            (Math.random() - 0.5) * 9,
            2 + Math.random() * 5,
            (Math.random() - 0.5) * 9,
            0.13,
            0.28 + Math.random() * 0.2
          );
        }
      }
    } else {
      // Simple ballistic motion for knocked cones
      p.vel[1] -= 22 * dt;
      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] += p.vel[2] * dt;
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
      p.vx *= 1 - dt * 2.2;
      p.vz *= 1 - dt * 2.2;
      p.vy += dt * 1.4;
      p.size += dt * 1.65;
    } else {
      p.vy -= 18 * dt;
    }
  }
}

export function stepSimulation(rawDt: number, input: ControlInput): void {
  const store = useGameStore.getState();
  if (store.phase !== 'playing') return;

  const dt = Math.min(rawDt, 0.05);
  const spec = getCarSpec(store.carId);

  sim.elapsed += dt;
  sim.timeLeft = Math.max(0, sim.timeLeft - dt);
  sim.cameraShake = Math.max(0, sim.cameraShake - dt * 1.9);
  sim.hitFlash = Math.max(0, sim.hitFlash - dt * 2.6);
  sim.invulnTimer = Math.max(0, sim.invulnTimer - dt);
  sim.checkpointFlashTimer = Math.max(0, sim.checkpointFlashTimer - dt * 0.9);
  sim.chainBrokenTimer = Math.max(0, sim.chainBrokenTimer - dt);
  sim.backfireTimer = Math.max(0, sim.backfireTimer - dt);

  sampleTrack(sim.s, _samp);

  // Nitro activation
  const canNitro = input.nitro && sim.nitro > 4 && (input.throttle || sim.speed > 15);
  sim.isNitro = canNitro;
  if (canNitro) {
    sim.nitro = Math.max(0, sim.nitro - dt * 27);
  } else {
    sim.nitro = Math.min(100, sim.nitro + dt * 4.5);
  }

  // Longitudinal speed & 6-gear curve
  const maxSpeed = spec.topSpeedMs + (canNitro ? spec.nitroBonus : 0);
  sim.isBraking = input.brake && sim.speed > 4;

  const speedNorm = THREE.MathUtils.clamp(sim.speed / spec.topSpeedMs, 0, 1.25);
  let targetGear = 1;
  for (let g = 1; g <= 6; g++) {
    if (speedNorm > GEAR_RATIOS[g - 1]) targetGear = g;
  }
  if (targetGear > sim.lastGear && sim.speed > 15) {
    sim.backfireTimer = 0.18;
    sim.shiftTrigger = true;
  }
  sim.lastGear = targetGear;
  sim.gear = targetGear;

  const gMin = GEAR_RATIOS[targetGear - 1];
  const gMax = GEAR_RATIOS[targetGear];
  const localRpm = THREE.MathUtils.clamp((speedNorm - gMin) / Math.max(0.08, gMax - gMin), 0.12, 0.98);
  sim.rpm = THREE.MathUtils.lerp(sim.rpm, input.throttle || canNitro ? localRpm : Math.max(0.14, localRpm * 0.72), dt * 10);

  let accel = 0;
  if (input.throttle) {
    const torqueCurve = 1.0 - Math.pow(speedNorm * 0.85, 1.5);
    accel += spec.accelRate * Math.max(0.28, torqueCurve);
  }
  if (canNitro) {
    accel += 20;
  }
  if (input.brake) {
    if (sim.speed > 0.5) accel -= spec.brakeRate;
    else accel -= 14; // gentle reverse
  }
  if (!input.throttle && !input.brake && !canNitro) {
    accel -= sim.speed * 0.42; // coasting drag
  }

  // Hill gravity slope effect
  accel -= _samp.tangent.y * 9.5;

  // Aero drag
  accel -= sim.speed * sim.speed * 0.00145;

  sim.prevSpeed = sim.speed;
  sim.speed = THREE.MathUtils.clamp(sim.speed + accel * dt, -14, maxSpeed);

  // Steering & handbrake drift physics
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  sim.steerAngle = THREE.MathUtils.lerp(sim.steerAngle, steerInput * 0.42, dt * 10);

  const wantsDrift =
    input.drift && sim.speed > 18 && !sim.isAirborne && (Math.abs(steerInput) > 0.1 || Math.abs(sim.slipAngle) > 0.15);

  // Drift exit mini boost reward
  if (sim.isDrifting && !wantsDrift && sim.currentDriftM > 14) {
    sim.speed = Math.min(maxSpeed, sim.speed + Math.min(8, sim.currentDriftM * 0.1));
    sim.nitro = Math.min(100, sim.nitro + Math.min(18, sim.currentDriftM * 0.25));
    awardSkill('出弯弹射', 220, 8, 0.15);
  }
  sim.isDrifting = wantsDrift;

  const speedFactor = THREE.MathUtils.clamp(sim.speed / 28, 0.22, 1.3);
  const lateralForce = steerInput * (wantsDrift ? 18.5 : 13.8) * speedFactor;

  // Road centrifugal force along curves (natural pull outward on corners!)
  const centrifugal = _samp.curvature * sim.speed * sim.speed * 0.56;

  // Update lateral velocity with grip damping
  const grip = wantsDrift ? spec.driftGrip : spec.grip;
  // Note: steerInput +1 = left = negative right vector (d decreases)
  sim.lateralVel += (-lateralForce + centrifugal) * dt;
  sim.lateralVel *= Math.exp(-grip * dt * 0.48);
  sim.lateralVel = THREE.MathUtils.clamp(sim.lateralVel, -18, 18);

  // Smooth slip angle & yaw during drift
  const targetSlip = wantsDrift
    ? THREE.MathUtils.clamp(steerInput * 0.48 + sim.lateralVel * -0.025, -0.58, 0.58)
    : THREE.MathUtils.clamp(-sim.lateralVel * 0.014, -0.14, 0.14);
  sim.slipAngle = THREE.MathUtils.lerp(sim.slipAngle, targetSlip, dt * (wantsDrift ? 5.2 : 8.5));
  sim.yaw = THREE.MathUtils.lerp(sim.yaw, steerInput * 0.085, dt * 8);

  // Advance along highway spline
  sim.s += sim.speed * dt;
  sim.d += sim.lateralVel * dt;
  sim.wheelSpin += (sim.speed * dt) / 0.34;

  // Elastic anti-stuck guardrail bounce
  const maxD = GUARDRAIL_OFFSET - 1.15;
  if (Math.abs(sim.d) > maxD) {
    const side = Math.sign(sim.d);
    sim.d = side * maxD;
    if (sim.lateralVel * side > 0) {
      const impact = Math.abs(sim.lateralVel);
      sim.lateralVel = -side * Math.max(3.2, impact * 0.55);
      sim.speed *= 0.9;
      sim.cameraShake = Math.max(sim.cameraShake, Math.min(0.45, impact * 0.05));
      if (impact > 4.2) {
        sim.impactTrigger = Math.min(0.65, impact * 0.06);
        breakSkillChain();
      }
      // Guardrail spark spray
      sampleTrack(sim.s, _samp);
      const gx = _samp.point.x + _samp.right.x * (side * GUARDRAIL_OFFSET);
      const gy = _samp.point.y + 0.6;
      const gz = _samp.point.z + _samp.right.z * (side * GUARDRAIL_OFFSET);
      for (let k = 0; k < 4; k++) {
        spawnParticle(
          'spark',
          gx,
          gy,
          gz,
          -_samp.right.x * side * (4 + Math.random() * 5) - _samp.tangent.x * 6,
          1.5 + Math.random() * 4,
          -_samp.right.z * side * (4 + Math.random() * 5) - _samp.tangent.z * 6,
          0.14,
          0.25 + Math.random() * 0.2
        );
      }
    }
  }

  // Crest jump airtime physics
  if (!sim.isAirborne && _samp.curvatureY < -0.0022 && sim.speed > 52) {
    sim.isAirborne = true;
    sim.airVy = Math.min(11.5, Math.abs(_samp.curvatureY) * sim.speed * 42);
    awardSkill('腾空飞跃', 350, 12, 0.22);
  }
  if (sim.isAirborne) {
    sim.airVy -= 21 * dt;
    sim.airY += sim.airVy * dt;
    if (sim.airY <= 0) {
      sim.airY = 0;
      sim.heaveVel -= Math.min(3.5, Math.abs(sim.airVy) * 0.35);
      sim.cameraShake = Math.max(sim.cameraShake, Math.min(0.45, Math.abs(sim.airVy) * 0.04));
      sim.airVy = 0;
      sim.isAirborne = false;
    }
  }

  // Authentic suspension spring-damper solver (squat / dive / roll / heave)
  const longAccel = (sim.speed - sim.prevSpeed) / Math.max(0.001, dt);
  const targetPitch = THREE.MathUtils.clamp(longAccel * 0.0026, -0.055, 0.048); // + = nose up (squat)
  const targetRoll = THREE.MathUtils.clamp(
    (-sim.lateralVel * 0.0085) + steerInput * (sim.speed / 85) * 0.052,
    -0.088,
    0.088
  );
  const kSpring = 46;
  const cDamp = 9.2;
  sim.pitchVel += ((targetPitch - sim.pitch) * kSpring - sim.pitchVel * cDamp) * dt;
  sim.pitch += sim.pitchVel * dt;
  sim.rollVel += ((targetRoll - sim.roll) * kSpring - sim.rollVel * cDamp) * dt;
  sim.roll += sim.rollVel * dt;
  sim.heaveVel += ((0 - sim.heave) * 62 - sim.heaveVel * 11) * dt;
  sim.heave += sim.heaveVel * dt;

  // Drift scoring, smoke particles & skidmarks
  syncPlayerWorldTransform();
  if (wantsDrift && sim.speed > 16) {
    const dm = sim.speed * dt;
    sim.currentDriftM += dm;
    sim.longestDriftM = Math.max(sim.longestDriftM, sim.currentDriftM);
    sim.driftComboTimer += dt;
    if (sim.driftComboTimer > 0.14) {
      sim.driftComboTimer = 0;
      awardSkill('极限漂移', 95, 3.2, 0.05);
    }

    // Emit rear tire positions for skidmarks & smoke
    const cosH = Math.cos(sim.worldHeading);
    const sinH = Math.sin(sim.worldHeading);
    const rearOff = 1.42; // rear axle behind center
    const trackHalf = 0.86;
    const lx = sim.worldPos[0] + sinH * rearOff - cosH * trackHalf;
    const lz = sim.worldPos[2] + cosH * rearOff + sinH * trackHalf;
    const rx = sim.worldPos[0] + sinH * rearOff + cosH * trackHalf;
    const rz = sim.worldPos[2] + cosH * rearOff - sinH * trackHalf;
    const y = sim.worldPos[1] + 0.035;

    sim.skidLeft.push({ x: lx, y, z: lz, rx: cosH, rz: -sinH, alpha: 0.72 });
    sim.skidRight.push({ x: rx, y, z: rz, rx: cosH, rz: -sinH, alpha: 0.72 });
    if (sim.skidLeft.length > MAX_SKID_SEGMENTS) sim.skidLeft.shift();
    if (sim.skidRight.length > MAX_SKID_SEGMENTS) sim.skidRight.shift();
    sim.skidActive = true;

    spawnParticle(
      'smoke',
      lx,
      y + 0.12,
      lz,
      (Math.random() - 0.5) * 1.6,
      0.8 + Math.random() * 0.8,
      (Math.random() - 0.5) * 1.6,
      0.48,
      0.65 + Math.random() * 0.35
    );
    spawnParticle(
      'smoke',
      rx,
      y + 0.12,
      rz,
      (Math.random() - 0.5) * 1.6,
      0.8 + Math.random() * 0.8,
      (Math.random() - 0.5) * 1.6,
      0.48,
      0.65 + Math.random() * 0.35
    );
  } else {
    sim.currentDriftM = 0;
    sim.skidActive = false;
  }

  // High speed cruise & wrong-way bonus
  if (sim.speed > 76 && !sim.isDrifting) {
    sim.wantedProgress += dt * 0.06;
    if (Math.random() < dt * 2.2) {
      awardSkill('极速突围', 70, 0.8, 0.02);
    }
  }
  sim.wrongWay = sim.d < -0.5 && sim.speed > 32;
  if (sim.wrongWay && Math.random() < dt * 1.5) {
    awardSkill('逆行狂飙', 110, 2.2, 0.04);
  }

  // Skill Chain timer decay -> bank points!
  if (sim.skillTimer > 0) {
    sim.skillTimer -= dt;
    if (sim.skillTimer <= 0) {
      sim.skillTimer = 0;
      bankSkillChain();
    }
  }

  // Track max speed
  sim.maxSpeedKmh = Math.max(sim.maxSpeedKmh, sim.speed * 3.6);

  // Escalate Wanted Heat (1 -> 5 stars) with checkpoints, speed & infractions
  sim.wantedProgress += dt * (0.045 + sim.checkpointIndex * 0.012);
  const nextStars = Math.min(5, Math.max(1, 1 + Math.floor(sim.wantedProgress / 1.45)));
  sim.wantedStars = nextStars;
  sim.wantedStarsMax = Math.max(sim.wantedStarsMax, nextStars);

  // Checkpoints & Finish evaluation
  const cp = CHECKPOINTS[sim.checkpointIndex];
  if (cp && sim.s >= cp.s) {
    sim.checkpointTrigger = true;
    sim.checkpointFlashTimer = 1.0;
    sim.lastCheckpointLabel = cp.label;
    if (cp.isFinish) {
      bankSkillChain();
      store.setFinalStats(computeFinalStats(true));
      store.setPhase('finished');
      return;
    } else {
      sim.timeLeft += cp.bonusSec;
      sim.score += 1500;
      sim.checkpointIndex++;
      sim.wantedProgress += 0.65;
    }
  }

  if (sim.timeLeft <= 0) {
    bankSkillChain();
    store.setFinalStats(computeFinalStats(false));
    store.setPhase('failed');
    return;
  }

  // Update AI & dynamic world entities
  updateTrafficAI(dt);
  updatePoliceAI(dt, sim.wantedStars);
  updatePropsPhysics(dt);
  updateParticles(dt);

  // Push throttled HUD snapshot (~20 Hz)
  sim.timeAccumulator += dt;
  if (sim.timeAccumulator >= 0.05) {
    sim.timeAccumulator = 0;
    const policeBlips: { x: number; z: number; isRoadblock: boolean }[] = [];
    for (const p of sim.police) {
      if (!p.active) continue;
      sampleTrack(p.s, _samp);
      policeBlips.push({
        x: _samp.point.x + _samp.right.x * p.d,
        z: _samp.point.z + _samp.right.z * p.d,
        isRoadblock: p.isRoadblock,
      });
    }
    const nextCp = CHECKPOINTS[Math.min(CHECKPOINTS.length - 1, sim.checkpointIndex)];
    store.setHud({
      speedKmh: Math.max(0, Math.round(sim.speed * 3.6)),
      gear: sim.gear,
      rpm: sim.rpm,
      nitro: Math.round(sim.nitro),
      isNitro: sim.isNitro,
      isDrifting: sim.isDrifting,
      timeLeft: sim.timeLeft,
      elapsed: sim.elapsed,
      checkpointIndex: sim.checkpointIndex,
      totalCheckpoints: CHECKPOINTS.length,
      checkpointLabel: sim.checkpointFlashTimer > 0.05 ? sim.lastCheckpointLabel : nextCp.label,
      checkpointFlash: sim.checkpointFlashTimer,
      distanceLeftM: Math.max(0, Math.round(TRACK_GAMEPLAY_END - sim.s)),
      progress: THREE.MathUtils.clamp(sim.s / TRACK_GAMEPLAY_END, 0, 1),
      wantedStars: sim.wantedStars,
      wantedFlash: Math.sin(sim.elapsed * 9) > 0,
      score: sim.score,
      skillChainScore: Math.round(sim.skillChainScore),
      skillMultiplier: Number(sim.skillMultiplier.toFixed(1)),
      skillTimerNorm: sim.skillTimer / sim.skillMaxTimer,
      activeSkillLabel: sim.activeSkillLabel,
      chainBrokenFlash: sim.chainBrokenTimer,
      hitFlash: sim.hitFlash,
      playerX: sim.worldPos[0],
      playerZ: sim.worldPos[2],
      playerHeading: sim.worldHeading,
      policeBlips,
    });
  }
}

export function getWorldVec(): THREE.Vector3 {
  return _tmpVec.set(sim.worldPos[0], sim.worldPos[1], sim.worldPos[2]);
}
