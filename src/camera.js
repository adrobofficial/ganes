import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

const BASE_FOV = 64;
const MAX_FOV = 90;
const BASE_DISTANCE = 8.4;

export class ThirdPersonCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0; // radians, 0 looks toward -Z
    this.pitch = 0.22; // slight downward angle

    this.currentFov = BASE_FOV;
    this.currentBank = 0;
    this.currentDist = BASE_DISTANCE;
    this.shakeTime = 0;
    this.impact = 0;

    this._right = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._desiredPivot = new THREE.Vector3();
    this._desiredCamPos = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  kick(amount = 1) {
    this.impact = Math.max(this.impact, amount);
  }

  rotate(dx, dy, sensitivity = 0.0022) {
    this.yaw -= dx * sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * sensitivity, -1.38, 1.15);
  }

  update(dt, player, webSystem, allowShake = true) {
    const pos = player.root.position;
    const speed = player.getSpeed();
    const speedNorm = THREE.MathUtils.clamp((speed - 14) / 55, 0, 1);

    // Camera basis from yaw/pitch
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);

    // Forward vector from camera toward world
    this._forward.set(-sinYaw * cosPitch, -sinPitch, -cosYaw * cosPitch).normalize();
    this._right.crossVectors(this._forward, this._up).normalize();

    // Offset pivot slightly RIGHT and UP of character so character sits
    // slightly LEFT and slightly BELOW the exact center crosshair.
    const shoulderOffset = 1.45;
    const heightOffset = 2.55;

    this._desiredPivot
      .copy(pos)
      .addScaledVector(this._right, shoulderOffset);
    this._desiredPivot.y += heightOffset;

    // Subtle dynamic swing offset toward swing lateral direction
    if (webSystem.isAttached) {
      const lateralSpeed = player.velocity.dot(this._right);
      const targetBank = THREE.MathUtils.clamp(-lateralSpeed * 0.0032, -0.1, 0.1);
      this.currentBank = THREE.MathUtils.lerp(this.currentBank, targetBank, Math.min(1, 5 * dt));
    } else {
      this.currentBank = THREE.MathUtils.lerp(this.currentBank, 0, Math.min(1, 6 * dt));
    }

    // Pull back as speed rises. The orbit itself stays locked to the character.
    const dynamicDist = BASE_DISTANCE + speedNorm * 3.4;
    this.currentDist = THREE.MathUtils.lerp(this.currentDist, dynamicDist, Math.min(1, 4 * dt));

    let dist = this.currentDist;
    const clearance = 0.9;
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = (this.currentDist * i) / steps;
      const x = this._desiredPivot.x - this._forward.x * t;
      const y = this._desiredPivot.y - this._forward.y * t;
      const z = this._desiredPivot.z - this._forward.z * t;
      if (y < getTerrainHeight(x, z) + clearance) {
        dist = Math.max(1.8, ((i - 1) / steps) * this.currentDist);
        break;
      }
    }

    this._desiredCamPos
      .copy(this._desiredPivot)
      .addScaledVector(this._forward, -dist);

    // Dynamic FOV scaling with speed
    const targetFov = THREE.MathUtils.lerp(BASE_FOV, MAX_FOV, speedNorm);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, 6 * dt));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this._desiredCamPos);
    this.impact = Math.max(0, this.impact - dt * 1.7);
    if (this.impact > 0) {
      const amp = this.impact * this.impact * 0.7;
      const wobble = performance.now() * 0.05;
      this.camera.position.x += Math.sin(wobble) * amp;
      this.camera.position.y += Math.cos(wobble * 1.3) * amp * 0.65;
    }
    if (allowShake && speedNorm > 0.25) {
      this.shakeTime += dt * (24 + speedNorm * 18);
      const shakeAmp = Math.pow((speedNorm - 0.25) / 0.75, 1.5) * 0.1;
      const sx = Math.sin(this.shakeTime * 1.7) * shakeAmp;
      const sy = Math.cos(this.shakeTime * 2.3) * shakeAmp * 0.8;
      this.camera.position.addScaledVector(this._right, sx);
      this.camera.position.y += sy;
    }
    this.camera.lookAt(this._desiredPivot);

    // Apply subtle cinematic roll/bank during fast lateral swings
    if (Math.abs(this.currentBank) > 0.0005) {
      this.camera.rotateZ(this.currentBank);
    }
  }
}
