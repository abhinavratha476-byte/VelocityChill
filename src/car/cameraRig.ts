import * as THREE from 'three';
import type { LoadedCarRig } from './carLoader.js';

export type CameraMode = 0 | 1 | 2 | 3;
export type MenuCameraView = 'landing' | 'setup' | 'showroom';

export const CAMERA_LABELS = [
  'SMOOTH CHASE',
  'LOW CINEMATIC',
  'HOOD / COCKPIT',
  'FAR SCENIC',
];

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/**
 * 4 selectable driving cameras, live 3D showroom drag-to-orbit mode (auto-fit to car bounds),
 * and cinematic Landing Page 3D slideshow cycling vistas & car hero angles.
 */
export class CameraRig {
  public mode: CameraMode = 0;
  public menuView: MenuCameraView = 'landing';
  public orbitYaw = 0.68;
  public orbitPitch = 0.24;
  public orbitZoom = 1.0;
  public userDragging = false;
  private idleOrbitTimer = 0;

  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private camSteer = 0;
  private camSpeed = 0;
  private inited = false;

  cycleMode(): string {
    this.mode = ((this.mode + 1) % 4) as CameraMode;
    this.inited = false;
    return CAMERA_LABELS[this.mode];
  }

  setMenuView(view: MenuCameraView) {
    if (this.menuView !== view) {
      this.menuView = view;
      this.inited = false;
    }
  }

