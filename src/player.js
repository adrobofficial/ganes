import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getTerrainHeight, HALF_WORLD } from './terrain.js';

const GRAVITY = 24;
const GROUND_WALK_SPEED = 11;
const GROUND_SPRINT_SPEED = 19;
const JUMP_SPEED = 15.5;
const MAX_AIR_SPEED = 56;

const ANIM_NAMES = {
  idle: 'CharacterArmature|CharacterArmature|CharacterArmature|Idle',
  walk: 'CharacterArmature|CharacterArmature|CharacterArmature|Walk',
  run: 'CharacterArmature|CharacterArmature|CharacterArmature|Run',
  jump: 'CharacterArmature|CharacterArmature|CharacterArmature|Jump',
  jumpIdle: 'CharacterArmature|CharacterArmature|CharacterArmature|Jump_Idle',
  jumpLand: 'CharacterArmature|CharacterArmature|CharacterArmature|Jump_Land',
  runHold: 'CharacterArmature|CharacterArmature|CharacterArmature|Run_Hold',
};

export class PlayerController {
  constructor(scene, world, webSystem) {
    this.scene = scene;
    this.world = world;
    this.web = webSystem;

    this.root = new THREE.Group();
    this.root.position.set(0, getTerrainHeight(0, 0), 0);
    this.scene.add(this.root);

    this.model = null;
    this.mixer = null;
    this.actions = {};
    this.currentAction = null;
    this.currentState = '';
    this.leftHandBone = null;
    this.leftUpperArmBone = null;
    this.leftLowerArmBone = null;

    this.velocity = new THREE.Vector3();
    this.isGrounded = true;
    this.wasGrounded = true;
    this.landTimer = 0;
    this.jumpAnimTimer = 0;
    this.airTime = 0;
    this.isTaut = false;
    this.yaw = 0;

    this._handWorldPos = new THREE.Vector3();
    this._moveDir = new THREE.Vector3();
    this._camForward = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._toPlayer = new THREE.Vector3();
    this._tangent = new THREE.Vector3();
    this._targetQuat = new THREE.Quaternion();
    this._tiltEuler = new THREE.Euler();
    this._tiltQuat = new THREE.Quaternion();
  }

