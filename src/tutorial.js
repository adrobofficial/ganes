/**
 * First-run tutorial: a calm clearing, a glowing target and three plain-text
 * steps that finish themselves when the player performs the action. No buttons
 * and no menus — the card says what to do, the beacon shows where, and the bar
 * fills as the action happens.
 */

const STEPS = [
  {
    id: 'web',
    title: 'THROW A WEB',
    sub: 'Aim at the glowing tree until the crosshair turns green, then hold LEFT CLICK to fire a web.',
    keys: ['MOUSE — AIM', 'LEFT CLICK — HOLD'],
    idle: 'Aim at the glowing tree.',
  },
  {
    id: 'swing',
    title: 'SWING',
    sub: 'Keep holding LEFT CLICK and steer with W A S D. The bar fills as you swing at speed.',
    keys: ['HOLD — LEFT CLICK', 'STEER — W A S D'],
    idle: 'Hold your web and lean into the swing.',
  },
  {
    id: 'tie',
    title: 'TIE DOWN THE GIANT',
    sub: 'Aim at the giant — the crosshair turns red — and hold LEFT CLICK to throw a rope. Then aim at the ground and click to pin it down.',
    keys: ['ROPE — LMB ON GIANT', 'PIN — LMB ON GROUND'],
    idle: 'Look for the giant ahead.',
  },
];

export const TUTORIAL_STEP_COUNT = STEPS.length;

const STEP_PAUSE = 0.6;

export class TutorialSystem {
  constructor(monsters, level = null) {
    this.monsters = monsters;
    this.level = level;
    this.steps = STEPS;

    this.active = false;
    this.step = 0;
    this.stepTimer = 0;
    this.swingTimer = 0;
    this.pendingSpawn = false;
    this.playerPos = null;
    this.onFinish = null;
    this._transition = 0;
    this._coach = '';
    this._progress = 0;

    this.overlay = document.getElementById('tutorial-overlay');
    this.innerEl = document.querySelector('#tutorial-overlay .tutorial-inner');
    this.kickerEl = document.getElementById('tutorial-kicker');
    this.titleEl = document.getElementById('tutorial-title');
    this.subEl = document.getElementById('tutorial-sub');
    this.keysEl = document.getElementById('tutorial-keys');
    this.coachEl = document.getElementById('tutorial-coach');
    this.progressEl = document.getElementById('tutorial-progress-fill');
    this.dotsEl = document.getElementById('tutorial-dots');
  }

  begin(camera, playerPos) {
    if (this.active) return;
    this.active = true;
    this.step = 0;
    this.stepTimer = 0;
    this.swingTimer = 0;
    this._transition = 0;
    // The practice giant is placed on the first updated frame, when the camera
    // already looks at the world (so it lands in front of the player).
    this.playerPos = playerPos;
    this.pendingSpawn = true;
    void camera;
    // Spawn the practice giant right away so it is already standing in the
    // clearing while the player reads the first instruction.
    if (this.monsters) {
      const giant = this.monsters.spawnTutorialGiant(playerPos, null);
      // Park it beside the hero tree so it never blocks the first lesson.
      if (giant && this.level) {
        const spot = this.level.giantSpot();
        giant.pos.set(spot.x, spot.y, spot.z);
        if (giant.model) giant.model.position.copy(giant.pos);
      }
      this.pendingSpawn = false;
    }
    this._render(true);
    if (this.overlay) {
      this.overlay.classList.remove('hidden');
      requestAnimationFrame(() => this.overlay.classList.add('show'));
    }
    this._aimBeacon();
  }

  _setCoach(text, progress) {
    this._coach = text;
    this._progress = Math.max(0, Math.min(1, progress));
    if (this.coachEl && this.coachEl.textContent !== text) this.coachEl.textContent = text;
    if (this.progressEl) {
      this.progressEl.style.width = `${Math.round(this._progress * 100)}%`;
    }
  }

  _render(initial = false) {
    const step = STEPS[this.step];
    if (!step) return;
    if (this.kickerEl) {
      this.kickerEl.textContent = `TUTORIAL · STEP ${this.step + 1} OF ${STEPS.length}`;
    }
    if (this.titleEl) this.titleEl.textContent = step.title;
    if (this.subEl) this.subEl.textContent = step.sub;
    if (this.keysEl) {
      this.keysEl.innerHTML = step.keys
        .map((key) => `<span class="tutorial-key">${key}</span>`)
        .join('');
    }
    if (this.dotsEl) {
      this.dotsEl.innerHTML = STEPS.map(
        (_s, i) =>
          `<span class="tutorial-dot${i < this.step ? ' done' : i === this.step ? ' now' : ''}"></span>`
      ).join('');
    }
    this._setCoach(step.idle, 0);
    if (!initial && this.overlay) {
      // Re-trigger the small pop animation on every step change.
      this.overlay.classList.remove('pop');
      void this.overlay.offsetWidth;
      this.overlay.classList.add('pop');
    }
  }

