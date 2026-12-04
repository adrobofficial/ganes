import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

// The main weather is clear and lasts a long time. Winter and strong wind are
// occasional events that roll in for a while, fade in/out, then clear up.
const CLEAR_MIN = 70;
const CLEAR_MAX = 120;
// Both events settle in for a proper stretch before the sky clears again.
const WINTER_MIN = 42;
const WINTER_MAX = 68;
const WIND_MIN = 40;
const WIND_MAX = 62;

const SNOW_SKY = new THREE.Color('#c9d9e6');
const COOL_SUN = new THREE.Color('#dfe9ff');

const WORLD_FOOTPRINT_CAP = 260;
const SNOW_PARTICLES = 2200;
const WIND_PARTICLES = 900;

// Soft round fade for the local snow blanket, so its square edge never shows.
function makeRadialFade() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  // alphaMap reads the green channel, so the fade has to be grayscale.
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgb(255, 255, 255)');
  grad.addColorStop(0.7, 'rgb(240, 240, 240)');
  grad.addColorStop(0.92, 'rgb(140, 140, 140)');
  grad.addColorStop(1, 'rgb(0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function makeFootprintTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
  grad.addColorStop(0, 'rgba(86, 110, 138, 0.95)');
  grad.addColorStop(0.55, 'rgba(112, 138, 164, 0.5)');
  grad.addColorStop(1, 'rgba(130, 155, 180, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(32, 32, 21, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class WeatherSystem {
  constructor(scene, world, sunLight = null, hemiLight = null, terrain = null) {
    this.scene = scene;
    this.world = world;
    this.terrain = terrain;

    this.state = 'clear';
    // The first clear spell is a little shorter so the weather shows itself
    // early in a run, then the normal long clear stretches take over.
    this.stateTimer = 50 + Math.random() * 30;
    this.announced = false;

    // Smoothed 0..1 intensities so every event fades in and out gradually.
    this.winter = 0;
    this.wind = 0;
    this.windAngle = Math.random() * Math.PI * 2;
    this.snowDepth = 0;

    this.windX = 0;
    this.windZ = 0;

    this.onEvent = null;
    this.onEventEnd = null;

    this._baseBackground = scene.background ? scene.background.clone() : new THREE.Color('#e98968');
    this._baseFogColor = scene.fog ? scene.fog.color.clone() : new THREE.Color('#e7a07c');
    this._sun = sunLight;
    this._hemi = hemiLight;
    this._baseSunIntensity = sunLight ? sunLight.intensity : 1;
    this._baseSunColor = sunLight ? sunLight.color.clone() : new THREE.Color('#ffffff');
    this._baseHemiIntensity = hemiLight ? hemiLight.intensity : 1;

    this._lastSnowPos = new THREE.Vector3(0, 0, 0);
    this._lastSnowRebuild = 0;
    this._lastCapUpdate = 0;
    this._groundTime = 0;
    this._groundNormalTick = 0;
    this._deformFrame = 0;
    this._playerPrint = new THREE.Vector3();
    this._playerPrintSide = 1;
    this._monsterPrintPos = new Map();

    this._initSnowfall();
    this._initGroundSnow();
    this._initTreeCaps();
    this._initFootprints();
  }

  // --- Setup -------------------------------------------------------------

  _initSnowfall() {
    const positions = new Float32Array(SNOW_PARTICLES * 3);
    this._snowFallSpeed = new Float32Array(SNOW_PARTICLES);
    for (let i = 0; i < SNOW_PARTICLES; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 150;
      positions[i * 3 + 1] = Math.random() * 70;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 150;
      this._snowFallSpeed[i] = 3.4 + Math.random() * 3.6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.62,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.snowPoints = new THREE.Points(geo, mat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.scene.add(this.snowPoints);

    // Wind streaks: fast, faint motes that read as gusts blowing one way.
    const wPos = new Float32Array(WIND_PARTICLES * 3);
    for (let i = 0; i < WIND_PARTICLES; i++) {
      wPos[i * 3] = (Math.random() - 0.5) * 140;
      wPos[i * 3 + 1] = Math.random() * 48;
      wPos[i * 3 + 2] = (Math.random() - 0.5) * 140;
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    const wMat = new THREE.PointsMaterial({
      color: 0xe4f2ff,
      size: 0.34,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.windPoints = new THREE.Points(wGeo, wMat);
    this.windPoints.frustumCulled = false;
    this.windPoints.visible = false;
    this.scene.add(this.windPoints);
  }

  _initGroundSnow() {
    const segments = 60;
    const size = 240;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    // Keep the plane's own grid offsets so the patch can be re-centred on the
    // player while its vertices still follow the terrain.
    const base = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      base[i * 2] = pos.getX(i);
      base[i * 2 + 1] = pos.getZ(i);
    }
    geo.userData.gridBase = base;
    this._groundWorldX = new Float32Array(pos.count);
    this._groundWorldZ = new Float32Array(pos.count);
    this._groundTerrainY = new Float32Array(pos.count);

    const mat = new THREE.MeshStandardMaterial({
      color: 0xf4f9ff,
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      alphaMap: makeRadialFade(),
    });
    this.snowGround = new THREE.Mesh(geo, mat);
    this.snowGround.renderOrder = 1;
    this.snowGround.frustumCulled = false;
    this.snowGround.visible = false;
    this.scene.add(this.snowGround);
  }

  /** Snow caps that settle on every treetop as the winter deepens. */
  _initTreeCaps() {
    const geo = new THREE.SphereGeometry(1, 8, 5);
    geo.scale(1, 0.5, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf8fcff,
      roughness: 0.9,
      metalness: 0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.treeCaps = new THREE.InstancedMesh(geo, mat, 360);
    this.treeCaps.frustumCulled = false;
    this.treeCaps.count = 0;
    this.treeCaps.visible = false;
    this.scene.add(this.treeCaps);
    this._capDummy = new THREE.Object3D();
  }

  _initFootprints() {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this._printGeo = geo;
    this._printMat = new THREE.MeshBasicMaterial({
      map: makeFootprintTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this._prints = [];
  }

  // --- Scheduling --------------------------------------------------------

  _startClear() {
    this.state = 'clear';
    this.stateTimer = CLEAR_MIN + Math.random() * (CLEAR_MAX - CLEAR_MIN);
    this.announced = false;
  }

  _startEvent() {
    this.state = Math.random() < 0.58 ? 'winter' : 'wind';
    this.stateTimer =
      this.state === 'winter'
        ? WINTER_MIN + Math.random() * (WINTER_MAX - WINTER_MIN)
        : WIND_MIN + Math.random() * (WIND_MAX - WIND_MIN);
    this.announced = false;
    if (this.state === 'wind') {
      this.windAngle = Math.random() * Math.PI * 2;
    } else {
      this.snowDepth = Math.max(this.snowDepth, 0.05);
    }
    if (this.onEvent) this.onEvent(this.state, this.stateTimer);
  }

  // --- Main update -------------------------------------------------------

  update(dt, playerPos, player = null, monsters = null) {
    if (this.state === 'clear') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        // Not every clear spell is followed by weather; sometimes it stays
        // calm and the main weather simply runs on.
        if (Math.random() < 0.62) this._startEvent();
        else this._startClear();
      }
    } else {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        const ended = this.state;
        this._startClear();
        if (this.onEventEnd) this.onEventEnd(ended);
      }
    }

    const targetWinter = this.state === 'winter' ? 1 : 0;
    const targetWind = this.state === 'wind' ? 1 : 0;
    // ~2-3 s fade so the weather is introduced gradually, not switched on.
    const k = 1 - Math.exp(-dt * 0.6);
    this.winter += (targetWinter - this.winter) * k;
    this.wind += (targetWind - this.wind) * k;

    if (this.winter > 0.04) {
      this.snowDepth = Math.min(1.5, this.snowDepth + dt * 0.05 * this.winter);
    } else {
      this.snowDepth = Math.max(0, this.snowDepth - dt * 0.06);
    }

    const gust = 24 + Math.sin(performance.now() * 0.00042) * 8;
    this.windX = Math.cos(this.windAngle) * gust * this.wind;
    this.windZ = Math.sin(this.windAngle) * gust * this.wind;

    this._groundTime += dt;
    this._updateSnowfall(dt, playerPos);
    this._updateWindMotes(dt, playerPos);
    this._updateGroundSnow(playerPos, monsters);
    this._updateFootprints(dt, playerPos, player, monsters);
    this._applyAtmosphere();

    const now = performance.now();
    if (now - this._lastCapUpdate > 220) {
      this._lastCapUpdate = now;
      this._updateTreeCaps(this.winter);
    }

    // The whole terrain goes white, not just the patch around the player.
    if (this.terrain && this.terrain.userData.setSnow) {
      this.terrain.userData.setSnow(this.winter);
    }
    if (this.world && this.world.setSnowCover) {
      this.world.setSnowCover(Math.min(1, this.winter * (0.55 + this.snowDepth * 0.3)));
    }
  }

  // --- Modifiers ---------------------------------------------------------

  get moveMult() {
    return 1 - this.winter * 0.26;
  }

  get swingMult() {
    return 1 - this.winter * 0.22;
  }

  get airControlMult() {
    return 1 - this.winter * 0.18;
  }

  get growthMult() {
    return 1 - this.winter * 0.62;
  }

  get fogMult() {
    return 1 + this.winter * 1.35;
  }

  get label() {
    if (this.state === 'winter') return `SNOWFALL · ${Math.max(0, Math.ceil(this.stateTimer))}s`;
    if (this.state === 'wind') return `STRONG WIND · ${Math.max(0, Math.ceil(this.stateTimer))}s`;
    return 'CLEAR SKIES';
  }

  // --- Visuals -----------------------------------------------------------

  _updateSnowfall(dt, playerPos) {
    const amount = this.winter;
    this.snowPoints.visible = amount > 0.01;
    this.snowPoints.material.opacity = amount;
    if (!this.snowPoints.visible) return;

    const attr = this.snowPoints.geometry.attributes.position;
    const arr = attr.array;
    const half = 75;
    for (let i = 0; i < SNOW_PARTICLES; i++) {
      const idx = i * 3;
      arr[idx] += (this.windX * 0.35 + 1.4) * dt;
      arr[idx + 1] -= this._snowFallSpeed[i] * dt;
      arr[idx + 2] += this.windZ * 0.35 * dt;

      let dx = arr[idx] - playerPos.x;
      let dy = arr[idx + 1] - playerPos.y;
      let dz = arr[idx + 2] - playerPos.z;
      if (dx > half) arr[idx] -= half * 2;
      else if (dx < -half) arr[idx] += half * 2;
      if (dz > half) arr[idx + 2] -= half * 2;
      else if (dz < -half) arr[idx + 2] += half * 2;
      if (dy < -18) arr[idx + 1] += 64;
      else if (dy > 52) arr[idx + 1] -= 64;
    }
    attr.needsUpdate = true;
  }

  _updateWindMotes(dt, playerPos) {
    const amount = this.wind;
    this.windPoints.visible = amount > 0.02;
    this.windPoints.material.opacity = amount * 0.55;
    if (!this.windPoints.visible) return;

    const attr = this.windPoints.geometry.attributes.position;
    const arr = attr.array;
    const half = 70;
    const push = 46 * amount;
    const dxW = Math.cos(this.windAngle) * push * dt;
    const dzW = Math.sin(this.windAngle) * push * dt;
    for (let i = 0; i < WIND_PARTICLES; i++) {
      const idx = i * 3;
      arr[idx] += dxW;
      arr[idx + 2] += dzW;
      arr[idx + 1] += Math.sin(performance.now() * 0.002 + i) * 0.6 * dt;

      let dx = arr[idx] - playerPos.x;
      let dz = arr[idx + 2] - playerPos.z;
      if (dx > half) arr[idx] -= half * 2;
      else if (dx < -half) arr[idx] += half * 2;
      if (dz > half) arr[idx + 2] -= half * 2;
      else if (dz < -half) arr[idx + 2] += half * 2;
      let dy = arr[idx + 1] - playerPos.y;
      if (dy < -10) arr[idx + 1] += 50;
      else if (dy > 40) arr[idx + 1] -= 50;
    }
    attr.needsUpdate = true;
  }

  _rebuildGroundSnow(playerPos) {
    const geo = this.snowGround.geometry;
    const pos = geo.attributes.position;
    const base = geo.userData.gridBase;
    for (let i = 0; i < pos.count; i++) {
      const x = playerPos.x + base[i * 2];
      const z = playerPos.z + base[i * 2 + 1];
      this._groundWorldX[i] = x;
      this._groundWorldZ[i] = z;
      this._groundTerrainY[i] = getTerrainHeight(x, z);
      pos.setX(i, x);
      pos.setZ(i, z);
    }
  }

  _updateGroundSnow(playerPos, monsters) {
    const visible = this.winter > 0.02;
    this.snowGround.visible = visible;
    this.snowGround.material.opacity = Math.min(0.95, this.winter * 0.98);
    if (!visible) return;

    const now = performance.now();
    const moved =
      Math.hypot(playerPos.x - this._lastSnowPos.x, playerPos.z - this._lastSnowPos.z) > 8;
    if (moved || now - this._lastSnowRebuild > 420) {
      this._lastSnowRebuild = now;
      this._lastSnowPos.copy(playerPos);
      this._rebuildGroundSnow(playerPos);
    }

    // The deformation is half-rate: it still reads as soft snow at 30 fps and
    // halves the per-frame vertex work.
    this._deformFrame = (this._deformFrame + 1) % 2;
    if (this._deformFrame === 1) return;

    // The blanket behaves like deep snow: it dips under the player's feet and
    // under the giants' bodies, and gets a little uneven as it settles.
    const geo = this.snowGround.geometry;
    const pos = geo.attributes.position;
    const depth = 0.14 + this.snowDepth * 0.85;
    const compact = 0.3 + this.snowDepth * 0.45;
    const px = playerPos.x;
    const pz = playerPos.z;
    const playerRadius = 2.7;
    const list = monsters || [];
    for (let i = 0; i < pos.count; i++) {
      const x = this._groundWorldX[i];
      const z = this._groundWorldZ[i];
      let dip = 0;

      const dpx = x - px;
      const dpz = z - pz;
      if (Math.abs(dpx) < playerRadius && Math.abs(dpz) < playerRadius) {
        const d = Math.hypot(dpx, dpz);
        if (d < playerRadius) {
          const k = 1 - d / playerRadius;
          dip += k * k * compact;
        }
      }

      for (let mi = 0; mi < list.length; mi++) {
        const mon = list[mi];
        if (!mon || mon.dead || !mon.pos) continue;
        const r = Math.max(4, (mon.radius || 6) * 0.85);
        const dx = x - mon.pos.x;
        const dz = z - mon.pos.z;
        if (Math.abs(dx) > r || Math.abs(dz) > r) continue;
        const d = Math.hypot(dx, dz);
        if (d < r) {
          const k = 1 - d / r;
          dip += k * k * compact * 1.4;
        }
      }

      const ripple =
        Math.sin(x * 0.37 + this._groundTime * 0.5) * Math.cos(z * 0.33) * 0.05;
      pos.setY(i, this._groundTerrainY[i] + depth - dip + ripple);
    }
    pos.needsUpdate = true;
    this._groundNormalTick = (this._groundNormalTick + 1) % 8;
    if (this._groundNormalTick === 0) geo.computeVertexNormals();
  }

  _updateTreeCaps(amount) {
    this.treeCaps.visible = amount > 0.03;
    this.treeCaps.material.opacity = Math.min(0.95, amount);
    if (!this.treeCaps.visible) {
      if (this.treeCaps.count !== 0) this.treeCaps.count = 0;
      return;
    }

    const dummy = this._capDummy;
    const max = this.treeCaps.instanceMatrix.count;
    const trees = (this.world && this.world.trees) || [];
    let n = 0;

    const addCap = (tree) => {
      if (!tree || !tree.alive || n >= max) return;
      const g = tree.growAnim == null ? 1 : tree.growAnim;
      if (g < 0.45) return;
      const h = tree.height || 42;
      const r = h * 0.2 * g;
      dummy.position.set(tree.x, tree.y + h * 0.84 * g, tree.z);
      dummy.rotation.set(0, tree.rotY || 0, 0);
      dummy.scale.set(r, h * 0.075 * g + 0.3, r * 0.92);
      dummy.updateMatrix();
      this.treeCaps.setMatrixAt(n++, dummy.matrix);
    };

    for (let i = 0; i < trees.length; i++) addCap(trees[i]);
    if (this.world && this.world.mainTree) addCap(this.world.mainTree);

    this.treeCaps.count = n;
    this.treeCaps.instanceMatrix.needsUpdate = true;
  }

  _addPrint(x, z, size, rotY, opacity = 0.72) {
    if (this._prints.length >= WORLD_FOOTPRINT_CAP) {
      const old = this._prints.shift();
      this.scene.remove(old);
    }
    // One shared material: no per-print clone, so footprints stay cheap even
    // after hundreds of steps.
    const mesh = new THREE.Mesh(this._printGeo, this._printMat);
    void opacity;
    mesh.position.set(x, getTerrainHeight(x, z) + 0.16 + this.snowDepth * 0.85, z);
    mesh.rotation.y = rotY;
    mesh.scale.set(size, 1, size * 1.32);
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this._prints.push(mesh);
  }

  _clearPrints() {
    for (const p of this._prints) this.scene.remove(p);
    this._prints.length = 0;
  }

  _updateFootprints(dt, playerPos, player, monsters) {
    if (this.winter < 0.22) {
      if (this._prints.length > 0) this._clearPrints();
      this._playerPrint.copy(playerPos);
      return;
    }

    // Player prints, alternating left/right of the walk direction.
    const grounded = !player || player.isGrounded;
    const speed = player && player.velocity ? Math.hypot(player.velocity.x, player.velocity.z) : 0;
    const stepDist = grounded ? Math.hypot(playerPos.x - this._playerPrint.x, playerPos.z - this._playerPrint.z) : 0;
    if (grounded && speed > 2.5 && stepDist > 2.1) {
      const dirX = player.velocity.x / (speed || 1);
      const dirZ = player.velocity.z / (speed || 1);
      const sideX = dirZ;
      const sideZ = -dirX;
      this._playerPrint.copy(playerPos);
      this._playerPrintSide *= -1;
      const offset = 0.75 * this._playerPrintSide;
      this._addPrint(
        playerPos.x + sideX * offset,
        playerPos.z + sideZ * offset,
        1.7,
        Math.atan2(dirX, dirZ),
        0.62
      );
    }

    // Giant tracks.
    if (monsters) {
      for (let i = 0; i < monsters.length; i++) {
        const m = monsters[i];
        if (!m || m.dead || !m.pos) continue;
        const last = this._monsterPrintPos.get(m.id);
        if (!last) {
          this._monsterPrintPos.set(m.id, new THREE.Vector3(m.pos.x, m.pos.y, m.pos.z));
          continue;
        }
        const d = Math.hypot(m.pos.x - last.x, m.pos.z - last.z);
        if (d > Math.max(5, (m.radius || 6) * 0.8)) {
          last.copy(m.pos);
          const size = Math.max(3.4, (m.radius || 6) * 1.05);
          const yaw = m.yaw || 0;
          this._addPrint(m.pos.x, m.pos.z, size, yaw + Math.PI * 0.5, 0.8);
        }
      }
    }
  }

  _applyAtmosphere() {
    const w = this.winter;
    const scene = this.scene;
    if (scene.background && scene.background.isColor) {
      scene.background.copy(this._baseBackground).lerp(SNOW_SKY, w * 0.9);
    }
    if (scene.fog && scene.fog.color) {
      scene.fog.color.copy(this._baseFogColor).lerp(SNOW_SKY, w * 0.9);
    }
    if (this._sun) {
      this._sun.intensity = this._baseSunIntensity * (1 - w * 0.32);
      this._sun.color.copy(this._baseSunColor).lerp(COOL_SUN, w * 0.85);
    }
    if (this._hemi) {
      this._hemi.intensity = this._baseHemiIntensity * (1 + w * 0.3);
    }
  }
}
