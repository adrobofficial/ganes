import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HALF_WORLD, getTerrainHeight, getTerrainNormal } from './terrain.js';

const ASSET_MANIFEST = {
  giantTrees: [
    'assets/Tree.glb',
    'assets/Tree-ahBEW2RRgq.glb',
    'assets/Tree-s8XdT4FOZz.glb',
  ],
  deadTrees: [
    'assets/Dead Tree.glb',
    'assets/Dead Tree-4E3IOActVF.glb',
    'assets/Dead Tree-9dGXS7GrWc.glb',
  ],
  bamboo: [
    'assets/Bamboo.glb',
    'assets/Bamboo Mid.glb',
    'assets/Bamboo-xBPj13w3JQ.glb',
  ],
  bushes: ['assets/Bush.glb'],
  plants: ['assets/Plant.glb', 'assets/Plant-n31PjUy6Ra.glb'],
  flowers: ['assets/Flowers.glb', 'assets/Flowers-0mxlGKYE9P.glb'],
  rocks: ['assets/Rock.glb', 'assets/Rock-Xx1Jkg77vJ.glb'],
  mushrooms: ['assets/Mushroom.glb'],
};

function createRng(seed = 133742) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function extractBakedParts(gltfScene) {
  gltfScene.updateMatrixWorld(true);
  const parts = [];
  const fullBox = new THREE.Box3();

  gltfScene.traverse((child) => {
    if (!child.isMesh) return;
    const geo = child.geometry.clone();
    geo.applyMatrix4(child.matrixWorld);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    if (geo.boundingBox) {
      fullBox.union(geo.boundingBox);
    }

    const mats = Array.isArray(child.material) ? child.material : [child.material];
    const clonedMats = mats.map((m) => {
      const mat = m.clone();
      if (mat.roughness !== undefined) {
        mat.roughness = Math.max(mat.roughness, 0.72);
      }
      return mat;
    });

    parts.push({
      geometry: geo,
      material: Array.isArray(child.material) ? clonedMats : clonedMats[0],
    });
  });

  if (!fullBox.isEmpty()) {
    const yOffset = -fullBox.min.y;
    for (const part of parts) {
      part.geometry.translate(0, yOffset, 0);
      part.geometry.computeBoundingBox();
    }
    fullBox.min.y += yOffset;
    fullBox.max.y += yOffset;
  }

  return { parts, box: fullBox };
}

class SpatialGrid {
  constructor(cellSize = 40) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  _key(cx, cz) {
    return `${cx},${cz}`;
  }

  insert(item, x, z) {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const k = this._key(cx, cz);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push(item);
  }

  queryRadius(x, z, radius, out = []) {
    out.length = 0;
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCz = Math.floor((z - radius) / this.cellSize);
    const maxCz = Math.floor((z + radius) / this.cellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(this._key(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          out.push(bucket[i]);
        }
      }
    }
    return out;
  }
}

export class ForestWorld {
  constructor(scene, healthSystem) {
    this.scene = scene;
    this.healthSystem = healthSystem;

    this.anchorGrid = new SpatialGrid(45);
    this.colliderGrid = new SpatialGrid(30);
    this.treeGrid = new SpatialGrid(55);

    this.anchors = [];
    this.colliders = [];
    this.trees = [];
    this.mainTree = null;

    this.treeModels = [];
    this.treeInstancedMeshes = []; // [variant] -> Array<InstancedMesh>
    this.animatingTrees = new Set();
    this._webRaycaster = new THREE.Raycaster();
    this._webQuery = [];
    this._webHit = new THREE.Vector3();
    this._rayMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    );
    this._rayMesh.frustumCulled = false;

    this.mainAuraParticles = null;
    this.mainAuraRing = null;
    this.mainLight = null;
    this.mainShieldMesh = null;
    this._auraTime = 0;

    this._queryBuf = [];
    this._dummy = new THREE.Object3D();
    this._dummy.rotation.order = 'YXZ';
    this._normalTmp = new THREE.Vector3();
    this._treeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._treeQ = new THREE.Quaternion();
    this._anchorTmp = new THREE.Vector3();
    this._nextTreeId = 1;

