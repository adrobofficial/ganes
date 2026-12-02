import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { getTerrainHeight, getTerrainNormal, HALF_WORLD } from './terrain.js';

const ANIMAL_SPECS = {
  chicken: {
    path: 'assets/Chicken.glb',
    scale: 1.5,
    radius: 0.83,
    walkSpeed: 2.3,
    runSpeed: 6.4,
    maxPop: 12,
    anims: {
      idle: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle',
      special: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle_Peck',
      walk: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
      run: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
    },
  },
  chick: {
    path: 'assets/Chick.glb',
    scale: 1.02,
    radius: 0.53,
    walkSpeed: 2.2,
    runSpeed: 6.2,
    maxPop: 10,
    anims: {
      idle: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle',
      special: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle_Peck',
      walk: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
      run: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
    },
  },
  pig: {
    path: 'assets/Pig.glb',
    scale: 1.58,
    radius: 1.28,
    walkSpeed: 2.0,
    runSpeed: 6.8,
    maxPop: 8,
    anims: {
      idle: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle',
      special: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle_Eating',
      walk: 'AnimalArmature|AnimalArmature|AnimalArmature|Walk',
      run: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
    },
  },
  sheep: {
    path: 'assets/Sheep.glb',
    scale: 1.62,
    radius: 1.35,
    walkSpeed: 2.1,
    runSpeed: 7.0,
    maxPop: 12,
    anims: {
      idle: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle',
      special: 'AnimalArmature|AnimalArmature|AnimalArmature|Idle_Eating',
      walk: 'AnimalArmature|AnimalArmature|AnimalArmature|Walk',
      run: 'AnimalArmature|AnimalArmature|AnimalArmature|Run',
    },
  },
};

/**
 * Lightweight spatialized Web Audio synthesizer for ambient forest wildlife.
 */
class WildlifeAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.globalCooldown = 0;
    this._camDir = new THREE.Vector3();
    this._camUp = new THREE.Vector3(0, 1, 0);
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.55;
    this.masterGain.connect(this.ctx.destination);
  }

  updateListener(camera, dt) {
    if (this.globalCooldown > 0) this.globalCooldown -= dt;
    if (!this.ctx || this.ctx.state !== 'running') return;

    const l = this.ctx.listener;
    camera.getWorldDirection(this._camDir);
    if (l.positionX) {
      l.positionX.value = camera.position.x;
      l.positionY.value = camera.position.y;
      l.positionZ.value = camera.position.z;
      l.forwardX.value = this._camDir.x;
      l.forwardY.value = this._camDir.y;
      l.forwardZ.value = this._camDir.z;
      l.upX.value = this._camUp.x;
      l.upY.value = this._camUp.y;
      l.upZ.value = this._camUp.z;
    }
  }

  playAnimalCall(type, pos) {
    if (!this.ctx || this.ctx.state !== 'running' || this.globalCooldown > 0) return;
    this.globalCooldown = 0.85;

    const now = this.ctx.currentTime;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 8;
    panner.maxDistance = 85;
    panner.rolloffFactor = 1.3;
    panner.positionX.value = pos.x;
    panner.positionY.value = pos.y + 1;
    panner.positionZ.value = pos.z;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain);

    if (type === 'chicken') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.08);
      osc.frequency.setValueAtTime(560, now + 0.11);
      osc.frequency.exponentialRampToValueAtTime(360, now + 0.19);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (type === 'chick') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1450, now);
      osc.frequency.exponentialRampToValueAtTime(1850, now + 0.06);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.1);
    } else if (type === 'pig') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.linearRampToValueAtTime(110, now + 0.16);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (type === 'sheep') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(290, now);
      osc.frequency.linearRampToValueAtTime(265, now + 0.32);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.start(now);
      osc.stop(now + 0.38);
    }
  }
}

export class WildlifeManager {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.audio = new WildlifeAudio();

