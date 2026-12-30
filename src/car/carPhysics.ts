import * as THREE from 'three';
import { TRACK_CONSTANTS, TrackCircuit } from '../scene/trackCircuit.js';
import type { LoadedCarRig } from './carLoader.js';
import type { MapConfig } from '../config/maps.js';

export interface DriveTelemetry {
  speedKmh: number;
  speedRatio: number;
  gear: 'R' | 'N' | 1 | 2 | 3 | 4 | 5 | 6;
  rpm: number;
  rpmNorm: number;
  boostCharge: number;
  boosting: boolean;
  drifting: boolean;
  braking: boolean;
  rubbing: boolean;
}

interface PoseSnapshot {
  pos: THREE.Vector3;
  heading: number;
  roadPitch: number;
  roadBank: number;
  chassisPitch: number;
  chassisRoll: number;
  suspHeave: number;
  steer: number;
  wheelAngle: number;
}

const GRAVITY = 9.81;
const AIR_RHO = 1.225;
const WHEEL_RADIUS_M = 0.335;
const FIXED_DT = 1 / 120;

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * 120 Hz fixed-timestep vehicle dynamics + sub-frame pose interpolation:
 * - Second-order spring-damped progressive steering rack + speed-sensitive lock taper
 * - Progressive pedal & handbrake curves (smooth tip-in and drift transition)
 * - Bell-shaped torque curve x 6-speed gearbox x final drive + upshift torque-cut & clutch launch
 * - Quadratic aero drag (CdA), downforce normal load, and mountain slope gravity
 * - 4-zone longitudinal/lateral load transfer + spring-damper chassis pitch/roll/heave
 */
export class CarPhysicsController {
  public readonly keys = new Set<string>();
  public readonly touch = { left: false, right: false, gas: false, brake: false, drift: false };
  public steerSmoothed = 0;
  public speed = 0;
  public heading = 0;

  private steerPos = 0;
  private steerVel = 0;
  private vel = new THREE.Vector3();
  private throttlePedal = 0;
  private brakePedal = 0;
  private handbrakePedal = 0;
  private boostBlend = 0;
  private gear: 'R' | 'N' | 1 | 2 | 3 | 4 | 5 | 6 = 'N';
  private rpm = 1050;
  private shiftCutTimer = 0;
  private shiftCooldown = 0;
  private boostCharge = 1.0;

  private roadPitch = 0;
  private roadBank = 0;
  private chassisPitch = 0;
  private chassisPitchVel = 0;
  private chassisRoll = 0;
  private chassisRollVel = 0;
  private suspHeave = 0;
  private suspHeaveVel = 0;
  private prevRoadY = 0;
  private wheelAngle = 0;

  private accumulator = 0;
  private prevPose: PoseSnapshot;
  private currPose: PoseSnapshot;
  private lastTelemetry: DriveTelemetry;

  private rig: LoadedCarRig;
  private readonly circuit: TrackCircuit;
  private readonly spray: {
    points: THREE.Points;
    geo: THREE.BufferGeometry;
    pos: Float32Array;
    vel: Float32Array;
    life: Float32Array;
    count: number;
    cursor: number;
  };
  private headlightStrength = 0.6;
  private roadGripMult = 1.0;
  private volumetricsOn = true;

  constructor(initialRig: LoadedCarRig, circuit: TrackCircuit, scene: THREE.Scene) {
    this.rig = initialRig;
    this.circuit = circuit;
    this.spray = this.createSnowSpray(scene);
    this.prevPose = this.makeZeroPose();
    this.currPose = this.makeZeroPose();
    this.lastTelemetry = {
      speedKmh: 0,
      speedRatio: 0,
      gear: 'N',
      rpm: initialRig.config.handling.idleRpm,
      rpmNorm: 0,
      boostCharge: 1,
      boosting: false,
      drifting: false,
      braking: false,
      rubbing: false,
    };
    this.resetToTrack(0);
  }

  private makeZeroPose(): PoseSnapshot {
    return {
      pos: new THREE.Vector3(),
      heading: 0,
      roadPitch: 0,
      roadBank: 0,
      chassisPitch: 0,
      chassisRoll: 0,
      suspHeave: 0,
      steer: 0,
      wheelAngle: 0,
    };
  }

