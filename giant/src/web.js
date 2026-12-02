import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

export const MAX_WEB_RANGE = 108;
export const MIN_WEB_RANGE = 8;

/**
 * Renders the BLACK 3D web rope from the character's left hand to a canopy anchor,
 * handles smart canopy target selection, and manages monster restraint webs.
 */
export class WebSystem {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;

    this.isAttached = false;
    this.pullIn = false;
    this.anchor = new THREE.Vector3();
    this.ropeLength = 0;
    this.attachTime = 0;
    this.shootProgress = 1;

    // Monster tether-in-hand state
    this.tetheredMonster = null;
    this.tetherBone = null;
    this.tetherStartTime = 0;
    this.restraintWebs = []; // Array of { monster, mesh, splat, anchorPos }

    this._queryBuf = [];
    this._dir = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._handPos = new THREE.Vector3();
    this._mid = new THREE.Vector3();
    this._rayOrigin = new THREE.Vector3();
    this._monsterCenter = new THREE.Vector3();
    this._anchorPos = new THREE.Vector3();
    this._shotAnchor = new THREE.Vector3();
    this._treeAnchor = new THREE.Vector3();
    this._stickPoint = new THREE.Vector3();
    this._raycaster = new THREE.Raycaster();
    this.tetherLocal = new THREE.Vector3();
    this._boneProbe = new THREE.Vector3();
    this._colorA = new THREE.Color();
    this._colorB = new THREE.Color();
    this._snaps = [];
    this._snapGeo = new THREE.SphereGeometry(0.28, 8, 8);

    this.segments = 14;
    this.segmentMeshes = [];
    this.segGeo = new THREE.CylinderGeometry(0.055, 0.055, 1, 6, 1);
    this.segGeo.translate(0, 0.5, 0);
    this.segGeo.rotateX(Math.PI / 2);

    this.webMaterial = new THREE.MeshStandardMaterial({
      color: 0x050505,
      roughness: 0.45,
      metalness: 0.15,
      emissive: 0x000000,
    });
    this._ropeColor = new THREE.Color();
    this._ropeOrange = new THREE.Color(1, 0.46, 0.04);
    this._ropeRed = new THREE.Color(1, 0.06, 0.02);

    this.ropeGroup = new THREE.Group();
    this.ropeGroup.visible = false;

    for (let i = 0; i < this.segments; i++) {
      const m = new THREE.Mesh(this.segGeo, this.webMaterial);
      m.castShadow = true;
      this.segmentMeshes.push(m);
      this.ropeGroup.add(m);
    }

    const splatGeo = new THREE.SphereGeometry(0.32, 10, 10);
    this.splatMesh = new THREE.Mesh(splatGeo, this.webMaterial);
    this.ropeGroup.add(this.splatMesh);

