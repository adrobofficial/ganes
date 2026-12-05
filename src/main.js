import * as THREE from 'three';
import { createTerrain, getTerrainHeight } from './terrain.js';
import { ForestHealthSystem } from './forestHealth.js?v=trees3';
import { ForestWorld } from './world.js?v=grow5';
import { MonsterManager } from './monsters.js?v=strain1';
import { WebSystem } from './web.js?v=phys1';
import { PlayerController } from './player.js';
import { ThirdPersonCamera } from './camera.js';
import { SpeedEffects } from './effects.js';
import { WildlifeManager } from './animals.js';
import {
  ProgressionSystem,
  POINT_REWARDS,
} from './progression.js?v=trees1';
import { Minimap } from './minimap.js';
import { createMarsBiodome } from './biodome.js?v=dome2';
import { GameAudio } from './audio.js?v=polish1';
import { WeatherSystem } from './weather.js?v=w4';
import { TutorialSystem } from './tutorial.js?v=tut7';
import { TutorialLevel } from './tutorialLevel.js?v=tut7';

window.__gameModuleLoaded = true;

const canvas = document.getElementById('game-canvas');
const speedCanvas = document.getElementById('speed-lines-canvas');
const crosshairEl = document.getElementById('crosshair');
const speedValueEl = document.getElementById('speed-value');
const swingStatusEl = document.getElementById('swing-status');
const plantStatusEl = document.getElementById('plant-status');
const tetherStatusEl = document.getElementById('tether-status');
const weatherChipEl = document.getElementById('weather-chip');
const weatherVignetteEl = document.getElementById('weather-vignette');
const overlayEl = document.getElementById('overlay');
const overlaySubtitleEl = document.getElementById('overlay-subtitle');
const loadingWrapEl = document.getElementById('loading-wrap');
const loadingBarEl = document.getElementById('loading-bar');
const playBtn = document.getElementById('play-btn');
const deathScreenEl = document.getElementById('death-screen');
const deathDetailEl = document.getElementById('death-detail');
const deathRetryEl = document.getElementById('death-retry');
const lockHintEl = document.getElementById('lock-hint');

// Forest Health, Wave, Points & Ability UI
const oxygenPctEl = document.getElementById('oxygen-pct');
const oxygenFillEl = document.getElementById('oxygen-fill');
const oxygenGhostEl = document.getElementById('oxygen-ghost');
const oxygenTrackEl = document.getElementById('oxygen-track');
const oxygenLabelEl = document.getElementById('oxygen-label');
const treeQuotaEl = document.getElementById('tree-quota');
const treeHaveEl = document.getElementById('tree-have');
const treeNeedEl = document.getElementById('tree-need');
const treeGrowEl = document.getElementById('tree-grow');
const plantCoolEl = document.getElementById('plant-cool');
const plantCoolNumEl = document.getElementById('plant-cool-num');
const treeQuotaStatusEl = document.getElementById('tree-quota-status');
const plantPromptEl = document.getElementById('plant-prompt');
const plantHintNoteEl = document.getElementById('plant-hint-note');
const waveNumberEl = document.getElementById('wave-number');
const waveDetailEl = document.getElementById('wave-detail');
const waveAnnounceEl = document.getElementById('wave-announce');
const waveAnnounceTitleEl = document.getElementById('wave-announce-title');
const waveAnnounceSubEl = document.getElementById('wave-announce-sub');
const rewardOverlayEl = document.getElementById('reward-overlay');
const rewardKickerEl = document.getElementById('reward-kicker');
const rewardCardsEl = document.getElementById('reward-cards');
const offscreenMarkersEl = document.getElementById('offscreen-markers');

// Off-screen monster chevrons
const offscreenMarkers = new Map();
const _markerWorld = new THREE.Vector3();
const _markerNdc = new THREE.Vector3();
const _markerCamDir = new THREE.Vector3();

function _ensureOffscreenMarker(id) {
  let el = offscreenMarkers.get(id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'offscreen-marker';
    offscreenMarkersEl.appendChild(el);
    offscreenMarkers.set(id, el);
  }
  return el;
}

function hideOffscreenMarkers() {
  for (const el of offscreenMarkers.values()) el.style.opacity = '0';
}

/**
 * Edge chevrons for monsters outside the camera view. They stay tiny and
 * semi-transparent so they never cover the action, and turn amber for
 * monsters that are already tethered or tied down.
 */
function updateOffscreenMarkers() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const cx = width / 2;
  const cy = height / 2;
  const margin = 46;
  const halfW = Math.max(40, cx - margin);
  const halfH = Math.max(40, cy - margin);
  camera.getWorldDirection(_markerCamDir);

  const live = new Set();
  for (let i = 0; i < monsters.monsters.length; i++) {
    const m = monsters.monsters[i];
    if (!m || m.dead || !m.model || m.model.visible === false) continue;
    live.add(m.id);

    _markerWorld.set(m.pos.x, m.pos.y + (m.height || 10) * 0.55, m.pos.z);
    const toX = _markerWorld.x - camera.position.x;
    const toY = _markerWorld.y - camera.position.y;
    const toZ = _markerWorld.z - camera.position.z;
    const behind = toX * _markerCamDir.x + toY * _markerCamDir.y + toZ * _markerCamDir.z <= 0;
    _markerNdc.copy(_markerWorld).project(camera);

    const el = _ensureOffscreenMarker(m.id);
    const onScreen =
      !behind &&
      _markerNdc.z > -1 &&
      _markerNdc.z < 1 &&
      Math.abs(_markerNdc.x) < 0.93 &&
      Math.abs(_markerNdc.y) < 0.9;
    if (onScreen) {
      el.style.opacity = '0';
      continue;
    }

    // Screen-space direction from the center toward the monster (y points down).
    let dx = (behind ? -_markerNdc.x : _markerNdc.x) * cx;
    let dy = -(behind ? -_markerNdc.y : _markerNdc.y) * cy;
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = -1;
    const k = Math.min(halfW / Math.max(1e-3, Math.abs(dx)), halfH / Math.max(1e-3, Math.abs(dy)));
    const px = cx + dx * k;
    const py = cy + dy * k;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;

    const bound = !!(m.tetheredToPlayer || (m.restrained && m.restrained.active));
    el.classList.toggle('bound', bound);
    el.style.left = `${px.toFixed(1)}px`;
    el.style.top = `${py.toFixed(1)}px`;
    el.style.transform = `translate(-50%, -50%) rotate(${angle.toFixed(1)}deg)`;
    el.style.opacity = bound ? '0.7' : '0.95';
  }

  for (const [id, el] of offscreenMarkers) {
    if (!live.has(id)) {
      el.remove();
      offscreenMarkers.delete(id);
    }
  }
}