  setRig(newRig: LoadedCarRig) {
    this.rig.bodyGroup.rotation.set(0, 0, 0);
    this.rig.bodyGroup.position.set(0, 0, 0);
    this.rig = newRig;
    this.rpm = newRig.config.handling.idleRpm;
    this.rig.volumetricConeMat.uniforms.uStrength.value = 0.18 * this.headlightStrength;
    this.rig.volumetricCones.forEach((c) => (c.visible = this.volumetricsOn));
    if (this.rig.headSpotLight) this.rig.headSpotLight.intensity = 95 * this.headlightStrength;
    this.applyPose(1.0);
  }

  setVolumetricsEnabled(enabled: boolean) {
    this.volumetricsOn = enabled;
    this.rig.volumetricCones.forEach((c) => (c.visible = enabled));
  }

  applyMap(map: MapConfig) {
    this.headlightStrength = map.headlightStrength;
    this.roadGripMult = THREE.MathUtils.lerp(1.0, 0.87, map.roadWetness);
    this.rig.volumetricConeMat.uniforms.uStrength.value = 0.18 * map.headlightStrength;
    if (this.rig.headSpotLight) {
      this.rig.headSpotLight.intensity = 95 * map.headlightStrength;
    }
    const mat = this.spray.points.material as THREE.PointsMaterial;
    if (map.weatherType === 'snow') {
      mat.color.set('#e1eaf2');
      mat.opacity = 0.38;
    } else if (map.weatherType === 'dust') {
      mat.color.set('#d8b182');
      mat.opacity = 0.30;
    } else if (map.weatherType === 'embers') {
      mat.color.set('#80cbd0');
      mat.opacity = 0.20;
    } else {
      mat.color.set('#9ab4b8');
      mat.opacity = 0.24;
    }
  }

  resetToTrack(t: number | null = null) {
    if (t === null) {
      t = this.circuit.project(this.currPose.pos.x, this.currPose.pos.z).t;
    }
    const pos = this.circuit.pointAtLateral(t, -1.6);
    const fwd = this.circuit.tangentAt(t);
    const bank = this.circuit.bankAngleAt(t);
    this.prevRoadY = pos.y;
    this.heading = Math.atan2(fwd.x, fwd.z);
    this.roadPitch = -fwd.y * 0.35;
    this.roadBank = -bank * 0.65;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    this.steerPos = 0;
    this.steerVel = 0;
    this.steerSmoothed = 0;
    this.throttlePedal = 0;
    this.brakePedal = 0;
    this.handbrakePedal = 0;
    this.boostBlend = 0;
    this.gear = 'N';
    this.rpm = this.rig.config.handling.idleRpm;
    this.shiftCutTimer = 0;
    this.shiftCooldown = 0;
    this.chassisPitch = 0;
    this.chassisPitchVel = 0;
    this.chassisRoll = 0;
    this.chassisRollVel = 0;
    this.suspHeave = 0;
    this.suspHeaveVel = 0;
    this.wheelAngle = 0;
    this.accumulator = 0;

    this.capturePose(this.currPose, pos);
    this.copyPose(this.prevPose, this.currPose);
    this.applyPose(1.0);
  }

  private capturePose(dst: PoseSnapshot, pos: THREE.Vector3) {
    dst.pos.copy(pos);
    dst.heading = this.heading;
    dst.roadPitch = this.roadPitch;
    dst.roadBank = this.roadBank;
    dst.chassisPitch = this.chassisPitch;
    dst.chassisRoll = this.chassisRoll;
    dst.suspHeave = this.suspHeave;
    dst.steer = this.steerSmoothed;
    dst.wheelAngle = this.wheelAngle;
  }

  private copyPose(dst: PoseSnapshot, src: PoseSnapshot) {
    dst.pos.copy(src.pos);
    dst.heading = src.heading;
    dst.roadPitch = src.roadPitch;
    dst.roadBank = src.roadBank;
    dst.chassisPitch = src.chassisPitch;
    dst.chassisRoll = src.chassisRoll;
    dst.suspHeave = src.suspHeave;
    dst.steer = src.steer;
    dst.wheelAngle = src.wheelAngle;
  }