  _complete() {
    if (this._transition > 0) return;
    this._transition = STEP_PAUSE;
    this._setCoach('Done — nice.', 1);
    if (this.innerEl) this.innerEl.classList.add('done');
  }

  _advance() {
    if (this.innerEl) this.innerEl.classList.remove('done');
    this.step++;
    this.stepTimer = 0;
    if (this.step >= STEPS.length) {
      this._finish();
      return;
    }
    this._render();
    this._aimBeacon();
  }

  _finish() {
    this.active = false;
    if (this.level) this.level.hideBeacon();
    if (this.overlay) {
      this.overlay.classList.remove('show');
      setTimeout(() => this.overlay && this.overlay.classList.add('hidden'), 460);
    }
    if (this.onFinish) this.onFinish();
  }

  _tutorialGiant() {
    const list = this.monsters && this.monsters.monsters ? this.monsters.monsters : [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m && !m.dead && m.isTutorial) return m;
    }
    return null;
  }

  _aimBeacon() {
    if (!this.level) return;
    const step = STEPS[this.step];
    if (!step) return;
    if (step.id === 'tie') {
      const giant = this._tutorialGiant();
      if (giant) {
        this.level.aimAt({ x: giant.pos.x, y: giant.pos.y, z: giant.pos.z, ringY: 7 });
      } else if (this.monsters && this.playerPos) {
        this.level.aimAt({
          x: this.playerPos.x,
          y: this.playerPos.y + 1.2,
          z: this.playerPos.z - 26,
        });
      }
      return;
    }
    const target = this.level.heroTreeTarget();
    if (target) this.level.aimAt(target);
  }

  update(dt, player, webSystem, monsters, camera = null) {
    if (!this.active) return;

    if (this.pendingSpawn && this.monsters) {
      this.pendingSpawn = false;
      // Spawn straight ahead (-Z) so the giant always lands inside the clearing.
      this.monsters.spawnTutorialGiant(this.playerPos || player.root.position, null);
    }

    if (this._transition > 0) {
      this._transition -= dt;
      if (this._transition <= 0) this._advance();
      return;
    }

    const step = STEPS[this.step];
    if (!step) return;
    this.stepTimer += dt;

    if (step.id === 'web') {
      if (webSystem.isAttached || webSystem.tetheredMonster) {
        this._complete();
        return;
      }
      const attached = webSystem.isAttached ? 1 : 0;
      this._setCoach(step.idle, attached);
      return;
    }

    if (step.id === 'swing') {
      const speed = player.getHorizontalSpeed ? player.getHorizontalSpeed() : 0;
      if (webSystem.isAttached) {
        this.swingTimer += dt * (speed > 9 ? 1 : 0.35);
        this._setCoach(
          `Swing speed ${Math.round(Math.min(1, this.swingTimer / 1.1) * 100)}% — keep holding.`,
          this.swingTimer / 1.1
        );
      } else {
        this.swingTimer = Math.max(0, this.swingTimer - dt * 0.5);
        this._setCoach('Grab the glowing tree again with LEFT CLICK.', this.swingTimer / 1.1);
      }
      if (this.swingTimer > 1.1) this._complete();
      return;
    }

    if (step.id === 'tie') {
      const list = monsters && monsters.monsters ? monsters.monsters : [];
      const giant = this._tutorialGiant();
      if (giant) {
        this.level &&
        this.level.aimAt({ x: giant.pos.x, y: giant.pos.y, z: giant.pos.z, ringY: 7 });
      }
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || m.dead) continue;
        const ropes = m.restrained && m.restrained.ropes ? m.restrained.ropes.length : 0;
        if (ropes > 0) {
          this._complete();
          return;
        }
        const ties = m.tieCount || 0;
        if (ties > 0) {
          this._setCoach('Now aim at the ground and click to pin the rope.', 0.6);
        } else {
          this._setCoach('Aim at the giant and hold LEFT CLICK.', 0.15);
        }
      }
      return;
    }
  }
}
