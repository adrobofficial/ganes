import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { getTerrainHeight, HALF_WORLD, WORLD_SIZE } from './terrain.js';
import { ropesForHp } from './progression.js?v=trees1';

const MONSTER_CONFIGS = [
  { path: 'assets/mosnter1.glb', scale: 5.85, radius: 7.3, height: 26.3, hpMult: 1.0, spdMult: 1.0, dmgMult: 1.0 },
  { path: 'assets/monster2.glb', scale: 9.5, radius: 5.6, height: 19.4, hpMult: 0.75, spdMult: 1.25, dmgMult: 0.8 },
  { path: 'assets/monster3.glb', scale: 8.05, radius: 6.9, height: 25.5, hpMult: 1.1, spdMult: 1.05, dmgMult: 1.05 },
  { path: 'assets/monster4.glb', scale: 8.75, radius: 6.5, height: 24.4, hpMult: 0.95, spdMult: 1.15, dmgMult: 0.95 },
  { path: 'assets/monster5.glb', scale: 6.95, radius: 8.4, height: 31.9, hpMult: 1.45, spdMult: 0.92, dmgMult: 1.3 },
  { path: 'assets/monster6.glb', scale: 6.7, radius: 9.5, height: 38.5, hpMult: 1.75, spdMult: 0.85, dmgMult: 1.5 },
];

// GLTFLoader sanitizes node names, so 'Arm.L' arrives as 'ArmL'.
// Every bone lookup compares with dots stripped.
const boneKey = (name) => String(name || '').replace(/\./g, '');

const MONSTER_ANIMS = {
  idle: 'EnemyArmature|EnemyArmature|EnemyArmature|Idle',
  walk: 'EnemyArmature|EnemyArmature|EnemyArmature|Walk',
  run: 'EnemyArmature|EnemyArmature|EnemyArmature|Run',
  attack: 'EnemyArmature|EnemyArmature|EnemyArmature|Attack',
  hit: 'EnemyArmature|EnemyArmature|EnemyArmature|HitRecieve',
  death: 'EnemyArmature|EnemyArmature|EnemyArmature|Death',
  jump: 'EnemyArmature|EnemyArmature|EnemyArmature|Jump',
};