  private applyPose(alpha: number) {
    const a = this.prevPose;
    const b = this.currPose;

    this.rig.root.position.lerpVectors(a.pos, b.pos, alpha);
    const interpHeading = lerpAngle(a.heading, b.heading, alpha);
    const interpRoadPitch = THREE.MathUtils.lerp(a.roadPitch, b.roadPitch, alpha);
    const interpRoadBank = THREE.MathUtils.lerp(a.roadBank, b.roadBank, alpha);
    this.rig.root.rotation.set(interpRoadPitch, interpHeading, interpRoadBank, 'YXZ');

    const cPitch = THREE.MathUtils.lerp(a.chassisPitch, b.chassisPitch, alpha);
    const cRoll = THREE.MathUtils.lerp(a.chassisRoll, b.chassisRoll, alpha);
    const heave = THREE.MathUtils.lerp(a.suspHeave, b.suspHeave, alpha);
    this.rig.bodyGroup.rotation.set(cPitch, 0, cRoll, 'YXZ');
    this.rig.bodyGroup.position.y = heave;

    const steer = THREE.MathUtils.lerp(a.steer, b.steer, alpha);
    const wAng = THREE.MathUtils.lerp(a.wheelAngle, b.wheelAngle, alpha);
    if (this.rig.steeringPivot) {
      this.rig.steeringPivot.rotation.z = -steer * 0.68;
    }
    for (const w of this.rig.wheels) {
      w.pivot.rotation.x = wAng / w.radius;
    }
    for (const fw of this.rig.frontWheels) {
      fw.rotation.y = steer * 0.34;
    }
  }