// Renderer
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

// Scene & Martian atmosphere. Light haze so the dome and desert stay readable.
const scene = new THREE.Scene();
scene.background = new THREE.Color('#e98968');
scene.fog = new THREE.FogExp2('#e7a07c', 0.00042);

// Camera
const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.35, 12000);
const thirdPersonCam = new ThirdPersonCamera(camera);

// Lighting
const hemiLight = new THREE.HemisphereLight(0xffc7a4, 0x3d4e34, 0.78);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffc48a, 1.72);
sunLight.position.set(80, 140, 60);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 360;
const shadowExtent = 95;
sunLight.shadow.camera.left = -shadowExtent;
sunLight.shadow.camera.right = shadowExtent;
sunLight.shadow.camera.top = shadowExtent;
sunLight.shadow.camera.bottom = -shadowExtent;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);
scene.add(sunLight.target);

// Terrain & Systems
const terrain = createTerrain();
scene.add(terrain);
createMarsBiodome(scene, renderer);

const progression = new ProgressionSystem();
const healthSystem = new ForestHealthSystem();
const world = new ForestWorld(scene, healthSystem);
const monsters = new MonsterManager(scene, world, healthSystem);
const wildlife = new WildlifeManager(scene, world);
const webSystem = new WebSystem(scene, world);
const player = new PlayerController(scene, world, webSystem);
const effects = new SpeedEffects(scene, speedCanvas);
const minimap = new Minimap(document.getElementById('minimap-canvas'));
const gameAudio = new GameAudio();

// Weather events: snow and strong wind roll in for a while, the clear sky is
// the main weather and lasts much longer.
const weather = new WeatherSystem(scene, world, sunLight, hemiLight, terrain);

// First load always starts in the tutorial clearing: a quiet arena with four
// trees, a glowing marker and a harmless giant. Only after the lesson does the
// real forest with waves and oxygen begin.
const tutorialLevel = new TutorialLevel(scene, world);
const tutorial = new TutorialSystem(monsters, tutorialLevel);
tutorial.onFinish = () => {
  progression.markTutorialDone();
  document.body.classList.remove('tutorial-mode');
  monsters.handOffTutorialGiant();
  monsters.startFirstWaveCountdown();
  gameAudio.growChime();
  gameAudio.rewardPick();
  showAlert('Tutorial complete — the forest is yours.', 'info', 3000);
};
weather.onEvent = (state, duration) => {
  if (state === 'winter') {
    gameAudio.snowArrive();
    showAlert(`Snowfall rolls in for ${Math.round(duration)}s — trees and movement slow down.`, 'info', 3200);
  } else {
    gameAudio.windArrive();
    showAlert('A strong wind rises — it pushes your swing.', 'info', 3200);
  }
};
weather.onEventEnd = (state) => {
  gameAudio.weatherFade(state);
  showAlert(state === 'wind' ? 'The wind dies down.' : 'The snow eases off.', 'info', 2200);
};