    this.groveProps = [];
    this._growingProps = [];
    this._dyingProps = [];
    this._rockPools = [];
    this._deadPools = [];
    this._bambooPools = [];
    this._bushPool = null;
    this._plantPools = [];
    this._flowerPools = [];
    this._mushroomPool = null;
  }

  async loadAndBuild(onProgress) {
    const loader = new GLTFLoader();
    const allPaths = Object.values(ASSET_MANIFEST).flat();
    let loadedCount = 0;

    const loadModel = async (path) => {
      const gltf = await loader.loadAsync(path);
      loadedCount++;
      if (onProgress) onProgress(loadedCount / allPaths.length);
      return extractBakedParts(gltf.scene);
    };

    const loaded = {};
    for (const [category, paths] of Object.entries(ASSET_MANIFEST)) {
      loaded[category] = await Promise.all(paths.map(loadModel));
    }

    this.treeModels = loaded.giantTrees;
    this._populateWorld(loaded);
  }

  _populateWorld(assets) {
    const rng = createRng(20261125);
    const playableHalf = HALF_WORLD - 65;

    this._createOxygenShield();

    // Ordinary trees. Oxygen is the number of these still standing.
    const treeTransforms = assets.giantTrees.map(() => []);
    const treeCount = 10;

    for (let n = 0; n < treeCount; n++) {
      const ang = (n / treeCount) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const dist = 80 + rng() * (playableHalf * 0.72);
      const baseX = Math.cos(ang) * dist;
      const baseZ = Math.sin(ang) * dist;

      if (Math.hypot(baseX, baseZ) < 22) continue;

        const variant = Math.floor(rng() * assets.giantTrees.length);
        const model = assets.giantTrees[variant];
        const baseHeight = model.box.max.y;

        const targetHeight = 44 + rng() * 32;
        const scale = targetHeight / baseHeight;
        const rotY = rng() * Math.PI * 2;
        const y = getTerrainHeight(baseX, baseZ) - 0.6;
        const instanceIndex = treeTransforms[variant].length;

        treeTransforms[variant].push({ x: baseX, y, z: baseZ, scale, rotY });

        const trunkRadius = Math.max(1.6, targetHeight * 0.048);
        const collider = {
          x: baseX,
          z: baseZ,
          radius: trunkRadius,
          height: targetHeight * 0.55,
          active: true,
        };
        this.colliders.push(collider);
        this.colliderGrid.insert(collider, baseX, baseZ);

        const treeRecord = {
          id: this._nextTreeId++,
          isMainTree: false,
          isPlanted: false,
          variant,
          instanceIndex,
          x: baseX,
          y,
          z: baseZ,
          scale,
          targetScale: scale,
          rotY,
          height: targetHeight,
          trunkRadius,
          maxHealth: 40,
          health: 40,
          alive: true,
          hitFlashTimer: 0,
          destroyAnim: 0,
          growAnim: 1,
          bendPitch: 0,
          bendRoll: 0,
          visualPitch: 0,
          visualRoll: 0,
          pullX: 0,
          pullZ: 0,
          pullForce: 0,
          lowWarned: false,
          targetedByCount: 0,
          collider,
          anchors: [],
          meshGroup: null,
        };

        // 5 canopy web attachment points
        const canopyBaseY = y + targetHeight * 0.66;
        const canopyTopY = y + targetHeight * 0.86;
        const canopySpread = targetHeight * 0.25;

        treeRecord.anchors.push(this._addAnchor(baseX, canopyTopY, baseZ, treeRecord));
        for (let b = 0; b < 4; b++) {
          const angle = rotY + (b * Math.PI) / 2 + (rng() - 0.5) * 0.45;
          const r = canopySpread * (0.75 + rng() * 0.35);
          const ax = baseX + Math.cos(angle) * r;
          const az = baseZ + Math.sin(angle) * r;
          const ay = canopyBaseY + rng() * (canopyTopY - canopyBaseY);
          treeRecord.anchors.push(this._addAnchor(ax, ay, az, treeRecord));
        }

        this.trees.push(treeRecord);
        this.treeGrid.insert(treeRecord, baseX, baseZ);
    }

    this.treeInstancedMeshes = assets.giantTrees.map((model, idx) =>
      this._createInstancedGroup(model, treeTransforms[idx], true, true)
    );

    if (this.healthSystem) {
      this.healthSystem.registerInitialNormalTrees(this.trees);
    }

    this._initGrovePools(assets);
    for (let i = 0; i < this.trees.length; i++) {
      this._scatterGrove(this.trees[i], rng, false);
    }
  }

  _initGrovePools(assets) {
    const pool = (model, capacity, cast) => this._createPropPool(model, capacity, cast, true);
    this._rockPools = assets.rocks.map((model) => pool(model, 900, true));
    this._deadPools = assets.deadTrees.map((model) => pool(model, 280, true));
    this._bambooPools = assets.bamboo.map((model) => pool(model, 800, true));
    this._bushPool = pool(assets.bushes[0], 1600, true);
    this._plantPools = assets.plants.map((model) => pool(model, 1400, false));
    this._flowerPools = assets.flowers.map((model) => pool(model, 1600, false));
    this._mushroomPool = pool(assets.mushrooms[0], 1200, false);
  }

  _createPropPool(model, capacity, castShadow, receiveShadow) {
    const meshes = [];
    this._dummy.position.set(0, -400, 0);
    this._dummy.rotation.set(0, 0, 0);
    this._dummy.scale.setScalar(0.0001);
    this._dummy.updateMatrix();
    for (const part of model.parts) {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, capacity);
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      inst.frustumCulled = false;
      inst.count = 0;
      for (let i = 0; i < capacity; i++) inst.setMatrixAt(i, this._dummy.matrix);
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
      meshes.push(inst);
    }
    return { meshes, used: 0, capacity };
  }

  _clearOfTrunks(x, z, minPadding) {
    if (Math.hypot(x, z) < 7) return false;
    const nearby = this.colliderGrid.queryRadius(x, z, minPadding + 8, this._queryBuf);
    for (let i = 0; i < nearby.length; i++) {
      const c = nearby[i];
      if (!c.active) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const min = c.radius + minPadding;
      if (dx * dx + dz * dz < min * min) return false;
    }
    return true;
  }

  _propCrowded(x, z, minDist) {
    const minSq = minDist * minDist;
    const props = this.groveProps;
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (!p.alive) continue;
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < minSq) return true;
    }
    return false;
  }

  _addGroveProp(pool, x, z, scale, rotY, ySink, growIn, collider = null) {
    if (!pool || pool.used >= pool.capacity) return null;
    const index = pool.used++;
    for (let i = 0; i < pool.meshes.length; i++) pool.meshes[i].count = pool.used;
    const prop = {
      pool,
      index,
      x,
      y: getTerrainHeight(x, z) - ySink,
      z,
      scale,
      rotY,
      shown: growIn ? 0.02 : 1,
      alive: true,
      collider,
    };
    this.groveProps.push(prop);
    if (collider) {
      this.colliders.push(collider);
      this.colliderGrid.insert(collider, x, z);
    }
    this._writeProp(prop);
    if (growIn) this._growingProps.push(prop);
    return prop;
  }

  _writeProp(prop) {
    const shown = prop.shown;
    this._dummy.position.set(prop.x, prop.y - (1 - shown) * 1.6, prop.z);
    this._dummy.rotation.set(0, prop.rotY, 0);
    this._dummy.scale.setScalar(Math.max(0.0001, prop.scale * shown));
    this._dummy.updateMatrix();
    const meshes = prop.pool.meshes;
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].setMatrixAt(prop.index, this._dummy.matrix);
      meshes[i].instanceMatrix.needsUpdate = true;
    }
  }

  _nearestLivingTreeDist(x, z) {
    const near = this.treeGrid.queryRadius(x, z, 42, this._queryBuf);
    let best = Infinity;
    for (let i = 0; i < near.length; i++) {
      const tree = near[i];
      if (!tree.alive) continue;
      const d = Math.hypot(x - tree.x, z - tree.z);
      if (d < best) best = d;
    }
    return best;
  }

  _scatterGrove(tree, rng, growIn, deadTrees = true) {
    const playableHalf = HALF_WORLD - 65;
    const place = (tries, minR, maxR, pad, gap, fn) => {
      for (let i = 0; i < tries; i++) {
        const ang = rng() * Math.PI * 2;
        const r = minR + rng() * (maxR - minR);
        const x = tree.x + Math.cos(ang) * r;
        const z = tree.z + Math.sin(ang) * r;
        if (Math.abs(x) > playableHalf || Math.abs(z) > playableHalf) continue;
        if (!this._clearOfTrunks(x, z, pad)) continue;
        if (this._propCrowded(x, z, gap)) continue;
        fn(x, z);
      }
    };

    place(9, 7, 28, 4.2, 2.4, (x, z) => {
      const variant = Math.floor(rng() * this._rockPools.length);
      const scale = 1.4 + rng() * 3.6;
      const collider = scale > 3.05
        ? { x, z, radius: scale * 0.42, height: scale * 0.65, active: true }
        : null;
      this._addGroveProp(this._rockPools[variant], x, z, scale, rng() * Math.PI * 2, 0.15, growIn, collider);
    });

    if (deadTrees) {
      place(3, 10, 26, 6.5, 4, (x, z) => {
        const variant = Math.floor(rng() * this._deadPools.length);
        const scale = 2.2 + rng() * 2.2;
        const h = 8 + scale * 3;
        const collider = { x, z, radius: 0.85 + scale * 0.12, height: h, active: true };
        this._addGroveProp(this._deadPools[variant], x, z, scale, rng() * Math.PI * 2, 0.25, growIn, collider);
      });
    }

    if (rng() < 0.7) {
      const ang = rng() * Math.PI * 2;
      const dist = 10 + rng() * 12;
      const gx = tree.x + Math.cos(ang) * dist;
      const gz = tree.z + Math.sin(ang) * dist;
      const stalks = 7 + Math.floor(rng() * 8);
      for (let s = 0; s < stalks; s++) {
        const a = rng() * Math.PI * 2;
        const d = rng() * 6;
        const x = gx + Math.cos(a) * d;
        const z = gz + Math.sin(a) * d;
        if (Math.abs(x) > playableHalf || Math.abs(z) > playableHalf) continue;
        if (Math.hypot(x - tree.x, z - tree.z) > 32) continue;
        if (!this._clearOfTrunks(x, z, 2.2)) continue;
        if (this._propCrowded(x, z, 0.8)) continue;
        const variant = Math.floor(rng() * this._bambooPools.length);
        const scale = 1.6 + rng() * 2.2;
        this._addGroveProp(this._bambooPools[variant], x, z, scale, rng() * Math.PI * 2, 0.1, growIn);
      }
    }

    place(12, 6, 30, 3, 1.8, (x, z) => {
      const scale = 0.95 + rng() * 1.45;
      this._addGroveProp(this._bushPool, x, z, scale, rng() * Math.PI * 2, 0.1, growIn);
    });

    place(14, 5, 30, 1.8, 1.3, (x, z) => {
      const variant = Math.floor(rng() * this._plantPools.length);
      const scale = 0.85 + rng() * 1.25;
      this._addGroveProp(this._plantPools[variant], x, z, scale, rng() * Math.PI * 2, 0.05, growIn);
    });

    place(16, 5, 32, 1.5, 1.15, (x, z) => {
      const variant = Math.floor(rng() * this._flowerPools.length);
      const scale = 0.7 + rng() * 0.9;
      this._addGroveProp(this._flowerPools[variant], x, z, scale, rng() * Math.PI * 2, 0.04, growIn);
    });

    place(9, 4, 18, 1.4, 1.1, (x, z) => {
      const scale = 0.5 + rng() * 0.85;
      this._addGroveProp(this._mushroomPool, x, z, scale, rng() * Math.PI * 2, 0.03, growIn);
    });
  }

  /** Fades out scattered grove props inside a prepared clearing. */
  clearGrovePropsNear(x, z, radius) {
    for (let i = 0; i < this.groveProps.length; i++) {
      const prop = this.groveProps[i];
      if (!prop.alive) continue;
      if (Math.hypot(prop.x - x, prop.z - z) > radius) continue;
      prop.alive = false;
      this._dyingProps.push(prop);
    }
  }

  _wiltOrphanProps() {
    const keep = 34;
    const props = this.groveProps;
    for (let i = 0; i < props.length; i++) {
      const prop = props[i];
      if (!prop.alive) continue;
      if (this._nearestLivingTreeDist(prop.x, prop.z) <= keep) continue;
      prop.alive = false;
      this._dyingProps.push(prop);
    }
  }

  _createOxygenShield() {
    const shieldGeo = new THREE.SphereGeometry(18, 24, 16);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x7ee7ff,
      transparent: true,
      opacity: 0.18,
      wireframe: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mainShieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.mainShieldMesh.visible = false;
    this.scene.add(this.mainShieldMesh);
  }

  _createMainTree(x, z) {
    const model = this.treeModels[0];
    const baseHeight = model.box.max.y;
    const targetHeight = 136; // Colossal landmark!
    const scale = targetHeight / baseHeight;
    const y = getTerrainHeight(x, z) - 1.2;

    const group = new THREE.Group();
    group.rotation.order = 'YXZ';
    group.position.set(x, y, z);
    group.scale.setScalar(scale);

    for (const part of model.parts) {
      const mats = Array.isArray(part.material) ? part.material : [part.material];
      const auraMats = mats.map((m) => {
        const cm = m.clone();
        cm.emissive = new THREE.Color('#134e3a');
        cm.emissiveIntensity = 0.42;
        return cm;
      });
      const mesh = new THREE.Mesh(
        part.geometry,
        Array.isArray(part.material) ? auraMats : auraMats[0]
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.scene.add(group);

    // Mystical light
    this.mainLight = new THREE.PointLight(0x52ffcb, 5.5, 190, 1.35);
    this.mainLight.position.set(x, y + targetHeight * 0.42, z);
    this.scene.add(this.mainLight);

    // Glowing ground aura ring
    const ringGeo = new THREE.RingGeometry(8.5, 11.2, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x5effcc,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mainAuraRing = new THREE.Mesh(ringGeo, ringMat);
    this.mainAuraRing.position.set(x, y + 1.45, z);
    this.scene.add(this.mainAuraRing);

    // Magical orbiting firefly particles
    const pCount = 200;
    const pPos = new Float32Array(pCount * 3);
    const pMeta = [];
    for (let i = 0; i < pCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 9 + Math.random() * 28;
      const py = y + 4 + Math.random() * (targetHeight * 0.85);
      pPos[i * 3] = x + Math.cos(angle) * radius;
      pPos[i * 3 + 1] = py;
      pPos[i * 3 + 2] = z + Math.sin(angle) * radius;
      pMeta.push({ angle, radius, baseY: py, speed: 0.25 + Math.random() * 0.45, phase: Math.random() * 6.28 });
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x8dffdb,
      size: 1.25,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mainAuraParticles = new THREE.Points(pGeo, pMat);
    this.mainAuraParticles.userData.meta = pMeta;
    this.scene.add(this.mainAuraParticles);

    // Nature Shield protective barrier dome (activated by Legendary 2)
    const shieldGeo = new THREE.SphereGeometry(28, 28, 20);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x4effc4,
      transparent: true,
      opacity: 0.22,
      wireframe: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mainShieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.mainShieldMesh.position.set(x, y + 26, z);
    this.mainShieldMesh.visible = false;
    this.scene.add(this.mainShieldMesh);

    const trunkRadius = 6.2;
    const collider = { x, z, radius: trunkRadius, height: targetHeight * 0.5, active: true };
    this.colliders.push(collider);
    this.colliderGrid.insert(collider, x, z);

    this.mainTree = {
      id: 0,
      isMainTree: true,
      isPlanted: false,
      x,
      y,
      z,
      scale,
      targetScale: scale,
      rotY: 0,
      height: targetHeight,
      trunkRadius,
      maxHealth: 900,
      health: 900,
      alive: true,
      hitFlashTimer: 0,
      destroyAnim: 0,
      growAnim: 1,
      bendPitch: 0,
      bendRoll: 0,
      visualPitch: 0,
      visualRoll: 0,
      pullX: 0,
      pullZ: 0,
      pullForce: 0,
      lowWarned: false,
      targetedByCount: 0,
      collider,
      anchors: [],
      meshGroup: group,
    };

    // 10 canopy anchors on the Main Tree
    const canopyBaseY = y + targetHeight * 0.62;
    const canopyTopY = y + targetHeight * 0.86;
    const spread = targetHeight * 0.24;
    this.mainTree.anchors.push(this._addAnchor(x, canopyTopY, z, this.mainTree));
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2;
      const r = spread * (0.7 + (i % 2) * 0.28);
      const ay = canopyBaseY + ((i % 3) / 3) * (canopyTopY - canopyBaseY);
      this.mainTree.anchors.push(
        this._addAnchor(x + Math.cos(ang) * r, ay, z + Math.sin(ang) * r, this.mainTree)
      );
    }
  }

  _addAnchor(x, y, z, treeRef = null) {
    const anchor = new THREE.Vector3(x, y, z);
    anchor.active = true;
    anchor.tree = treeRef;
    this.anchors.push(anchor);
    this.anchorGrid.insert(anchor, x, z);
    return anchor;
  }

  _createInstancedGroup(model, transforms, castShadow, receiveShadow) {
    if (transforms.length === 0) return [];
    const meshes = [];
    const dummy = new THREE.Object3D();

    for (const part of model.parts) {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, transforms.length);
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;

      for (let i = 0; i < transforms.length; i++) {
        const t = transforms[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }

      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      this.scene.add(inst);
      meshes.push(inst);
    }
    return meshes;
  }

  /**
   * Winter cover: lerps every tree, rock, bush and branch material toward snow
   * white so a snowfall visibly settles on the forest over time.
   */
  setSnowCover(amount) {
    const a = Math.max(0, Math.min(1, amount));
    if (Math.abs(a - (this._snowAmount || 0)) < 0.015) return;
    this._snowAmount = a;
    if (!this._snowMats) this._snowMats = this._collectSnowMaterials();
    const snow = this._snowColor || (this._snowColor = new THREE.Color('#eef5ff'));
    for (const [mat, base] of this._snowMats) {
      mat.color.copy(base).lerp(snow, a * 0.62);
    }
  }

  _collectSnowMaterials() {
    const mats = new Map();
    const addMesh = (mesh) => {
      if (!mesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        if (m && m.color && !mats.has(m)) mats.set(m, m.color.clone());
      }
    };
    for (const group of this.treeInstancedMeshes || []) {
      for (const mesh of group) addMesh(mesh);
    }
    const pools = [
      ...(this._rockPools || []),
      ...(this._deadPools || []),
      ...(this._bambooPools || []),
      ...(this._plantPools || []),
      ...(this._flowerPools || []),
      this._bushPool,
      this._mushroomPool,
    ];
    for (const pool of pools) {
      if (!pool) continue;
      for (const mesh of pool.meshes) addMesh(mesh);
    }
    if (this.mainTree && this.mainTree.meshGroup) {
      this.mainTree.meshGroup.traverse((o) => {
        if (o.isMesh) addMesh(o);
      });
    }
    return mats;
  }

  notifyTreeUpdated(tree) {
    if (!tree) return;
    this.animatingTrees.add(tree);
  }

  /**
   * World position of a point stored in the tree's unbent local frame.
   * Follows lean, shake and the fall.
   */
  anchorFromTree(tree, local, out) {
    this._treeEuler.set(tree.visualPitch || 0, tree.rotY || 0, tree.visualRoll || 0);
    this._treeQ.setFromEuler(this._treeEuler);
    out.copy(local).applyQuaternion(this._treeQ);
    out.x += tree.x;
    out.y += tree.y;
    out.z += tree.z;
    return out;
  }

  worldToTreeLocal(tree, world, out) {
    this._treeEuler.set(tree.visualPitch || 0, tree.rotY || 0, tree.visualRoll || 0);
    this._treeQ.setFromEuler(this._treeEuler).invert();
    out.set(world.x - tree.x, world.y - tree.y, world.z - tree.z);
    return out.applyQuaternion(this._treeQ);
  }

  onTreeDestroyed(tree) {
    if (!tree) return;
    if (tree.collider) tree.collider.active = false;
    for (let i = 0; i < tree.anchors.length; i++) {
      tree.anchors[i].active = false;
    }
    this.animatingTrees.add(tree);
    this._wiltOrphanProps();

    if (tree.isMainTree) {
      if (this.mainLight) this.mainLight.intensity = 0;
      if (this.mainAuraRing) this.mainAuraRing.visible = false;
      if (this.mainAuraParticles) this.mainAuraParticles.visible = false;
    }
  }

  validatePlantPosition(x, z, canAffordFn = null) {
    if (canAffordFn && !canAffordFn()) {
      return { valid: false, reason: 'Planting on cooldown', y: getTerrainHeight(x, z) };
    }

    const bound = HALF_WORLD - 60;
    if (Math.abs(x) > bound || Math.abs(z) > bound) {
      return { valid: false, reason: 'Outside forest boundary', y: getTerrainHeight(x, z) };
    }

    const normal = getTerrainNormal(x, z, this._normalTmp);
    if (normal.y < 0.84) {
      return { valid: false, reason: 'Terrain too steep', y: getTerrainHeight(x, z) };
    }

    const y = getTerrainHeight(x, z);

    // Distance to living trees
    const nearTrees = this.treeGrid.queryRadius(x, z, 26, this._queryBuf);
    for (let i = 0; i < nearTrees.length; i++) {
      const t = nearTrees[i];
      if (!t.alive) continue;
      if (Math.hypot(x - t.x, z - t.z) < 22) {
        return { valid: false, reason: 'Too close to another tree', y };
      }
    }

    // Distance to rocks / dead trees
    const nearCols = this.colliderGrid.queryRadius(x, z, 10, this._queryBuf);
    for (let i = 0; i < nearCols.length; i++) {
      const c = nearCols[i];
      if (!c.active) continue;
      if (Math.hypot(x - c.x, z - c.z) < c.radius + 4.0) {
        return { valid: false, reason: 'Blocked by obstacle', y };
      }
    }

    return { valid: true, reason: 'Press F to Plant Tree', y };
  }

  setNatureShieldActive(active, position = null) {
    if (!this.mainShieldMesh) return;
    this.mainShieldMesh.visible = active;
    if (active && position) {
      this.mainShieldMesh.position.set(position.x, position.y + 3, position.z);
    }
  }

  plantTree(x, z, modifiers = null, isAncientSeed = false, heightOverride = null) {
    const variant = isAncientSeed ? 2 : Math.floor(Math.random() * this.treeModels.length);
    const model = this.treeModels[variant];
    const baseHeight = model.box.max.y;
    const targetHeight = isAncientSeed
      ? 92
      : heightOverride || 46 + Math.random() * 20;
    const targetScale = targetHeight / baseHeight;
    const rotY = Math.random() * Math.PI * 2;
    const y = getTerrainHeight(x, z) - 0.5;

    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.order = 'YXZ';
    group.rotation.y = rotY;
    group.scale.setScalar(0.05);

    for (const part of model.parts) {
      let mat = part.material;
      if (isAncientSeed) {
        const mats = Array.isArray(mat) ? mat : [mat];
        const glowMats = mats.map((m) => {
          const cm = m.clone();
          cm.emissive = new THREE.Color('#2a6f3a');
          cm.emissiveIntensity = 0.5;
          return cm;
        });
        mat = Array.isArray(part.material) ? glowMats : glowMats[0];
      }
      const mesh = new THREE.Mesh(part.geometry, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.scene.add(group);

    const trunkRadius = isAncientSeed ? 3.6 : Math.max(1.35, targetHeight * 0.04);
    const collider = { x, z, radius: 0, height: targetHeight * 0.55, active: false };
    this.colliders.push(collider);
    this.colliderGrid.insert(collider, x, z);

    const hpMult = modifiers ? modifiers.normalTreeHpMult * modifiers.saplingHpMult : 1;
    const treeHp = isAncientSeed
      ? Math.round(1200 * (modifiers ? modifiers.specialPowerMult : 1))
      : Math.round(40 * hpMult);

    const treeRecord = {
      id: this._nextTreeId++,
      isMainTree: false,
      isPlanted: true,
      isAncientSeed,
      variant,
      instanceIndex: -1,
      x,
      y,
      z,
      scale: targetScale,
      targetScale,
      rotY,
      height: targetHeight,
      trunkRadius,
      maxHealth: treeHp,
      health: treeHp,
      alive: true,
      hitFlashTimer: 0,
      destroyAnim: 0,
      growAnim: 0.05,
      bendPitch: 0,
      bendRoll: 0,
      visualPitch: 0,
      visualRoll: 0,
      pullX: 0,
      pullZ: 0,
      pullForce: 0,
      lowWarned: false,
      targetedByCount: 0,
      collider,
      anchors: [],
      meshGroup: group,
    };

    const canopyBaseY = y + targetHeight * 0.66;
    const canopyTopY = y + targetHeight * 0.86;
    const canopySpread = targetHeight * 0.25;

    treeRecord.anchors.push(this._addAnchor(x, canopyTopY, z, treeRecord));
    for (let b = 0; b < 4; b++) {
      const angle = rotY + (b * Math.PI) / 2;
      const r = canopySpread * 0.85;
      treeRecord.anchors.push(
        this._addAnchor(
          x + Math.cos(angle) * r,
          (canopyBaseY + canopyTopY) * 0.5,
          z + Math.sin(angle) * r,
          treeRecord
        )
      );
    }

    this.trees.push(treeRecord);
    this.treeGrid.insert(treeRecord, x, z);
    this.animatingTrees.add(treeRecord);

    if (this.healthSystem) {
      this.healthSystem.registerPlantedTree(treeRecord);
    }

    this._scatterGrove(treeRecord, Math.random, true, false);

    return treeRecord;
  }

  update(dt, modifiers = null) {
    if (this.mainShieldMesh && this.mainShieldMesh.visible) {
      this.mainShieldMesh.rotation.y += dt * 0.45;
    }

    const growing = this._growingProps;
    for (let i = growing.length - 1; i >= 0; i--) {
      const prop = growing[i];
      if (!prop.alive) {
        growing.splice(i, 1);
        continue;
      }
      prop.shown = Math.min(1, prop.shown + dt * 0.55);
      this._writeProp(prop);
      if (prop.shown >= 1) growing.splice(i, 1);
    }

    const dying = this._dyingProps;
    for (let i = dying.length - 1; i >= 0; i--) {
      const prop = dying[i];
      prop.shown = Math.max(0, prop.shown - dt * 0.7);
      if (prop.collider && prop.shown < 0.35) prop.collider.active = false;
      this._writeProp(prop);
      if (prop.shown <= 0) dying.splice(i, 1);
    }
    // Animate Main Tree mystical aura
    if (this.mainTree && this.mainTree.alive && this.mainAuraParticles) {
      this._auraTime += dt;
      const posAttr = this.mainAuraParticles.geometry.attributes.position;
      const arr = posAttr.array;
      const meta = this.mainAuraParticles.userData.meta;
      for (let i = 0; i < meta.length; i++) {
        const m = meta[i];
        m.angle += m.speed * dt;
        arr[i * 3] = this.mainTree.x + Math.cos(m.angle) * m.radius;
        arr[i * 3 + 1] = m.baseY + Math.sin(this._auraTime * 1.4 + m.phase) * 2.4;
        arr[i * 3 + 2] = this.mainTree.z + Math.sin(m.angle) * m.radius;
      }
      posAttr.needsUpdate = true;

      if (this.mainAuraRing) {
        const pulse = 1 + Math.sin(this._auraTime * 2.2) * 0.05;
        this.mainAuraRing.scale.setScalar(pulse);
      }
    }

    // ~21s from sapling to full size (Faster Growth upgrade still multiplies this)
    const growSpeed = modifiers ? 0.045 * modifiers.treeGrowthSpeedMult : 0.045;

    // Animate growing, hit-shaking, or falling trees
    for (const tree of this.animatingTrees) {
      if (!tree) {
        this.animatingTrees.delete(tree);
        continue;
      }
      let keepAnimating = false;

      if (tree.growAnim < 1 && tree.alive) {
        tree.growAnim = Math.min(1, tree.growAnim + dt * growSpeed);
        keepAnimating = tree.growAnim < 1;
        if (tree.isPlanted && tree.collider) {
          const solid = tree.growAnim >= 0.42;
          tree.collider.active = solid;
          tree.collider.radius = solid ? tree.trunkRadius * tree.growAnim : 0;
        }
      }

      let shake = 0;
      if (tree.hitFlashTimer > 0 && tree.alive) {
        tree.hitFlashTimer = Math.max(0, tree.hitFlashTimer - dt);
        shake = Math.sin(tree.hitFlashTimer * 45) * 0.035;
        keepAnimating = true;
      }

      const hp = tree.maxHealth > 0 ? tree.health / tree.maxHealth : 1;
      const weakness = tree.isMainTree ? 0.22 : 1 + (1 - Math.max(0, hp)) * 2.4;
      const lean = tree.isMainTree ? 0.0016 : 0.011;
      const wantPitch = tree.pullX * lean * weakness;
      const wantRoll = tree.pullZ * lean * weakness;
      const bendK = 1 - Math.exp(-3.2 * dt);
      tree.bendPitch = (tree.bendPitch || 0) + (wantPitch - (tree.bendPitch || 0)) * bendK;
      tree.bendRoll = (tree.bendRoll || 0) + (wantRoll - (tree.bendRoll || 0)) * bendK;
      const strain = Math.hypot(tree.bendPitch, tree.bendRoll);
      const rootShake = Math.sin(this._auraTime * 16) * Math.min(0.08, strain * 0.45);
      if (strain > 0.012 || tree.pullForce > 0.2) keepAnimating = true;
      tree.pullX = 0;
      tree.pullZ = 0;
      tree.pullForce = 0;

      let curScale = tree.targetScale * tree.growAnim;
      let fallPitch = 0;
      if (!tree.alive) {
        tree.destroyAnim = Math.min(1, tree.destroyAnim + dt * 0.55);
        fallPitch = tree.destroyAnim * 1.35;
        curScale = tree.targetScale * Math.max(0, 1 - Math.max(0, tree.destroyAnim - 0.55) * 2.2);
        keepAnimating = tree.destroyAnim < 1;
      }

      tree.visualPitch = fallPitch + tree.bendPitch + shake;
      tree.visualRoll = tree.bendRoll + rootShake;

      if (tree.meshGroup) {
        tree.meshGroup.rotation.order = 'YXZ';
        tree.meshGroup.rotation.x = tree.visualPitch;
        tree.meshGroup.rotation.z = tree.visualRoll;
        tree.meshGroup.scale.setScalar(Math.max(0.0001, curScale));
        if (!tree.alive && tree.destroyAnim >= 1) {
          tree.meshGroup.visible = false;
        }
      } else if (tree.instanceIndex >= 0) {
        this._dummy.position.set(tree.x, tree.y, tree.z);
        this._dummy.rotation.order = 'YXZ';
        this._dummy.rotation.set(tree.visualPitch, tree.rotY, tree.visualRoll);
        this._dummy.scale.setScalar(Math.max(0.0001, curScale));
        this._dummy.updateMatrix();

        const instArray = this.treeInstancedMeshes[tree.variant];
        if (instArray) {
          for (let i = 0; i < instArray.length; i++) {
            instArray[i].setMatrixAt(tree.instanceIndex, this._dummy.matrix);
            instArray[i].instanceMatrix.needsUpdate = true;
          }
        }
      }

      if (!keepAnimating) {
        this.animatingTrees.delete(tree);
      }
    }
  }

  /**
   * Closest point where the crosshair ray hits a living tree, a dead tree, or the ground.
   */
  raycastWebPoint(origin, direction, playerPos, maxRange, minRange = 8) {
    const raycaster = this._webRaycaster;
    raycaster.set(origin, direction);
    raycaster.near = 0;
    raycaster.far = maxRange + 36;

    let bestCamDist = Infinity;
    let found = false;

    const consider = (hits, minReach) => {
      if (!hits || hits.length === 0) return;
      const hit = hits[0];
      if (hit.distance >= bestCamDist) return;
      const reach = hit.point.distanceTo(playerPos);
      if (reach < minReach || reach > maxRange) return;
      bestCamDist = hit.distance;
      this._webHit.copy(hit.point);
      found = true;
    };

    const main = this.mainTree;
    if (main && main.alive && main.meshGroup) {
      if (Math.hypot(main.x - playerPos.x, main.z - playerPos.z) <= maxRange + 40) {
        consider(raycaster.intersectObject(main.meshGroup, true), minRange);
      }
    }

    const nearby = this.treeGrid.queryRadius(playerPos.x, playerPos.z, maxRange + 28, this._webQuery);
    for (let i = 0; i < nearby.length; i++) {
      const tree = nearby[i];
      if (!tree.alive) continue;

      if (tree.meshGroup) {
        consider(raycaster.intersectObject(tree.meshGroup, true), minRange);
        continue;
      }

      const model = this.treeModels[tree.variant];
      if (!model) continue;
      const dx = tree.x - origin.x;
      const dy = tree.y + tree.height * 0.5 - origin.y;
      const dz = tree.z - origin.z;
      const reach = Math.hypot(dx, dy, dz);
      if (reach > maxRange + tree.height) continue;
      // Reject trees the ray cannot meet before doing triangle tests.
      const along = dx * direction.x + dy * direction.y + dz * direction.z;
      if (along < 0) continue;
      const closest = Math.sqrt(Math.max(0, reach * reach - along * along));
      if (closest > tree.height * 0.62) continue;

      this._rayMesh.position.set(tree.x, tree.y, tree.z);
      this._rayMesh.rotation.set(0, tree.rotY, 0);
      this._rayMesh.scale.setScalar(Math.max(0.0001, tree.scale * (tree.growAnim || 1)));
      this._rayMesh.updateMatrixWorld(true);

      const parts = model.parts;
      for (let p = 0; p < parts.length; p++) {
        this._rayMesh.geometry = parts[p].geometry;
        consider(raycaster.intersectObject(this._rayMesh, false), minRange);
      }
    }

    const deadPools = this._deadPools;
    for (let p = 0; p < deadPools.length; p++) {
      const meshes = deadPools[p].meshes;
      for (let m = 0; m < meshes.length; m++) {
        if (meshes[m].count <= 0) continue;
        consider(raycaster.intersectObject(meshes[m], false), 3.5);
      }
    }

    const groundT = this._firstTerrainT(origin, direction, maxRange);
    if (groundT != null && groundT < bestCamDist) {
      const gx = origin.x + direction.x * groundT;
      const gz = origin.z + direction.z * groundT;
      if (Math.abs(gx) < HALF_WORLD - 30 && Math.abs(gz) < HALF_WORLD - 30) {
        const gy = getTerrainHeight(gx, gz) + 0.12;
        const reach = Math.hypot(gx - playerPos.x, gy - playerPos.y, gz - playerPos.z);
        if (reach >= 3.5 && reach <= maxRange) {
          this._webHit.set(gx, gy, gz);
          found = true;
        }
      }
    }

    return found ? this._webHit : null;
  }

  _firstTerrainT(origin, direction, maxDist) {
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = direction.x;
    const dy = direction.y;
    const dz = direction.z;
    const yAt = (t) => oy + dy * t - getTerrainHeight(ox + dx * t, oz + dz * t);
    const near = 0.4;
    if (yAt(near) <= 0) return null;
    let lo = near;
    let hi = maxDist;
    let prev = yAt(lo);
    let prevT = lo;
    let crossed = yAt(hi) <= 0;
    if (!crossed) {
      const steps = 14;
      for (let i = 1; i <= steps; i++) {
        const t = near + (maxDist - near) * (i / steps);
        const y = yAt(t);
        if (prev > 0 && y <= 0) {
          lo = prevT;
          hi = t;
          crossed = true;
          break;
        }
        prev = y;
        prevT = t;
      }
    }
    if (!crossed) return null;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (yAt(mid) > 0) lo = mid;
      else hi = mid;
    }
    return hi;
  }

  queryAnchorsNear(x, z, radius, out = []) {
    return this.anchorGrid.queryRadius(x, z, radius, out);
  }

  queryTreesNear(x, z, radius, out = []) {
    return this.treeGrid.queryRadius(x, z, radius, out);
  }

  resolveHorizontalCollisions(pos, vel, playerRadius = 0.7) {
    const nearby = this.colliderGrid.queryRadius(pos.x, pos.z, 14, this._queryBuf);
    for (let i = 0; i < nearby.length; i++) {
      const c = nearby[i];
      if (!c.active) continue;
      if (pos.y > c.height + 1.0) continue;

      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const minDist = c.radius + playerRadius;
      const distSq = dx * dx + dz * dz;

      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const push = minDist - dist;
        pos.x += nx * push;
        pos.z += nz * push;

        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= vn * nx;
          vel.z -= vn * nz;
        }
      }
    }
  }
}