  async load() {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync('assets/Cube Guy Character.glb');

    this.model = gltf.scene;
    this.model.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
      if (child.isBone || child.isObject3D) {
        const cleanName = child.name.replace(/\./g, '');
        if (cleanName === 'FistL_end' || (cleanName === 'FistL' && !this.leftHandBone)) {
          this.leftHandBone = child;
        } else if (cleanName === 'UpperArmL') {
          this.leftUpperArmBone = child;
        } else if (cleanName === 'LowerArmL') {
          this.leftLowerArmBone = child;
        }
      }
    });

    this.root.add(this.model);

    // Setup existing animations
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const [key, clipName] of Object.entries(ANIM_NAMES)) {
      const clip = THREE.AnimationClip.findByName(gltf.animations, clipName);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (key === 'jump' || key === 'jumpLand') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[key] = action;
    }

    this._playState('idle', 0.01);
  }

  _playState(name, fadeDuration = 0.16, timeScale = 1.0) {
    const next = this.actions[name];
    if (!next) return;

    if (this.currentState === name) {
      next.timeScale = timeScale;
      return;
    }

    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.fadeOut(fadeDuration);
    }

    next.reset();
    next.timeScale = timeScale;
    next.setEffectiveWeight(1);
    next.fadeIn(fadeDuration);
    next.play();

    this.currentAction = next;
    this.currentState = name;
  }

  getLeftHandWorldPosition(target = this._handWorldPos) {
    if (this.leftHandBone) {
      this.leftHandBone.getWorldPosition(target);
      return target;
    }
    return target.copy(this.root.position).add(new THREE.Vector3(-0.6, 1.6, 0));
  }

  getSpeed() {
    return this.velocity.length();
  }

  getHorizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /**
   * Gentle lift-off only when attaching a web while standing/running on the ground,
   * without adding an unnatural mid-air jump.
   */
  onWebAttach(camera) {
    if (!this.isGrounded) return;

    this.isGrounded = false;
    this.velocity.y = Math.max(this.velocity.y, 7.5);
    camera.getWorldDirection(this._camForward);
    this._camForward.y = 0;
    if (this._camForward.lengthSq() > 1e-6) {
      this._camForward.normalize();
      this.velocity.addScaledVector(this._camForward, 4.5);
    }
  }

  update(dt, input, camera, modifiers = null) {
    if (!this.model) return;

    const airSpeedMult = modifiers ? modifiers.maxAirSpeedMult : 1;
    const airCtrlMult = modifiers ? modifiers.airControlMult : 1;
    const jumpMult = modifiers ? modifiers.jumpPowerMult : 1;
    const dragMult = modifiers ? modifiers.airDragMult : 1;
    const moveMult = modifiers && modifiers.moveMult ? modifiers.moveMult : 1;
    const windX = modifiers ? modifiers.windX || 0 : 0;
    const windZ = modifiers ? modifiers.windZ || 0 : 0;

    // Camera-relative horizontal movement direction
    camera.getWorldDirection(this._camForward);
    this._camForward.y = 0;
    if (this._camForward.lengthSq() > 1e-6) {
      this._camForward.normalize();
    } else {
      this._camForward.set(0, 0, -1);
    }
    this._camRight.crossVectors(this._camForward, THREE.Object3D.DEFAULT_UP).normalize();

    this._moveDir.set(0, 0, 0);
    if (input.forward) this._moveDir.add(this._camForward);
    if (input.backward) this._moveDir.sub(this._camForward);
    if (input.right) this._moveDir.add(this._camRight);
    if (input.left) this._moveDir.sub(this._camRight);
    if (this._moveDir.lengthSq() > 0) this._moveDir.normalize();

    const hasInput = this._moveDir.lengthSq() > 0;
    const isSprinting = input.shift;

    this.wasGrounded = this.isGrounded;
    this.isTaut = false;

    if (this.web.isAttached) {
      // --- WEB SWINGING PHYSICS ---
      this.isGrounded = false;
      this.velocity.y -= GRAVITY * dt;
      // A strong wind blows in one direction and shoves the swing with it.
      if (windX || windZ) {
        this.velocity.x += windX * dt;
        this.velocity.z += windZ * dt;
      }

      // Air steering & smooth swing pumping
      if (hasInput) {
        const pumpForce = (isSprinting ? 22 : 16) * airCtrlMult * moveMult;
        this.velocity.addScaledVector(this._moveDir, pumpForce * dt);
      }

      // Shift reels in slightly for tighter/higher swing. A low anchor yanks you in.
      if (this.web.pullIn) {
        this.web.ropeLength = Math.max(3.2, this.web.ropeLength - 34 * dt);
      } else if (isSprinting && this.web.ropeLength > 15) {
        this.web.ropeLength = Math.max(15, this.web.ropeLength - 6.5 * dt);
      }

      // Spider-Man ground-skimming: if swing arc dips close to ground, gently shorten rope
      const gY = getTerrainHeight(this.root.position.x, this.root.position.z);
      if (!this.web.pullIn && this.root.position.y < gY + 2.8 && this.web.ropeLength > 14) {
        this.web.ropeLength = Math.max(14, this.web.ropeLength - 14 * dt);
        if (this.velocity.y < 0) {
          this.velocity.y = Math.max(this.velocity.y, -2.0);
        }
      }

      // Space while swinging = Web-Zip / Launch release
      if (input.jumpPressed) {
        this.web.release();
        this.velocity.y = Math.max(this.velocity.y + 10 * jumpMult, 15.5 * jumpMult);
        this.velocity.addScaledVector(this._camForward, 8 * airCtrlMult);
        this.jumpAnimTimer = 0.35;
        this._playState('jump', 0.1);
      }
    } else if (this.isGrounded) {
      // --- GROUNDED MOVEMENT ---
      const targetSpeed = (isSprinting ? GROUND_SPRINT_SPEED : GROUND_WALK_SPEED) * moveMult;
      const horizSpeed = this.getHorizontalSpeed();

      if (hasInput) {
        const accel = horizSpeed > targetSpeed ? 14 : 42;
        const desiredVx = this._moveDir.x * targetSpeed;
        const desiredVz = this._moveDir.z * targetSpeed;
        this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredVx, Math.min(1, accel * dt));
        this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredVz, Math.min(1, accel * dt));
      } else {
        const damping = Math.exp(-10 * dt);
        this.velocity.x *= damping;
        this.velocity.z *= damping;
      }

      if (input.jumpPressed) {
        this.velocity.y = JUMP_SPEED * jumpMult;
        this.isGrounded = false;
        this.jumpAnimTimer = 0.35;
        this._playState('jump', 0.08);
      }
    } else {
      // --- FREE AIRBORNE MOVEMENT ---
      this.velocity.y -= GRAVITY * dt;
      if (windX || windZ) {
        this.velocity.x += windX * 0.4 * dt;
        this.velocity.z += windZ * 0.4 * dt;
      }
      if (hasInput) {
        const airAccel = (isSprinting ? 20 : 14) * airCtrlMult * moveMult;
        this.velocity.addScaledVector(this._moveDir, airAccel * dt);
      }
      // Aerodynamic drag (reduced by Momentum Control upgrade)
      this.velocity.multiplyScalar(Math.exp(-0.08 * dragMult * dt));
    }

    // Clamp max speed (boosted by Swing Speed & Ultimate Swing)
    const maxAllowedSpeed = MAX_AIR_SPEED * airSpeedMult * moveMult;
    const speed = this.velocity.length();
    if (speed > maxAllowedSpeed) {
      this.velocity.multiplyScalar(maxAllowedSpeed / speed);
    }

    // Integrate position
    this.root.position.addScaledVector(this.velocity, dt);

    // Enforce pendulum rope constraint when web is attached
    if (this.web.isAttached) {
      this._toPlayer.subVectors(this.root.position, this.web.anchor);
      const dist = this._toPlayer.length();
      if (dist >= this.web.ropeLength && dist > 1e-4) {
        this.isTaut = true;
        this._toPlayer.divideScalar(dist); // unit radial vector from anchor to player

        // Project onto rope sphere
        this.root.position.copy(this.web.anchor).addScaledVector(this._toPlayer, this.web.ropeLength);

        // Remove outward radial velocity, preserving tangential momentum
        const radialVel = this.velocity.dot(this._toPlayer);
        if (radialVel > 0) {
          this.velocity.addScaledVector(this._toPlayer, -radialVel);
        }

        // Subtle pendulum pump along tangential velocity so swinging builds speed naturally
        const vLen = this.velocity.length();
        if (vLen > 4 && this._toPlayer.y < -0.15) {
          const pump = isSprinting ? 4.2 : 1.8;
          this._tangent.copy(this.velocity).divideScalar(vLen);
          this.velocity.addScaledVector(this._tangent, pump * dt);
        }
      }
    }

    // Keep player inside world bounds
    const bound = HALF_WORLD - 35;
    this.root.position.x = THREE.MathUtils.clamp(this.root.position.x, -bound, bound);
    this.root.position.z = THREE.MathUtils.clamp(this.root.position.z, -bound, bound);

    // Resolve tree trunk & rock collisions
    this.world.resolveHorizontalCollisions(this.root.position, this.velocity, 0.75);

    // Ground collision with smooth slope-sticking when sprinting downhill
    const groundY = getTerrainHeight(this.root.position.x, this.root.position.z);
    const slopeSnapDist = this.wasGrounded && !this.web.isAttached && this.velocity.y <= 0 ? 0.65 : 0;

    if (this.root.position.y <= groundY + slopeSnapDist) {
      const impactVy = -this.velocity.y;
      this.root.position.y = groundY;
      this.velocity.y = 0;
      this.isGrounded = true;
      this.airTime = 0;

      if (!this.wasGrounded && impactVy > 9) {
        this.landTimer = 0.24;
        this._playState('jumpLand', 0.06, 1.25);
      }
    } else if (this.root.position.y > groundY + 0.15) {
      this.isGrounded = false;
      this.airTime += dt;
    }

    // Update character orientation to match movement direction + dynamic swing tilt
    this._updateOrientation(dt, hasInput);

    // Update animation state machine
    this._updateAnimation(dt);

    // Update animation mixer & world matrices so Fist.L bone is exact for the web renderer
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);

    // Aim left arm toward the web anchor or tethered monster
    if (this.web.isAttached && this.leftUpperArmBone && this.leftHandBone) {
      this._aimLeftArmToward(this.web.anchor, 0.8);
      this.root.updateMatrixWorld(true);
    } else if (this.web.tetheredMonster && this.leftUpperArmBone && this.leftHandBone) {
      this._aimLeftArmToward(this.web.tetheredMonster.pos, 0.75);
      this.root.updateMatrixWorld(true);
    }

    // Update black 3D web rope visual from left hand
    if (this.web.isAttached || this.web.tetheredMonster) {
      const handPos = this.getLeftHandWorldPosition();
      this.web.updateVisual(dt, handPos, this.isTaut);
    }
  }

  _aimLeftArmToward(targetPos, blend = 0.8) {
    const upper = this.leftUpperArmBone;
    const hand = this.leftHandBone;
    if (!upper || !hand || !upper.parent) return;

    const upperPos = new THREE.Vector3();
    const handPos = new THREE.Vector3();
    upper.getWorldPosition(upperPos);
    hand.getWorldPosition(handPos);

    const currentDir = handPos.sub(upperPos);
    const targetDir = targetPos.clone().sub(upperPos);
    if (currentDir.lengthSq() < 1e-6 || targetDir.lengthSq() < 1e-6) return;

    currentDir.normalize();
    targetDir.normalize();

    const deltaWorld = new THREE.Quaternion().setFromUnitVectors(currentDir, targetDir);
    const currentWorldQuat = new THREE.Quaternion();
    upper.getWorldQuaternion(currentWorldQuat);

    const desiredWorldQuat = deltaWorld.multiply(currentWorldQuat);
    const parentWorldQuat = new THREE.Quaternion();
    upper.parent.getWorldQuaternion(parentWorldQuat);

    const desiredLocalQuat = parentWorldQuat.invert().multiply(desiredWorldQuat);
    upper.quaternion.slerp(desiredLocalQuat, blend);
  }

  _updateOrientation(dt, hasInput) {
    const horizSpeed = this.getHorizontalSpeed();
    let yawDelta = 0;
    if (horizSpeed > 0.6) {
      const targetYaw = Math.atan2(this.velocity.x, this.velocity.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yawDelta = diff;
      this.yaw += diff * Math.min(1, 10 * dt);
    } else if (hasInput) {
      const targetYaw = Math.atan2(this._moveDir.x, this._moveDir.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yawDelta = diff;
      this.yaw += diff * Math.min(1, 10 * dt);
    }

    // Dynamic pitch & roll/bank so the character visibly leans and sways on the web
    let targetPitch = 0;
    let targetRoll = 0;

    if (this.web.isAttached) {
      // Forward/back pitch along swing arc
      targetPitch = THREE.MathUtils.clamp(-this.velocity.y * 0.022 + 0.14, -0.58, 0.7);

      // Sideways lean toward the web anchor + subtle turn bank
      const ropeDir = this._toPlayer.subVectors(this.web.anchor, this.root.position);
      if (ropeDir.lengthSq() > 1e-5) {
        ropeDir.normalize();
        // Character's right vector when facing (sin(yaw), 0, cos(yaw))
        const rightX = -Math.cos(this.yaw);
        const rightZ = Math.sin(this.yaw);
        const sideDot = ropeDir.x * rightX + ropeDir.z * rightZ;
        targetRoll = THREE.MathUtils.clamp(sideDot * 0.9 + yawDelta * 0.25, -0.72, 0.72);
      }
    } else if (!this.isGrounded) {
      targetPitch = THREE.MathUtils.clamp(-this.velocity.y * 0.015, -0.35, 0.4);
      targetRoll = THREE.MathUtils.clamp(yawDelta * 0.35, -0.4, 0.4);
    }

    this._tiltEuler.set(targetPitch, this.yaw, targetRoll, 'YXZ');
    this._targetQuat.setFromEuler(this._tiltEuler);
    this.model.quaternion.slerp(this._targetQuat, Math.min(1, 11 * dt));
  }

  _updateAnimation(dt) {
    if (this.jumpAnimTimer > 0) this.jumpAnimTimer -= dt;
    if (this.landTimer > 0) this.landTimer -= dt;

    if (this.web.isAttached) {
      // Airborne swinging pose (no running legs in the air)
      this._playState('jumpIdle', 0.14, 1.0);
      return;
    }

    if (!this.isGrounded) {
      if (this.jumpAnimTimer <= 0 && this.airTime > 0.05) {
        this._playState('jumpIdle', 0.14, 1.0);
      }
      return;
    }

    if (this.landTimer > 0) {
      return;
    }

    const horizSpeed = this.getHorizontalSpeed();
    if (horizSpeed < 0.9) {
      this._playState('idle', 0.18, 1.0);
    } else if (
      horizSpeed < 9.2 ||
      (this.currentState !== 'run' && horizSpeed < 10.8)
    ) {
      this._playState('walk', 0.15, THREE.MathUtils.clamp(horizSpeed / 8, 0.7, 1.35));
    } else {
      this._playState('run', 0.12, THREE.MathUtils.clamp(horizSpeed / 16, 0.9, 1.65));
    }
  }
}