// Tree Planting 3D Preview Ring + Ghost Trunk
const plantPreviewGroup = new THREE.Group();
const previewRingGeo = new THREE.RingGeometry(1.8, 2.35, 32);
previewRingGeo.rotateX(-Math.PI / 2);
const previewMat = new THREE.MeshBasicMaterial({
  color: 0x4eff7a,
  transparent: true,
  opacity: 0.72,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const previewRing = new THREE.Mesh(previewRingGeo, previewMat);
const previewTrunk = new THREE.Mesh(
  new THREE.CylinderGeometry(0.45, 0.65, 5.5, 10),
  previewMat
);
previewTrunk.position.y = 2.75;
plantPreviewGroup.add(previewRing);
plantPreviewGroup.add(previewTrunk);
plantPreviewGroup.visible = false;
scene.add(plantPreviewGroup);

// Web Explosion Visual Shockwave Ring
const explosionRingGeo = new THREE.RingGeometry(1.0, 2.6, 36);
explosionRingGeo.rotateX(-Math.PI / 2);
const explosionRingMat = new THREE.MeshBasicMaterial({
  color: 0x0a0a0a,
  transparent: true,
  opacity: 0.85,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const explosionRing = new THREE.Mesh(explosionRingGeo, explosionRingMat);
explosionRing.visible = false;
scene.add(explosionRing);
let explosionAnim = 0;

// State
let plantCooldownTimer = 0;
let secondsSincePlant = 0;
let plantHintUrgent = false;
let webShotCooldownTimer = 0;
let isPlaying = false;
let assetsReady = false;
let gameOver = false;
let rewardOpen = false;
let rewardPicking = false;
let announceTimer = null;
const _camForwardTmp = new THREE.Vector3();

function canAffordPlant() {
  return plantCooldownTimer <= 0;
}

// Alert toasts
const toastStackEl = document.getElementById('toast-stack');
function showAlert(msg, type = 'warn', duration = 2200) {
  gameAudio.alert(type);
  if (!toastStackEl) return;
  const toast = document.createElement('div');
  toast.className = `dopamine-toast ${type === 'info' ? 'good' : 'bad'}`;
  toast.textContent = msg;
  toastStackEl.prepend(toast);
  while (toastStackEl.children.length > 4) toastStackEl.lastChild.remove();
  requestAnimationFrame(() => toast.classList.add('in'));
  setTimeout(() => {
    toast.classList.add('out');
    setTimeout(() => toast.remove(), 320);
  }, duration);
}

progression.onMilestone = (msg) => {
  showAlert(msg, 'info', 4200);
};

// Every award gets an audible reward: the blip climbs with the combo ladder
// and a small fanfare marks each new combo step.
progression.onPointsEarned = (total, _reason, _mult, comboCount) => {
  gameAudio.points(total, comboCount);
  if (comboCount >= 2) gameAudio.combo(comboCount);
};

function announceWave(wave, count) {
  waveAnnounceTitleEl.textContent = `WAVE ${wave}`;
  waveAnnounceSubEl.textContent = `${count} MONSTERS INCOMING`;
  waveAnnounceEl.classList.remove('hidden', 'play');
  void waveAnnounceEl.offsetWidth;
  waveAnnounceEl.classList.add('play');
  gameAudio.wave();
  waveNumberEl.classList.remove('wave-pop');
  void waveNumberEl.offsetWidth;
  waveNumberEl.classList.add('wave-pop');
  if (announceTimer) clearTimeout(announceTimer);
  announceTimer = setTimeout(() => waveAnnounceEl.classList.add('hidden'), 2600);
}

function formatStat(value) {
  if (!Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1).replace(/\.0$/, '');
}

// Shows exactly what the pick changes: the stat before the pick, then after.
function rewardStatHtml(card) {
  if (card.before == null || card.after == null) return '';
  const unit = card.statUnit || '';
  return `<span class="reward-stat">
      <span class="reward-stat-level">${card.levelLabel}</span>
      <span class="reward-stat-values"><b>${formatStat(card.before)}${unit}</b><i>→</i><b class="next">${formatStat(card.after)}${unit}</b></span>
    </span>`;
}

function rewardPipsHtml(card) {
  if (!card.maxLevel) return '';
  // Pips show the level the upgrade is at right now, plus one glowing pip for
  // the level this pick would add — the card never looks already upgraded.
  const owned = card.fromLevel != null ? card.fromLevel : Math.max(0, card.level - 1);
  const pips = [];
  for (let i = 1; i <= card.maxLevel; i++) {
    // A rare or epic card can add several levels at once, so every pip it
    // would fill glows as "next" instead of just one.
    const cls = i <= owned ? ' on' : i <= card.level ? ' next' : '';
    pips.push(`<span class="reward-pip${cls}"></span>`);
  }
  return `<span class="reward-pips" aria-hidden="true">${pips.join('')}</span>`;
}

function openReward(wave) {
  const cards = progression.rollRewardCards(wave);
  if (!cards || cards.length === 0) {
    rewardOpen = false;
    rewardPicking = false;
    monsters.beginNextCountdown(5);
    return;
  }

  rewardOpen = true;
  rewardPicking = false;
  resetInputs();
  if (webSystem.isAttached) webSystem.release();
  if (document.pointerLockElement === canvas) document.exitPointerLock();

  rewardKickerEl.textContent = `WAVE ${wave} CLEARED`;
  rewardCardsEl.innerHTML = '';
  cards.forEach((card, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `reward-card rarity-${card.rarity}`;
    btn.style.animationDelay = `${0.18 + index * 0.12}s`;
    btn.style.setProperty('--card-accent', card.accent);
    btn.innerHTML = `
      <span class="reward-badge">${card.rarity.toUpperCase()}</span>
      <img class="reward-art" src="assets/icons/${card.id}.svg" alt="" />
      <span class="reward-cat">${card.category}</span>
      <span class="reward-name">${card.name}</span>
      <span class="reward-desc">${card.desc}</span>
      <span class="reward-effect">${card.effect}</span>
      ${rewardStatHtml(card)}
      ${rewardPipsHtml(card)}
    `;
    btn.addEventListener('click', () => pickReward(card, btn));
    btn.addEventListener('mouseenter', () => gameAudio.rewardHover());
    rewardCardsEl.appendChild(btn);
  });

  rewardOverlayEl.classList.remove('hidden');
  requestAnimationFrame(() => rewardOverlayEl.classList.add('show'));
  gameAudio.rewardOpen();
}

function pickReward(card, btn) {
  if (!rewardOpen || rewardPicking) return;
  rewardPicking = true;
  progression.applyReward(card);
  if (card.kind === 'bonus') {
    if (card.bonusType === 'healTrees') {
      if (healthSystem.mainTree && healthSystem.mainTree.alive) {
        healthSystem.mainTree.health = Math.min(
          healthSystem.mainTree.maxHealth,
          healthSystem.mainTree.health + healthSystem.mainTree.maxHealth * 0.35
        );
      }
      for (const t of healthSystem.trees) {
        if (t.alive) {
          t.health = Math.min(t.maxHealth, t.health + t.maxHealth * 0.35);
        }
      }
    } else if (card.bonusType === 'resetPlantCooldown') {
      plantCooldownTimer = 0;
      if (healthSystem.mainTree && healthSystem.mainTree.alive) {
        healthSystem.mainTree.health = Math.min(
          healthSystem.mainTree.maxHealth,
          healthSystem.mainTree.health + healthSystem.mainTree.maxHealth * 0.25
        );
      }
    }
  }
  gameAudio.rewardPick();
  healthSystem.applyTreeHealthUpgrade(progression.getModifiers().normalTreeHpMult);
  btn.classList.add('picked');
  rewardCardsEl.querySelectorAll('.reward-card').forEach((el) => {
    if (el !== btn) el.classList.add('discarded');
  });
  setTimeout(() => {
    rewardOverlayEl.classList.remove('show');
    rewardOverlayEl.classList.add('hidden');
    rewardOpen = false;
    rewardPicking = false;
    monsters.beginNextCountdown(5);
    if (!gameOver && assetsReady) canvas.requestPointerLock();
  }, 720);
}

// Connect Health & Wave Callbacks
let lastNormalTreeAlert = 0;
healthSystem.onTreeDestroyed = (tree, source) => {
  world.onTreeDestroyed(tree);
  // A planted tree that falls leaves the save as well, so a reload does not
  // grow back a forest the giants already destroyed.
  if (tree && tree.isPlanted) progression.forgetPlantedTree(tree);
  if (source === 'restraint') {
    showAlert('The anchor tree is falling. Ropes are going with it.', 'warn', 2600);
    gameAudio.treeFall();
  } else {
    const now = performance.now();
    if (now - lastNormalTreeAlert > 3000) {
      lastNormalTreeAlert = now;
      showAlert('A forest tree was destroyed!', 'warn', 2000);
    }
    gameAudio.treeFall();
  }
};

healthSystem.onTreeDamaged = (tree) => {
  if (!tree || tree.isMainTree || !tree.alive || tree.lowWarned) return;
  if (tree.maxHealth <= 0 || tree.health / tree.maxHealth > 0.34) return;
  tree.lowWarned = true;
  showAlert('A tree is close to falling.', 'warn', 2000);
};

healthSystem.onOxygenCritical = () => {
  showAlert('Oxygen is failing. Plant trees before the forest dies.', 'warn', 3200);
  gameAudio.oxygenWarn();
};

monsters.onPhase = (phase) => {
  if (phase === 'pressure') showAlert('Another group is moving in.', 'warn', 1800);
  else if (phase === 'final') showAlert('Final threat incoming.', 'warn', 1800);
  else if (phase === 'clear') showAlert('The forest can breathe.', 'info', 1600);
};

monsters.onRopeBroken = (_monster, x, y, z) => {
  webSystem.pulseSnap(x, y, z);
  gameAudio.ropeSnap();
  showAlert('A rope snapped.', 'warn', 1400);
};

monsters.onWaveStarted = (wave, count) => {
  progression.setWave(wave);
  announceWave(wave, count);
};

monsters.onWaveCleared = (wave) => {
  progression.completeWave(wave);
  gameAudio.waveCleared();
  openReward(wave);
};

const boomCalloutEl = document.getElementById('boom-callout');
monsters.onUfoExploded = () => {
  if (boomCalloutEl) {
    boomCalloutEl.classList.remove('play');
    void boomCalloutEl.offsetWidth;
    boomCalloutEl.classList.add('play');
  }
  gameAudio.boom();
  thirdPersonCam.kick(1.4);
};

// Clean bind: the ropes let go all at once and the giant bursts into chunks.
monsters.onSnapBurst = (m, power) => {
  gameAudio.snapBurst(power);
  webSystem.pulseSnap(m.pos.x, m.pos.y + m.height * 0.4, m.pos.z);
  thirdPersonCam.kick(m.isStrong ? 1.1 + power * 0.4 : 0.45);
  progression.awardPoints(POINT_REWARDS.cleanBind, 'Clean Bind');
};

monsters.onMonsterSubdued = (m) => {
  gameAudio.monsterDown(progression.comboCount);
  const pts = m.isStrong ? POINT_REWARDS.defeatStrongMonster : POINT_REWARDS.defeatNormalMonster;
  progression.awardPoints(pts, m.isStrong ? 'Strong Monster Defeated' : 'Monster Defeated');
  if (m.targetTree && m.targetTree.alive && m.targetTree.health < m.targetTree.maxHealth * 0.55) {
    progression.awardPoints(POINT_REWARDS.saveTree, 'Tree Saved!');
  }
};

monsters.onTreeAttacked = () => {
  gameAudio.treeHit();
};

monsters.onMonsterFreed = () => {
  showAlert('A restrained monster broke free!', 'warn', 2200);
};

function showDeathScreen(detail) {
  if (gameOver) return;
  gameOver = true;
  rewardOpen = false;
  rewardPicking = false;
  rewardOverlayEl.classList.remove('show');
  rewardOverlayEl.classList.add('hidden');
  overlayEl.classList.add('hidden');
  deathDetailEl.textContent = detail;
  deathScreenEl.classList.remove('hidden');
  deathScreenEl.setAttribute('aria-hidden', 'false');
  if (document.pointerLockElement) document.exitPointerLock();
  gameAudio.death();
}

healthSystem.onForestCollapsed = () => {
  showDeathScreen(`The trees died in wave ${monsters.wave}. You can try again.`);
};

// Input State
const input = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  shift: false,
  jumpPressed: false,
};

function resetInputs() {
  input.forward = false;
  input.backward = false;
  input.left = false;
  input.right = false;
  input.shift = false;
  input.jumpPressed = false;
}

function getPlantTargetCoords() {
  const mods = progression.getModifiers();
  camera.getWorldDirection(_camForwardTmp);
  _camForwardTmp.y = 0;
  if (_camForwardTmp.lengthSq() < 1e-5) {
    _camForwardTmp.set(0, 0, -1);
  } else {
    _camForwardTmp.normalize();
  }
  return {
    x: player.root.position.x + _camForwardTmp.x * mods.plantRange,
    z: player.root.position.z + _camForwardTmp.z * mods.plantRange,
  };
}

/** Grows the trees the save remembers back into the forest after a reload. */
function restoreSavedTrees() {
  const list = progression.plantedTrees;
  if (!list || list.length === 0) return;
  const mods = progression.getModifiers();
  for (let i = 0; i < list.length; i++) {
    const saved = list[i];
    const tree = world.plantTree(saved.x, saved.z, mods, !!saved.a, saved.h);
    if (!tree) continue;
    // A loaded forest stands at full size: without this every restored tree
    // would start as a sapling and starve the oxygen bar right after load.
    tree.growAnim = 1;
  }
}

function tryPlantTree(isAncientSeed = false) {
  const mods = progression.getModifiers();
  if (!isAncientSeed && plantCooldownTimer > 0) {
    showAlert(`Planting cooldown: ${plantCooldownTimer.toFixed(1)}s`, 'warn', 1400);
    return false;
  }
  const { x, z } = getPlantTargetCoords();
  const check = world.validatePlantPosition(x, z, isAncientSeed ? null : canAffordPlant);
  if (!check.valid) {
    showAlert('You cannot plant here — too many trees nearby', 'warn', 1600);
    return false;
  }

  const planted = world.plantTree(x, z, mods, isAncientSeed);
  if (planted) progression.recordPlantedTree(planted, isAncientSeed);
  if (!isAncientSeed) {
    plantCooldownTimer = mods.plantCooldown;
    secondsSincePlant = 0;
    progression.awardPoints(POINT_REWARDS.plantTree, 'Tree Planted', { countCombo: false });
    showAlert('Tree planted — the canopy boosts swinging and webs', 'info', 2000);
    gameAudio.plant();
  }
  return true;
}

let tetherHold = false;

function restrainedCap(mods) {
  return mods.maxRestrainedMonsters;
}

function anchorTetheredMonster() {
  const monster = webSystem.tetheredMonster;
  if (!monster) return;

  const mods = progression.getModifiers();
  const ropesOnIt = monster.restrained.ropes ? monster.restrained.ropes.length : 0;
  const alreadyTied = ropesOnIt > 0;
  if (!alreadyTied && monsters.getRestrainedCount() >= restrainedCap(mods)) {
    monsters.setTetheredToPlayer(monster, false);
    webSystem.clearMonsterTether();
    showAlert(`Max restrained limit (${restrainedCap(mods)})!`, 'warn', 2000);
    return;
  }

  const anchorInfo = webSystem.findRestraintAnchor(camera, monster);
  if (!anchorInfo || anchorInfo.type === 'none' || !anchorInfo.pos) {
    showAlert('Aim at the ground and click', 'warn', 1200);
    return;
  }
  const ropeCap = mods.ropeCapacity || 2;
  const need = monster.tiesNeeded || 2;
  const rope = monsters.restrainMonster(monster, anchorInfo.pos, anchorInfo.tree, mods, {
    bone: webSystem.tetherBone,
    local: webSystem.tetherLocal,
  });
  if (!rope) {
    monsters.setTetheredToPlayer(monster, false);
    webSystem.clearMonsterTether();
    showAlert(
      ropeCap < need
        ? `All ${ropeCap} ropes out — this one needs ${need}. Upgrade Rope Capacity!`
        : `This one already has all ${need} ropes!`,
      'warn',
      1800
    );
    return;
  }
  if (!rope.justAdded) {
    webSystem.clearMonsterTether();
    return;
  }
  rope.justAdded = false;
  webSystem.addRestraintWeb(monster, rope);
  webSystem.clearMonsterTether();
  gameAudio.pin();

  if (!monster.hasRewardedRestraint) {
    monster.hasRewardedRestraint = true;
    progression.awardPoints(POINT_REWARDS.restrainMonster, 'Monster Restrained');
    progression.recordRestraint();
  }

  const missing = Math.max(0, need - monster.tieCount);
  const ropeState =
    missing > 0
      ? ropeCap < need
        ? `Your ${ropeCap} ropes cannot hold ${need} — they will snap. Upgrade Rope Capacity!`
        : `Tie ${missing} more to wear it down.`
      : 'All ropes set — it is breaking.';
  const where = anchorInfo.type === 'tree' ? 'Rope tied to a tree.' : 'Staked to the ground.';
  showAlert(`${where} (${monster.tieCount}/${need} ropes) ${ropeState}`, 'info', 2200);
}

window.addEventListener('keydown', (e) => {
  if (!isPlaying || gameOver || rewardOpen) return;

  switch (e.code) {
    case 'KeyW':
    case 'ArrowUp':
      input.forward = true;
      break;
    case 'KeyS':
    case 'ArrowDown':
      input.backward = true;
      break;
    case 'KeyA':
    case 'ArrowLeft':
      input.left = true;
      break;
    case 'KeyD':
    case 'ArrowRight':
      input.right = true;
      break;
    case 'ShiftLeft':
    case 'ShiftRight':
      input.shift = true;
      break;
    case 'Space':
      if (!e.repeat) input.jumpPressed = true;
      e.preventDefault();
      break;
    case 'KeyF':
      // Planting is part of the real forest, not the tutorial lesson.
      if (!e.repeat && !tutorial.active) tryPlantTree(false);
      break;
  }
});

window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'KeyW':
    case 'ArrowUp':
      input.forward = false;
      break;
    case 'KeyS':
    case 'ArrowDown':
      input.backward = false;
      break;
    case 'KeyA':
    case 'ArrowLeft':
      input.left = false;
      break;
    case 'KeyD':
    case 'ArrowRight':
      input.right = false;
      break;
    case 'ShiftLeft':
    case 'ShiftRight':
      input.shift = false;
      break;
  }
});