    this.templates = {};
    this.pools = { chicken: [], chick: [], pig: [], sheep: [] };
    this.activeAnimals = [];

    this.spawnTimer = 1.5;
    this.frameCounter = 0;

    this._queryBuf = [];
    this._normalTmp = new THREE.Vector3();
    this._flockCenter = new THREE.Vector3();
  }

  unlockAudio() {
    this.audio.unlock();
  }

  async load() {
    const loader = new GLTFLoader();
    await Promise.all(
      Object.entries(ANIMAL_SPECS).map(async ([type, spec]) => {
        const gltf = await loader.loadAsync(spec.path);
        this.templates[type] = { spec, scene: gltf.scene, animations: gltf.animations };
        this._initPool(type, spec.maxPop);
      })
    );
  }

  _initPool(type, count) {
    const tpl = this.templates[type];
    for (let i = 0; i < count; i++) {
      const model = SkeletonUtils.clone(tpl.scene);
      model.scale.setScalar(tpl.spec.scale);
      model.visible = false;
      model.traverse((c) => {
        if (c.isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
        }
      });
      this.scene.add(model);

      const mixer = new THREE.AnimationMixer(model);
      const actions = {};
      for (const [key, clipName] of Object.entries(tpl.spec.anims)) {
        const clip = THREE.AnimationClip.findByName(tpl.animations, clipName);
        if (clip) actions[key] = mixer.clipAction(clip);
      }

      this.pools[type].push({
        type,
        spec: tpl.spec,
        model,
        mixer,
        actions,
        currentAction: null,
        currentAnim: '',
        active: false,
        pos: model.position,
        vel: new THREE.Vector3(),
        yaw: 0,
        state: 'idle', // 'idle' | 'special' | 'wander' | 'flee'
        stateTimer: 1,
        wanderAngle: 0,
        parentChicken: null,
        soundTimer: 4 + Math.random() * 8,
        accumDt: 0,
      });
    }
  }

  _acquire(type) {
    const pool = this.pools[type];
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) return pool[i];
    }
    return null;
  }

  _isSuitableSpot(x, z) {
    const bound = HALF_WORLD - 75;
    if (Math.abs(x) > bound || Math.abs(z) > bound) return false;
    const normal = getTerrainNormal(x, z, this._normalTmp);
    if (normal.y < 0.86) return false;

    const cols = this.world.colliderGrid.queryRadius(x, z, 8, this._queryBuf);
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (!c.active) continue;
      if (Math.hypot(x - c.x, z - c.z) < c.radius + 2.2) return false;
    }
    return true;
  }

  _spawnGroupNearPlayer(playerPos) {
    // Pick species needing population
    const types = ['chicken', 'sheep', 'pig'];
    const type = types[Math.floor(Math.random() * types.length)];

    // Find open spot 45–175 units from player
    let gx = 0;
    let gz = 0;
    let found = false;
    for (let a = 0; a < 10; a++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 48 + Math.random() * 125;
      const cx = playerPos.x + Math.cos(ang) * dist;
      const cz = playerPos.z + Math.sin(ang) * dist;
      if (this._isSuitableSpot(cx, cz)) {
        gx = cx;
        gz = cz;
        found = true;
        break;
      }
    }
    if (!found) return;

    const groupSize = type === 'pig' ? 1 + Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 2);
    let firstChicken = null;

    for (let i = 0; i < groupSize; i++) {
      const animal = this._acquire(type);
      if (!animal) break;
      const ox = gx + (Math.random() - 0.5) * 6;
      const oz = gz + (Math.random() - 0.5) * 6;
      if (!this._isSuitableSpot(ox, oz)) continue;

      this._activateAnimal(animal, ox, oz);
      if (type === 'chicken' && !firstChicken) firstChicken = animal;
    }

    // Spawn baby chicks near adult chicken
    if (type === 'chicken' && firstChicken) {
      const chickCount = 1 + Math.floor(Math.random() * 2);
      for (let c = 0; c < chickCount; c++) {
        const chick = this._acquire('chick');
        if (!chick) break;
        const cx = firstChicken.pos.x + (Math.random() - 0.5) * 3.5;
        const cz = firstChicken.pos.z + (Math.random() - 0.5) * 3.5;
        this._activateAnimal(chick, cx, cz, firstChicken);
      }
    }
  }

  _activateAnimal(animal, x, z, parentChicken = null) {
    animal.active = true;
    animal.pos.set(x, getTerrainHeight(x, z), z);
    animal.yaw = Math.random() * Math.PI * 2;
    animal.model.rotation.y = animal.yaw;
    animal.model.visible = true;
    animal.state = 'idle';
    animal.stateTimer = 1 + Math.random() * 3;
    animal.parentChicken = parentChicken;
    animal.accumDt = 0;
    this._playAnim(animal, 'idle', 0.05);
    this.activeAnimals.push(animal);
  }

  _deactivateAnimal(idx) {
    const a = this.activeAnimals[idx];
    a.active = false;
    a.model.visible = false;
    a.parentChicken = null;
    this.activeAnimals.splice(idx, 1);
  }

  _playAnim(a, key, fade = 0.18, timeScale = 1.0) {
    const next = a.actions[key];
    if (!next) return;
    if (a.currentAnim === key) {
      next.timeScale = timeScale;
      return;
    }
    if (a.currentAction && a.currentAction !== next) {
      a.currentAction.fadeOut(fade);
    }
    next.reset();
    next.timeScale = timeScale;
    next.fadeIn(fade);
    next.play();
    a.currentAction = next;
    a.currentAnim = key;
  }

  update(dt, playerPos, monsters, camera) {
    this.frameCounter++;
    this.audio.updateListener(camera, dt);

    // Gradual spawning
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this._spawnGroupNearPlayer(playerPos);
      this.spawnTimer = 1.6 + Math.random() * 2.2;
    }

    for (let i = this.activeAnimals.length - 1; i >= 0; i--) {
      const a = this.activeAnimals[i];
      const distToPlayer = Math.hypot(a.pos.x - playerPos.x, a.pos.z - playerPos.z);

      // Despawn when far outside active area
      if (distToPlayer > 250) {
        this._deactivateAnimal(i);
        continue;
      }

      // Distance-based LOD update throttling
      a.accumDt += dt;
      if (distToPlayer > 175) {
        if ((this.frameCounter + i) % 4 !== 0) continue;
      } else if (distToPlayer > 85) {
        if ((this.frameCounter + i) % 2 !== 0) continue;
      }
      const stepDt = a.accumDt;
      a.accumDt = 0;

      if (distToPlayer < 175) {
        a.mixer.update(stepDt);
      }

      // Spatialized ambient calls
      a.soundTimer -= stepDt;
      if (a.soundTimer <= 0 && distToPlayer < 65) {
        a.soundTimer = 6 + Math.random() * 10;
        this.audio.playAnimalCall(a.type, a.pos);
      }

      // Threat detection (Player & Monsters)
      let threatX = 0;
      let threatZ = 0;
      let frightened = false;

      if (distToPlayer < 13.5) {
        frightened = true;
        threatX = playerPos.x;
        threatZ = playerPos.z;
      } else {
        for (let mIdx = 0; mIdx < monsters.length; mIdx++) {
          const m = monsters[mIdx];
          if (m.dead) continue;
          const mDist = Math.hypot(a.pos.x - m.pos.x, a.pos.z - m.pos.z);
          if (mDist < 19) {
            frightened = true;
            threatX = m.pos.x;
            threatZ = m.pos.z;
            break;
          }
        }
      }

      if (frightened) {
        if (a.state !== 'flee' && distToPlayer < 55) {
          this.audio.playAnimalCall(a.type, a.pos);
        }
        a.state = 'flee';
        a.stateTimer = 1.6;
        a.wanderAngle = Math.atan2(a.pos.x - threatX, a.pos.z - threatZ);
      } else {
        a.stateTimer -= stepDt;
        if (a.stateTimer <= 0) {
          const r = Math.random();
          if (r < 0.34) {
            a.state = 'idle';
            a.stateTimer = 1.8 + Math.random() * 2.5;
          } else if (r < 0.62) {
            a.state = 'special'; // peck / graze
            a.stateTimer = 2.0 + Math.random() * 2.6;
          } else {
            a.state = 'wander';
            a.stateTimer = 2.5 + Math.random() * 3.5;
            a.wanderAngle = a.yaw + (Math.random() - 0.5) * 2.2;
          }
        }
      }

      // Movement & flocking
      let moveSpeed = 0;
      if (a.state === 'flee') {
        moveSpeed = a.spec.runSpeed;
      } else if (a.state === 'wander') {
        moveSpeed = a.spec.walkSpeed;

        // Chicks follow parent chicken
        if (a.type === 'chick' && a.parentChicken && a.parentChicken.active) {
          const pd = Math.hypot(a.parentChicken.pos.x - a.pos.x, a.parentChicken.pos.z - a.pos.z);
          if (pd > 4.5) {
            a.wanderAngle = Math.atan2(
              a.parentChicken.pos.x - a.pos.x,
              a.parentChicken.pos.z - a.pos.z
            );
            moveSpeed = a.spec.walkSpeed * 1.25;
          }
        } else if (a.type === 'sheep' || a.type === 'chicken') {
          // Gentle flock cohesion
          let count = 0;
          this._flockCenter.set(0, 0, 0);
          for (let j = 0; j < this.activeAnimals.length; j++) {
            const other = this.activeAnimals[j];
            if (other !== a && other.type === a.type) {
              const d = Math.hypot(other.pos.x - a.pos.x, other.pos.z - a.pos.z);
              if (d < 20) {
                this._flockCenter.add(other.pos);
                count++;
              }
            }
          }
          if (count > 0) {
            this._flockCenter.divideScalar(count);
            if (this._flockCenter.distanceTo(a.pos) > 7) {
              const flockAng = Math.atan2(
                this._flockCenter.x - a.pos.x,
                this._flockCenter.z - a.pos.z
              );
              a.wanderAngle = flockAng;
            }
          }
        }
      }

      if (moveSpeed > 0) {
        let diff = a.wanderAngle - a.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        a.yaw += diff * Math.min(1, 6 * stepDt);
        a.model.rotation.y = a.yaw;

        const vx = Math.sin(a.yaw) * moveSpeed;
        const vz = Math.cos(a.yaw) * moveSpeed;
        a.vel.set(vx, 0, vz);

        const nextX = a.pos.x + vx * stepDt;
        const nextZ = a.pos.z + vz * stepDt;
        const normal = getTerrainNormal(nextX, nextZ, this._normalTmp);
        if (normal.y >= 0.82 && Math.abs(nextX) < HALF_WORLD - 60 && Math.abs(nextZ) < HALF_WORLD - 60) {
          a.pos.x = nextX;
          a.pos.z = nextZ;
        } else {
          a.wanderAngle += Math.PI * 0.75;
        }

        this.world.resolveHorizontalCollisions(a.pos, a.vel, a.spec.radius);
        a.pos.y = getTerrainHeight(a.pos.x, a.pos.z);

        if (a.state === 'flee') {
          this._playAnim(a, 'run', 0.14, 1.25);
        } else {
          const walkScale = a.type === 'chicken' || a.type === 'chick' ? 0.55 : 1.0;
          this._playAnim(a, 'walk', 0.18, walkScale);
        }
      } else {
        a.pos.y = getTerrainHeight(a.pos.x, a.pos.z);
        this._playAnim(a, a.state === 'special' ? 'special' : 'idle', 0.2);
      }
    }
  }
}