    this.scene.add(this.ropeGroup);

    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfff4e8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._snapGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this._snaps.push({ mesh, mat, life: 0, max: 0.32 });
    }
  }

  _bindHit(monster, worldPoint) {
    const names = ['Head', 'Arm.L', 'Arm.R', 'Arm.L_end', 'Arm.R_end', 'Leg.L', 'Leg.R', 'Leg.L_end', 'Leg.R_end', 'Body'];
    const bones = monster.partBones;
    let bone = null;
    let best = Infinity;
    if (bones) {
      monster.model.updateMatrixWorld(true);
      for (let i = 0; i < names.length; i++) {
        const candidate = bones[names[i]];
        if (!candidate) continue;
        candidate.getWorldPosition(this._boneProbe);
        const bias = names[i] === 'Body' ? 1.2 : 1;
        const dist = this._boneProbe.distanceTo(worldPoint) * bias;
        if (dist < best) {
          best = dist;
          bone = candidate;
        }
      }
    }
    const local = new THREE.Vector3().copy(worldPoint);
    if (bone) bone.worldToLocal(local);
    else monster.model.worldToLocal(local);
    return { bone, local };
  }

  /**
   * Attaches where the crosshair ray hits a tree mesh, not a nearby preset point.
   */
  findBestAnchor(playerPos, camera, maxRange = MAX_WEB_RANGE) {
    camera.getWorldDirection(this._camDir);
    const hit = this.world.raycastWebPoint(
      camera.position,
      this._camDir,
      playerPos,
      maxRange,
      MIN_WEB_RANGE
    );
    if (!hit) return null;
    this._shotAnchor.copy(hit);
    return this._shotAnchor;
  }

  /**
   * Monster under the crosshair, plus the exact point on its body the ray hits.
   */
  findMonsterShot(playerPos, camera, monsters, maxRange = MAX_WEB_RANGE) {
    camera.getWorldDirection(this._camDir);
    const ox = camera.position.x;
    const oy = camera.position.y;
    const oz = camera.position.z;
    const dx = this._camDir.x;
    const dy = this._camDir.y;
    const dz = this._camDir.z;
    this._raycaster.set(camera.position, this._camDir);
    this._raycaster.near = 0;
    this._raycaster.far = maxRange + 8;

    let best = null;
    let bestDist = Infinity;

    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (m.dead || m.tetheredToPlayer) continue;
      if (Math.hypot(m.pos.x - playerPos.x, m.pos.z - playerPos.z) > maxRange + m.radius) continue;

      const capsuleT = this._rayCapsuleT(ox, oy, oz, dx, dy, dz, m);
      m.model.updateMatrixWorld(true);
      const hits = this._raycaster.intersectObject(m.model, true);
      let dist = Infinity;
      let point = null;
      if (hits.length > 0) {
        const reach = hits[0].point.distanceTo(playerPos);
        if (reach >= 4 && reach <= maxRange) {
          dist = hits[0].distance;
          point = hits[0].point;
        }
      }
      if (!point && capsuleT != null) {
        dist = capsuleT;
        this._stickPoint.set(ox + dx * capsuleT, oy + dy * capsuleT, oz + dz * capsuleT);
        point = this._stickPoint;
      }
      if (point && dist < bestDist) {
        bestDist = dist;
        this._shotAnchor.copy(point);
        best = m;
      }
    }

    if (!best) return null;
    return { monster: best, point: this._shotAnchor, binding: this._bindHit(best, this._shotAnchor) };
  }

  _rayCapsuleT(ox, oy, oz, dx, dy, dz, m) {
    const ax = m.pos.x;
    const az = m.pos.z;
    const ay = m.pos.y + m.height * 0.08;
    const by = m.pos.y + m.height * 0.9;
    const R = Math.max(1.2, m.radius * 0.55);
    const abx = 0;
    const aby = by - ay;
    const abz = 0;
    const aox = ox - ax;
    const aoy = oy - ay;
    const aoz = oz - az;
    const ab2 = aby * aby || 1e-6;
    const abd = aby * dy;
    const abao = aby * aoy;
    const dao = dx * aox + dy * aoy + dz * aoz;
    const A = ab2 - abd * abd;
    const B = ab2 * dao - abao * abd;
    const C = ab2 * (aox * aox + aoy * aoy + aoz * aoz - R * R) - abao * abao;
    if (Math.abs(A) < 1e-5) return null;
    const disc = B * B - A * C;
    if (disc < 0) return null;
    const t = (-B - Math.sqrt(disc)) / A;
    if (t < 1.5 || t > 160) return null;
    const along = (abao + t * abd) / ab2;
    if (along < -0.15 || along > 1.15) return null;
    return t;
  }

  findBestMonsterTarget(playerPos, camera, monsters, maxRange = MAX_WEB_RANGE) {
    const shot = this.findMonsterShot(playerPos, camera, monsters, maxRange);
    return shot ? shot.monster : null;
  }

  /**
   * Finds a ground or tree anchor along the crosshair ray near the tethered monster.
   * A tree only wins when the ray actually passes through its trunk. Looking at the
   * ground always plants a stake, clamped toward the monster if the click is far.
   */
  findRestraintAnchor(camera, monster) {
    camera.getWorldDirection(this._camDir);
    this._rayOrigin.copy(camera.position);

    const ox = this._rayOrigin.x;
    const oy = this._rayOrigin.y;
    const oz = this._rayOrigin.z;
    const dx = this._camDir.x;
    const dy = this._camDir.y;
    const dz = this._camDir.z;
    const leash = 96;

    let groundT = Infinity;
    let lo = 2;
    let hi = 220;
    const yAt = (t) => oy + dy * t - getTerrainHeight(ox + dx * t, oz + dz * t);
    if (yAt(lo) > 0 && yAt(hi) < 0) {
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) * 0.5;
        if (yAt(mid) > 0) lo = mid;
        else hi = mid;
      }
      groundT = hi;
      const gx = ox + dx * groundT;
      const gz = oz + dz * groundT;
      this._anchorPos.set(gx, getTerrainHeight(gx, gz) + 0.15, gz);
    }

    if (groundT === Infinity) {
      const flat = dx * dx + dz * dz;
      let aimT = flat > 1e-6 ? ((monster.pos.x - ox) * dx + (monster.pos.z - oz) * dz) / flat : 8;
      aimT = THREE.MathUtils.clamp(aimT, 4, 140);
      const sx = ox + dx * aimT;
      const sz = oz + dz * aimT;
      this._anchorPos.set(sx, getTerrainHeight(sx, sz) + 0.15, sz);
    }

    const gdx = this._anchorPos.x - monster.pos.x;
    const gdz = this._anchorPos.z - monster.pos.z;
    const gd = Math.hypot(gdx, gdz);
    if (gd > leash && gd > 1e-4) {
      const cx = monster.pos.x + (gdx / gd) * leash;
      const cz = monster.pos.z + (gdz / gd) * leash;
      this._anchorPos.set(cx, getTerrainHeight(cx, cz) + 0.15, cz);
    }

    const bodyY = monster.pos.y + monster.height * 0.45;
    const tBody = (monster.pos.x - ox) * dx + (bodyY - oy) * dy + (monster.pos.z - oz) * dz;
    const miss = Math.hypot(
      monster.pos.x - (ox + dx * tBody),
      bodyY - (oy + dy * tBody),
      monster.pos.z - (oz + dz * tBody)
    );
    const lookingAtMonster = tBody > 2 && miss < (monster.radius || 1.2) + 1.15;
    const lookingDown = dy < -0.38;
    if (!lookingDown) {
      const nearTrees = this.world.queryTreesNear(monster.pos.x, monster.pos.z, leash + 8, this._queryBuf);
      let bestTree = null;
      let bestAlign = Infinity;

      const considerTree = (tree) => {
        if (!tree || !tree.alive) return;
        if (Math.hypot(tree.x - monster.pos.x, tree.z - monster.pos.z) > leash) return;

        const baseY = getTerrainHeight(tree.x, tree.z);
        const topY = baseY + (tree.height || 24) * 0.72;
        const tRay = (tree.x - ox) * dx + (tree.z - oz) * dz;
        if (tRay < 3 || tRay > groundT - 0.4) return;

        const cx = ox + dx * tRay;
        const cy = oy + dy * tRay;
        const cz = oz + dz * tRay;
        const horiz = Math.hypot(tree.x - cx, tree.z - cz);
        const radius = Math.max(0.7, (tree.trunkRadius || 1.8) * 0.7);
        if (horiz > radius || cy < baseY - 0.4 || cy > topY) return;

        if (horiz < bestAlign) {
          bestAlign = horiz;
          bestTree = tree;
          this._treeAnchor.set(cx, cy, cz);
        }
      };

      for (let i = 0; i < nearTrees.length; i++) considerTree(nearTrees[i]);
      considerTree(this.world.mainTree);

      if (bestTree) {
        return {
          type: 'tree',
          pos: this._treeAnchor.clone(),
          tree: bestTree,
          natural: !lookingAtMonster,
        };
      }
    }

    return {
      type: 'ground',
      pos: this._anchorPos.clone(),
      tree: null,
      natural: !lookingAtMonster,
    };
  }

  startMonsterTether(monster, handPos, worldPoint, binding = null) {
    this.release();
    this.tetheredMonster = monster;
    this.tetherStartTime = performance.now();
    this._handPos.copy(handPos);
    this.shootProgress = 0;
    this.ropeGroup.visible = true;
    const stick = binding || (worldPoint ? this._bindHit(monster, worldPoint) : null);
    if (stick) {
      this.tetherBone = stick.bone || null;
      this.tetherLocal.copy(stick.local);
    } else {
      this.tetherBone = monster.partBones ? monster.partBones.Body || null : null;
      const scale = monster.model.scale.x || 1;
      this.tetherLocal.set(0, (monster.height / scale) * 0.45, 0);
    }
  }

  clearMonsterTether() {
    this.tetheredMonster = null;
    this.tetherBone = null;
    if (!this.isAttached) {
      this.ropeGroup.visible = false;
    }
  }

  addRestraintWeb(monster, rope) {
    const anchorPos = rope.pos;
    const mat = this.webMaterial.clone();
    mat.color.set(0x242424);
    mat.emissive = new THREE.Color(0x000000);
    mat.emissiveIntensity = 0;

    if (!this._restraintSplatGeo) {
      this._restraintSplatGeo = new THREE.SphereGeometry(0.7, 8, 8);
    }

    const group = new THREE.Group();
    const segments = [];
    for (let i = 0; i < 7; i++) {
      const mesh = new THREE.Mesh(this.segGeo, mat);
      mesh.castShadow = true;
      group.add(mesh);
      segments.push(mesh);
    }

    const splat = new THREE.Mesh(this._restraintSplatGeo, mat);
    splat.position.copy(anchorPos);
    group.add(splat);
    this.scene.add(group);

    this.restraintWebs.push({
      monster,
      rope,
      group,
      segments,
      splat,
      mat,
    });
  }

  _heatRope(mat, tension) {
    const t = THREE.MathUtils.clamp(tension, 0, 1);
    // Black when slack, warming into deep ember and bright orange near breaking point.
    const stops = [0, 0.3, 0.65, 0.88, 1];
    const cols = [
      [0.04, 0.04, 0.05],
      [0.24, 0.08, 0.02],
      [0.85, 0.32, 0.03],
      [1, 0.46, 0.04],
      [1, 0.22, 0.02],
    ];
    let i = 0;
    while (i < stops.length - 2 && t > stops[i + 1]) i++;
    const span = stops[i + 1] - stops[i] || 1;
    const u = (t - stops[i]) / span;
    this._colorA.setRGB(cols[i][0], cols[i][1], cols[i][2]);
    this._colorB.setRGB(cols[i + 1][0], cols[i + 1][1], cols[i + 1][2]);
    this._ropeColor.copy(this._colorA).lerp(this._colorB, u);
    mat.color.copy(this._ropeColor);
    if (t > 0.25) {
      mat.emissive.copy(this._ropeColor);
      mat.emissiveIntensity = Math.pow((t - 0.25) / 0.75, 1.5) * 1.25;
    } else {
      mat.emissive.setRGB(0, 0, 0);
      mat.emissiveIntensity = 0;
    }
  }

  pulseSnap(x, y, z) {
    let slot = this._snaps[0];
    for (let i = 1; i < this._snaps.length; i++) {
      if (this._snaps[i].life <= slot.life) slot = this._snaps[i];
    }
    slot.life = slot.max;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(0.4);
    slot.mat.opacity = 0.95;
    slot.mat.color.set(1, 0.45, 0.12);
  }

  _updateSnaps(dt) {
    for (let i = 0; i < this._snaps.length; i++) {
      const slot = this._snaps[i];
      if (slot.life <= 0) continue;
      slot.life -= dt;
      const k = Math.max(0, slot.life / slot.max);
      slot.mesh.scale.setScalar(0.4 + (1 - k) * 3.4);
      slot.mat.opacity = k * 0.9;
      if (slot.life <= 0) slot.mesh.visible = false;
    }
  }

  updateRestraintWebs(dt = 0.016) {
    this._updateSnaps(dt);
    for (let i = this.restraintWebs.length - 1; i >= 0; i--) {
      const rw = this.restraintWebs[i];
      const ropes = rw.monster.restrained.ropes;
      if (rw.monster.dead || !rw.monster.restrained.active || !ropes || ropes.indexOf(rw.rope) === -1) {
        this.scene.remove(rw.group);
        rw.mat.dispose();
        this.restraintWebs.splice(i, 1);
        continue;
      }

      const tension = rw.rope.tension || 0;
      const heat = Math.max(tension * 0.72, rw.rope.breakMeter || 0);
      rw.monster.model.updateMatrixWorld(true);
      if (rw.rope.bone) {
        this._stickPoint.copy(rw.rope.local);
        rw.rope.bone.updateWorldMatrix(true, false);
        rw.rope.bone.localToWorld(this._stickPoint);
      } else {
        this._stickPoint.copy(rw.rope.local || this.tetherLocal);
        rw.monster.model.localToWorld(this._stickPoint);
      }
      const mx = this._stickPoint.x;
      const my = this._stickPoint.y;
      const mz = this._stickPoint.z;
      const ax = rw.rope.pos.x;
      const ay = rw.rope.pos.y;
      const az = rw.rope.pos.z;
      if (rw.splat) rw.splat.position.set(ax, ay, az);

      const span = Math.hypot(ax - mx, ay - my, az - mz);
      const sag = (1 - tension) * Math.min(6.2, Math.max(1.1, span * 0.2));
      const buzz = Math.sin(performance.now() * 0.045 + rw.rope.id) * tension * 0.28;
      this._mid.set((mx + ax) * 0.5, (my + ay) * 0.5 - sag + buzz, (mz + az) * 0.5);
      this._heatRope(rw.mat, heat);

      const thickness = 1.35 - tension * 0.55;
      const count = rw.segments.length;
      let prevX = mx;
      let prevY = my;
      let prevZ = mz;
      for (let s = 0; s < count; s++) {
        const t = (s + 1) / count;
        const omt = 1 - t;
        const nx = omt * omt * mx + 2 * omt * t * this._mid.x + t * t * ax;
        const ny = omt * omt * my + 2 * omt * t * this._mid.y + t * t * ay;
        const nz = omt * omt * mz + 2 * omt * t * this._mid.z + t * t * az;
        const seg = rw.segments[s];
        seg.position.set(prevX, prevY, prevZ);
        seg.lookAt(nx, ny, nz);
        const segLen = Math.hypot(nx - prevX, ny - prevY, nz - prevZ);
        seg.scale.set(thickness, thickness, Math.max(0.02, segLen + 0.03));
        prevX = nx;
        prevY = ny;
        prevZ = nz;
      }
    }
  }

  attach(anchorVec, handPos, playerPos) {
    this.tetheredMonster = null;
    this.tetherBone = null;
    this.isAttached = true;
    this.anchor.copy(anchorVec);
    this._handPos.copy(handPos);

    const dist = playerPos.distanceTo(this.anchor);
    this.pullIn = this.anchor.y < playerPos.y + 6;
    this.ropeLength = this.pullIn ? Math.max(3.2, dist) : Math.max(10, dist);
    this.attachTime = performance.now();
    this.shootProgress = 0;

    this.splatMesh.position.copy(this.anchor);
    this.ropeGroup.visible = true;
  }

  release() {
    this.isAttached = false;
    this.pullIn = false;
    if (!this.tetheredMonster) {
      this.ropeGroup.visible = false;
    }
  }

  updateVisual(dt, handPos, isTaut) {
    let activeTarget = null;
    if (this.tetheredMonster) {
      if (this.tetheredMonster.dead) {
        this.clearMonsterTether();
        return;
      }
      this.tetheredMonster.model.updateMatrixWorld(true);
      this._monsterCenter.copy(this.tetherLocal);
      if (this.tetherBone) {
        this.tetherBone.updateWorldMatrix(true, false);
        this.tetherBone.localToWorld(this._monsterCenter);
      } else {
        this.tetheredMonster.model.localToWorld(this._monsterCenter);
      }
      activeTarget = this._monsterCenter;
    } else if (this.isAttached) {
      activeTarget = this.anchor;
    }

    if (!activeTarget) return;

    this._handPos.copy(handPos);
    this.shootProgress = Math.min(1, this.shootProgress + dt * 9);

    const endX = THREE.MathUtils.lerp(handPos.x, activeTarget.x, this.shootProgress);
    const endY = THREE.MathUtils.lerp(handPos.y, activeTarget.y, this.shootProgress);
    const endZ = THREE.MathUtils.lerp(handPos.z, activeTarget.z, this.shootProgress);

    const totalDist = Math.hypot(endX - handPos.x, endY - handPos.y, endZ - handPos.z);
    const tetherTension = this.tetheredMonster ? this.tetheredMonster.tetherTension || 0 : 0;
    const sagAmount = this.tetheredMonster
      ? (1 - tetherTension) * Math.min(2.4, Math.max(0.2, totalDist * 0.08))
      : isTaut
        ? 0.04
        : Math.min(2.6, Math.max(0.25, (this.ropeLength - totalDist) * 0.35));
    if (this.tetheredMonster) {
      this._heatRope(this.webMaterial, tetherTension);
    } else {
      this.webMaterial.color.set(0x050505);
      this.webMaterial.emissive.set(0x000000);
      this.webMaterial.emissiveIntensity = 0;
    }

    this._mid.set(
      (handPos.x + endX) * 0.5,
      (handPos.y + endY) * 0.5 - sagAmount + tetherTension * Math.sin(performance.now() * 0.05) * 0.22,
      (handPos.z + endZ) * 0.5
    );

    let prevX = handPos.x;
    let prevY = handPos.y;
    let prevZ = handPos.z;

    for (let i = 0; i < this.segments; i++) {
      const t = (i + 1) / this.segments;
      const omt = 1 - t;
      const nx = omt * omt * handPos.x + 2 * omt * t * this._mid.x + t * t * endX;
      const ny = omt * omt * handPos.y + 2 * omt * t * this._mid.y + t * t * endY;
      const nz = omt * omt * handPos.z + 2 * omt * t * this._mid.z + t * t * endZ;

      const seg = this.segmentMeshes[i];
      seg.position.set(prevX, prevY, prevZ);
      seg.lookAt(nx, ny, nz);
      const segLen = Math.hypot(nx - prevX, ny - prevY, nz - prevZ);
      seg.scale.set(1, 1, Math.max(0.01, segLen + 0.02));

      prevX = nx;
      prevY = ny;
      prevZ = nz;
    }

    this.splatMesh.position.set(endX, endY, endZ);
    this.splatMesh.visible = this.shootProgress >= 0.95;
  }
}