window.addEventListener('mousemove', (e) => {
  if (!isPlaying || gameOver || rewardOpen) return;
  thirdPersonCam.rotate(e.movementX, e.movementY);
});

window.addEventListener('mousedown', (e) => {
  if (!isPlaying || gameOver || rewardOpen) return;

  if (e.button === 2 && webSystem.tetheredMonster) {
    monsters.setTetheredToPlayer(webSystem.tetheredMonster, false);
    webSystem.clearMonsterTether();
    return;
  }

  if (e.button !== 0) return;

  if (webSystem.tetheredMonster && !tetherHold) {
    const mods = progression.getModifiers();
    const shot = webSystem.findMonsterShot(
      player.root.position,
      camera,
      monsters.monsters,
      mods.maxWebRange
    );
    const held = webSystem.tetheredMonster;
    const shotRopes = shot && shot.monster.restrained.ropes ? shot.monster.restrained.ropes.length : 0;
    if (shot && shot.monster !== held && shotRopes === 0) {
      monsters.setTetheredToPlayer(held, false);
      webSystem.startMonsterTether(shot.monster, player.getLeftHandWorldPosition(), shot.point);
      monsters.setTetheredToPlayer(shot.monster, true);
      tetherHold = true;
      gameAudio.tether();
      return;
    }
    anchorTetheredMonster();
    return;
  }

  if (webShotCooldownTimer > 0) return;
  const mods = progression.getModifiers();

  const monsterShot = webSystem.findMonsterShot(
    player.root.position,
    camera,
    monsters.monsters,
    mods.maxWebRange
  );
  if (monsterShot) {
    const handPos = player.getLeftHandWorldPosition();
    webSystem.startMonsterTether(monsterShot.monster, handPos, monsterShot.point);
    monsters.setTetheredToPlayer(monsterShot.monster, true);
    tetherHold = true;
    webShotCooldownTimer = mods.webShootCooldown;
    gameAudio.tether();
    // The tutorial teaches one click, so in the clearing the rope is staked to
    // the ground straight away instead of asking for a second click.
    if (tutorial.active) {
      tetherHold = false;
      anchorTetheredMonster();
    }
    return;
  }

  const anchor = webSystem.findBestAnchor(player.root.position, camera, mods.maxWebRange);
  if (anchor) {
    const handPos = player.getLeftHandWorldPosition();
    webSystem.attach(anchor, handPos, player.root.position);
    player.onWebAttach(camera);
    webShotCooldownTimer = mods.webShootCooldown * 0.5;
    gameAudio.webShot();
    gameAudio.webAttach();
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button !== 0) return;
  tetherHold = false;
  if (webSystem.isAttached) {
    webSystem.release();
    gameAudio.webRelease();
  }
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  isPlaying = locked;
  if (locked) {
    overlayEl.classList.add('hidden');
    lockHintEl.classList.remove('show');
  } else {
    resetInputs();
    if (webSystem.isAttached) webSystem.release();
    lockHintEl.classList.remove('show');
    if (assetsReady && !gameOver && !rewardOpen) {
      overlaySubtitleEl.textContent = 'Paused — click below to jump back into the forest.';
      playBtn.textContent = 'RESUME';
      overlayEl.classList.remove('is-loading');
      overlayEl.classList.remove('hidden');
      overlayEl.setAttribute('aria-hidden', 'false');
    }
  }
});

