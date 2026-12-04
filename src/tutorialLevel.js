import * as THREE from 'three';
import { getTerrainHeight, getTerrainNormal } from './terrain.js';

/**
 * The tutorial gets its own quiet clearing instead of dropping the player into
 * the live forest: a mown grass disc ringed by four tall trees, a start pad in
 * the middle and one glowing beacon that marks whatever the current step wants
 * the player to look at. No monsters, no weather and no oxygen pressure here.
 */

const CLEARING_RADIUS = 30;
const TREE_RING = 32;

// Offsets from the clearing centre. The player stands in the middle facing -Z,
// so three of the trees sit in the arc ahead and one stays behind them.
const TREE_LAYOUT = [
  { x: 0, z: -42, hero: true, height: 52 },
  { x: -36, z: -14, hero: false, height: 42 },
  { x: 36, z: -14, hero: false, height: 42 },
  { x: 0, z: 40, hero: false, height: 40 },
];

export class TutorialLevel {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.built = false;
    this.center = { x: 0, z: 0 };
    this.heroTree = null;
    this.trees = [];
    this.beacon = null;
    this._time = 0;
  }

  build() {
    if (this.built) return;
    this.built = true;
    this._pickSite();
    this._buildGround();
    this._buildTrees();
    this._buildBeacon();
  }

  /** Finds a flat patch of ground with no forest trees close by. */
  _pickSite() {
    let bestX = 0;
    let bestZ = 70;
    let bestScore = -Infinity;
    const normal = new THREE.Vector3();

    for (let x = -160; x <= 160; x += 20) {
      for (let z = -160; z <= 160; z += 20) {
        const fromOrigin = Math.hypot(x, z);
        if (fromOrigin < 45 || fromOrigin > 190) continue;

        let nearestTree = Infinity;
        for (let i = 0; i < this.world.trees.length; i++) {
          const tree = this.world.trees[i];
          if (!tree.alive) continue;
          const d = Math.hypot(x - tree.x, z - tree.z);
          if (d < nearestTree) nearestTree = d;
        }
        if (nearestTree < 45) continue;

        // A settled arena needs even ground under the whole disc.
        let flattest = 1;
        const samples = [
          [0, 0],
          [CLEARING_RADIUS * 0.7, 0],
          [-CLEARING_RADIUS * 0.7, 0],
          [0, CLEARING_RADIUS * 0.7],
          [0, -CLEARING_RADIUS * 0.7],
        ];
        for (let s = 0; s < samples.length; s++) {
          getTerrainNormal(x + samples[s][0], z + samples[s][1], normal);
          if (normal.y < flattest) flattest = normal.y;
        }
        if (flattest < 0.925) continue;

        const score =
          Math.min(nearestTree, 110) * 0.6 +
          (flattest - 0.925) * 320 -
          Math.abs(fromOrigin - 80) * 0.4;

        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestZ = z;
        }
      }
    }

    this.center.x = bestX;
    this.center.z = bestZ;
  }

  _groundPoint(localX, localZ, lift = 0.07) {
    return getTerrainHeight(this.center.x + localX, this.center.z + localZ) + lift;
  }

  _buildGround() {
    const group = new THREE.Group();
    group.position.set(this.center.x, 0, this.center.z);
    group.name = 'TutorialClearing';

    // Mown grass disc, displaced to hug the terrain so it never floats.
    const discGeo = new THREE.CircleGeometry(CLEARING_RADIUS, 96);
    discGeo.rotateX(-Math.PI / 2);
    const discPos = discGeo.attributes.position;
    const discColors = new Float32Array(discPos.count * 3);
    const grassDark = new THREE.Color('#3f7a3c');
    const grassLight = new THREE.Color('#5f9f4d');
    const tint = new THREE.Color();
    for (let i = 0; i < discPos.count; i++) {
      const lx = discPos.getX(i);
      const lz = discPos.getZ(i);
      discPos.setY(i, this._groundPoint(lx, lz));
      const mix =
        0.5 +
        0.5 *
          Math.sin((this.center.x + lx) * 0.09) *
          Math.cos((this.center.z + lz) * 0.07);
      tint.copy(grassDark).lerp(grassLight, mix);
      discColors[i * 3] = tint.r;
      discColors[i * 3 + 1] = tint.g;
      discColors[i * 3 + 2] = tint.b;
    }
    discGeo.setAttribute('color', new THREE.BufferAttribute(discColors, 3));
    discGeo.computeVertexNormals();

    const discMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.receiveShadow = true;
    group.add(disc);

    // Bright rim so the arena reads as a built space, not a random clearing.
    const rimGeo = new THREE.RingGeometry(CLEARING_RADIUS - 1.3, CLEARING_RADIUS, 120);
    rimGeo.rotateX(-Math.PI / 2);
    const rimPos = rimGeo.attributes.position;
    for (let i = 0; i < rimPos.count; i++) {
      rimPos.setY(i, this._groundPoint(rimPos.getX(i), rimPos.getZ(i), 0.1));
    }
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xc6f36b,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(rimGeo, rimMat));

    this.scene.add(group);
    this.groundGroup = group;
  }

  _buildTrees() {
    for (let i = 0; i < TREE_LAYOUT.length; i++) {
      const slot = TREE_LAYOUT[i];
      const x = this.center.x + slot.x;
      const z = this.center.z + slot.z;
      const tree = this.world.plantTree(x, z, null, false, slot.height);
      if (!tree) continue;

      // Grow instantly: a tutorial tree must be usable on frame one.
      tree.growAnim = 1;
      tree.scale = tree.targetScale;
      if (tree.collider) {
        tree.collider.radius = tree.trunkRadius;
        tree.collider.active = true;
      }
      tree.health = tree.maxHealth;
      tree.isTutorialAnchor = true;
      this.trees.push(tree);
      if (slot.hero) this.heroTree = tree;
    }

    // plantTree scatters rocks, bushes and flowers around each new tree.
    // Sweep them out of the arena so the clearing stays readable.
    this.world.clearGrovePropsNear(this.center.x, this.center.z, CLEARING_RADIUS + 4);
  }

  _buildBeacon() {
    const group = new THREE.Group();
    group.visible = false;
    group.name = 'TutorialBeacon';

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xdcff96,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    // Ground ring: sits outside the trunk so a tree never hides it.
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.26, 8, 48), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.2;
    group.add(ring);

    // Floating crown ring: hovers above whatever is marked (tree canopy, giant).
    const crown = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.18, 8, 40), ringMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 12;
    group.add(crown);

    this.scene.add(group);
    this.beacon = { group, ring, crown, crownY: 12 };

    // A soft point light makes the marked spot impossible to miss.
    const light = new THREE.PointLight(0xbdf76a, 2.6, 46, 1.6);
    light.position.y = 4;
    group.add(light);
  }

  update(dt) {
    if (!this.beacon || !this.beacon.group.visible) return;
    this._time += dt;
    const pulse = 1 + Math.sin(this._time * 2.2) * 0.07;
    this.beacon.ring.scale.setScalar(pulse);
    this.beacon.crown.scale.setScalar(0.82 * pulse);
    this.beacon.crown.position.y = this.beacon.crownY + Math.sin(this._time * 1.1) * 1.1;
  }

  aimAt(target) {
    if (!this.beacon || !target) return;
    this.beacon.group.position.set(target.x, target.y, target.z);
    this.beacon.crownY = target.ringY || 12;
    this.beacon.crown.position.y = this.beacon.crownY;
    this.beacon.group.visible = true;
  }

  hideBeacon() {
    if (this.beacon) this.beacon.group.visible = false;
  }

  /** Canopy of the hero tree the web step points at. */
  heroTreeTarget() {
    if (!this.heroTree) return null;
    return {
      x: this.heroTree.x,
      y: this.heroTree.y + 0.1,
      z: this.heroTree.z,
      // The floating ring hovers over the lower branches, inside the view.
      ringY: 16,
    };
  }

  /** Where the practice giant waits: off to the side, clear of the hero tree. */
  giantSpot() {
    const x = this.center.x + 17;
    const z = this.center.z - 24;
    return { x, z, y: getTerrainHeight(x, z) };
  }

  placePlayer(player) {
    const y = getTerrainHeight(this.center.x, this.center.z);
    player.root.position.set(this.center.x, y + 0.4, this.center.z);
    if (player.velocity) player.velocity.set(0, 0, 0);
    player.yaw = 0;
    player.isGrounded = true;
    player.wasGrounded = true;
  }
}