  private createSnowSpray(scene: THREE.Scene) {
    const count = 260;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const life = new Float32Array(count).fill(-1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));

    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 22);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.32)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;

    const mat = new THREE.PointsMaterial({
      color: '#e1eaf2',
      map: tex,
      size: 0.28,
      transparent: true,
      alphaTest: 0.02,
      opacity: 0.26,
      depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    scene.add(points);
    return { points, geo, pos, vel, life, count, cursor: 0 };
  }

  private sampleTorqueCurve(rpmNorm: number): number {
    const x = THREE.MathUtils.clamp(rpmNorm, 0, 1);
    const rise = 0.52 + 0.48 * Math.sin(Math.min(1, x / 0.65) * Math.PI * 0.5);
    const topEndDrop = x > 0.78 ? 1.0 - (x - 0.78) * 0.85 : 1.0;
    return rise * topEndDrop;
  }

  /**
   * Advances vehicle physics on a locked 120 Hz fixed-timestep accumulator and interpolates
   * the visual rig smoothly to the current render timestamp.
   */
  update(dt: number, elapsed: number, cruiserPositions: THREE.Vector3[], drivingEnabled: boolean): DriveTelemetry {
    this.accumulator = Math.min(this.accumulator + dt, FIXED_DT * 6);
    let steps = 0;

    while (this.accumulator >= FIXED_DT && steps < 6) {
      this.copyPose(this.prevPose, this.currPose);
      this.lastTelemetry = this.stepPhysics(FIXED_DT, elapsed, cruiserPositions, drivingEnabled);
      this.accumulator -= FIXED_DT;
      steps++;
    }

    const alpha = THREE.MathUtils.clamp(this.accumulator / FIXED_DT, 0, 1);
    this.applyPose(alpha);

    const fwd = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.updateSpray(dt, fwd, this.lastTelemetry.drifting);

    const tailIntensity = this.lastTelemetry.braking ? 9.6 : 3.8 + Math.sin(elapsed * 7.0) * 0.65;
    for (const m of this.rig.taillightMats) m.emissiveIntensity = tailIntensity;
    this.rig.tailGlowLight.intensity = this.lastTelemetry.braking ? 5.2 : 2.3;

    return this.lastTelemetry;
  }

  private stepPhysics(
    dt: number,
    _elapsed: number,
    cruiserPositions: THREE.Vector3[],
    drivingEnabled: boolean
  ): DriveTelemetry {
    const h = this.rig.config.handling;
    const maxSpeed = h.topSpeedKmh / 3.6;
    const boostMaxSpeed = h.boostSpeedKmh / 3.6;

    const rawThrottle = drivingEnabled && (this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touch.gas) ? 1 : 0;
    const rawBrake = drivingEnabled && (this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touch.brake) ? 1 : 0;
    const steerL = drivingEnabled && (this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touch.left) ? 1 : 0;
    const steerR = drivingEnabled && (this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touch.right) ? 1 : 0;
    const wantBoost = drivingEnabled && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && rawThrottle > 0;
    const rawHandbrake = drivingEnabled && (this.keys.has('Space') || this.touch.drift) ? 1 : 0;

    // Frame-rate-independent smooth pedal ramps
    this.throttlePedal = THREE.MathUtils.lerp(
      this.throttlePedal,
      rawThrottle,
      damp(rawThrottle > this.throttlePedal ? 4.4 : 9.5, dt)
    );
    this.brakePedal = THREE.MathUtils.lerp(
      this.brakePedal,
      rawBrake,
      damp(rawBrake > this.brakePedal ? 7.5 : 12.5, dt)
    );
    this.handbrakePedal = THREE.MathUtils.lerp(
      this.handbrakePedal,
      rawHandbrake,
      damp(rawHandbrake > this.handbrakePedal ? 8.5 : 11.0, dt)
    );

    const boosting = wantBoost && this.boostCharge > 0.04;
    if (boosting) this.boostCharge = Math.max(0, this.boostCharge - 0.22 * dt);
    else this.boostCharge = Math.min(1, this.boostCharge + 0.11 * dt);
    this.boostBlend = THREE.MathUtils.lerp(this.boostBlend, boosting ? 1 : 0, damp(6.0, dt));

    const fwd = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let forwardVel = this.vel.dot(fwd);
    let lateralVel = this.vel.dot(right);
    const absFwd = Math.abs(forwardVel);

    // Smooth, responsive steering rack without over-damped sluggishness
    const rawSteer = steerL - steerR;
    const slipAngle = absFwd > 1.8 ? Math.atan2(lateralVel, absFwd) : 0;
    const satAssist =
      this.handbrakePedal < 0.2 && Math.abs(slipAngle) > 0.14
        ? THREE.MathUtils.clamp(-slipAngle * 0.22, -0.2, 0.2)
        : 0;
    const steerTarget = THREE.MathUtils.clamp(rawSteer + satAssist, -1, 1);

    const releasingToCenter = Math.abs(rawSteer) < 0.01;
    const omega = (releasingToCenter ? 15.5 : 12.0) * THREE.MathUtils.clamp(h.grip / 8.5, 0.85, 1.2);
    const zeta = 0.94;
    const accelSteer = (steerTarget - this.steerPos) * omega * omega - 2 * zeta * omega * this.steerVel;
    this.steerVel += accelSteer * dt;
    this.steerPos = THREE.MathUtils.clamp(this.steerPos + this.steerVel * dt, -1, 1);

    // Gentle progressive curve that preserves instant small corrections & full cornering lock
    const absS = Math.abs(this.steerPos);
    this.steerSmoothed = Math.sign(this.steerPos) * (0.8 * absS + 0.2 * absS * absS);

    const projNow = this.circuit.project(this.currPose.pos.x, this.currPose.pos.z);
    const trackTangent = this.circuit.tangentAt(projNow.t);
    const slopeSin = THREE.MathUtils.clamp(trackTangent.y, -0.25, 0.25);

    const aeroDownforceN = 0.5 * AIR_RHO * h.downforceClA * forwardVel * Math.abs(forwardVel);
    const totalNormalN = h.massKg * GRAVITY + aeroDownforceN;

    const { shiftCutActive } = this.updateTransmission(forwardVel, dt);
    const rpmNorm = THREE.MathUtils.clamp((this.rpm - h.idleRpm) / (h.redlineRpm - h.idleRpm), 0, 1);

    const activeGearIdx = typeof this.gear === 'number' ? this.gear : 1;
    const gearRatio = this.gear === 'R' ? 3.1 : h.gearRatios[activeGearIdx - 1];
    const drivetrainEff = 0.88;
    const torqueMult = this.sampleTorqueCurve(rpmNorm);
    const boostMult = 1.0 + 0.28 * this.boostBlend;

    const clutchBite = THREE.MathUtils.clamp(0.42 + (absFwd / 10.5) * 0.58, 0.42, 1.0);
    const wheelForceCapFromPower =
      absFwd > 8 ? (h.maxPowerKw * 1000 * boostMult) / absFwd : Number.POSITIVE_INFINITY;
    const rawDriveForce =
      ((h.peakTorqueNm * torqueMult * boostMult * gearRatio * h.finalDrive * drivetrainEff) / WHEEL_RADIUS_M) *
      this.throttlePedal *
      clutchBite;
    let longitudinalForceN = Math.min(rawDriveForce, wheelForceCapFromPower);

    if (shiftCutActive) longitudinalForceN = 0;
    else longitudinalForceN *= 1.0 - this.handbrakePedal * 0.92;

    const aeroDragN = 0.5 * AIR_RHO * h.dragAreaCdA * forwardVel * Math.abs(forwardVel);
    const rollingResN = 0.015 * totalNormalN * Math.sign(forwardVel || 0);
    const engineBrakeN = this.throttlePedal < 0.05 && forwardVel > 0.5 ? 260 + rpmNorm * 620 : 0;
    const gradeForceN = -h.massKg * GRAVITY * slopeSin * 0.72;

    const tireLongLimitN = totalNormalN * h.tireGripMu * this.roadGripMult * 0.96;
    longitudinalForceN = THREE.MathUtils.clamp(longitudinalForceN, -tireLongLimitN, tireLongLimitN);

    let netLongForceN = longitudinalForceN - aeroDragN - rollingResN - engineBrakeN + gradeForceN;

    if (this.brakePedal > 0.03) {
      if (forwardVel > 0.8) {
        const brakeForceN = totalNormalN * h.tireGripMu * this.roadGripMult * 1.18 * this.brakePedal;
        netLongForceN -= brakeForceN;
      } else {
        const revDriveN = ((h.peakTorqueNm * 0.62 * 3.1 * h.finalDrive) / WHEEL_RADIUS_M) * this.brakePedal;
        netLongForceN = -Math.min(revDriveN, tireLongLimitN * 0.6) - aeroDragN + gradeForceN;
        if (forwardVel <= -18.5) netLongForceN = 0;
      }
    }

    if (this.handbrakePedal > 0.05 && absFwd > 0.2) {
      netLongForceN -= Math.sign(forwardVel) * totalNormalN * 0.44 * this.handbrakePedal;
    }

    const longAccel = netLongForceN / h.massKg;
    const prevFwdVel = forwardVel;
    forwardVel += longAccel * dt;

    if (
      this.throttlePedal < 0.05 &&
      this.brakePedal < 0.05 &&
      Math.abs(forwardVel) < 0.35 &&
      Math.sign(prevFwdVel) !== Math.sign(forwardVel)
    ) {
      forwardVel = 0;
    }

    const targetTop = THREE.MathUtils.lerp(maxSpeed, boostMaxSpeed, this.boostBlend);
    forwardVel = THREE.MathUtils.clamp(forwardVel, -18.5, targetTop);

    const longG = longAccel / GRAVITY;
    const frontLoadRatio = THREE.MathUtils.clamp(0.5 - longG * 0.24, 0.28, 0.72);
    const frontBiteFactor = frontLoadRatio / 0.5;
    const rearLoadRatio = 1.0 - frontLoadRatio;

    const dirSign = forwardVel >= -0.4 ? 1 : -1;
    const lowSpeedAckermann = Math.min(1, absFwd / 5.5);
    const highSpeedStability = 1.0 / (1.0 + absFwd / 92.0);
    const handbrakePivot = THREE.MathUtils.lerp(1.0, 1.42, this.handbrakePedal);
    const turnAuthority =
      this.steerSmoothed *
      2.48 *
      (0.26 + 0.74 * lowSpeedAckermann) *
      highSpeedStability *
      (0.84 + 0.16 * frontBiteFactor) *
      handbrakePivot;
    this.heading += turnAuthority * dirSign * dt;

    fwd.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    right.set(-fwd.z, 0, fwd.x);

    const lateralMu = h.tireGripMu * this.roadGripMult * (0.72 + 0.28 * rearLoadRatio);
    const slipDeg = Math.abs(slipAngle);
    const peakSlipRad = THREE.MathUtils.lerp(0.22, 0.14, h.driftFactor);
    const slipFalloff =
      slipDeg <= peakSlipRad ? 1.0 : 1.0 / (1.0 + (slipDeg - peakSlipRad) * (2.1 + h.driftFactor * 2.4));
    const normalGripRate = (5.8 + lateralMu * 3.2) * (1.0 - h.driftFactor * 0.28) * slipFalloff;
    const rearGripRate = THREE.MathUtils.lerp(normalGripRate, 1.95, this.handbrakePedal);

    lateralVel = THREE.MathUtils.lerp(lateralVel, 0, damp(rearGripRate, dt));

    if (absFwd > 14 && Math.abs(this.steerSmoothed) > 0.35 && (this.handbrakePedal > 0.2 || this.throttlePedal > 0.85)) {
      const driftRatio = Math.max(this.handbrakePedal, this.throttlePedal > 0.85 ? 0.25 : 0);
      lateralVel -= this.steerSmoothed * h.driftFactor * 5.0 * driftRatio * dt;
    }

    this.vel.copy(fwd).multiplyScalar(forwardVel).addScaledVector(right, lateralVel);
    this.speed = this.vel.length();

    const nextPos = this.currPose.pos.clone().addScaledVector(this.vel, dt);

    const proj = this.circuit.project(nextPos.x, nextPos.z);
    const railLimit = TRACK_CONSTANTS.GUARDRAIL_OFFSET - 1.1;
    let rubbing = false;
    if (Math.abs(proj.lateral) > railLimit) {
      rubbing = true;
      const clampedLat = THREE.MathUtils.clamp(proj.lateral, -railLimit, railLimit);
      const safe = this.circuit.pointAtLateral(proj.t, clampedLat);
      nextPos.x = safe.x;
      nextPos.z = safe.z;

      const trackFwd = this.circuit.tangentAt(proj.t);
      const targetHeading = Math.atan2(trackFwd.x, trackFwd.z);
      this.heading = lerpAngle(this.heading, targetHeading, damp(8.5, dt));
      this.vel.multiplyScalar(Math.pow(0.95, dt * 60));
    }

    for (const cp of cruiserPositions) {
      const dx = nextPos.x - cp.x;
      const dz = nextPos.z - cp.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < 8.5 && dSq > 0.001) {
        const d = Math.sqrt(dSq);
        const push = (2.92 - d) * 0.42;
        nextPos.x += (dx / d) * push;
        nextPos.z += (dz / d) * push;
        this.vel.multiplyScalar(0.985);
      }
    }

    const pFinal = this.circuit.project(nextPos.x, nextPos.z);
    const bank = this.circuit.bankAngleAt(pFinal.t);
    const roadY = pFinal.centerY + pFinal.lateral * Math.sin(bank);
    const roadVerticalStep = (roadY - this.prevRoadY) / dt;
    this.prevRoadY = roadY;
    nextPos.y = roadY;

    const trackFwdFinal = this.circuit.tangentAt(pFinal.t);
    this.roadPitch = -trackFwdFinal.y * 0.35;
    this.roadBank = -bank * 0.65;

    const kPitch = 95 * h.suspStiffness;
    const cPitch = 15.2 * Math.sqrt(h.suspStiffness);
    const targetPitch = THREE.MathUtils.clamp(-longG * 0.025 + (shiftCutActive ? 0.011 : 0), -0.036, 0.04);
    this.chassisPitchVel += ((targetPitch - this.chassisPitch) * kPitch - this.chassisPitchVel * cPitch) * dt;
    this.chassisPitch += this.chassisPitchVel * dt;

    const lateralG = (this.steerSmoothed * absFwd * absFwd * 0.0021 - lateralVel * 0.45) / GRAVITY;
    const targetRoll = THREE.MathUtils.clamp(lateralG * 0.03, -0.044, 0.044);
    this.chassisRollVel += ((targetRoll - this.chassisRoll) * kPitch - this.chassisRollVel * cPitch) * dt;
    this.chassisRoll += this.chassisRollVel * dt;

    const targetHeave = THREE.MathUtils.clamp(-roadVerticalStep * 0.006, -0.026, 0.026);
    this.suspHeaveVel += ((targetHeave - this.suspHeave) * 140 - this.suspHeaveVel * 17) * dt;
    this.suspHeave += this.suspHeaveVel * dt;

    this.wheelAngle += forwardVel * dt;
    this.capturePose(this.currPose, nextPos);

    const braking = (this.brakePedal > 0.15 && forwardVel > 0.6) || this.handbrakePedal > 0.25;
    const drifting = Math.abs(slipAngle) > 0.15 || this.handbrakePedal > 0.25;
    const speedRatio = THREE.MathUtils.clamp(this.speed / boostMaxSpeed, 0, 1);

    return {
      speedKmh: Math.round(this.speed * 3.6),
      speedRatio,
      gear: this.gear,
      rpm: Math.round(this.rpm),
      rpmNorm,
      boostCharge: this.boostCharge,
      boosting,
      drifting,
      braking,
      rubbing,
    };
  }

  private updateTransmission(forwardVel: number, dt: number): { shiftCutActive: boolean } {
    const h = this.rig.config.handling;
    this.shiftCutTimer = Math.max(0, this.shiftCutTimer - dt);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);

    if (forwardVel < -0.5) {
      this.gear = 'R';
      const revRpm = h.idleRpm + (Math.abs(forwardVel) / 18.5) * (h.redlineRpm - h.idleRpm) * 0.68;
      this.rpm = THREE.MathUtils.lerp(this.rpm, revRpm, damp(10, dt));
      return { shiftCutActive: false };
    }

    if (forwardVel < 0.4 && this.throttlePedal < 0.08) {
      this.gear = 'N';
      this.rpm = THREE.MathUtils.lerp(this.rpm, h.idleRpm, damp(7, dt));
      return { shiftCutActive: false };
    }

    let g = typeof this.gear === 'number' ? this.gear : 1;
    const wheelRps = Math.max(0, forwardVel) / (Math.PI * 2 * WHEEL_RADIUS_M);

    const rpmForGear = (gearIdx: number) => {
      const ratio = h.gearRatios[gearIdx - 1];
      const mechRpm = wheelRps * 60 * ratio * h.finalDrive;
      const launchSlipFloor = h.idleRpm + this.throttlePedal * (h.redlineRpm - h.idleRpm) * 0.36;
      const clutchLock = THREE.MathUtils.clamp(forwardVel / 12.0, 0, 1);
      return Math.max(h.idleRpm, THREE.MathUtils.lerp(Math.max(mechRpm, launchSlipFloor), mechRpm, clutchLock));
    };

    const currentMechRpm = rpmForGear(g);
    const upThreshold = h.redlineRpm * 0.92;
    const downThreshold = h.idleRpm + (h.redlineRpm - h.idleRpm) * 0.34;

    if (this.shiftCooldown <= 0) {
      if (currentMechRpm > upThreshold && g < 6 && this.throttlePedal > 0.15) {
        g++;
        this.shiftCutTimer = 0.11;
        this.shiftCooldown = 0.35;
      } else if (currentMechRpm < downThreshold && g > 1) {
        g--;
        this.shiftCooldown = 0.3;
      }
    }

    this.gear = g as 1 | 2 | 3 | 4 | 5 | 6;
    const targetRpm = THREE.MathUtils.clamp(rpmForGear(g), h.idleRpm, h.redlineRpm);
    const rpmLerp = this.shiftCutTimer > 0 ? 18 : 11;
    this.rpm = THREE.MathUtils.lerp(this.rpm, targetRpm, damp(rpmLerp, dt));

    return { shiftCutActive: this.shiftCutTimer > 0 };
  }

  private updateSpray(dt: number, fwd: THREE.Vector3, drifting: boolean) {
    const s = this.spray;
    const ratio = this.speed / 75;
    if (ratio > 0.12) {
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const count = drifting ? 6 : Math.min(4, Math.ceil(ratio * 4));
      for (let e = 0; e < count; e++) {
        const i = s.cursor;
        s.cursor = (s.cursor + 1) % s.count;
        const side = (i % 2 === 0 ? 1 : -1) * 0.84;
        const spawn = this.rig.root.position.clone().addScaledVector(fwd, -1.9).addScaledVector(right, side);
        s.pos[i * 3] = spawn.x + (Math.random() - 0.5) * 0.25;
        s.pos[i * 3 + 1] = spawn.y + 0.14 + Math.random() * 0.12;
        s.pos[i * 3 + 2] = spawn.z + (Math.random() - 0.5) * 0.25;
        s.vel[i * 3] = -fwd.x * (3.0 + Math.random() * 3.0) + (Math.random() - 0.5) * (drifting ? 4.2 : 2.0);
        s.vel[i * 3 + 1] = 1.1 + Math.random() * 1.9 * ratio;
        s.vel[i * 3 + 2] = -fwd.z * (3.0 + Math.random() * 3.0) + (Math.random() - 0.5) * (drifting ? 4.2 : 2.0);
        s.life[i] = 0.45 + Math.random() * 0.34;
      }
    }
    for (let i = 0; i < s.count; i++) {
      if (s.life[i] <= 0) {
        s.pos[i * 3 + 1] = -999;
        continue;
      }
      s.life[i] -= dt;
      s.pos[i * 3] += s.vel[i * 3] * dt;
      s.pos[i * 3 + 1] += s.vel[i * 3 + 1] * dt;
      s.pos[i * 3 + 2] += s.vel[i * 3 + 2] * dt;
      s.vel[i * 3 + 1] -= 3.5 * dt;
    }
    s.geo.attributes.position.needsUpdate = true;
  }
}