playBtn.addEventListener('click', () => {
  if (!assetsReady) return;
  if (gameOver) {
    window.location.reload();
    return;
  }
  wildlife.unlockAudio();
  gameAudio.unlock();
  gameAudio.uiClick();
  canvas.requestPointerLock();
});

// The game is already running after loading, so the first canvas click grabs
// the pointer and unlocks audio instead of going through a start menu.
canvas.addEventListener('click', () => {
  if (!assetsReady || gameOver || rewardOpen) return;
  wildlife.unlockAudio();
  gameAudio.unlock();
  if (document.pointerLockElement !== canvas) canvas.requestPointerLock();
});

deathRetryEl.addEventListener('click', () => {
  window.location.reload();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  effects.resize();
});

// Load character, forest & monster assets
async function init() {
  try {
    overlaySubtitleEl.textContent = 'Loading forest, character & monster assets... 0%';
    await Promise.all([
      world.loadAndBuild((p) => {
        const pct = Math.round(p * 75);
        loadingBarEl.style.width = `${pct}%`;
        overlaySubtitleEl.textContent = `Loading forest, character & monster assets... ${pct}%`;
      }),
      player.load(),
      monsters.load(),
      wildlife.load(),
    ]);

    // Apply saved Normal Tree Health upgrade immediately
    const mods = progression.getModifiers();
    healthSystem.applyTreeHealthUpgrade(mods.normalTreeHpMult);
    // Bring back the trees the save remembers before the waves resume.
    restoreSavedTrees();

    loadingBarEl.style.width = '100%';
    loadingWrapEl.classList.add('done');
    playBtn.disabled = false;
    assetsReady = true;
    if (progression.tutorialDone) {
      // Returning player: skip the tutorial and resume the saved wave.
      monsters.startAtWave(progression.currentWave);
    } else {
      // Waves stay back until the tutorial is finished; the huge countdown keeps
      // the wave state machine idle without starting an encounter.
      monsters.waveState = 'countdown';
      monsters.countdownTimer = 1e9;
      // Build the practice clearing and drop the player into it. The rest of the
      // HUD and the oxygen/weather systems stay out of the way until the lesson
      // is over, so the tutorial reads as its own level.
      tutorialLevel.build();
      tutorialLevel.placePlayer(player);
      thirdPersonCam.yaw = 0;
      thirdPersonCam.pitch = 0.2;
      tutorial.begin(null, player.root.position);
      document.body.classList.add('tutorial-mode');
    }

    // No start menu: drop straight into the world. Pointer lock still needs
    // one click (browser rule), so show a small hint instead of a menu.
    document.body.classList.remove('loading-ui');
    // Keep is-loading until the fade ends: removing it early would reveal
    // the play button and controls for the duration of the overlay fade.
    overlayEl.classList.add('hidden');
    overlayEl.setAttribute('aria-hidden', 'true');
    lockHintEl.classList.add('show');
  } catch (err) {
    console.error('Failed to load game assets:', err);
    overlaySubtitleEl.textContent = `Load error: ${err?.message || err}`;
  }
}