export class MonsterManager {
  constructor(scene, world, healthSystem) {
    this.scene = scene;
    this.world = world;
    this.healthSystem = healthSystem;

    this.templates = [];
    this.monsters = [];

    this.wave = 0;
    this.waveState = 'countdown'; // 'countdown' | 'active'
    this.countdownTimer = 5.0;
    this.totalToSpawnInWave = 0;
    this.spawnQueue = 0;
    this.spawnTimer = 0;

    this.onWaveStarted = null;
    this.onWaveCleared = null;
    this.onMonsterSubdued = null;
    this.onMonsterFreed = null;
    this.onPhase = null;
    this.onRopeBroken = null;
    this.onUfoExploded = null;
    this.onSnapBurst = null;
    this._booms = [];
    this._chunks = [];
    this._chunkMats = null;

    this.phase = 'countdown';
    this.groups = [];
    this.groupCursor = 0;
    this.encounterTime = 0;
    this.clearTimer = 0;
    this._announcedPhase = '';

    this._queryBuf = [];
    this._dir = new THREE.Vector3();
    this._attach = new THREE.Vector3();
    this._probe = new THREE.Vector3();
    this._pull = new THREE.Vector3();
    this._worldQ = new THREE.Quaternion();
    this._parentQ = new THREE.Quaternion();
    this._localQ = new THREE.Quaternion();
    this._deltaQ = new THREE.Quaternion();
    this._identQ = new THREE.Quaternion();
    this._axis = new THREE.Vector3();
    this._torque = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._fwd = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._bonePos = new THREE.Vector3();
    this._boneQuat = new THREE.Quaternion();
    this._boneScale = new THREE.Vector3();
    this._boneMat = new THREE.Matrix4();
    this._parentInvMat = new THREE.Matrix4();
    this._spheres = [];
    this._nextId = 1;
    this.rapierWorld = null;
    this._rapierReady = false;
    this._activeRagdollCount = 0;

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        for (let i = 0; i < this.monsters.length; i++) this.monsters[i].hpShown = -1;
      });
    }
  }

  async load() {
    const loader = new GLTFLoader();
    const [templates, ufoGltf] = await Promise.all([
      Promise.all(
        MONSTER_CONFIGS.map(async (cfg) => {
          const gltf = await loader.loadAsync(cfg.path);
          this._bindHands(gltf.scene);
          return { cfg, scene: gltf.scene, animations: gltf.animations };
        })
      ),
      loader.loadAsync('assets/ufo.glb'),
      this._initRapier(),
    ]);
    this.templates = templates;
    this.ufoTemplate = ufoGltf.scene;
  }

  /**
   * The hand and foot bones ship with no skin weights, so rotating them
   * never moved the mesh. The outer part of each limb follows that end bone.
   */
  _bindHands(root) {
    const v = new THREE.Vector3();
    root.updateMatrixWorld(true);
    root.traverse((mesh) => {
      if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
      const geo = mesh.geometry;
      if (!geo || geo.userData.handsBound) return;
      const index = geo.getAttribute('skinIndex');
      const weight = geo.getAttribute('skinWeight');
      const position = geo.getAttribute('position');
      if (!index || !weight || !position) return;
      const bones = mesh.skeleton.bones;
      const inverses = mesh.skeleton.boneInverses;
      const pairs = [
        ['ArmL', 'ArmL_end', 0.52],
        ['ArmR', 'ArmR_end', 0.52],
        ['LegL', 'LegL_end', 0.58],
        ['LegR', 'LegR_end', 0.58],
      ];
      for (let p = 0; p < pairs.length; p++) {
        const parentName = pairs[p][0];
        const endName = pairs[p][1];
        let pi = -1;
        let ei = -1;
        for (let i = 0; i < bones.length; i++) {
          if (boneKey(bones[i].name) === parentName) pi = i;
          if (boneKey(bones[i].name) === endName) ei = i;
        }
        if (pi < 0 || ei < 0 || !inverses[pi]) continue;
        const armLen = Math.max(1e-5, bones[ei].position.length());
        const cut = armLen * pairs[p][2];
        const inv = inverses[pi];
        for (let i = 0; i < position.count; i++) {
          let slot = -1;
          for (let k = 0; k < 4; k++) {
            if (index.getComponent(i, k) === pi && weight.getComponent(i, k) > 0.35) slot = k;
          }
          if (slot < 0) continue;
          v.fromBufferAttribute(position, i).applyMatrix4(inv);
          if (v.y > cut) index.setComponent(i, slot, ei);
        }
      }
      index.needsUpdate = true;
      geo.userData.handsBound = true;
    });
  }

  async _initRapier() {
    try {
      await RAPIER.init();
      const world = new RAPIER.World({ x: 0, y: -150, z: 0 });

      const segs = 128;
      const vertsPerRow = segs + 1;
      const vertices = new Float32Array(vertsPerRow * vertsPerRow * 3);
      const indices = new Uint32Array(segs * segs * 6);
      let vIdx = 0;
      for (let gz = 0; gz <= segs; gz++) {
        const z = -HALF_WORLD + (gz / segs) * WORLD_SIZE;
        for (let gx = 0; gx <= segs; gx++) {
          const x = -HALF_WORLD + (gx / segs) * WORLD_SIZE;
          vertices[vIdx++] = x;
          vertices[vIdx++] = getTerrainHeight(x, z);
          vertices[vIdx++] = z;
        }
      }
      let iIdx = 0;
      for (let gz = 0; gz < segs; gz++) {
        for (let gx = 0; gx < segs; gx++) {
          const a = gz * vertsPerRow + gx;
          const b = a + 1;
          const c = a + vertsPerRow;
          const d = c + 1;
          indices[iIdx++] = a;
          indices[iIdx++] = c;
          indices[iIdx++] = b;
          indices[iIdx++] = b;
          indices[iIdx++] = c;
          indices[iIdx++] = d;
        }
      }

      const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const groundCol = RAPIER.ColliderDesc.trimesh(vertices, indices)
        .setFriction(0.85)
        .setRestitution(0.05)
        .setCollisionGroups((0x0001 << 16) | 0x0002);
      world.createCollider(groundCol, groundBody);

      this.rapierWorld = world;
      this._rapierReady = true;
    } catch (err) {
      console.warn('Rapier ragdoll init failed, using procedural fallback:', err);
      this.rapierWorld = null;
      this._rapierReady = false;
    }
  }

  startFirstWaveCountdown() {
    this.wave = 0;
    this.waveState = 'countdown';
    this.countdownTimer = 5.0;
  }

  /** Resumes a saved run: the wave number is the one the player was on. */
  startAtWave(waveNumber) {
    const target = Math.max(1, Math.floor(waveNumber) || 1);
    this.wave = target - 1;
    this.waveState = 'countdown';
    this.countdownTimer = 5.0;
  }

  _beginNextWave() {
    this.wave++;
    this.waveState = 'approach';
    this.phase = 'approach';
    this.totalToSpawnInWave = this._waveBudget(this.wave);
    this.groups = this._buildGroups(this.wave, this.totalToSpawnInWave);
    this.groupCursor = 0;
    this.encounterTime = 0;
    this.clearTimer = 0;
    this.spawnQueue = this.totalToSpawnInWave;
    this._announcedPhase = '';
    this._notePhase('approach');

    if (this.onWaveStarted) {
      this.onWaveStarted(this.wave, this.totalToSpawnInWave);
    }
  }

  _waveBudget(wave) {
    // More giants each wave, but the count levels off near 30 so a late wave
    // never turns into an endless cleanup the forest cannot survive.
    return Math.min(30, Math.round(1.6 + wave * 0.85));
  }

  _notePhase(phase) {
    if (this._announcedPhase === phase) return;
    this._announcedPhase = phase;
    this.phase = phase;
    this.waveState = phase === 'clear' ? 'clear' : phase;
    if (this.onPhase) this.onPhase(phase, this.wave);
  }

  _buildGroups(wave, budget) {
    const groups = [];
    const base = Math.random() * Math.PI * 2;
    let left = budget;
    const add = (phase, count, at, angle, spread, kind, strong) => {
      const n = Math.max(0, Math.min(left, count));
      if (n <= 0) return;
      groups.push({ phase, at, count: n, angle, spread, kind, strong: !!strong });
      left -= n;
    };

    if (budget <= 3) {
      add('approach', 1, 0.45, base, 0.22, 'single', false);
      add('pressure', Math.min(2, left), 6.2 + Math.random() * 2.2, base + Math.PI, 0.42, 'pincer', false);
      add('final', left, 12 + Math.random() * 2, base + 1.3, 0.3, 'pack', false);
      return groups;
    }

    const approachN = Math.max(2, Math.round(budget * (0.34 + Math.random() * 0.08)));
    const finalN = Math.max(1, Math.round(budget * (0.18 + Math.random() * 0.06)));
    const escort = wave >= 5 && Math.random() < 0.7;
    if (Math.random() < 0.55 && approachN >= 3) {
      const half = Math.ceil(approachN / 2);
      add('approach', half, 0.4, base, 0.32, 'flank', false);
      add('approach', approachN - half, 1.7, base + Math.PI, 0.36, 'pincer', false);
    } else {
      add('approach', approachN, 0.4, base, 0.9, 'arc', false);
    }
    add('pressure', Math.max(0, left - finalN), 7.5 + Math.random() * 2.5, base + 2.1, 0.65, 'stagger', false);
    add('final', left, 14 + Math.random() * 3, base + 0.6, escort ? 0.28 : 0.4, escort ? 'escort' : 'pack', wave >= 4);
    return groups;
  }

  _pendingCount() {
    let n = 0;
    for (let i = this.groupCursor; i < this.groups.length; i++) n += this.groups[i].count;
    return n;
  }

  _threatCount() {
    // Every giant that is still standing on the field counts, tied or not:
    // the board cap is about what the player has to look at, not only about
    // the ones still walking.
    let n = 0;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (m.dead || m.downed) continue;
      n++;
    }
    return n;
  }

  _threatCap(modifiers = null) {
    // Concurrent giants on the field: 2 early, then one more every four waves.
    // Five at once is the readable maximum; past that the board turns to noise
    // instead of challenge.
    let cap = 2 + Math.floor(Math.max(0, this.wave - 1) / 4);
    const slots = modifiers && modifiers.maxRestrainedMonsters ? modifiers.maxRestrainedMonsters : 3;
    cap += Math.floor(Math.max(0, slots - 3) / 2);
    return Math.min(5, cap);
  }

  _advanceEncounter(dt, playerPos, modifiers = null) {
    if (this.waveState === 'clear') {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0) {
        this.waveState = 'reward';
        this.phase = 'reward';
        if (this.onWaveCleared) this.onWaveCleared(this.wave);
      }
      return;
    }

    this.encounterTime += dt;
    const cap = this._threatCap(modifiers);
    while (this.groupCursor < this.groups.length) {
      const group = this.groups[this.groupCursor];
      if (group.at > this.encounterTime) break;
      const room = cap - this._threatCount();
      if (room <= 0) {
        group.at = this.encounterTime + 1.15;
        break;
      }
      const spawnNow = Math.min(group.count, room);
      this._notePhase(group.phase);
      for (let i = 0; i < spawnNow; i++) {
        const along = group.count <= 1 ? 0 : (i / (group.count - 1) - 0.5) * group.spread;
        const strong = group.strong && (group.kind === 'escort' ? i === 0 : Math.random() < 0.45);
        this._spawnMonster(
          playerPos,
          {
            angle: group.angle + along,
            strong,
          },
          modifiers
        );
        this.spawnQueue = Math.max(0, this.spawnQueue - 1);
      }
      group.count -= spawnNow;
      if (group.count > 0) {
        group.at = this.encounterTime + 2.6 + Math.random();
        break;
      }
      this.groupCursor++;
    }

    if (this.groupCursor >= this.groups.length && this.getRemainingCount() === 0 && this.wave > 0) {
      this.waveState = 'clear';
      this.phase = 'clear';
      this.clearTimer = 2.7;
      this._notePhase('clear');
    }
  }

  beginNextCountdown(seconds = 5) {
    this.waveState = 'countdown';
    this.countdownTimer = seconds;
  }

  _pickVariantForWave(preferStrong = false) {
    const unlocked = this.wave <= 1 ? 1 : this.wave <= 3 ? 2 : Math.min(this.templates.length, 2 + Math.floor((this.wave - 2) * 0.7));
    if (preferStrong && unlocked >= 5) return 4 + Math.floor(Math.random() * (unlocked - 4));
    if (preferStrong && unlocked > 2) return unlocked - 1;
    return Math.floor(Math.random() * Math.max(1, unlocked));
  }

  _spawnMonster(playerPos, spec = {}, modifiers = null) {
    const idx = this._pickVariantForWave(!!spec.strong);
    const tpl = this.templates[idx];
    const cfg = tpl.cfg;

    const mainX = this.world.mainTree ? this.world.mainTree.x : 0;
    const mainZ = this.world.mainTree ? this.world.mainTree.z : -90;

    let sx = mainX;
    let sz = mainZ - 140;
    const prefer = spec.angle;
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = prefer == null ? Math.random() * Math.PI * 2 : prefer + (Math.random() - 0.5) * 0.45;
      const dist = 112 + Math.random() * 70;
      const cx = mainX + Math.cos(ang) * dist;
      const cz = mainZ + Math.sin(ang) * dist;
      const bound = HALF_WORLD - 70;
      if (Math.abs(cx) > bound || Math.abs(cz) > bound) continue;
      if (Math.hypot(cx - playerPos.x, cz - playerPos.z) < 58) continue;
      sx = cx;
      sz = cz;
      break;
    }

    const sy = getTerrainHeight(sx, sz);
    const model = SkeletonUtils.clone(tpl.scene);
    model.scale.setScalar(cfg.scale);
    model.position.set(sx, sy, sz);
    model.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      } else if (c.isBone) {
        c.userData.bindQuat = c.quaternion.clone();
      }
    });
    this.scene.add(model);

    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const [key, clipName] of Object.entries(MONSTER_ANIMS)) {
      const clip = THREE.AnimationClip.findByName(tpl.animations, clipName);
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      if (key === 'death' || key === 'hit') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      actions[key] = action;
    }

    // Difficulty ramps quickly at first, then flattens toward a ceiling: a
    // giant keeps getting tougher, but the curve can never run away from the
    // player, so no wave becomes mathematically unwinnable.
    const early = this.wave <= 2 ? 0.72 : this.wave === 3 ? 0.86 : 1;
    const ramp = 1 - Math.exp(-Math.max(0, this.wave - 1) / 7);
    const power = Math.min(40, modifiers ? modifiers.upgradeLevels || 0 : 0);
    // Upgrades add a little pressure back, far less than they give, so the
    // player always feels their progress.
    const maxHp =
      110 * cfg.hpMult * early * (1 + 2.1 * ramp) * (1 + Math.min(0.55, power * 0.014));
    // More HP means more rope: the giants that grow with the waves need the
    // player to upgrade Rope Capacity, or their ropes just snap.
    const tiesNeeded = ropesForHp(maxHp);
    const speed =
      (8.2 + Math.min(3, Math.max(0, this.wave - 2) * 0.28)) *
      cfg.spdMult *
      (this.wave <= 2 ? 0.94 : 1);
    // Damage climbs just as gently and is capped well under a normal tree's
    // health, so a single giant can no longer delete a tree in one hit.
    const damage =
      18 * cfg.dmgMult * early * (1 + 1.1 * ramp) * (1 + Math.min(0.4, power * 0.008));

    const monster = {
      id: this._nextId++,
      model,
      mixer,
      actions,
      currentAction: null,
      currentState: '',
      pos: model.position,
      vel: new THREE.Vector3(),
      yawVel: 0,
      pitchVel: 0,
      yaw: 0,
      radius: cfg.radius,
      height: cfg.height,
      maxHealth: maxHp,
      health: maxHp,
      speed,
      damage,
      attackCooldown: 0,
      targetTree: null,
      retargetTimer: 0,
      preferMainTree: Math.random() < 0.3,
      isStrong: idx >= 4,
      hasRewardedRestraint: false,
      tiesNeeded,
      tetheredToPlayer: false,
      tetherRest: 0,
      tetherTension: 0,
      strugglePhase: Math.random() * Math.PI * 2,
      tieCount: 0,
      balance: 1,
      restraintLevel: 0,
      downed: false,
      finalTimer: 0,
      partBones: {},
      phys: {
        mass: idx >= 4 ? 1.22 : 0.92,
        pull: (idx >= 4 ? 16.5 : 8.4) * cfg.dmgMult,
        escape: idx >= 4 ? 1.15 : 1,
        struggle: idx >= 4 ? 1.2 : 0.9,
      },
      recoverTimer: 0,
      restrained: {
        active: false,
        anchorPos: new THREE.Vector3(),
        anchorTree: null,
        maxRadius: 2.5,
        subdueTimer: 0,
        subdueDuration: 5.0,
        strainRate: 14,
        fall: 0,
        tension: 0,
        pinnedTime: 0,
        ropes: [],
      },
      dead: false,
      deathTimer: 0,
    };

    this._playAnim(monster, 'run', 0.05);
    monster.model.traverse((node) => {
      if (node.isBone) monster.partBones[boneKey(node.name)] = node;
      if (node.isSkinnedMesh)
        node.onBeforeRender = () => {
          const amp = this._armFlailAmp(monster);
          if (amp > 0) this._swingArms(monster, amp);
        };
    });
    this._createHpBar(monster);
    this.monsters.push(monster);

    const isBigGiant = idx === 0 || idx === 2 || idx >= 4;
    if (!spec.tutorial && this.ufoTemplate && isBigGiant && Math.random() < (idx >= 4 ? 0.48 : 0.28)) {
      this._spawnUfoCarrier(monster);
    }
  }

  /**
   * One harmless, slow giant placed right in front of the player for the
   * tutorial. It does not damage trees, so the lesson cannot go wrong.
   */
  spawnTutorialGiant(playerPos, camera = null) {
    if (!this.templates.length) return null;
    let fx = 0;
    let fz = -1;
    if (camera) {
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      dir.y = 0;
      if (dir.lengthSq() > 1e-4) {
        dir.normalize();
        fx = dir.x;
        fz = dir.z;
      }
    }
    this._spawnMonster(playerPos, { angle: Math.atan2(fx, fz), strong: false, tutorial: true }, null);
    const m = this.monsters[this.monsters.length - 1];
    if (!m) return null;

    const x = playerPos.x + fx * 26;
    const z = playerPos.z + fz * 26;
    m.pos.set(x, getTerrainHeight(x, z), z);
    m.model.position.copy(m.pos);
    m.maxHealth = 60;
    m.health = 60;
    m.tiesNeeded = 2;
    m.speed *= 0.35;
    m.damage = 0;
    m.isTutorial = true;
    m.preferMainTree = false;
    m.targetTree = null;
    return m;
  }

  /**
   * After the tutorial the practice giant becomes a normal enemy: it stays
   * tied, keeps its ropes intact and simply joins wave 1 with light damage.
   */
  handOffTutorialGiant() {
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.isTutorial) continue;
      m.isTutorial = false;
      m.damage = 8;
      m.speed = Math.max(m.speed, 4.2);
      m.preferMainTree = false;
    }
  }

  _spawnUfoCarrier(giant) {
    const ufoModel = this.ufoTemplate.clone();
    ufoModel.scale.setScalar(0.065);
    const startY = getTerrainHeight(giant.pos.x, giant.pos.z) + 165;
    ufoModel.position.set(giant.pos.x, startY, giant.pos.z);
    ufoModel.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    this.scene.add(ufoModel);

    const mainX = this.world.mainTree ? this.world.mainTree.x : 0;
    const mainZ = this.world.mainTree ? this.world.mainTree.z : -90;
    const dx = mainX - giant.pos.x;
    const dz = mainZ - giant.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const dropDist = 48 + Math.random() * 34;
    const dropX = mainX - (dx / d) * dropDist + (Math.random() - 0.5) * 28;
    const dropZ = mainZ - (dz / d) * dropDist + (Math.random() - 0.5) * 28;

    if (!this._towGeo) {
      this._towGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 6, 1);
      this._towGeo.translate(0, 0.5, 0);
      this._towGeo.rotateX(Math.PI / 2);
    }
    if (!this._towMat) {
      this._towMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.45, metalness: 0.15 });
    }
    const towGroup = new THREE.Group();
    const towOffsets = [
      { ux: -5.5, uy: -1.2, uz: 0, gx: -giant.radius * 0.35, gy: giant.height * 0.72, gz: 0 },
      { ux: 5.5, uy: -1.2, uz: 0, gx: giant.radius * 0.35, gy: giant.height * 0.72, gz: 0 },
      { ux: 0, uy: -1.2, uz: -4.5, gx: 0, gy: giant.height * 0.62, gz: -giant.radius * 0.25 },
    ];
    const towRopes = towOffsets.map((o) => {
      const mesh = new THREE.Mesh(this._towGeo, this._towMat);
      mesh.castShadow = true;
      towGroup.add(mesh);
      return { mesh, ...o };
    });
    this.scene.add(towGroup);

    const ufoRamp = 1 - Math.exp(-Math.max(0, this.wave - 1) / 6);
    const waveScale = (this.wave <= 2 ? 0.75 : this.wave === 3 ? 0.88 : 1) * (1 + 1.6 * ufoRamp);
    const ufo = {
      id: this._nextId++,
      isUfo: true,
      model: ufoModel,
      mixer: null,
      actions: {},
      currentAction: null,
      currentState: '',
      pos: ufoModel.position,
      vel: new THREE.Vector3(),
      yawVel: 0,
      pitchVel: 0,
      yaw: 0,
      spinAngle: 0,
      radius: 13.5,
      height: 7.5,
      hoverHeight: 16,
      maxHealth: 95 * waveScale,
      health: 95 * waveScale,
      speed: 14.5 + Math.min(4, this.wave * 0.4),
      damage: 15 * waveScale,
      attackCooldown: 0,
      targetTree: null,
      retargetTimer: 0,
      preferMainTree: Math.random() < 0.35,
      isStrong: false,
      hasRewardedRestraint: false,
      tetheredToPlayer: false,
      tetherRest: 0,
      tetherTension: 0,
      strugglePhase: Math.random() * Math.PI * 2,
      tieCount: 0,
      tiesNeeded: 2,
      balance: 1,
      restraintLevel: 0,
      downed: false,
      finalTimer: 0,
      partBones: {},
      phys: { mass: 0.95, pull: 9.2, escape: 1.0, struggle: 1.0 },
      recoverTimer: 0,
      restrained: {
        active: false,
        anchorPos: new THREE.Vector3(),
        anchorTree: null,
        maxRadius: 2.5,
        subdueTimer: 0,
        subdueDuration: 5.0,
        strainRate: 14,
        fall: 0,
        tension: 0,
        pinnedTime: 0,
        ropes: [],
      },
      carryingGiant: giant,
      carryTimer: 0,
      dropX,
      dropZ,
      towGroup,
      towRopes,
      dead: false,
      deathTimer: 0,
    };

    giant.carriedByUfo = ufo;
    giant.pos.y = startY - giant.height - 36;
    giant.dropVelY = 0;
    this._createHpBar(ufo);
    this.monsters.push(ufo);
    this._updateUfoTowRopes(ufo);
  }

  _updateUfoTowRopes(ufo) {
    if (!ufo.towRopes || !ufo.carryingGiant) return;
    const g = ufo.carryingGiant;
    for (let i = 0; i < ufo.towRopes.length; i++) {
      const r = ufo.towRopes[i];
      const ax = ufo.pos.x + r.ux;
      const ay = ufo.pos.y + r.uy;
      const az = ufo.pos.z + r.uz;
      const bx = g.pos.x + r.gx;
      const by = g.pos.y + r.gy;
      const bz = g.pos.z + r.gz;
      r.mesh.position.set(ax, ay, az);
      r.mesh.lookAt(bx, by, bz);
      const len = Math.hypot(bx - ax, by - ay, bz - az);
      r.mesh.scale.set(1, 1, Math.max(0.05, len));
    }
  }

  _glideHeight(currentY, targetY, dt, maxSpeed) {
    const gap = targetY - currentY;
    const step = Math.min(Math.abs(gap), maxSpeed * dt);
    return currentY + Math.sign(gap) * step;
  }

  _releaseUfoCargo(ufo) {
    if (!ufo) return;
    if (ufo.carryingGiant) {
      const dropped = ufo.carryingGiant;
      const ground = getTerrainHeight(ufo.pos.x, ufo.pos.z);
      ufo.clearanceY = ground + dropped.height + 58;
      ufo.clearanceTimer = 2.6;
      dropped.carriedByUfo = null;
      dropped.dropVelY = -2;
      ufo.carryingGiant = null;
    }
    if (ufo.towGroup) {
      this.scene.remove(ufo.towGroup);
      ufo.towGroup = null;
      ufo.towRopes = null;
    }
  }

  _createHpBar(monster) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 72;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    const width = Math.max(7.5, monster.radius * 1.35);
    sprite.scale.set(width, width * 0.28, 1);
    sprite.center.set(0.5, 0);
    sprite.renderOrder = 6;
    this.scene.add(sprite);
    monster.hpCanvas = canvas;
    monster.hpCtx = canvas.getContext('2d');
    monster.hpTex = tex;
    monster.hpSprite = sprite;
    monster.hpShown = -1;
    this._drawHpBar(monster);
  }

  _drawHpBar(monster) {
    const ctx = monster.hpCtx;
    const w = 256;
    const h = 72;
    const ratio = monster.maxHealth > 0 ? Math.max(0, Math.min(1, monster.health / monster.maxHealth)) : 0;
    const hp = Math.max(0, Math.round(monster.health));
    ctx.clearRect(0, 0, w, h);

    const ropes = monster.restrained && monster.restrained.ropes ? monster.restrained.ropes.length : 0;
    const damaged = monster.health < monster.maxHealth * 0.99;
    const ropeNeed = Math.max(2, monster.tiesNeeded || 2);
    const ropeCap = Math.max(2, monster.ropeCapacity || 2);
    const label = monster.downed
      ? 'FALLING'
      : monster.tetheredToPlayer
        ? `HELD · ${ropes}/${ropeNeed}`
        : ropes > 0
          ? ropes < ropeNeed
            ? ropes >= ropeCap
              ? `NEED ${ropeNeed} ROPES · CAP ${ropeCap}`
              : `TIE ${ropeNeed - ropes} MORE · ${ropes}/${ropeNeed}`
            : `${monster.restraintLevel > 0.72 ? 'BOUND' : 'STRAIN'} · ${ropes}/${ropeNeed}`
          : damaged
            ? `WEAKENED · ${ropeNeed} ROPES`
            : '';
    ctx.font = '800 22px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff6ea';
    if (label) ctx.fillText(label, w * 0.5, 16);

    if (!label) {
      ctx.fillStyle = '#ff5b4a';
      ctx.beginPath();
      ctx.arc(w * 0.5, 36, 8, 0, Math.PI * 2);
      ctx.fill();
      monster.hpTex.needsUpdate = true;
      monster.hpShown = hp;
      return;
    }

    ctx.fillStyle = 'rgba(18, 10, 8, 0.82)';
    this._roundRect(ctx, 6, 34, 244, 30, 11);
    ctx.fill();

    const fillW = 232 * ratio;
    if (fillW > 1) {
      const hot = monster.ropeHeat || 0;
      ctx.fillStyle = hot > 0.82 ? '#ff3b2f' : hot > 0.6 ? '#ff9a1f' : hot > 0.35 ? '#7ecbff' : '#d7fff0';
      this._roundRect(ctx, 12, 38, fillW, 22, 8);
      ctx.fill();
    }

    monster.hpTex.needsUpdate = true;
    monster.hpShown = hp;
  }

  _roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  _syncHealth(m) {
    if (m.dead) {
      m.health = 0;
      return;
    }
    const ropes = m.restrained && m.restrained.ropes ? m.restrained.ropes : [];
    let heat = 0;
    for (let i = 0; i < ropes.length; i++) heat = Math.max(heat, ropes[i].tension || 0);
    if (m.tetheredToPlayer) heat = Math.max(heat, m.tetherTension || 0);
    m.ropeHeat = heat;
    m.balance = m.maxHealth > 0 ? THREE.MathUtils.clamp(m.health / m.maxHealth, 0, 1) : 0;
  }

  _updateHpBar(m) {
    if (!m.hpSprite) return;
    this._syncHealth(m);
    const ropes = m.restrained && m.restrained.ropes ? m.restrained.ropes.length : 0;
    const sig = `${Math.round(m.health)}|${(m.ropeHeat || 0).toFixed(2)}|${m.downed ? 1 : 0}|${m.tetheredToPlayer ? 1 : 0}|${ropes}|${m.restraintLevel ? 1 : 0}`;
    if (sig !== m.hudSig) {
      m.hudSig = sig;
      this._drawHpBar(m);
    }
    const lift = m.isUfo
      ? m.height + 2.5
      : m.height * (0.96 - (m.restrained.fall || 0) * 0.42) + 1.4;
    m.hpSprite.position.set(m.pos.x, m.pos.y + lift, m.pos.z);
    m.hpSprite.material.opacity = m.dead ? Math.max(0, 1 - m.deathTimer / 1.5) : 1;
  }

  _removeHpBar(m) {
    if (!m.hpSprite) return;
    this.scene.remove(m.hpSprite);
    m.hpSprite.material.map.dispose();
    m.hpSprite.material.dispose();
    m.hpSprite = null;
  }

  _playAnim(m, name, fade = 0.15, timeScale = 1.0) {
    const next = m.actions[name];
    if (!next) return;
    if (m.currentState === name) {
      next.timeScale = timeScale;
      return;
    }
    if (m.currentAction && m.currentAction !== next) {
      m.currentAction.fadeOut(fade);
    }
    next.reset();
    next.timeScale = timeScale;
    next.fadeIn(fade);
    next.play();
    m.currentAction = next;
    m.currentState = name;
  }

  _selectTargetTree(m) {
    if (m.targetTree && m.targetTree.targetedByCount > 0) {
      m.targetTree.targetedByCount--;
    }
    m.targetTree = null;

    const main = this.world.mainTree;
    if (m.preferMainTree && main && main.alive) {
      m.targetTree = main;
      main.targetedByCount++;
      return;
    }

    // Search nearby living trees and spread attackers out
    const nearby = this.world.queryTreesNear(m.pos.x, m.pos.z, 190, this._queryBuf);
    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < nearby.length; i++) {
      const t = nearby[i];
      if (!t.alive) continue;
      const dist = Math.hypot(t.x - m.pos.x, t.z - m.pos.z);
      const score = dist + t.targetedByCount * 32;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }

    if (!best && main && main.alive) {
      best = main;
    }

    if (best) {
      m.targetTree = best;
      best.targetedByCount++;
    }
  }

  setTetheredToPlayer(monster, tethered) {
    if (!monster || monster.dead) return;
    monster.tetheredToPlayer = tethered;
    monster.tetherRest = 0;
    monster.tetherTension = 0;
    if (tethered) {
      monster.strugglePhase = Math.random() * Math.PI * 2;
      monster.vel.y = 0;
    } else {
      this._resetRagdoll(monster);
    }
  }

  getRestrainedCount() {
    let c = 0;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (m.dead) continue;
      const ropes = m.restrained.ropes;
      if (m.restrained.active && ropes && ropes.length > 0) c++;
      else m.restrained.active = false;
    }
    return c;
  }

  _bonePoint(bone, local, out) {
    out.copy(local);
    bone.updateWorldMatrix(true, false);
    return bone.localToWorld(out);
  }

  _ropePoint(monster, rope, out) {
    if (rope.bone) return this._bonePoint(rope.bone, rope.local, out);
    return this._attachWorld(monster, rope.local, out);
  }

  _ropeRegion(rope) {
    const name = boneKey(rope.bone && rope.bone.name);
    if (name.indexOf('LegL') === 0) return 'legL';
    if (name.indexOf('LegR') === 0) return 'legR';
    if (name.indexOf('ArmL') === 0) return 'armL';
    if (name.indexOf('ArmR') === 0) return 'armR';
    if (name === 'Head') return 'head';
    return 'body';
  }

  _haltClips(m) {
    if (m._procPose) return;
    if (m.mixer) m.mixer.stopAllAction();
    m.currentAction = null;
    m.currentState = '';
    const rag = this._ensureRagdoll(m);
    for (let i = 0; i < rag.joints.length; i++) {
      rag.joints[i].bone.quaternion.copy(rag.joints[i].bind);
      rag.joints[i].angVel.set(0, 0, 0);
    }
    m._procPose = true;
  }

  _reachToward(joint, x, y, z) {
    if (!joint) return;
    joint.bone.getWorldPosition(this._bonePos);
    this._pull.set(x - this._bonePos.x, y - this._bonePos.y, z - this._bonePos.z);
    if (this._pull.lengthSq() < 1e-5) this._bindWorldAxis(joint, joint.desired);
    else joint.desired.copy(this._pull).normalize();
  }

  /**
   * Pose comes from the ropes. A tie on the chest pitches the body backward
   * while the legs keep stepping forward. A tie on one leg plants that leg
   * and yaws the body around it. No clip and no sine spin.
   */
  _applyProceduralRestraint(m, dt, ropes, fwdX, fwdZ, pose) {
    this._haltClips(m);
    const rag = m._rag;
    const upperBack = pose.upperBack;
    const legTrip = pose.legTrip;
    const legL = pose.legL;
    const legR = pose.legR;
    const armL = pose.armL;
    const armR = pose.armR;
    const fall = pose.fall;
    const heave = pose.heave || 0;
    const wave = pose.wave || 0;

    const flen = Math.hypot(fwdX, fwdZ) || 1;
    this._fwd.set(fwdX / flen, 0, fwdZ / flen);
    this._side.set(this._fwd.z, 0, -this._fwd.x);

    const pushing = m.downed ? 0.35 : 1;
    const tip = THREE.MathUtils.clamp(upperBack * (0.45 + 0.7 * pushing), 0, 1.2);
    const trip = THREE.MathUtils.clamp(legTrip * 0.85, 0, 0.95);
    const yank = Math.max(0, -wave);
    const targetPitch = THREE.MathUtils.clamp(
      heave * 0.72 - tip * (0.4 + yank * 1.05) + trip * 0.55 - (m.downed ? 0.35 : 0),
      -1.25,
      0.72
    );
    const rock = Math.sin(m.strugglePhase * 1.35) * (0.16 + heave * 0.22);
    const targetRoll = THREE.MathUtils.clamp((legL - legR) * 0.7 + (armL - armR) * 0.22 + rock, -0.85, 0.85);

    const yawBias = (legR - legL) * 0.95 + (armL - armR) * 0.22 + Math.sin(m.strugglePhase * 0.9) * (0.28 + heave * 0.45);
    const cy = Math.cos(yawBias);
    const sy = Math.sin(yawBias);
    const faceX = this._fwd.x * cy + this._fwd.z * sy;
    const faceZ = this._fwd.z * cy - this._fwd.x * sy;
    this._faceYaw(m, faceX, faceZ, dt, Math.abs(legL - legR) > 0.22 ? 2.2 : 4.8);

    m.model.rotation.order = 'YXZ';
    m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, targetPitch, m.downed ? 3.2 : 4.6, dt);
    m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, targetRoll, 5, dt);

    const tipped = THREE.MathUtils.clamp(Math.abs(m.model.rotation.x) / 1.15, 0, 1);
    if (tipped > 0.18) {
      const groundY = getTerrainHeight(m.pos.x, m.pos.z);
      const rest = tipped * Math.min(4.8, m.radius * 0.42);
      if (m.pos.y < groundY + rest) m.pos.y = groundY + rest;
    }

    const hop = THREE.MathUtils.clamp((m.hopHeight || 0) / 4.2, 0, 1);
    const rise = THREE.MathUtils.clamp((m.hopVelY || 0) / 9, -1, 1);
    const windup = Math.max(hop, Math.max(0, wave - 0.45) * 1.15);
    const stepAmp = (m.downed ? 0.45 : 1.15 + heave * 0.7 + windup * 0.35) * (1 - fall * 0.25);
    const stepL = Math.sin(m.strugglePhase * 1.65);
    const stepR = Math.sin(m.strugglePhase * 1.65 + Math.PI);

    m.model.updateMatrixWorld(true);

    if (rag.body) {
      this._bindWorldAxis(rag.body, rag.body.aim);
      rag.body.desired
        .copy(rag.body.aim)
        .addScaledVector(this._fwd, heave * 0.85 - tip * (0.35 + yank) + trip * 0.3)
        .addScaledVector(this._up, -0.15 + heave * 0.35)
        .addScaledVector(this._side, (legL - legR) * 0.45 + rock * 1.4);
      if (rag.body.desired.lengthSq() < 1e-6) rag.body.desired.copy(rag.body.aim);
      else rag.body.desired.normalize();
      this._driveLimb(rag.body, dt, 8);
    }
    if (rag.head) {
      this._bindWorldAxis(rag.head, rag.head.aim);
      rag.head.desired.copy(rag.head.aim).addScaledVector(this._fwd, 0.18 * heave - 0.08 * tip);
      rag.head.desired.normalize();
      this._driveLimb(rag.head, dt, 5);
    }

    const anchorFor = (region) => {
      let best = null;
      let bestT = -1;
      for (let i = 0; i < ropes.length; i++) {
        if (this._ropeRegion(ropes[i]) !== region) continue;
        const t = ropes[i].tension || 0;
        if (t >= bestT) {
          best = ropes[i];
          bestT = t;
        }
      }
      return best;
    };

    const plantLeg = (joint, shin, tension, step, side, region) => {
      if (!joint) return;
      if (tension > 0.16) {
        const rope = anchorFor(region);
        if (rope) {
          const gy = getTerrainHeight(rope.pos.x, rope.pos.z) + 0.3;
          this._reachToward(joint, rope.pos.x, gy, rope.pos.z);
          joint.desired.addScaledVector(this._up, 0.25 + heave * 0.85).addScaledVector(this._fwd, heave * 0.7);
          joint.desired.normalize();
          this._driveLimb(joint, dt, 14);
          if (shin) {
            this._bindWorldAxis(shin, shin.aim);
            shin.desired.set(0, -1, 0).addScaledVector(shin.aim, 0.3);
            shin.desired.normalize();
            this._driveLimb(shin, dt, 10);
          }
          return;
        }
      }
      const free = 1 - THREE.MathUtils.clamp(tension * 1.5, 0, 1);
      this._strideLimb(joint, step * (1.5 + heave), stepAmp * free, side);
      this._driveLimb(joint, dt, 16);
      if (shin) {
        this._strideLimb(shin, step * 0.75, stepAmp * free * 0.85, side * 0.35);
        this._driveLimb(shin, dt, 12);
      }
    };

    const throwHands = (joint, fore, side) => {
      const flap = Math.sin(m.strugglePhase * 12 + side * 4);
      const punch = Math.cos(m.strugglePhase * 8.5 + side * 2);
      if (joint) {
        joint.desired
          .addScaledVector(this._up, windup * (1.35 + rise * 1.05) + flap * (0.35 + windup * 0.45))
          .addScaledVector(this._fwd, windup * (rise * 1.05 + punch * 0.55) + stepAmp * punch * 0.2)
          .addScaledVector(this._side, side * (0.7 + windup * 1.6 + flap * 0.45));
        joint.desired.normalize();
        this._driveLimb(joint, dt, windup > 0.2 ? 18 : 14);
      }
      if (fore) {
        this._bindWorldAxis(fore, fore.aim);
        fore.desired
          .copy(fore.aim)
          .addScaledVector(this._up, 0.35 + windup * (1.6 + rise) + flap * 0.7)
          .addScaledVector(this._fwd, punch * (0.65 + windup * 0.9) + rise * windup)
          .addScaledVector(this._side, side * (0.9 + windup * 1.1 + flap * 0.4));
        fore.desired.normalize();
        this._driveLimb(fore, dt, windup > 0.2 ? 18 : 12);
      }
    };

    const plantArm = (joint, fore, tension, step, side, region) => {
      if (!joint) return;
      const rope = tension > 0.14 ? anchorFor(region) : null;
      if (rope && windup < 0.35) {
        this._reachToward(joint, rope.pos.x, rope.pos.y, rope.pos.z);
      } else if (upperBack > 0.28 && windup < 0.2) {
        this._bindWorldAxis(joint, joint.aim);
        joint.desired
          .copy(joint.aim)
          .addScaledVector(this._fwd, heave * 1.1 - upperBack * 0.75)
          .addScaledVector(this._up, 0.35 + heave * 0.9 + Math.max(0, step) * 0.45)
          .addScaledVector(this._side, side * (1.2 + heave));
        joint.desired.normalize();
      } else {
        this._bindWorldAxis(joint, joint.aim);
        joint.desired
          .copy(joint.aim)
          .addScaledVector(this._fwd, 0.35 + heave * 0.9 + step * 0.55)
          .addScaledVector(this._up, 0.55 + Math.max(0, step) * 0.9 + heave * 0.55)
          .addScaledVector(this._side, side * (1.4 + Math.abs(step)));
        joint.desired.normalize();
      }
      throwHands(joint, fore, side * (0.6 + step * 0.4));
    };

    plantLeg(rag.legL, rag.legL2, legL, stepL, 0.22, 'legL');
    plantLeg(rag.legR, rag.legR2, legR, stepR, -0.22, 'legR');
    plantArm(rag.armL, rag.armL2, armL, stepL, 0.5, 'armL');
    plantArm(rag.armR, rag.armR2, armR, stepR, -0.5, 'armR');
    const jumping = Math.max(windup, Math.min(1, (m.hopHeight || 0) / 3));
    this._swingArms(m, 0.45 + heave * 0.2 + jumping * 0.3);
  }

  _syncRopeAnchor(rope) {
    if (rope.tree && rope.treeLocal && this.world.anchorFromTree) {
      this.world.anchorFromTree(rope.tree, rope.treeLocal, rope.pos);
    }
  }

  _breakRope(m, ropes, index) {
    const rope = ropes[index];
    const x = rope.pos.x;
    const y = rope.pos.y;
    const z = rope.pos.z;
    ropes.splice(index, 1);
    m.tieCount = ropes.length;
    m.balance = Math.min(1, m.balance + 0.12);
    if (this.onRopeBroken) this.onRopeBroken(m, x, y, z);
  }

  /**
   * A rope that gives way decides the tie. If the squeeze already wore the
   * giant below two ropes' worth of HP, the ropes take it down with them and
   * the last of them fall away; a giant with more HP than that tears the rope
   * off and keeps struggling with the ropes that are left.
   */
  _ropeGivesWay(m, ropes, index) {
    const rope = ropes[index];
    const twoRopes = (m.maxHealth * 2) / Math.max(2, m.tiesNeeded || 2);
    const dx = rope.pos.x - m.pos.x;
    const dz = rope.pos.z - m.pos.z;
    const dirLen = Math.hypot(dx, dz) || 1;
    this._breakRope(m, ropes, index);
    if (m.downed || m.health >= twoRopes) return;
    // The ropes won: the giant goes down while it is still strung up.
    m.health = 0;
    m.downed = true;
    m.finalTimer = 1.0;
    m.balance = 0;
    this._spawnSnapBurst(m, dx / dirLen, dz / dirLen, 1.2);
  }

  /**
   * Ropes are springs on the tied bone. The giant still tries to walk
   * toward a tree. Where the rope is tied decides the pose: chest and arms
   * pitch it backward, one leg plants and yaws the body around that foot.
   */
  _simulateRestraint(m, dt, modifiers) {
    const r = m.restrained;
    const ropes = r.ropes;
    m.model.updateMatrixWorld(true);

    let fx = 0;
    let fz = 0;
    let awayX = 0;
    let awayZ = 0;
    let tight = -Infinity;
    let ux = 0;
    let uz = 0;
    let taut = 0;
    let hold = 0;

    for (let ri = ropes.length - 1; ri >= 0; ri--) {
      const rope = ropes[ri];
      this._syncRopeAnchor(rope);
      if (!rope.local) {
        const scale = m.model.scale.x || 1;
        rope.local = new THREE.Vector3(0, (m.height / scale) * 0.45, 0);
      }
      if (rope.tree && !rope.tree.alive && rope.tree.destroyAnim > 0.8) {
        this._breakRope(m, ropes, ri);
        continue;
      }

      const attach = this._ropePoint(m, rope, this._attach);
      const dx = rope.pos.x - attach.x;
      const dy = rope.pos.y - attach.y;
      const dz = rope.pos.z - attach.z;
      const len = Math.hypot(dx, dy, dz) || 0.001;
      const stretch = len - rope.restLength;
      const slack = Math.max(1.15, rope.restLength * 0.1);
      rope.tension = THREE.MathUtils.clamp(stretch / slack, 0, 1);
      const nx = dx / len;
      const nz = dz / len;
      const radial = m.vel.x * nx + m.vel.z * nz;
      const spring = stretch > 0 ? 18 * stretch - 8 * radial : 0;
      fx += nx * spring;
      fz += nz * spring;

      if (stretch > tight) {
        tight = stretch;
        awayX = -nx;
        awayZ = -nz;
      }
      if (rope.tension > 0.2) {
        taut++;
        ux += nx;
        uz += nz;
        hold += rope.tension;
      }

      // The rope has its own HP: every taut rope wears thin as the giant
      // drags on it. A giant with fewer ropes on it than its HP demands puts
      // the whole load on every rope, so the rope wears out fast and finally
      // gives way. With enough ropes the strain is shared and only a long,
      // hard struggle can pop one.
      const need = Math.max(2, m.tiesNeeded || 2);
      const tied = Math.max(1, ropes.length);
      const overload = need / tied;
      const strengthScale = Math.max(0.75, (rope.strength || 16) / 16);
      const strainRate =
        (0.35 * (m.isStrong ? 1.45 : 1.15) * (m.phys ? m.phys.struggle : 1) * overload) / strengthScale;
      if (rope.tension > 0.2) {
        rope.breakMeter = (rope.breakMeter || 0) + (rope.tension - 0.12) * strainRate * dt;
      }
      if (rope.breakMeter >= 1) {
        this._ropeGivesWay(m, ropes, ri);
        continue;
      }

      if (rope.tree && rope.tree.alive && rope.strainRate > 0 && rope.tension > 0.08) {
        const tree = rope.tree;
        const pull = rope.tension * (m.phys ? m.phys.pull : 8);
        const lx = m.pos.x - tree.x;
        const lz = m.pos.z - tree.z;
        const ld = Math.hypot(lx, lz) || 1;
        tree.pullX = (tree.pullX || 0) + (lz / ld) * pull;
        tree.pullZ = (tree.pullZ || 0) + (lx / ld) * pull;
        tree.pullForce = Math.max(tree.pullForce || 0, rope.tension * pull);
        this.healthSystem.damageTree(tree, rope.strainRate * dt * rope.tension, 'restraint', modifiers);
        this.world.notifyTreeUpdated(tree);
      } else if (rope.tree && !rope.tree.alive) {
        this.world.notifyTreeUpdated(rope.tree);
      }
    }

    m.tieCount = ropes.length;
    if (ropes.length === 0) {
      if (m.downed) {
        // The last ropes fell away, but the giant stays down: the squeeze
        // finished it, so it never gets back up.
        const r0 = m.restrained;
        r0.active = false;
        r0.ropes.length = 0;
        r0.tension = 0;
        r0.fall = 1;
        m.restraintLevel = 1;
        m.balance = 0;
        m.finalTimer -= dt;
        if (m.finalTimer <= 0) this._killMonster(m);
        return;
      }
      this._releaseRestraint(m);
      if (this.onMonsterFreed) this.onMonsterFreed(m);
      return;
    }

    if (!m.targetTree || !m.targetTree.alive) {
      this._selectTargetTree(m);
    }
    let fwdX = Math.sin(m.yaw);
    let fwdZ = Math.cos(m.yaw);
    if (m.targetTree && m.targetTree.alive) {
      const tdx = m.targetTree.x - m.pos.x;
      const tdz = m.targetTree.z - m.pos.z;
      const tdist = Math.hypot(tdx, tdz);
      if (tdist > 0.1) {
        fwdX = tdx / tdist;
        fwdZ = tdz / tdist;
      }
    } else if (awayX !== 0 || awayZ !== 0) {
      fwdX = awayX;
      fwdZ = awayZ;
    }

    const align = taut > 0 ? Math.hypot(ux, uz) / taut : 1;
    const spread = taut <= 1 ? 0.75 : THREE.MathUtils.clamp(1.25 - align * 0.65, 0.55, 1);
    const needed = 0.75 + (m.tiesNeeded - 1) * 0.45;
    const grip = (modifiers ? modifiers.subdueSpeedMult : 1) * (m.isStrong && modifiers ? modifiers.heavySubdueMult : 1);
    const restraint = (hold * (0.55 + 0.45 * spread) * grip) / (needed * (m.phys ? m.phys.mass : 1));
    m.restraintLevel = THREE.MathUtils.clamp(restraint, 0, 1.5);
    // Every taut rope drags HP out of the giant while the rope wears thin. A
    // giant still short of ropes loses less per second, but a tie always
    // hurts: it can never stand there only straining the rope for free.
    const ropeNeed = Math.max(2, m.tiesNeeded || 2);
    const share = Math.min(1, ropes.length / ropeNeed);
    if (hold > 0.12) {
      const baseRate = Math.max(0.28, restraint * 0.36);
      const hpDrain = m.maxHealth * baseRate * grip * (0.4 + 0.6 * share) * dt;
      m.health = Math.max(0, m.health - hpDrain);
    }
    m.balance = m.maxHealth > 0 ? THREE.MathUtils.clamp(m.health / m.maxHealth, 0, 1) : 0;

    if (!m.downed && m.health <= 0) {
      m.downed = true;
      m.finalTimer = 1.1;
      // Every rope was set when it broke: the stored tension lets go at once.
      if (ropes.length >= ropeNeed) {
        const dirLen = Math.hypot(ux, uz) || 1;
        this._spawnSnapBurst(m, ux / dirLen, uz / dirLen, Math.min(1.4, ropes.length / 2.2));
      }
    }
    if (m.downed) {
      m.finalTimer -= dt;
      if (m.finalTimer <= 0) {
        this._killMonster(m);
        return;
      }
    }

    let upperBack = 0;
    let legTrip = 0;
    let legL = 0;
    let legR = 0;
    let armL = 0;
    let armR = 0;
    for (let i = 0; i < ropes.length; i++) {
      const rope = ropes[i];
      const t = rope.tension || 0;
      if (t < 0.02) continue;
      const attach = this._ropePoint(m, rope, this._attach);
      let px = rope.pos.x - attach.x;
      let pz = rope.pos.z - attach.z;
      const plen = Math.hypot(px, pz) || 1;
      px /= plen;
      pz /= plen;
      const into = fwdX * px + fwdZ * pz;
      const against = Math.max(0, -into);
      const region = this._ropeRegion(rope);
      if (region === 'legL') {
        legL = Math.max(legL, t);
        legTrip += t * against;
      } else if (region === 'legR') {
        legR = Math.max(legR, t);
        legTrip += t * against;
      } else if (region === 'armL') {
        armL = Math.max(armL, t);
        upperBack += t * (against + 0.2);
      } else if (region === 'armR') {
        armR = Math.max(armR, t);
        upperBack += t * (against + 0.2);
      } else {
        upperBack += t * (against + (region === 'head' ? 0.35 : 0.15));
      }
    }
    upperBack = Math.min(1.6, upperBack);
    legTrip = Math.min(1.4, legTrip);

    const struggleMult = (modifiers ? modifiers.struggleMult : 1) * (m.phys ? m.phys.struggle : 1);
    const push = m.downed ? 0.28 : 1;
    const legLock = THREE.MathUtils.clamp((legL + legR) * 0.35, 0, 0.55);
    m.strugglePhase += dt * (m.downed ? 2.2 : 7.4);
    const wave = Math.sin(m.strugglePhase * 0.48);
    const heave = Math.pow(Math.max(0, wave), 1.35);
    const burst =
      (m.isStrong ? 48 : 38) *
      struggleMult *
      push *
      (1 - legLock) *
      (0.28 + heave * 1.15);
    let pushX = awayX * 0.8 + fwdX * 0.55;
    let pushZ = awayZ * 0.8 + fwdZ * 0.55;
    const pushLen = Math.hypot(pushX, pushZ) || 1;
    pushX /= pushLen;
    pushZ /= pushLen;
    const rightX = pushZ;
    const rightZ = -pushX;
    const wrench = Math.sin(m.strugglePhase * 1.35) * (m.downed ? 3 : 11) * (0.4 + heave);
    const orbit = (legR - legL) * burst * 0.35;
    const mass = m.isStrong ? 2.6 : 1.5;
    m.vel.x += (fx / mass) * dt + pushX * burst * dt + rightX * (wrench + orbit) * dt;
    m.vel.z += (fz / mass) * dt + pushZ * burst * dt + rightZ * (wrench + orbit) * dt;
    if (upperBack > 0.35 && wave < 0 && !m.downed) {
      const slip = upperBack * 14 * -wave;
      m.vel.x -= pushX * slip * dt;
      m.vel.z -= pushZ * slip * dt;
    }
    if (!m.downed && wave > 0.96 && !m._heaveArmed) {
      m._heaveArmed = true;
      m.hopVelY = 9.5 + heave * 4;
      m.hopHeight = m.hopHeight || 0;
    }
    if (wave < 0.35) m._heaveArmed = false;
    if (m.hopVelY) {
      m.hopVelY -= 32 * dt;
      m.hopHeight = (m.hopHeight || 0) + m.hopVelY * dt;
      if (m.hopHeight <= 0) {
        m.hopHeight = 0;
        m.hopVelY = 0;
      }
    }
    m.vel.x *= Math.exp(-1.45 * dt);
    m.vel.z *= Math.exp(-1.45 * dt);
    const vh = Math.hypot(m.vel.x, m.vel.z);
    const maxV = (m.isStrong ? 10.5 : 12) * (m.downed ? 0.35 : 0.72 + heave * 0.45);
    if (vh > maxV) {
      m.vel.x = (m.vel.x / vh) * maxV;
      m.vel.z = (m.vel.z / vh) * maxV;
    }
    m.pos.x += m.vel.x * dt;
    m.pos.z += m.vel.z * dt;
    this.world.resolveHorizontalCollisions(m.pos, m.vel, m.radius * 0.55);
    const maxTension = this._settleRopes(m);
    if (m.hopHeight > 0) m.pos.y += m.hopHeight;
    r.tension = maxTension;
    r.fall = m.downed ? Math.max(0.85, 1 - m.balance) : 1 - m.balance;

    const prevY = m.pos.y;
    const bound = HALF_WORLD - 35;
    m.pos.x = THREE.MathUtils.clamp(m.pos.x, -bound, bound);
    m.pos.z = THREE.MathUtils.clamp(m.pos.z, -bound, bound);

    if (m.isUfo) {
      const groundY = getTerrainHeight(m.pos.x, m.pos.z);
      const targetY = m.downed
        ? groundY + 1.5
        : groundY + Math.max(6, m.hoverHeight * (0.42 + 0.58 * m.balance));
      m.pos.y = THREE.MathUtils.damp(prevY, targetY, m.downed ? 7.5 : 4.5, dt);
      m.spinAngle = (m.spinAngle || 0) + dt * (m.downed ? 0.6 : 2.2);
      m.model.rotation.y = m.spinAngle;
      m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, (m.downed ? 0.42 : 0.18 * maxTension) + Math.sin(m.strugglePhase) * 0.08, 6, dt);
      m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, (m.downed ? -0.35 : Math.cos(m.strugglePhase) * 0.14 * maxTension), 6, dt);
      m.strugglePhase += dt * (3.2 + maxTension * 3.5);
      return;
    }

    this._applyProceduralRestraint(m, dt, ropes, pushX, pushZ, {
      upperBack,
      legTrip,
      legL,
      legR,
      armL,
      armR,
      fall: r.fall,
      heave,
      wave,
    });
  }

  _attachWorld(monster, local, out) {
    monster.model.updateMatrixWorld(true);
    out.copy(local);
    return monster.model.localToWorld(out);
  }

  restrainMonster(monster, anchorPos, anchorTree = null, modifiers = null, stickLocal = null) {
    if (!monster || monster.dead) return null;
    if (!monster.restrained.ropes) monster.restrained.ropes = [];
    const ropes = monster.restrained.ropes;
    // How many ropes can hang on this one at once: Rope Capacity, base 2.
    const maxRopes = Math.max(2, modifiers ? modifiers.ropeCapacity || 2 : 2);
    monster.ropeCapacity = maxRopes;
    if (ropes.length >= maxRopes) return null;

    const bone = stickLocal && stickLocal.local ? stickLocal.bone || null : null;
    const scale = monster.model.scale.x || 1;
    const local = stickLocal && stickLocal.local
      ? stickLocal.local.clone()
      : stickLocal && stickLocal.isVector3
        ? stickLocal.clone()
        : new THREE.Vector3(0, (monster.height / scale) * 0.45, 0);

    let x = anchorPos.x;
    let z = anchorPos.z;
    let dist = Math.hypot(x - monster.pos.x, z - monster.pos.z);
    if (dist < 1.6) {
      const dirx = dist > 0.15 ? (x - monster.pos.x) / dist : 1;
      const dirz = dist > 0.15 ? (z - monster.pos.z) / dist : 0;
      x = monster.pos.x + dirx * 1.6;
      z = monster.pos.z + dirz * 1.6;
      dist = 1.6;
    }
    const pos = new THREE.Vector3(
      x,
      anchorTree ? anchorPos.y : getTerrainHeight(x, z) + 0.15,
      z
    );

    for (let i = 0; i < ropes.length; i++) {
      const sameStake = Math.hypot(ropes[i].pos.x - pos.x, ropes[i].pos.z - pos.z) < 1.4;
      const sameSpot = ropes[i].local && ropes[i].local.distanceTo(local) < 0.35 && ropes[i].bone === bone;
      if (sameStake && sameSpot) return ropes[i];
    }

    monster.tetheredToPlayer = false;
    monster.restrained.active = true;
    monster.restrained.anchorPos.copy(pos);
    monster.restrained.anchorTree = anchorTree;
    monster.recoverTimer = 0;
    monster.model.rotation.order = 'YXZ';

    const attach = bone ? this._bonePoint(bone, local, this._attach) : this._attachWorld(monster, local, this._attach);
    const span = Math.max(0.5, attach.distanceTo(pos));
    const grip = modifiers ? 0.8 + modifiers.subdueSpeedMult * 0.3 : 1;
    const treeHp = anchorTree && anchorTree.maxHealth ? anchorTree.health / anchorTree.maxHealth : 1;
    const treeLocal = anchorTree ? this.world.worldToTreeLocal(anchorTree, pos, new THREE.Vector3()) : null;
    const rope = {
      id: this._nextId++,
      pos,
      local,
      bone,
      tree: anchorTree,
      treeLocal,
      restLength: Math.max(2.0, span * 0.98),
      strength: (anchorTree ? (anchorTree.isMainTree ? 26 : 14 * (0.62 + 0.38 * treeHp)) : 17) * grip,
      strainRate: anchorTree
        ? (anchorTree.isMainTree
            ? 5.5
            : (monster.isStrong ? 20 : 12) *
              (1 + Math.min(1.2, Math.max(0, this.wave - 1) * 0.04))) *
          (modifiers ? modifiers.treeStrainMult : 1)
        : 0,
      tension: 0,
      breakMeter: 0,
      justAdded: true,
    };
    ropes.push(rope);
    monster.tieCount = ropes.length;
    return rope;
  }

  _releaseRestraint(m) {
    const r = m.restrained;
    r.active = false;
    r.ropes.length = 0;
    r.anchorTree = null;
    r.fall = 0;
    r.tension = 0;
    r.pinnedTime = 0;
    m.tieCount = 0;
    m.tetherRest = 0;
    m.tetherTension = 0;
    m.balance = 1;
    m.restraintLevel = 0;
    m.downed = false;
    m.finalTimer = 0;
    m.haulHopped = false;
    m.hopHeight = 0;
    m.hopVelY = 0;
    m._procPose = false;
    m.vel.set(0, 0, 0);
    m.yawVel = 0;
    m.pitchVel = 0;
    m.model.rotation.x = 0;
    m.model.rotation.z = 0;
    if (m._rag) {
      m._rag.active = false;
      const joints = m._rag.joints;
      for (let i = 0; i < joints.length; i++) joints[i].angVel.set(0, 0, 0);
    }
    m.recoverTimer = 0.55;
  }

  _ensureRagdoll(m) {
    if (m._rag) return m._rag;
    const bones = {};
    m.model.traverse((c) => {
      if (c.isBone) bones[boneKey(c.name)] = c;
    });
    const joint = (bone, maxAngle) => {
      if (!bone) return null;
      const bind = bone.userData.bindQuat
        ? bone.userData.bindQuat.clone()
        : bone.quaternion.clone();
      return {
        bone,
        bind,
        maxAngle,
        angVel: new THREE.Vector3(),
        aim: new THREE.Vector3(0, 1, 0),
        desired: new THREE.Vector3(0, 1, 0),
      };
    };
    const joints = [
      joint(bones.Body, 0.55),
      joint(bones.Head, 0.85),
      joint(bones.ArmL, 1.35),
      joint(bones.ArmL_end, 1.7),
      joint(bones.ArmR, 1.35),
      joint(bones.ArmR_end, 1.7),
      joint(bones.LegL, 0.85),
      joint(bones.LegL_end, 1.25),
      joint(bones.LegR, 0.85),
      joint(bones.LegR_end, 1.25),
    ].filter(Boolean);
    const pick = (name) => joints.find((j) => boneKey(j.bone.name) === name) || null;
    m._rag = {
      active: false,
      joints,
      body: pick('Body'),
      head: pick('Head'),
      armL: pick('ArmL'),
      armR: pick('ArmR'),
      armL2: pick('ArmL_end'),
      armR2: pick('ArmR_end'),
      legL: pick('LegL'),
      legR: pick('LegR'),
      legL2: pick('LegL_end'),
      legR2: pick('LegR_end'),
    };
    return m._rag;
  }

  _bindWorldAxis(joint, out) {
    const parent = joint.bone.parent;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this._parentQ);
    this._localQ.copy(this._parentQ).multiply(joint.bind);
    return out.set(0, 1, 0).applyQuaternion(this._localQ).normalize();
  }

  _clampSwing(localQ, bindQ, maxAngle) {
    this._deltaQ.copy(bindQ).invert().multiply(localQ);
    if (this._deltaQ.w < 0) {
      this._deltaQ.set(-this._deltaQ.x, -this._deltaQ.y, -this._deltaQ.z, -this._deltaQ.w);
    }
    this._deltaQ.normalize();
    const angle = 2 * Math.acos(THREE.MathUtils.clamp(this._deltaQ.w, -1, 1));
    if (angle <= maxAngle || angle < 1e-4) return false;
    this._identQ.identity().slerp(this._deltaQ, maxAngle / angle);
    localQ.copy(bindQ).multiply(this._identQ).normalize();
    return true;
  }

  _driveLimb(joint, dt, rate = 12, blend = null) {
    if (!joint) return;
    const bone = joint.bone;
    const parent = bone.parent;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this._parentQ);
    this._worldQ.copy(this._parentQ).multiply(joint.bind);
    this._axis.set(0, 1, 0).applyQuaternion(this._worldQ).normalize();
    this._deltaQ.setFromUnitVectors(this._axis, joint.desired);
    this._worldQ.premultiply(this._deltaQ).normalize();
    this._localQ.copy(this._parentQ).invert().multiply(this._worldQ).normalize();
    this._clampSwing(this._localQ, joint.bind, joint.maxAngle);
    bone.quaternion.slerp(this._localQ, blend == null ? Math.min(1, rate * dt) : blend);
    bone.matrixAutoUpdate = true;
    bone.updateMatrix();
    bone.updateWorldMatrix(true, false);
  }

  _stepLimb(joint, dt, stiffness, damping) {
    const bone = joint.bone;
    bone.updateWorldMatrix(true, false);
    bone.getWorldQuaternion(this._worldQ);
    this._axis.set(0, 1, 0).applyQuaternion(this._worldQ).normalize();

    this._torque.crossVectors(this._axis, joint.desired);
    joint.angVel.addScaledVector(this._torque, stiffness * dt);
    joint.angVel.multiplyScalar(Math.exp(-damping * dt));
    let speed = joint.angVel.length();
    if (speed > 6.5) {
      joint.angVel.multiplyScalar(6.5 / speed);
      speed = 6.5;
    }

    const step = speed * dt;
    if (step > 1e-5) {
      this._deltaQ.setFromAxisAngle(this._torque.copy(joint.angVel).multiplyScalar(1 / speed), Math.min(step, 0.16));
      this._worldQ.premultiply(this._deltaQ).normalize();
    }

    const parent = bone.parent;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this._parentQ);
    this._localQ.copy(this._parentQ).invert().multiply(this._worldQ).normalize();
    if (this._clampSwing(this._localQ, joint.bind, joint.maxAngle)) {
      joint.angVel.multiplyScalar(0.4);
    }
    bone.quaternion.copy(this._localQ);
    bone.updateWorldMatrix(true, false);
  }

  _liftFoot(joint) {
    if (!joint) return;
    joint.bone.getWorldPosition(this._bonePos);
    const ground = getTerrainHeight(this._bonePos.x, this._bonePos.z) + 0.45;
    if (this._bonePos.y >= ground) return;
    const pen = Math.min(2.5, ground - this._bonePos.y);
    joint.bone.getWorldQuaternion(this._worldQ);
    this._axis.set(0, 1, 0).applyQuaternion(this._worldQ).normalize();
    this._torque.crossVectors(this._axis, this._up);
    joint.angVel.addScaledVector(this._torque, pen * 16);
  }

  _aimLimb(joint, downWeight, bindWeight, pullWeight, pullDir) {
    this._bindWorldAxis(joint, joint.aim);
    joint.desired.set(0, -1, 0).multiplyScalar(downWeight);
    joint.desired.addScaledVector(joint.aim, bindWeight);
    joint.desired.addScaledVector(pullDir, pullWeight);
    if (joint.desired.lengthSq() < 1e-6) joint.desired.copy(joint.aim);
    else joint.desired.normalize();
  }

  _resetRagdoll(m) {
    if (!m._rag) return;
    m._rag.active = false;
    const joints = m._rag.joints;
    for (let i = 0; i < joints.length; i++) {
      joints[i].angVel.set(0, 0, 0);
      joints[i].bone.quaternion.copy(joints[i].bind);
    }
  }

  _strideLimb(joint, step, amp, side) {
    if (!joint) return;
    this._bindWorldAxis(joint, joint.aim);
    const lift = Math.max(0, step) * 0.55 * amp;
    joint.desired.copy(joint.aim);
    joint.desired.addScaledVector(this._fwd, step * 0.9 * amp);
    joint.desired.addScaledVector(this._up, lift);
    joint.desired.addScaledVector(this._side, side * 0.35);
    if (joint.desired.lengthSq() < 1e-6) joint.desired.copy(joint.aim);
    else joint.desired.normalize();
  }

  _faceYaw(m, dirX, dirZ, dt, turn = 5) {
    const len = Math.hypot(dirX, dirZ);
    if (len < 0.05) return;
    const targetYaw = Math.atan2(dirX / len, dirZ / len);
    let diff = targetYaw - m.model.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    m.model.rotation.order = 'YXZ';
    m.model.rotation.y += diff * Math.min(1, turn * dt);
    m.yaw = m.model.rotation.y;
  }

  /**
   * Procedural haul: the body leans into the pull and the legs keep stepping
   * even when a rope is tight. Fall blends the same joints into a collapse.
   */
  _applyStruggle(m, dt, dirX, dirZ, tension, fall, blend = null) {
    const rag = this._ensureRagdoll(m);
    if (!rag.active) {
      rag.active = true;
      for (let i = 0; i < rag.joints.length; i++) rag.joints[i].angVel.set(0, 0, 0);
    }

    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) this._fwd.set(Math.sin(m.yaw), 0, Math.cos(m.yaw));
    else this._fwd.set(dirX / len, 0, dirZ / len);
    this._side.set(this._fwd.z, 0, -this._fwd.x);

    m.strugglePhase += dt * (4.0 + tension * 5.2);
    const phase = m.strugglePhase;
    const struggleAmp = m.phys ? m.phys.struggle : 1;
    const amp = (0.75 + tension * 0.9) * struggleAmp * (1 - fall * 0.65);
    const stepL = Math.sin(phase);
    const stepR = Math.sin(phase + Math.PI);
    const sway = Math.sin(phase) * (0.28 + tension * 0.32) * (1 - fall * 0.5);
    const thrashL = Math.sin(phase * 1.35 + 0.4);
    const thrashR = Math.sin(phase * 1.35 + Math.PI + 0.9);

    m.model.updateMatrixWorld(true);

    if (rag.body) {
      this._bindWorldAxis(rag.body, rag.body.aim);
      rag.body.desired
        .copy(rag.body.aim)
        .addScaledVector(this._fwd, 0.55 + tension * 0.65)
        .addScaledVector(this._side, sway)
        .addScaledVector(this._up, -fall * 0.28);
      if (rag.body.desired.lengthSq() < 1e-6) rag.body.desired.copy(rag.body.aim);
      else rag.body.desired.normalize();
      this._driveLimb(rag.body, dt, 10, blend);
    }
    if (rag.head) {
      this._bindWorldAxis(rag.head, rag.head.aim);
      rag.head.desired
        .copy(rag.head.aim)
        .addScaledVector(this._fwd, 0.45 + tension * 0.5)
        .addScaledVector(this._side, -sway * 1.3)
        .addScaledVector(this._up, -fall * 0.4);
      rag.head.desired.normalize();
      this._driveLimb(rag.head, dt, 10, blend);
    }

    if (rag.armL) {
      this._bindWorldAxis(rag.armL, rag.armL.aim);
      rag.armL.desired
        .copy(rag.armL.aim)
        .addScaledVector(this._fwd, (0.65 + thrashL * 0.85) * amp)
        .addScaledVector(this._up, (0.25 + Math.max(0, thrashL) * 0.65 - fall * 0.8) * amp)
        .addScaledVector(this._side, (0.6 + Math.abs(thrashL) * 0.35) * amp);
      rag.armL.desired.normalize();
      this._driveLimb(rag.armL, dt, 12, blend);
    }
    if (rag.armR) {
      this._bindWorldAxis(rag.armR, rag.armR.aim);
      rag.armR.desired
        .copy(rag.armR.aim)
        .addScaledVector(this._fwd, (0.65 + thrashR * 0.85) * amp)
        .addScaledVector(this._up, (0.25 + Math.max(0, thrashR) * 0.65 - fall * 0.8) * amp)
        .addScaledVector(this._side, -(0.6 + Math.abs(thrashR) * 0.35) * amp);
      rag.armR.desired.normalize();
      this._driveLimb(rag.armR, dt, 12, blend);
    }

    if (rag.armL2) {
      this._bindWorldAxis(rag.armL2, rag.armL2.aim);
      rag.armL2.desired
        .copy(rag.armL2.aim)
        .addScaledVector(this._fwd, (0.9 + thrashL * 0.65) * amp)
        .addScaledVector(this._up, (0.35 - thrashL * 0.5 - fall * 0.5) * amp)
        .addScaledVector(this._side, -0.25 * amp);
      rag.armL2.desired.normalize();
      this._driveLimb(rag.armL2, dt, 12, blend);
    }
    if (rag.armR2) {
      this._bindWorldAxis(rag.armR2, rag.armR2.aim);
      rag.armR2.desired
        .copy(rag.armR2.aim)
        .addScaledVector(this._fwd, (0.9 + thrashR * 0.65) * amp)
        .addScaledVector(this._up, (0.35 - thrashR * 0.5 - fall * 0.5) * amp)
        .addScaledVector(this._side, 0.25 * amp);
      rag.armR2.desired.normalize();
      this._driveLimb(rag.armR2, dt, 12, blend);
    }

    this._strideLimb(rag.legL, stepL * 1.3, amp * 1.15, 0.28);
    this._strideLimb(rag.legR, stepR * 1.3, amp * 1.15, -0.28);
    this._driveLimb(rag.legL, dt, 14, blend);
    this._driveLimb(rag.legR, dt, 14, blend);

    this._strideLimb(rag.legL2, stepL * 1.05 - Math.max(0, stepL) * 0.5, amp * 0.95, 0.14);
    this._strideLimb(rag.legR2, stepR * 1.05 - Math.max(0, stepR) * 0.5, amp * 0.95, -0.14);
    this._driveLimb(rag.legL2, dt, 14, blend);
    this._driveLimb(rag.legR2, dt, 14, blend);
    if (fall > 0.45) {
      this._liftFoot(rag.legL);
      this._liftFoot(rag.legR);
      this._liftFoot(rag.legL2);
      this._liftFoot(rag.legR2);
    }
  }

  _settleRopes(m) {
    const ropes = m.restrained.ropes;
    let maxTension = 0;
    for (let pass = 0; pass < 2; pass++) {
      maxTension = 0;
      for (let i = 0; i < ropes.length; i++) {
        const rope = ropes[i];
        if (!rope.local) continue;
        const attach = this._ropePoint(m, rope, this._attach);
        const dx = rope.pos.x - attach.x;
        const dy = rope.pos.y - attach.y;
        const dz = rope.pos.z - attach.z;
        const len = Math.hypot(dx, dy, dz) || 0.001;
        const slack = Math.max(1.2, rope.restLength * 0.11);
        const limit = rope.restLength + slack;
        rope.tension = THREE.MathUtils.clamp((len - rope.restLength) / slack, 0, 1);
        if (len > limit) {
          const extra = len - limit;
          const nx = dx / len;
          const nz = dz / len;
          m.pos.x += nx * extra;
          m.pos.z += nz * extra;
          const away = -(m.vel.x * nx + m.vel.z * nz);
          if (away > 0) {
            m.vel.x += nx * away;
            m.vel.z += nz * away;
          }
          rope.tension = 1;
        }
        if (rope.tension > maxTension) maxTension = rope.tension;
      }
    }
    if (!m.isUfo) m.pos.y = getTerrainHeight(m.pos.x, m.pos.z);
    return maxTension;
  }

  _limbBones(m) {
    if (m._limbBones) return m._limbBones;
    const found = {};
    m.model.traverse((obj) => {
      if (!obj.isSkinnedMesh || !obj.skeleton) return;
      const bones = obj.skeleton.bones;
      for (let i = 0; i < bones.length; i++) {
        const bone = bones[i];
        if (bone && bone.name) found[boneKey(bone.name)] = bone;
      }
    });
    m._limbBones = found;
    return found;
  }

  /**
   * Swings the arm in world space around the shoulder, perpendicular to the
   * bone, then rebuilds the skin matrices. A local-axis twist does not move
   * this mesh. Runs again just before draw so nothing can overwrite it.
   */
  _swingArms(m, amp) {
    if (!m || m.isUfo || !m.model) return;
    const bones = this._limbBones(m);
    const t = m.armPhase || m.strugglePhase || 0;
    if (amp == null) amp = this._armFlailAmp(m);
    if (amp <= 0) return;
    const flail = (name, phase, amount) => {
      const bone = bones[name];
      if (!bone || !bone.parent) return;
      const bind = bone.userData.bindQuat;
      if (!bind) return;
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(this._parentQ);
      this._worldQ.copy(this._parentQ).multiply(bind);
      this._axis.set(0, 1, 0).applyQuaternion(this._worldQ);
      this._side.set(0, 1, 0).cross(this._axis);
      if (this._side.lengthSq() < 1e-6) this._side.set(1, 0, 0);
      else this._side.normalize();
      this._deltaQ.setFromAxisAngle(this._side, Math.sin(phase) * amount);
      this._worldQ.premultiply(this._deltaQ).normalize();
      bone.matrixAutoUpdate = true;
      bone.quaternion.copy(this._parentQ).invert().multiply(this._worldQ).normalize();
      bone.updateMatrix();
    };
    flail('ArmL', t * 1.05, amp * 0.55);
    flail('ArmR', t * 1.05 + Math.PI, amp * 0.55);
    const left = bones.ArmL;
    const right = bones.ArmR;
    if (left) left.updateMatrixWorld(true);
    if (right) right.updateMatrixWorld(true);
    flail('ArmL_end', t * 1.7 + 0.6, amp * 0.65);
    flail('ArmR_end', t * 1.7 + Math.PI + 0.6, amp * 0.65);
    if (m.dead || m.dropVelY != null || (m.restrained && m.restrained.active)) {
      flail('LegL', t * 0.85, amp * 0.45);
      flail('LegR', t * 0.85 + Math.PI, amp * 0.45);
      const legL = bones.LegL;
      const legR = bones.LegR;
      if (legL) legL.updateMatrixWorld(true);
      if (legR) legR.updateMatrixWorld(true);
      flail('LegL_end', t * 1.25 + 0.4, amp * 0.55);
      flail('LegR_end', t * 1.25 + Math.PI + 0.4, amp * 0.55);
    }
    m.model.updateMatrixWorld(true);
    m.model.traverse((obj) => {
      if (obj.isSkinnedMesh && obj.skeleton) obj.skeleton.update();
    });
  }

  /**
   * How much the procedural arm flail runs. Zero keeps the animation clip
   * (idle, walk, attack) untouched; only tied, falling and dead giants flail.
   */
  _armFlailAmp(m) {
    if (!m || m.isUfo || !m.model) return 0;
    if (m.dead) return m._rapierRag ? 0 : 0.6;
    if (m.dropVelY != null) return 0.8;
    if (m.carriedByUfo) return 0.35;
    if (m.restrained && m.restrained.active) {
      return 0.45 + Math.min(1, (m.hopHeight || 0) / 3) * 0.25;
    }
    return 0;
  }

  _applyRagdoll(m, dt, px, py, pz) {
    const rag = this._ensureRagdoll(m);
    if (!rag.active) {
      rag.active = true;
      for (let i = 0; i < rag.joints.length; i++) rag.joints[i].angVel.set(0, 0, 0);
    }

    this._pull.set(px, py, pz);
    const mag = this._pull.length();
    const influence = THREE.MathUtils.clamp(mag / 8, 0, 1);
    if (mag > 1e-4) this._pull.multiplyScalar(1 / mag);
    else this._pull.set(0, -1, 0);

    m.strugglePhase += dt * (4.5 + influence * 4);
    const steps = 2;
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      m.model.updateMatrixWorld(true);

      if (rag.body) {
        rag.body.desired.set(0, 1, 0).addScaledVector(this._pull, influence * 0.85);
        rag.body.desired.normalize();
        this._stepLimb(rag.body, h, 46, 11);
      }
      if (rag.head) {
        rag.head.desired.set(0, 1, 0).addScaledVector(this._pull, influence * 0.55);
        rag.head.desired.normalize();
        this._stepLimb(rag.head, h, 20, 4.2);
      }

      if (rag.armL) this._aimLimb(rag.armL, 0.55, 0.2, influence * 0.7, this._pull);
      if (rag.armR) this._aimLimb(rag.armR, 0.55, 0.2, influence * 0.7, this._pull);
      if (rag.armL2) this._aimLimb(rag.armL2, 0.7, 0.1, influence * 0.55, this._pull);
      if (rag.armR2) this._aimLimb(rag.armR2, 0.7, 0.1, influence * 0.55, this._pull);
      this._side.set(this._pull.z, 0, -this._pull.x);
      if (this._side.lengthSq() < 1e-4) this._side.set(1, 0, 0);
      else this._side.normalize();
      const flap = m.strugglePhase * 7.5;
      const swingArm = (joint, phase, amp) => {
        if (!joint) return;
        joint.desired
          .addScaledVector(this._side, Math.sin(phase) * amp)
          .addScaledVector(this._up, Math.cos(phase * 0.85) * amp * 0.75)
          .addScaledVector(this._pull, Math.sin(phase * 1.3) * amp * 0.45);
        joint.desired.normalize();
      };
      swingArm(rag.armL, flap, 1.25);
      swingArm(rag.armR, flap + Math.PI, 1.25);
      swingArm(rag.armL2, flap * 1.25 + 0.6, 1.45);
      swingArm(rag.armR2, flap * 1.25 + Math.PI + 0.6, 1.45);
      if (rag.armL) this._stepLimb(rag.armL, h, 18, 2.4);
      if (rag.armR) this._stepLimb(rag.armR, h, 18, 2.4);
      if (rag.armL2) this._stepLimb(rag.armL2, h, 12, 1.8);
      if (rag.armR2) this._stepLimb(rag.armR2, h, 12, 1.8);

      if (rag.legL) this._aimLimb(rag.legL, 1.0, 0.85, influence * 0.45, this._pull);
      if (rag.legR) this._aimLimb(rag.legR, 1.0, 0.85, influence * 0.45, this._pull);
      this._liftFoot(rag.legL);
      this._liftFoot(rag.legR);
      if (rag.legL) this._stepLimb(rag.legL, h, 38, 9);
      if (rag.legR) this._stepLimb(rag.legR, h, 38, 9);

      if (rag.legL2) this._aimLimb(rag.legL2, 1.15, 0.35, influence * 0.4, this._pull);
      if (rag.legR2) this._aimLimb(rag.legR2, 1.15, 0.35, influence * 0.4, this._pull);
      this._liftFoot(rag.legL2);
      this._liftFoot(rag.legR2);
      if (rag.legL2) this._stepLimb(rag.legL2, h, 22, 6);
      if (rag.legR2) this._stepLimb(rag.legR2, h, 22, 6);
    }
    this._swingArms(m, 0.7);
  }

  _applyActiveLean(m, dt, pullX, pullZ, strength) {
    const s = THREE.MathUtils.clamp(strength, 0, 1);
    if (s <= 0.03) return;
    const body = m.partBones.Body;
    if (!body || !body.parent) return;

    const len = Math.hypot(pullX, pullZ);
    const nx = len > 1e-4 ? pullX / len : -Math.sin(m.yaw);
    const nz = len > 1e-4 ? pullZ / len : -Math.cos(m.yaw);
    // Axis perpendicular to pull direction in world XZ so torso leans toward/against pull
    this._axis.set(nz, 0, -nx).normalize();
    const leanAngle = THREE.MathUtils.clamp(s * 0.62, 0, 0.64);

    body.parent.updateWorldMatrix(true, false);
    body.parent.getWorldQuaternion(this._parentQ);
    this._worldQ.copy(this._parentQ).multiply(body.quaternion);

    this._deltaQ.setFromAxisAngle(this._axis, leanAngle);
    this._worldQ.premultiply(this._deltaQ).normalize();

    this._localQ.copy(this._parentQ).invert().multiply(this._worldQ).normalize();
    body.quaternion.slerp(this._localQ, Math.min(1, dt * 10));
    body.updateMatrixWorld(true, false);
  }

  _enableRapierRagdoll(m) {
    if (!this.rapierWorld || m._rapierRag) return false;
    const boneOrder = [
      ['Root', 0.28, 3.0, 1.0, 0.0],
      ['Body', 0.30, 2.6, 1.25, 0.55],
      ['Head', 0.22, 1.4, 1.0, 0.15],
      ['ArmL', 0.16, 1.1, 1.4, 0.85],
      ['ArmR', 0.16, 1.1, 1.4, 0.85],
      ['LegL', 0.17, 1.4, 1.4, 0.65],
      ['LegR', 0.17, 1.4, 1.4, 0.65],
      ['ArmL_end', 0.13, 0.8, 1.2, 0.95],
      ['ArmR_end', 0.13, 0.8, 1.2, 0.95],
      ['LegL_end', 0.14, 0.9, 1.2, 0.75],
      ['LegR_end', 0.14, 0.9, 1.2, 0.75],
    ];
    const parentMap = {
      Body: 'Root',
      LegL: 'Root',
      LegR: 'Root',
      Head: 'Body',
      ArmL: 'Body',
      ArmR: 'Body',
      ArmL_end: 'ArmL',
      ArmR_end: 'ArmR',
      LegL_end: 'LegL',
      LegR_end: 'LegR',
    };

    m.model.updateMatrixWorld(true);
    const parts = [];
    const byName = new Map();
    const joints = [];
    const wPos = new THREE.Vector3();
    const wQuat = new THREE.Quaternion();
    const wScale = new THREE.Vector3();
    const pInv = new THREE.Quaternion();
    const anchor1 = new THREE.Vector3();
    const boneGroups = (0x0002 << 16) | 0x0001;

    for (let i = 0; i < boneOrder.length; i++) {
      const [name, radiusRatio, density, lenScale, maxAngle] = boneOrder[i];
      const bone = m.partBones[name];
      if (!bone) continue;
      bone.matrixWorld.decompose(wPos, wQuat, wScale);
      const r = Math.max(0.45, m.radius * radiusRatio);
      const rbY = Math.max(wPos.y, getTerrainHeight(wPos.x, wPos.z) + r * lenScale);

      const rbDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(wPos.x, rbY, wPos.z)
        .setRotation({ x: wQuat.x, y: wQuat.y, z: wQuat.z, w: wQuat.w })
        .setLinearDamping(0.25)
        .setAngularDamping(name === 'Head' ? 24.0 : 1.4)
        .setCcdEnabled(true);
      const rb = this.rapierWorld.createRigidBody(rbDesc);

      const colDesc = RAPIER.ColliderDesc.cuboid(r, r * lenScale, r)
        .setDensity(density)
        .setFriction(0.92)
        .setRestitution(0.04)
        .setCollisionGroups(boneGroups);
      this.rapierWorld.createCollider(colDesc, rb);

      rb.setLinvel(
        {
          x: m.vel.x * 0.55 + (Math.random() - 0.5) * 2.0,
          y: (m.deathVelY || 0) - 6.0,
          z: m.vel.z * 0.55 + (Math.random() - 0.5) * 2.0,
        },
        true
      );
      if (name !== 'Head') {
        rb.setAngvel(
          {
            x: (Math.random() - 0.5) * 1.6,
            y: (Math.random() - 0.5) * 0.8,
            z: (Math.random() - 0.5) * 1.6,
          },
          true
        );
      }

      const bindQuat = bone.userData.bindQuat
        ? bone.userData.bindQuat.clone()
        : bone.quaternion.clone();

      const part = {
        name,
        bone,
        rb,
        parent: null,
        maxAngle,
        bindQuat,
        worldPos: wPos.clone(),
        worldQuat: wQuat.clone(),
      };
      parts.push(part);
      byName.set(name, part);
    }

    for (let i = 0; i < parts.length; i++) {
      const child = parts[i];
      const pName = parentMap[child.name];
      const parent = pName ? byName.get(pName) : null;
      if (!parent) continue;

      pInv.copy(parent.worldQuat).invert();
      anchor1.copy(child.worldPos).sub(parent.worldPos).applyQuaternion(pInv);
      child.parent = parent;

      const jointData = RAPIER.JointData.spherical(
        { x: anchor1.x, y: anchor1.y, z: anchor1.z },
        { x: 0, y: 0, z: 0 }
      );
      const joint = this.rapierWorld.createImpulseJoint(jointData, parent.rb, child.rb, true);
      joints.push(joint);
    }

    if (parts.length === 0) return false;
    m._rapierRag = { parts, joints };
    this._activeRagdollCount++;
    return true;
  }

  _flailRapierArms(m, dt) {
    const rag = m._rapierRag;
    if (!rag) return;
    m.strugglePhase += dt * 6.5;
    const air = Math.abs(m.deathVelY || 0) + Math.hypot(m.vel.x, m.vel.z);
    const amp = THREE.MathUtils.clamp(0.35 + air / 22, 0.35, 0.9);
    for (let i = 0; i < rag.parts.length; i++) {
      const part = rag.parts[i];
      if (part.name.indexOf('Arm') !== 0) continue;
      const sign = part.name.indexOf('.L') >= 0 ? 1 : -1;
      const hand = part.name.indexOf('end') >= 0 ? 1.35 : 1;
      const phase = m.strugglePhase * 5.5 + sign * 1.4;
      part.rb.setAngvel(
        {
          x: Math.sin(phase) * sign * 1.2 * amp * hand,
          y: Math.cos(phase * 0.7) * sign * 0.45 * amp,
          z: Math.cos(phase * 1.15) * 1.3 * amp * hand,
        },
        true
      );
    }
  }

  _syncRapierRagdoll(m) {
    const rag = m._rapierRag;
    if (!rag) return;
    for (let i = 0; i < rag.parts.length; i++) {
      const part = rag.parts[i];
      const { bone, rb, parent, bindQuat, maxAngle } = part;
      if (!bone.parent) continue;
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(this._parentQ);

      const t = rb.translation();
      const r = rb.rotation();
      part.worldQuat.set(r.x, r.y, r.z, r.w);

      // Convert RigidBody world rotation to bone's local space and clamp relative to bindQuat
      this._localQ.copy(this._parentQ).invert().multiply(part.worldQuat).normalize();
      if (parent) {
        this._clampSwing(this._localQ, bindQuat, maxAngle);
      }
      bone.quaternion.copy(this._localQ);
      bone.matrixAutoUpdate = true;
      bone.updateMatrix();

      // Only the Root bone updates position; all child bones keep their exact .glb rest offsets!
      if (!parent) {
        part.worldPos.set(t.x, t.y, t.z);
        bone.position.copy(part.worldPos);
        bone.parent.worldToLocal(bone.position);
      }
      bone.updateMatrixWorld(true);
    }
  }

  _destroyRapierRagdoll(m) {
    const rag = m._rapierRag;
    if (!rag || !this.rapierWorld) return;
    for (let i = 0; i < rag.joints.length; i++) {
      this.rapierWorld.removeImpulseJoint(rag.joints[i], false);
    }
    for (let i = 0; i < rag.parts.length; i++) {
      this.rapierWorld.removeRigidBody(rag.parts[i].rb);
    }
    m._rapierRag = null;
    this._activeRagdollCount = Math.max(0, this._activeRagdollCount - 1);
  }

  /**
   * The satisfying part of a clean bind: the ropes crack, the giant's shell
   * bursts into tumbling chunks and everything nearby is shoved away. The
   * chunks keep gravity, ground bounce and spin until they fade.
   */
  _spawnSnapBurst(m, dirX, dirZ, power) {
    const groundY = getTerrainHeight(m.pos.x, m.pos.z);
    const group = new THREE.Group();
    group.position.set(m.pos.x, groundY, m.pos.z);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe8fff2,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 3.0, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.7;
    group.add(ring);

    this.scene.add(group);
    this._chunks.push({ group, ring, ringMat, chunks: [], life: 0, maxLife: 1.6 });

    // The released ropes shove every other giant away from the burst.
    const blast = 26 + power * 12;
    for (let i = 0; i < this.monsters.length; i++) {
      const other = this.monsters[i];
      if (other === m || other.dead || other.downed) continue;
      const dx = other.pos.x - m.pos.x;
      const dz = other.pos.z - m.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > blast || dist < 0.001) continue;
      const falloff = 1 - dist / blast;
      const shove = (10 + power * 15) * falloff;
      other.vel.x += (dx / dist) * shove;
      other.vel.z += (dz / dist) * shove;
      other.attackCooldown = Math.max(other.attackCooldown || 0, 0.9 + falloff * 1.1);
    }

    if (this.onSnapBurst) this.onSnapBurst(m, power);
  }

  _updateChunks(dt) {
    for (let i = this._chunks.length - 1; i >= 0; i--) {
      const c = this._chunks[i];
      c.life += dt;
      const t = c.life;
      c.ring.scale.setScalar(1 + t * 6);
      c.ringMat.opacity = Math.max(0, 0.9 - t * 1.6);
      for (let k = 0; k < c.chunks.length; k++) {
        const piece = c.chunks[k];
        const vel = piece.userData.vel;
        vel.y -= 30 * dt;
        piece.position.addScaledVector(vel, dt);
        piece.rotation.x += piece.userData.spin.x * dt;
        piece.rotation.y += piece.userData.spin.y * dt;
        piece.rotation.z += piece.userData.spin.z * dt;
        if (piece.position.y < 0.6) {
          piece.position.y = 0.6;
          vel.y *= -0.32;
          vel.x *= 0.68;
          vel.z *= 0.68;
          piece.userData.spin.multiplyScalar(0.7);
          if (Math.abs(vel.y) < 1.4) vel.y = 0;
        }
      }
      const fade = Math.max(0, Math.min(1, (c.maxLife - t) / 0.7));
      if (fade < 1) {
        for (let k = 0; k < c.chunks.length; k++) c.chunks[k].scale.setScalar(fade);
      }
      if (t >= c.maxLife) {
        this.scene.remove(c.group);
        c.ring.geometry.dispose();
        c.ringMat.dispose();
        for (let k = 0; k < c.chunks.length; k++) c.chunks[k].geometry.dispose();
        this._chunks.splice(i, 1);
      }
    }
  }

  releaseRestraintsForTree(tree) {
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (m.dead || !m.restrained.active) continue;
      const ropes = m.restrained.ropes;
      for (let r = ropes.length - 1; r >= 0; r--) {
        if (ropes[r].tree === tree) ropes.splice(r, 1);
      }
      m.tieCount = ropes.length;
      if (ropes.length === 0) {
        this._releaseRestraint(m);
        if (this.onMonsterFreed) this.onMonsterFreed(m);
      }
    }
  }

  _explodeUfo(m) {
    if (m.exploded) return;
    m.exploded = true;
    m.model.visible = false;
    const groundY = getTerrainHeight(m.pos.x, m.pos.z);
    m.pos.y = groundY + 1.1;

    const group = new THREE.Group();
    group.position.set(m.pos.x, groundY + 2.4, m.pos.z);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff6d0, transparent: true, opacity: 1, depthWrite: false });
    const fireMat = new THREE.MeshBasicMaterial({ color: 0xff5a12, transparent: true, opacity: 0.92, depthWrite: false });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd15a,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring2Mat = ringMat.clone();
    ring2Mat.color.set(0xff6a22);
    const core = new THREE.Mesh(new THREE.SphereGeometry(4.2, 16, 12), coreMat);
    const fire = new THREE.Mesh(new THREE.SphereGeometry(7.5, 16, 12), fireMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 4.6, 40), ringMat);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(3.4, 5.2, 40), ring2Mat);
    ring.rotation.x = -Math.PI / 2;
    ring2.rotation.x = -Math.PI / 2;
    const column = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xffc14a, transparent: true, opacity: 0.75, depthWrite: false })
    );
    column.scale.set(1, 2.4, 1);
    column.position.y = 6;
    group.add(core, fire, ring, ring2, column);
    const bits = [];
    for (let i = 0; i < 36; i++) {
      const size = 0.8 + Math.random() * 1.5;
      const bit = new THREE.Mesh(
        new THREE.BoxGeometry(size, size * 0.65, size),
        new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffe7a3 : 0xff3b1f })
      );
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 34;
      bit.userData.vel = new THREE.Vector3(Math.cos(ang) * spd, 16 + Math.random() * 28, Math.sin(ang) * spd);
      group.add(bit);
      bits.push(bit);
    }
    this.scene.add(group);
    this._booms.push({ group, core, fire, ring, ring2, column, bits, life: 0 });
    if (this.onUfoExploded) this.onUfoExploded(m.pos.x, groundY, m.pos.z);
  }

  _updateBooms(dt) {
    for (let i = this._booms.length - 1; i >= 0; i--) {
      const b = this._booms[i];
      b.life += dt;
      const t = b.life;
      b.core.scale.setScalar(1 + t * 26);
      b.fire.scale.setScalar(1 + t * 42);
      b.ring.scale.setScalar(1 + t * 78);
      b.ring2.scale.setScalar(1 + t * 48);
      b.column.scale.set(1 + t * 18, 2.4 + t * 34, 1 + t * 18);
      b.core.material.opacity = Math.max(0, 1 - t * 1.7);
      b.fire.material.opacity = Math.max(0, 0.92 - t * 0.7);
      b.ring.material.opacity = Math.max(0, 0.95 - t * 0.55);
      b.ring2.material.opacity = Math.max(0, 0.8 - t * 0.45);
      b.column.material.opacity = Math.max(0, 0.75 - t * 0.55);
      for (let k = 0; k < b.bits.length; k++) {
        const bit = b.bits[k];
        bit.userData.vel.y -= 22 * dt;
        bit.position.addScaledVector(bit.userData.vel, dt);
        bit.rotation.x += dt * 7;
        bit.rotation.y += dt * 5;
      }
      if (t > 1.7) {
        this.scene.remove(b.group);
        b.core.geometry.dispose();
        b.fire.geometry.dispose();
        b.ring.geometry.dispose();
        b.ring2.geometry.dispose();
        b.column.geometry.dispose();
        b.core.material.dispose();
        b.fire.material.dispose();
        b.ring.material.dispose();
        b.ring2.material.dispose();
        b.column.material.dispose();
        for (let k = 0; k < b.bits.length; k++) {
          b.bits[k].geometry.dispose();
          b.bits[k].material.dispose();
        }
        this._booms.splice(i, 1);
      }
    }
  }

  _killMonster(m) {
    if (m.dead) return;
    if (m.isUfo) this._releaseUfoCargo(m);
    m.dead = true;
    m.tetheredToPlayer = false;
    m.restrained.active = false;
    if (m.targetTree && m.targetTree.targetedByCount > 0) {
      m.targetTree.targetedByCount--;
    }
    m.targetTree = null;
    if (!m.isUfo) {
      if (m.mixer) m.mixer.stopAllAction();
      m.activeAction = null;
      m.deathFallDir = m.model.rotation.x > 0.15 ? 1 : -1;
      m.deathRoll = (Math.random() - 0.5) * 0.75;
      m.deathVelY = m.dropVelY || 0;
      if (!this._enableRapierRagdoll(m)) {
        const rag = this._ensureRagdoll(m);
        rag.active = true;
        for (let i = 0; i < rag.joints.length; i++) {
          rag.joints[i].angVel.set(
            (Math.random() - 0.5) * 5,
            (Math.random() - 0.5) * 3,
            (Math.random() - 0.5) * 5
          );
        }
      }
    }
    if (this.onMonsterSubdued) this.onMonsterSubdued(m);
  }

  getRemainingCount() {
    let alive = 0;
    for (let i = 0; i < this.monsters.length; i++) {
      if (!this.monsters[i].dead) alive++;
    }
    return alive + this.spawnQueue;
  }

  update(dt, playerPos, modifiers = null, player = null) {
    // Wave State Machine
    if (this.waveState === 'countdown') {
      this.countdownTimer -= dt;
      if (this.countdownTimer <= 0) {
        this._beginNextWave();
      }
    } else if (this.waveState !== 'reward') {
      this._advanceEncounter(dt, playerPos, modifiers);
    }
    this._updateBooms(dt);
    this._updateChunks(dt);
    if (this.rapierWorld && this._activeRagdollCount > 0) {
      this.rapierWorld.timestep = Math.min(0.05, Math.max(0.005, dt));
      this.rapierWorld.step();
    }

    // Update Monsters
    for (let i = this.monsters.length - 1; i >= 0; i--) {
      const m = this.monsters[i];
      if (!m.isUfo) m.armPhase = (m.armPhase || 0) + dt * 7.2;
      if (m.mixer && (!m.dead || m.isUfo)) m.mixer.update(dt);
      this._updateHpBar(m);

      if (m.dead) {
        m.deathTimer += dt;
        if (m.isUfo && !m.exploded) {
          const groundY = getTerrainHeight(m.pos.x, m.pos.z) + 1.1;
          m.dropVelY = (m.dropVelY == null ? -8 : m.dropVelY) - 38 * dt;
          m.pos.y += m.dropVelY * dt;
          m.model.rotation.x += dt * 2.8;
          m.model.rotation.z += dt * 1.7;
          if (m.pos.y <= groundY) this._explodeUfo(m);
        } else if (!m.isUfo) {
          if (m._rapierRag) {
            this._flailRapierArms(m, dt);
            this._syncRapierRagdoll(m);
          } else {
            m.vel.multiplyScalar(Math.exp(-4.5 * dt));
            m.pos.x += m.vel.x * dt;
            m.pos.z += m.vel.z * dt;
            const targetX = (m.deathFallDir || -1) * 1.42;
            m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, targetX, 5.5, dt);
            m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, m.deathRoll || 0, 4.5, dt);
            const groundY = getTerrainHeight(m.pos.x, m.pos.z);
            const tipped = THREE.MathUtils.clamp(Math.abs(m.model.rotation.x) / 1.42, 0, 1);
            const restY = groundY + tipped * Math.min(4.8, m.radius * 0.42);
            m.deathVelY = (m.deathVelY || 0) - 32 * dt;
            m.pos.y += m.deathVelY * dt;
            if (m.pos.y < restY) {
              m.pos.y = restY;
              m.deathVelY = 0;
            }
            this._applyRagdoll(m, dt, m.vel.x * 0.35, -9.8, m.vel.z * 0.35);
          }
          const flying = Math.abs(m.deathVelY || 0) > 0.35 || m.pos.y > getTerrainHeight(m.pos.x, m.pos.z) + 1.5;
          if (!m._rapierRag) this._swingArms(m, flying ? 0.9 : 0.4);
        }
        const gone = m.isUfo ? m.exploded && m.deathTimer > 0.35 : m.deathTimer > 3.0;
        if (gone) {
          this._destroyRapierRagdoll(m);
          this._removeHpBar(m);
          this.scene.remove(m.model);
          this.monsters.splice(i, 1);
        }
        continue;
      }

      if (m.attackCooldown > 0) m.attackCooldown -= dt;

      if (m.carriedByUfo) {
        const ufo = m.carriedByUfo;
        if (ufo.dead || ufo.carryingGiant !== m || m.restrained.active || m.tetheredToPlayer) {
          this._releaseUfoCargo(ufo);
        } else {
          m.strugglePhase += dt * 3.5;
          const swayX = Math.sin(m.strugglePhase) * 1.1;
          const swayZ = Math.cos(m.strugglePhase * 0.8) * 1.1;
          m.pos.x = ufo.pos.x + swayX;
          m.pos.z = ufo.pos.z + swayZ;
          m.pos.y = Math.max(getTerrainHeight(m.pos.x, m.pos.z), ufo.pos.y - m.height - 36);
          m.model.rotation.x = Math.sin(m.strugglePhase) * 0.14;
          m.model.rotation.z = Math.cos(m.strugglePhase * 0.8) * 0.14;
          this._playAnim(m, 'run', 0.15, 0.32);
          continue;
        }
      }

      if (!m.isUfo && m.dropVelY != null) {
        const groundY = getTerrainHeight(m.pos.x, m.pos.z);
        if (m.pos.y > groundY + 0.15) {
          m.dropVelY -= 42 * dt;
          m.pos.y = Math.max(groundY, m.pos.y + m.dropVelY * dt);
          m.model.rotation.x = THREE.MathUtils.damp(
            m.model.rotation.x,
            THREE.MathUtils.clamp(-m.dropVelY * 0.028, -0.85, 0.55),
            4,
            dt
          );
          this._haltClips(m);
          this._applyRagdoll(m, dt, m.vel.x, m.dropVelY * 0.15, m.vel.z);
          this._swingArms(m, 0.8);
          continue;
        } else {
          m.pos.y = groundY;
          m.dropVelY = null;
          m._procPose = false;
        }
      }

      if (m.restrained.active) {
        if (m.isUfo && m.carryingGiant) this._releaseUfoCargo(m);
        this._simulateRestraint(m, dt, modifiers);
        continue;
      }

      if (m.tetheredToPlayer) {
        if (m.isUfo && m.carryingGiant) this._releaseUfoCargo(m);
        let dx = m.pos.x - playerPos.x;
        let dz = m.pos.z - playerPos.z;
        let dist = Math.hypot(dx, dz) || 0.001;
        if (!m.tetherRest) m.tetherRest = Math.max(7, dist * 0.72);
        const slack = Math.max(2.2, m.tetherRest * 0.16);
        const limit = m.tetherRest + slack;
        let stretch = dist - m.tetherRest;
        m.tetherTension = THREE.MathUtils.clamp(stretch / slack, 0, 1);

        const nx = dx / dist;
        const nz = dz / dist;
        const drive = (m.isStrong ? 15 : 12) * (0.75 + m.tetherTension * 0.6);
        const radial = m.vel.x * nx + m.vel.z * nz;
        const spring = stretch > 0 ? -8 * stretch - 4 * Math.max(0, radial) : 0;
        m.vel.x += (nx * drive + nx * spring) * dt;
        m.vel.z += (nz * drive + nz * spring) * dt;

        if (modifiers && modifiers.webPullForce > 1) {
          const pull = (modifiers.webPullForce - 1) * 10;
          m.vel.x -= nx * pull * dt;
          m.vel.z -= nz * pull * dt;
        }

        m.vel.x *= Math.exp(-1.2 * dt);
        m.vel.z *= Math.exp(-1.2 * dt);
        const vh = Math.hypot(m.vel.x, m.vel.z);
        const maxV = m.speed * 0.95;
        if (vh > maxV) {
          m.vel.x = (m.vel.x / vh) * maxV;
          m.vel.z = (m.vel.z / vh) * maxV;
        }
        m.pos.x += m.vel.x * dt;
        m.pos.z += m.vel.z * dt;
        this.world.resolveHorizontalCollisions(m.pos, m.vel, m.radius * 0.55);

        dx = m.pos.x - playerPos.x;
        dz = m.pos.z - playerPos.z;
        dist = Math.hypot(dx, dz) || 0.001;
        if (dist > limit) {
          const ux = dx / dist;
          const uz = dz / dist;
          m.pos.x = playerPos.x + ux * limit;
          m.pos.z = playerPos.z + uz * limit;
          const outward = m.vel.x * ux + m.vel.z * uz;
          if (outward > 0) {
            m.vel.x -= ux * outward;
            m.vel.z -= uz * outward;
          }
          m.tetherTension = 1;
          dx = ux;
          dz = uz;
        } else {
          dx /= dist;
          dz /= dist;
          m.tetherTension = THREE.MathUtils.clamp((dist - m.tetherRest) / slack, 0, 1);
        }

        if (player && m.tetherTension > 0.25 && !player.web.isAttached) {
          const yank = (m.isStrong ? 52 : 36) * m.tetherTension;
          player.velocity.x += dx * yank * dt;
          player.velocity.z += dz * yank * dt;
        }

        if (m.isUfo) {
          const targetY = getTerrainHeight(m.pos.x, m.pos.z) + m.hoverHeight * 0.78;
          m.pos.y = THREE.MathUtils.damp(m.pos.y, targetY, 4.5, dt);
          m.spinAngle = (m.spinAngle || 0) + dt * 2.4;
          m.model.rotation.y = m.spinAngle;
          m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, 0.16 * m.tetherTension, 5, dt);
          m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, Math.sin(m.strugglePhase) * 0.1 * m.tetherTension, 6, dt);
          m.strugglePhase += dt * 4;
          continue;
        }

        m.pos.y = getTerrainHeight(m.pos.x, m.pos.z);
        m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, -0.12 * m.tetherTension, 5, dt);
        m.model.rotation.z = THREE.MathUtils.damp(
          m.model.rotation.z,
          Math.sin(m.strugglePhase) * 0.05 * m.tetherTension,
          7,
          dt
        );
        this._faceYaw(m, dx, dz, dt, 5);
        this._playAnim(m, 'run', 0.14, 0.35 + (1 - m.tetherTension) * 0.35);
        this._applyActiveLean(m, dt, -dx, -dz, m.tetherTension);
        continue;
      }

      if (m.isUfo && m.carryingGiant) {
        m.carryTimer += dt;
        const dx = m.dropX - m.pos.x;
        const dz = m.dropZ - m.pos.z;
        const dist = Math.hypot(dx, dz);
        const flySpd = m.speed * 1.3;
        if (dist > 0.5) {
          m.pos.x += (dx / dist) * flySpd * dt;
          m.pos.z += (dz / dist) * flySpd * dt;
        }
        const g = m.carryingGiant;
        const ground = getTerrainHeight(m.pos.x, m.pos.z);
        const descend = THREE.MathUtils.smoothstep(dist, 40, 260);
        const dropY = ground + g.height + 58;
        const desiredY = dropY + descend * 120;
        m.pos.y = this._glideHeight(m.pos.y, desiredY, dt, 9);
        m.spinAngle = (m.spinAngle || 0) + dt * 1.6;
        m.model.rotation.y = m.spinAngle;
        m.model.rotation.x = 0.08;
        m.model.rotation.z = Math.sin(m.carryTimer * 2.2) * 0.05;
        this._updateUfoTowRopes(m);
        const settled = dist < 24 && m.pos.y < dropY + 22;
        if (settled || m.carryTimer > 18) {
          this._releaseUfoCargo(m);
        }
        continue;
      }

      if (m.recoverTimer > 0) {
        m.recoverTimer = Math.max(0, m.recoverTimer - dt);
        if (m.isUfo) {
          const hoverY = getTerrainHeight(m.pos.x, m.pos.z) + m.hoverHeight;
          m.pos.y = THREE.MathUtils.damp(m.pos.y, hoverY, 3.2, dt);
          m.spinAngle = (m.spinAngle || 0) + dt * 1.8;
          m.model.rotation.y = m.spinAngle;
        } else {
          m.pos.y = getTerrainHeight(m.pos.x, m.pos.z);
          this._playAnim(m, 'hit', 0.15, 0.6);
        }
        continue;
      }

      // Select / validate target tree
      m.retargetTimer -= dt;
      if (!m.targetTree || !m.targetTree.alive || m.retargetTimer <= 0) {
        this._selectTargetTree(m);
        m.retargetTimer = 3.5 + Math.random() * 2.5;
      }

      const target = m.targetTree;
      if (!target) {
        if (!m.isUfo) this._playAnim(m, 'idle', 0.15);
        continue;
      }

      const dx = target.x - m.pos.x;
      const dz = target.z - m.pos.z;
      const dist = Math.hypot(dx, dz);
      const attackRange = target.trunkRadius + m.radius + (m.isUfo ? 3.5 : 1.8);

      if (m.isUfo) {
        m.spinAngle = (m.spinAngle || 0) + dt * 1.8;
        m.model.rotation.y = m.spinAngle;
        let hoverY = getTerrainHeight(m.pos.x, m.pos.z) + m.hoverHeight;
        if (m.clearanceTimer > 0) {
          m.clearanceTimer -= dt;
          hoverY = Math.max(hoverY, m.clearanceY || hoverY);
        }
        if (m.pos.y > hoverY + 16) m.pos.y = this._glideHeight(m.pos.y, hoverY, dt, 8);
        else m.pos.y = THREE.MathUtils.damp(m.pos.y, hoverY, 2.2, dt);
        if (dist > attackRange) {
          const nx = dx / dist;
          const nz = dz / dist;
          m.vel.set(nx * m.speed, 0, nz * m.speed);
          m.pos.x += m.vel.x * dt;
          m.pos.z += m.vel.z * dt;
          m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, 0.12, 4, dt);
          m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, Math.sin(performance.now() * 0.003 + m.id) * 0.07, 4, dt);
        } else {
          const lunge = m.attackCooldown > 1.1 ? 0.26 : 0;
          m.model.rotation.x = THREE.MathUtils.damp(m.model.rotation.x, lunge, 8, dt);
          m.model.rotation.z = THREE.MathUtils.damp(m.model.rotation.z, 0, 5, dt);
          if (m.attackCooldown <= 0) {
            m.attackCooldown = 1.6;
            this.healthSystem.damageTree(target, m.damage, 'monster', modifiers);
            this.world.notifyTreeUpdated(target);
            if (this.onTreeAttacked) this.onTreeAttacked(target);
          }
        }
        continue;
      }

      // Face target
      if (dist > 0.1) {
        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - m.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        m.yaw += diff * Math.min(1, 8 * dt);
        m.model.rotation.order = 'YXZ';
        m.model.rotation.y = m.yaw;
        m.model.rotation.x = 0;
        m.model.rotation.z = 0;
      }

      if (dist > attackRange) {
        let slowMult = 1.0;
        if (modifiers && modifiers.webTrapSlow > 0) {
          for (let j = 0; j < this.monsters.length; j++) {
            const other = this.monsters[j];
            if (!other.dead && other.restrained.active && other.pos.distanceTo(m.pos) < 16) {
              slowMult = Math.min(slowMult, 1 - modifiers.webTrapSlow);
              break;
            }
          }
        }
        if (modifiers && modifiers.saplingSlow > 0 && target.isPlanted) {
          if (dist < 22) {
            slowMult = Math.min(slowMult, 1 - modifiers.saplingSlow);
          }
        }

        const nx = dx / dist;
        const nz = dz / dist;
        const moveSpd = m.speed * slowMult;
        m.vel.set(nx * moveSpd, 0, nz * moveSpd);
        m.pos.x += m.vel.x * dt;
        m.pos.z += m.vel.z * dt;
        this.world.resolveHorizontalCollisions(m.pos, m.vel, m.radius * 0.7);
        m.pos.y = getTerrainHeight(m.pos.x, m.pos.z);
        this._playAnim(m, 'run', 0.14, 1.05 * slowMult);
      } else {
        m.pos.y = getTerrainHeight(m.pos.x, m.pos.z);
        this._playAnim(m, 'attack', 0.12, 0.65);
        if (m.attackCooldown <= 0) {
          m.attackCooldown = 1.5;
          this.healthSystem.damageTree(target, m.damage, 'monster', modifiers);
          this.world.notifyTreeUpdated(target);
          if (this.onTreeAttacked) this.onTreeAttacked(target);
        }
      }
    }

    this._separateBodies(player);
  }

  _separateBodies(player) {
    const parts = [
      ['Body', 0.5],
      ['Head', 0.3],
      ['ArmL', 0.22],
      ['ArmR', 0.22],
      ['LegL', 0.26],
      ['LegR', 0.26],
    ];
    const spheres = this._spheres;
    spheres.length = 0;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (m.dead || m.isUfo || m.carriedByUfo) continue;
      m.model.updateMatrixWorld(true);
      let placed = false;
      for (let p = 0; p < parts.length; p++) {
        const bone = m.partBones[parts[p][0]];
        if (!bone) continue;
        bone.getWorldPosition(this._bonePos);
        spheres.push({
          m,
          x: this._bonePos.x,
          y: this._bonePos.y,
          z: this._bonePos.z,
          r: Math.max(1.1, m.radius * parts[p][1]),
        });
        placed = true;
      }
      if (!placed) {
        spheres.push({ m, x: m.pos.x, y: m.pos.y + m.height * 0.45, z: m.pos.z, r: m.radius * 0.55 });
      }
    }

    for (let i = 0; i < spheres.length; i++) {
      for (let j = i + 1; j < spheres.length; j++) {
        const a = spheres[i];
        const b = spheres[j];
        if (a.m === b.m) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minDist = a.r + b.r;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist || distSq < 1e-6) continue;
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const nz = dz / dist;
        a.m.pos.x -= nx * push;
        a.m.pos.z -= nz * push;
        b.m.pos.x += nx * push;
        b.m.pos.z += nz * push;
        a.x -= nx * push;
        a.z -= nz * push;
        b.x += nx * push;
        b.z += nz * push;
        const av = a.m.vel.x * nx + a.m.vel.z * nz;
        const bv = b.m.vel.x * nx + b.m.vel.z * nz;
        if (av > bv) {
          a.m.vel.x -= nx * av * 0.5;
          a.m.vel.z -= nz * av * 0.5;
          b.m.vel.x -= nx * bv * 0.5;
          b.m.vel.z -= nz * bv * 0.5;
        }
      }
    }

    if (!player || !player.root) return;
    const px = player.root.position.x;
    const py = player.root.position.y + 1.05;
    const pz = player.root.position.z;
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      if (Math.abs(py - s.y) > s.r + 1.15) continue;
      const dx = px - s.x;
      const dz = pz - s.z;
      const minDist = s.r + 0.85;
      const distSq = dx * dx + dz * dz;
      if (distSq >= minDist * minDist || distSq < 1e-6) continue;
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const push = minDist - dist;
      player.root.position.x += nx * push;
      player.root.position.z += nz * push;
      const vn = player.velocity.x * nx + player.velocity.z * nz;
      if (vn < 0) {
        player.velocity.x -= vn * nx;
        player.velocity.z -= vn * nz;
      }
    }
  }
}