  applyOrbitDrag(dx: number, dy: number) {
    this.orbitYaw -= dx * 0.0085;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.006, 0.06, 0.72);
    this.idleOrbitTimer = 2.8;
  }

  applyOrbitZoom(deltaY: number) {
    this.orbitZoom = THREE.MathUtils.clamp(this.orbitZoom + deltaY * 0.0008, 0.72, 1.55);
  }

  snap() {
    this.inited = false;
  }

  update(
    camera: THREE.PerspectiveCamera,
    rig: LoadedCarRig,
    speedRatio: number,
    steer: number,
    dt: number,
    elapsed: number,
    menuOpen: boolean
  ) {
    rig.root.updateMatrixWorld();

    this.camSteer = THREE.MathUtils.lerp(this.camSteer, steer, damp(5.8, dt));
    this.camSpeed = THREE.MathUtils.lerp(this.camSpeed, speedRatio, damp(4.5, dt));

    if (menuOpen) {
      let targetPos: THREE.Vector3;
      let targetLook: THREE.Vector3;
      let targetFov = 46;

      if (this.menuView === 'landing') {
        // Cinematic 3D slideshow cycling every 6.5s between car hero close-ups & scenic vistas
        const slideIdx = Math.floor(elapsed / 6.5) % 4;
        const slideFrac = (elapsed % 6.5) / 6.5;
        const carCenter = rig.root.position;
        if (slideIdx === 0) {
          const ang = 0.55 + slideFrac * 0.38;
          targetPos = carCenter.clone().add(new THREE.Vector3(Math.sin(ang) * 4.9, 1.35, Math.cos(ang) * 4.9));
          targetLook = carCenter.clone().add(new THREE.Vector3(-0.6, 0.52, 0));
          targetFov = 48;
        } else if (slideIdx === 1) {
          // Sweeping elevated mountain vista looking down the circuit
          const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.root.quaternion);
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rig.root.quaternion);
          targetPos = carCenter.clone().addScaledVector(fwd, -14 + slideFrac * 6).addScaledVector(right, 7.5).add(new THREE.Vector3(0, 6.2, 0));
          targetLook = carCenter.clone().addScaledVector(fwd, 18).add(new THREE.Vector3(0, 1.2, 0));
          targetFov = 58;
        } else if (slideIdx === 2) {
          // Low dramatic front-quarter showcase
          const ang = -0.65 - slideFrac * 0.35;
          targetPos = carCenter.clone().add(new THREE.Vector3(Math.sin(ang) * 4.4, 0.92, Math.cos(ang) * 4.4));
          targetLook = carCenter.clone().add(new THREE.Vector3(0.45, 0.55, 0));
          targetFov = 44;
        } else {
          // High scenic side pan
          const ang = 1.4 + slideFrac * 0.4;
          targetPos = carCenter.clone().add(new THREE.Vector3(Math.sin(ang) * 7.8, 2.8, Math.cos(ang) * 7.8));
          targetLook = carCenter.clone().add(new THREE.Vector3(0, 0.75, 0));
          targetFov = 52;
        }
      } else if (this.menuView === 'showroom') {
        // Dedicated Choose Car / Garage drag-to-orbit camera auto-fitted to car bounding box
        if (!this.userDragging) {
          if (this.idleOrbitTimer > 0) this.idleOrbitTimer -= dt;
          else this.orbitYaw += dt * 0.34;
        }
        const fitDist = Math.max(4.6, rig.boundsSize.length() * 1.26) * this.orbitZoom;
        const cosP = Math.cos(this.orbitPitch);
        const sinP = Math.sin(this.orbitPitch);
        targetPos = rig.root.position.clone().add(
          new THREE.Vector3(
            Math.sin(this.orbitYaw) * cosP * fitDist,
            Math.max(0.6, sinP * fitDist + rig.boundsSize.y * 0.22),
            Math.cos(this.orbitYaw) * cosP * fitDist
          )
        );
        // Aim below the chassis base so the entire car sits cleanly in the open upper viewport above the bottom dock
        targetLook = rig.root.position.clone().add(new THREE.Vector3(0, -rig.boundsSize.y * 0.45, 0));
        targetFov = 45;
      } else {
        // Setup flow scenic orbit
        this.orbitYaw += dt * 0.22;
        targetPos = rig.root.position.clone().add(new THREE.Vector3(Math.sin(this.orbitYaw) * 6.4, 2.1, Math.cos(this.orbitYaw) * 6.4));
        targetLook = rig.root.position.clone().add(new THREE.Vector3(0, 0.55, 0));
        targetFov = 50;
      }

      if (!this.inited) {
        this.camPos.copy(targetPos);
        this.camLook.copy(targetLook);
        this.inited = true;
      } else {
        const rate = this.userDragging ? 18.0 : 5.5;
        this.camPos.lerp(targetPos, damp(rate, dt));
        this.camLook.lerp(targetLook, damp(rate + 2.0, dt));
      }
      camera.position.copy(this.camPos);
      camera.lookAt(this.camLook);
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, damp(5.5, dt));
      camera.updateProjectionMatrix();
      return;
    }

    const vib = (Math.sin(elapsed * 42) * 0.002 + Math.cos(elapsed * 29) * 0.0014) * this.camSpeed;
    let localEye: THREE.Vector3;
    let localTarget: THREE.Vector3;
    let targetFov: number;
    let posRate: number;
    let lookRate: number;

    if (this.mode === 0) {
      // Smooth Chase
      const [cx, cy, cz] = rig.config.chaseCamPos;
      localEye = new THREE.Vector3(cx - this.camSteer * 0.42, cy, cz - this.camSpeed * 0.32);
      localTarget = new THREE.Vector3(this.camSteer * -0.46, 0.72, 9.0);
      targetFov = THREE.MathUtils.lerp(58, 73, this.camSpeed);
      posRate = 9.5;
      lookRate = 13.5;
    } else if (this.mode === 1) {
      // Low Cinematic Follow
      localEye = new THREE.Vector3(-this.camSteer * 0.5, 1.05, -3.95 - this.camSpeed * 0.25);
      localTarget = new THREE.Vector3(this.camSteer * -0.25, 0.55, 10.5);
      targetFov = THREE.MathUtils.lerp(62, 78, this.camSpeed);
      posRate = 11.0;
      lookRate = 15.0;
    } else if (this.mode === 2) {
      // Hood / Cockpit POV (stays locked to chassis while horizon smoothly banks)
      const [hx, hy, hz] = rig.config.hoodCamPos;
      const [lx, ly, lz] = rig.config.hoodCamLook;
      localEye = new THREE.Vector3(hx, hy + vib, hz);
      localTarget = new THREE.Vector3(lx - this.camSteer * 0.36, ly, lz);
      targetFov = THREE.MathUtils.lerp(72, 83, this.camSpeed);
      posRate = 32;
      lookRate = 32;
    } else {
      // Far Scenic
      localEye = new THREE.Vector3(-this.camSteer * 0.55, 3.6, -9.2);
      localTarget = new THREE.Vector3(0, 0.85, 12.0);
      targetFov = THREE.MathUtils.lerp(54, 65, this.camSpeed);
      posRate = 7.0;
      lookRate = 10.5;
    }

    const desiredPos = localEye.applyMatrix4(rig.root.matrixWorld);
    const desiredLook = localTarget.applyMatrix4(rig.root.matrixWorld);

    if (!this.inited || this.mode === 2) {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.inited = true;
    } else {
      this.camPos.lerp(desiredPos, damp(posRate, dt));
      this.camLook.lerp(desiredLook, damp(lookRate, dt));
    }

    camera.position.copy(this.camPos);
    camera.lookAt(this.camLook);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, damp(6.5, dt));
    camera.updateProjectionMatrix();
  }
}