let lastCountdownSec = -1;

function updateHUD(mods) {
  const stats = healthSystem.getStats();
  const oxygenPct = Math.max(0, stats.oxygen * 100);
  const pctText = `${Math.round(oxygenPct)}%`;
  if (oxygenPctEl.textContent !== pctText) {
    oxygenPctEl.textContent = pctText;
    oxygenPctEl.classList.remove('pct-tick');
    void oxygenPctEl.offsetWidth;
    oxygenPctEl.classList.add('pct-tick');
  }
  const fill = Math.max(0, Math.min(1, stats.oxygen));
  const fillPct = `${(fill * 100).toFixed(1)}%`;
  oxygenFillEl.style.width = fillPct;
  oxygenGhostEl.style.width = fillPct;
  const rate = stats.oxygenRate || 0;
  oxygenTrackEl.classList.toggle('is-rising', rate > 0.0008);
  oxygenTrackEl.classList.toggle('is-falling', rate < -0.0008);
  const critical = stats.critical || fill < 0.22;
  document.getElementById('forest-hud').classList.toggle('critical', critical);
  oxygenFillEl.style.background = critical
    ? 'linear-gradient(90deg, #ff5b3a, #ffb4a2)'
    : fill > 0.5
      ? 'linear-gradient(90deg, #3ec6ff, #d7f6ff)'
      : 'linear-gradient(90deg, #ffb703, #ffe08a)';
  oxygenPctEl.style.color = critical ? '#ff8d72' : fill > 0.5 ? '#bfefff' : '#ffd166';
  const need = stats.treesNeeded || 10;
  const have = stats.matureCount || 0;
  const growing = stats.growingCount || 0;
  const missing = Math.max(0, need - have);
  const rising = (stats.oxygenRate || 0) >= -0.0001;
  treeHaveEl.textContent = String(have);
  treeNeedEl.textContent = String(need);
  treeGrowEl.textContent = String(growing);
  const coolLeft = Math.max(0, plantCooldownTimer);
  const coolReady = coolLeft <= 0.05;
  plantCoolNumEl.textContent = coolReady ? '0.0' : coolLeft.toFixed(1);
  plantCoolEl.classList.toggle('is-ready', coolReady);
  // Plant prompt at the bottom: visible while a tree can actually be planted,
  // and after 10 s without planting it starts blinking for attention.
  const showPlantHint = coolReady && isPlaying && !gameOver && !rewardOpen;
  plantPromptEl.classList.toggle('hidden', !showPlantHint);
  const plantUrgent = showPlantHint && secondsSincePlant >= 10;
  if (plantUrgent) {
    if (!plantHintUrgent) {
      plantHintUrgent = true;
      plantPromptEl.classList.add('urgent');
    }
    const idleText = `${Math.floor(secondsSincePlant)}s without a tree`;
    if (plantHintNoteEl && plantHintNoteEl.textContent !== idleText) {
      plantHintNoteEl.textContent = idleText;
    }
  } else if (plantHintUrgent) {
    plantHintUrgent = false;
    plantPromptEl.classList.remove('urgent');
    if (plantHintNoteEl) plantHintNoteEl.textContent = 'Hold the forest up';
  }
  treeQuotaEl.classList.toggle('critical', critical);
  treeQuotaEl.classList.toggle('short', !critical && missing > 0);
  treeQuotaStatusEl.textContent = critical
    ? `Critical — ${Math.max(1, missing)} more trees needed`
    : missing > 0
      ? `${missing} more mature trees needed`
      : rising
        ? 'Quota met, oxygen rising'
        : 'Quota met';
  oxygenLabelEl.textContent = critical
    ? 'Too few trees, movement slows'
    : rising
      ? 'The trees keep the air breathable'
      : 'Oxygen is dropping';

  if (weatherChipEl) {
    const label = weather.label;
    if (weatherChipEl.textContent !== label) weatherChipEl.textContent = label;
    weatherChipEl.classList.toggle('winter', weather.state === 'winter');
    weatherChipEl.classList.toggle('wind', weather.state === 'wind');
  }
  if (weatherVignetteEl) {
    weatherVignetteEl.classList.toggle('winter', weather.winter > 0.12);
    weatherVignetteEl.classList.toggle('wind', weather.wind > 0.12 && weather.winter <= 0.12);
  }

  // Tether budget: how many monsters can be tied at once, right in the HUD.
  const tied = monsters.getRestrainedCount();
  const tetherCap = mods ? mods.maxRestrainedMonsters : 3;
  const tetherText = `TETHERS ${tied}/${tetherCap}`;
  if (tetherStatusEl.textContent !== tetherText) tetherStatusEl.textContent = tetherText;
  tetherStatusEl.classList.toggle('full', tied >= tetherCap);

  if (tutorial.active) {
    lastCountdownSec = -1;
    waveNumberEl.textContent = 'TUTORIAL';
    waveDetailEl.textContent = 'LEFT CLICK the monster';
  } else if (monsters.waveState === 'countdown') {
    const sec = Math.ceil(monsters.countdownTimer);
    waveNumberEl.textContent = `WAVE ${monsters.wave + 1}`;
    waveDetailEl.textContent = `Incoming in ${sec}s`;
    if (sec !== lastCountdownSec && sec > 0 && sec <= 5) {
      lastCountdownSec = sec;
      gameAudio.countdown(sec);
    }
  } else if (monsters.waveState === 'reward') {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${monsters.wave}`;
    waveDetailEl.textContent = 'Pick a reward';
  } else if (monsters.waveState === 'clear') {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${monsters.wave}`;
    waveDetailEl.textContent = 'The forest breathes';
  } else if (monsters.waveState === 'pressure') {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${Math.max(1, monsters.wave)}`;
    waveDetailEl.textContent = `Under pressure · ${monsters.getRemainingCount()} left`;
  } else if (monsters.waveState === 'final') {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${Math.max(1, monsters.wave)}`;
    waveDetailEl.textContent = `Final threat · ${monsters.getRemainingCount()} left`;
  } else if (monsters.waveState === 'approach') {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${Math.max(1, monsters.wave)}`;
    waveDetailEl.textContent = `Approaching · ${monsters.getRemainingCount()} left`;
  } else {
    lastCountdownSec = -1;
    waveNumberEl.textContent = `WAVE ${Math.max(1, monsters.wave)}`;
    waveDetailEl.textContent = `Monsters Remaining: ${monsters.getRemainingCount()}`;
  }
}

function updatePlantingPreview() {
  plantPreviewGroup.visible = false;
  plantStatusEl.textContent = '';
  plantStatusEl.className = 'hud-plant';
}

// Main Game Loop
let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (assetsReady) {
    const mods = progression.getModifiers();
    // The tutorial clearing has its own weather: none. These systems start with
    // the real forest so nothing can hurt or distract a first-time player.
    if (!tutorial.active) weather.update(dt, player.root.position, player, monsters.monsters);

    if (explosionAnim > 0) {
      explosionAnim += dt * 2.4;
      explosionRing.scale.setScalar(1 + explosionAnim * 24);
      explosionRingMat.opacity = Math.max(0, 0.85 * (1 - explosionAnim));
      if (explosionAnim >= 1) {
        explosionRing.visible = false;
        explosionAnim = 0;
      }
    }

    if (isPlaying && !gameOver && !rewardOpen) {
      if (plantCooldownTimer > 0) {
        plantCooldownTimer = Math.max(0, plantCooldownTimer - dt);
        if (plantCooldownTimer <= 0) gameAudio.plantReady();
      }
      secondsSincePlant += dt;
      if (webShotCooldownTimer > 0) webShotCooldownTimer = Math.max(0, webShotCooldownTimer - dt);

      if (!tutorial.active) progression.update(dt);
      world.setNatureShieldActive(mods.natureShieldActive, player.root.position);
      if (!tutorial.active) {
        healthSystem.regenerate(dt, mods.treeRegenPerSec);
        healthSystem.update(dt, monsters.wave);
        if (healthSystem.displayedOxygen <= 0) {
          showDeathScreen(`Oxygen ran out in wave ${monsters.wave}.`);
        }
      }
      const forest = healthSystem.getBuffs();
      const statsNow = healthSystem.getStats();
      mods.maxAirSpeedMult *= forest.swingMult;
      mods.airControlMult *= forest.swingMult;
      mods.jumpPowerMult *= 0.9 + forest.swingMult * 0.1;
      mods.maxWebRange *= forest.webRangeMult;
      // A thick canopy protects the trees: the more forest the player grows,
      // the longer the late waves stay survivable.
      mods.normalTreeDmgMult *= forest.treeGuard;
      mods.subdueSpeedMult *= forest.subdueMult;
      mods.moveMult = 1;
      if (statsNow.critical) {
        const choke = 0.42 + Math.max(0, statsNow.oxygen / 0.22) * 0.28;
        mods.moveMult = choke;
        mods.maxAirSpeedMult *= choke;
        mods.airControlMult *= choke;
        mods.jumpPowerMult *= choke;
      }
      const oxy = statsNow.oxygen;
      scene.fog.density = (0.00042 + (1 - Math.min(1, oxy / 0.45)) * 0.0011) * weather.fogMult;

      // Weather: winter slows walking, swinging and tree growth; the wind
      // pushes on the character while swinging.
      mods.moveMult *= weather.moveMult;
      mods.maxAirSpeedMult *= weather.swingMult;
      mods.airControlMult *= weather.airControlMult;
      mods.treeGrowthSpeedMult *= weather.growthMult;
      mods.windX = weather.windX;
      mods.windZ = weather.windZ;

      const fallSpeed = Math.max(0, -player.velocity.y);
      player.update(dt, input, camera, mods);
      if (player.wasGrounded && !player.isGrounded) gameAudio.jump();
      if (!player.wasGrounded && player.isGrounded) gameAudio.land(fallSpeed);
      gameAudio.update(dt, player, webSystem, {
        oxygen: statsNow.oxygen,
        winter: weather.winter,
        wind: weather.wind,
      });
      input.jumpPressed = false;
      monsters.update(dt, player.root.position, mods, player);
      wildlife.update(dt, player.root.position, monsters.monsters, camera);
      world.update(dt, mods);
      webSystem.updateRestraintWebs(dt);
      tutorial.update(dt, player, webSystem, monsters, camera);
      tutorialLevel.update(dt);
    } else if (player.mixer && !rewardOpen) {
      player.mixer.update(dt);
      world.update(dt, mods);
    }

    thirdPersonCam.update(dt, player, webSystem, isPlaying && !gameOver && !rewardOpen);

    // Keep directional shadow frustum centered near the player
    sunLight.position.set(
      player.root.position.x + 150,
      player.root.position.y + 78,
      player.root.position.z + 42
    );
    sunLight.target.position.copy(player.root.position);
    sunLight.target.updateMatrixWorld();

    const speed = player.getSpeed();
    effects.update(dt, player.root.position, isPlaying && !rewardOpen ? speed : 0);

    // Update HUD & Crosshair state
    const shownSpeed = Math.round(speed * 3.2);
    if (speedValueEl.textContent !== String(shownSpeed)) {
      speedValueEl.textContent = shownSpeed;
      speedValueEl.classList.remove('tick');
      void speedValueEl.offsetWidth;
      speedValueEl.classList.add('tick');
    }
    crosshairEl.classList.remove('swinging', 'in-range', 'monster-target', 'tethered');

    if (webSystem.tetheredMonster) {
      crosshairEl.classList.add('tethered');
      swingStatusEl.textContent = 'AIM GROUND / TREE & CLICK';
      swingStatusEl.classList.add('active');
    } else if (webSystem.isAttached) {
      crosshairEl.classList.add('swinging');
      swingStatusEl.textContent = 'SWINGING';
      swingStatusEl.classList.add('active');
    } else {
      const monsterTarget = webSystem.findBestMonsterTarget(
        player.root.position,
        camera,
        monsters.monsters,
        mods.maxWebRange
      );
      if (monsterTarget) {
        crosshairEl.classList.add('monster-target');
        swingStatusEl.textContent = `LMB: TETHER · NEEDS ${monsterTarget.tiesNeeded || 2} ROPES`;
        swingStatusEl.classList.add('active');
      } else {
        const canAttach =
          webSystem.findBestAnchor(player.root.position, camera, mods.maxWebRange) !== null;
        crosshairEl.classList.toggle('in-range', canAttach);
        swingStatusEl.textContent = canAttach
          ? 'WEB IN RANGE'
          : player.isGrounded
          ? 'ON GROUND'
          : 'AIRBORNE';
        swingStatusEl.classList.toggle('active', canAttach);
      }
    }

    updateHUD(mods);
    updatePlantingPreview(mods);
    minimap.update(player.root.position, thirdPersonCam.yaw, world, monsters.monsters);
    if (isPlaying && !gameOver && !rewardOpen) updateOffscreenMarkers();
    else hideOffscreenMarkers();
  }

  renderer.render(scene, camera);
}

init();
requestAnimationFrame(animate);
