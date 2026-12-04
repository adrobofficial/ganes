/**
 * First-run tutorial: three plain-text steps that teach the web, the swing and
 * tying a giant down. No buttons and no menus — each step completes itself when
 * the player actually performs the action, then the real game starts.
 */

const STEPS = [
  {
    id: 'web',
    title: 'SHOOT A WEB',
    sub: 'Hold LEFT CLICK on a tree canopy to fire a web.',
  },
  {
    id: 'swing',
    title: 'SWING',
    sub: 'Keep holding and steer with WASD. Build up speed.',
  },
  {
    id: 'tie',
    title: 'TIE A GIANT',
    sub: 'Click the giant to tether it, then aim at the ground and click to pin it.',
  },
];

export class TutorialSystem {
  constructor(monsters) {
    this.monsters = monsters;
    this.active = false;
    this.step = 0;
    this.stepTimer = 0;
    this.swingTimer = 0;
    this.pendingSpawn = false;
    this.playerPos = null;
    this.onFinish = null;

    this.overlay = document.getElementById('tutorial-overlay');
    this.titleEl = document.getElementById('tutorial-title');
    this.subEl = document.getElementById('tutorial-sub');
    this.dotsEl = document.getElementById('tutorial-dots');
  }

  begin(camera, playerPos) {
    if (this.active) return;
    this.active = true;
    this.step = 0;
    this.stepTimer = 0;
    this.swingTimer = 0;
    // The practice giant is placed on the first updated frame, when the camera
    // already looks at the world (so it lands in front of the player).
    this.playerPos = playerPos;
    this.pendingSpawn = true;
    void camera;
    this._render(true);
    if (this.overlay) {
      this.overlay.classList.remove('hidden');
      requestAnimationFrame(() => this.overlay.classList.add('show'));
    }
  }

  _render(initial = false) {
    const step = STEPS[this.step];
    if (!step) return;
    if (this.titleEl) this.titleEl.textContent = step.title;
    if (this.subEl) this.subEl.textContent = step.sub;
    if (this.dotsEl) {
      this.dotsEl.innerHTML = STEPS.map(
        (_s, i) =>
          `<span class="tutorial-dot${i < this.step ? ' done' : i === this.step ? ' now' : ''}"></span>`
      ).join('');
    }
    if (!initial && this.overlay) {
      // Re-trigger the small pop animation on every step change.
      this.overlay.classList.remove('pop');
      void this.overlay.offsetWidth;
      this.overlay.classList.add('pop');
    }
  }

  _advance() {
    this.step++;
    this.stepTimer = 0;
    if (this.step >= STEPS.length) {
      this._finish();
      return;
    }
    this._render();
  }

  _finish() {
    this.active = false;
    if (this.overlay) {
      this.overlay.classList.remove('show');
      setTimeout(() => this.overlay && this.overlay.classList.add('hidden'), 460);
    }
    if (this.onFinish) this.onFinish();
  }

  update(dt, player, webSystem, monsters, camera = null) {
    if (!this.active) return;
    if (this.pendingSpawn && this.monsters) {
      this.pendingSpawn = false;
      this.monsters.spawnTutorialGiant(this.playerPos || player.root.position, camera);
    }
    const step = STEPS[this.step];
    if (!step) return;
    this.stepTimer += dt;

    if (step.id === 'web') {
      if (webSystem.isAttached || webSystem.tetheredMonster) this._advance();
      return;
    }

    if (step.id === 'swing') {
      if (webSystem.isAttached) {
        const speed = player.getHorizontalSpeed ? player.getHorizontalSpeed() : 0;
        this.swingTimer += dt * (speed > 9 ? 1 : 0.35);
      } else {
        this.swingTimer = Math.max(0, this.swingTimer - dt * 0.5);
      }
      if (this.swingTimer > 1.1) this._advance();
      return;
    }

    if (step.id === 'tie') {
      const list = monsters && monsters.monsters ? monsters.monsters : [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || m.dead) continue;
        const ropes = m.restrained && m.restrained.ropes ? m.restrained.ropes.length : 0;
        if (ropes > 0) {
          this._advance();
          return;
        }
      }
    }
  }
}
