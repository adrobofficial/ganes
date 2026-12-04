/**
 * Oxygen is a saturating ecosystem, not a tree counter.
 * Early trees matter a lot. Later trees still help, but the meter
 * approaches 100% and never climbs past it.
 * Saplings and wounded trees contribute less until they recover.
 */
export class ForestHealthSystem {
  constructor() {
    this.mainTree = null;
    this.trees = [];
    this.initialTreeCount = 0;
    // 10 mature trees ≈ 51%. About 30 mature trees ≈ 88%. 100% is a horizon.
    this.oxygenK = 14;
    this.baselineNormalMaxHealth = 0;
    this.baseTreeMaxHealth = 40;
    this.wave = 1;
    this._oxygenRate = 0;
    this.currentNormalHpMult = 1.0;
    this.displayedOxygen = -1;
    this.targetOxygen = 0;
    this._critical = false;

    this.onTreeDamaged = null;
    this.onTreeDestroyed = null;
    this.onMainTreeDamaged = null;
    this.onForestCollapsed = null;
    this.onOxygenCritical = null;
    this.onOxygenRecovered = null;

    this._lastMainAlertTime = 0;
    this._collapsed = false;
  }

  registerMainTree(mainTree) {
    this.mainTree = mainTree;
  }

  registerInitialNormalTrees(treeRecords) {
    this.trees = treeRecords;
    this.initialTreeCount = treeRecords.length;
    this.baselineNormalMaxHealth = 0;
    for (let i = 0; i < treeRecords.length; i++) {
      this.baselineNormalMaxHealth += treeRecords[i].maxHealth;
    }
    this._recomputeTarget();
    this.displayedOxygen = this.targetOxygen;
  }

  registerPlantedTree(treeRecord) {
    this.trees.push(treeRecord);
  }

  applyTreeHealthUpgrade(newMult) {
    if (Math.abs(newMult - this.currentNormalHpMult) < 1e-4) return;
    const ratio = newMult / this.currentNormalHpMult;
    this.currentNormalHpMult = newMult;

    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      if (t.alive) {
        t.maxHealth = Math.round(t.maxHealth * ratio);
        t.health = Math.min(t.maxHealth, Math.round(t.health * ratio));
      }
    }
    this.baselineNormalMaxHealth = Math.round(this.baselineNormalMaxHealth * ratio);
  }

  regenerate(dt, regenPerSec) {
    if (regenPerSec <= 0) return;
    const heal = regenPerSec * dt;
    if (this.mainTree && this.mainTree.alive && this.mainTree.health < this.mainTree.maxHealth) {
      this.mainTree.health = Math.min(this.mainTree.maxHealth, this.mainTree.health + heal * 1.5);
    }
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      if (t.alive && t.health < t.maxHealth) {
        t.health = Math.min(t.maxHealth, t.health + heal);
      }
    }
  }

  /**
   * Mature trees needed to stop the oxygen leak. Starts at 8 (the forest
   * opens with 10) and creeps up to 18, a number a player can actually keep
   * planted even in a long run.
   */
  treesNeeded() {
    return Math.min(18, 8 + Math.floor((Math.max(1, this.wave) - 1) * 0.75));
  }

  /**
   * Oxygen leaks all the time. Trees make air. Each wave raises how many
   * grown trees it takes to hold the bar, and more than that lets it climb.
   */
  update(dt, wave = 1) {
    this.wave = Math.max(1, wave || 1);
    this._recomputeTarget();
    if (this.displayedOxygen < 0) this.displayedOxygen = Math.max(0.58, this.targetOxygen);
    const needed = this.treesNeeded();
    const supply = needed > 0 ? (this._biomass || 0) / needed : 0;
    // The leak grows with the waves but is capped: recovering from a bad
    // patch stays possible no matter how deep the run is.
    const leak = 0.017 + Math.min(0.026, this.wave * 0.0016);
    this._oxygenRate = (supply - 1) * leak;
    this.displayedOxygen = Math.max(0, Math.min(1, this.displayedOxygen + this._oxygenRate * dt));

    if (this.displayedOxygen < 0.22 && !this._critical) {
      this._critical = true;
      if (this.onOxygenCritical) this.onOxygenCritical(this.displayedOxygen);
    } else if (this.displayedOxygen > 0.34 && this._critical) {
      this._critical = false;
      if (this.onOxygenRecovered) this.onOxygenRecovered(this.displayedOxygen);
    }
  }

  _treeMass(tree) {
    if (!tree || !tree.alive || tree.maxHealth <= 0) return 0;
    const growth = Math.max(0, Math.min(1, tree.growAnim == null ? 1 : tree.growAnim));
    if (growth < 0.98) return 0;
    const hp = Math.max(0, Math.min(1, tree.health / tree.maxHealth));
    const vitality = 0.28 + 0.72 * hp;
    return vitality;
  }

  _recomputeTarget() {
    let mass = 0;
    let aliveCount = 0;
    let matureCount = 0;
    let growingCount = 0;
    for (let i = 0; i < this.trees.length; i++) {
      const tree = this.trees[i];
      if (!tree.alive) continue;
      aliveCount++;
      const growth = tree.growAnim == null ? 1 : tree.growAnim;
      if (growth < 0.98) growingCount++;
      else matureCount++;
      mass += this._treeMass(tree);
    }
    this._aliveCount = aliveCount;
    this._matureCount = matureCount;
    this._growingCount = growingCount;
    this._biomass = mass;
    this.targetOxygen = matureCount <= 0 ? 0 : 1 - Math.exp(-mass / this.oxygenK);
  }

  damageTree(tree, amount, source = 'monster', modifiers = null) {
    if (!tree || !tree.alive || amount <= 0) return false;

    let finalDamage = amount;
    if (!tree.isMainTree && (source === 'monster' || source === 'restraint')) {
      // A normal tree is never one-shot, no matter how deep the run is: the
      // damage is scaled down and capped at a third of the tree's health, so
      // at least three hits are always needed to bring one down.
      finalDamage *= 0.45;
      finalDamage = Math.min(finalDamage, tree.maxHealth * 0.34);
    }
    if (modifiers) {
      if (source === 'monster' || source === 'restraint') {
        finalDamage *= modifiers.normalTreeDmgMult;
      }
      if (modifiers.natureShieldActive) finalDamage *= 0.2;
    }

    tree.health = Math.max(0, tree.health - finalDamage);
    tree.hitFlashTimer = 0.22;

    if (this.onTreeDamaged) {
      this.onTreeDamaged(tree, source);
    }

    if (tree.health <= 0) {
      tree.alive = false;
      if (this.onTreeDestroyed) {
        this.onTreeDestroyed(tree, source);
      }
      this._checkCollapse();
      return true;
    }

    return false;
  }

  _checkCollapse() {
    if (this._collapsed) return;
    const stats = this.getStats();
    if (stats.aliveCount <= 0) {
      this._collapsed = true;
      if (this.onForestCollapsed) {
        this.onForestCollapsed();
      }
    }
  }

  getStats() {
    if (this._aliveCount == null) this._recomputeTarget();
    const oxygen = this.displayedOxygen < 0 ? this.targetOxygen : this.displayedOxygen;
    return {
      oxygen,
      targetOxygen: this.targetOxygen,
      aliveCount: this._aliveCount,
      matureCount: this._matureCount || 0,
      growingCount: this._growingCount || 0,
      biomass: this._biomass,
      initialTreeCount: this.initialTreeCount,
      treesNeeded: this.treesNeeded(),
      oxygenRate: this._oxygenRate || 0,
      critical: oxygen < 0.22,
    };
  }

  /**
   * Oxygen sets how strong the air feels. Extra grown trees keep adding a
   * canopy bonus after the meter has slowed down, so planting stays useful.
   */
  getBuffs() {
    const stats = this.getStats();
    const oxygen = stats.oxygen;
    const air = Math.max(-0.24, Math.min(0.3, (oxygen - 0.42) * 0.65));
    const extra = Math.max(0, (stats.biomass || 0) - (stats.initialTreeCount || 0));
    const canopy = 1 - Math.exp(-extra / 12);
    return {
      canopy,
      swingMult: (1 + air) * (1 + canopy * 0.42),
      webRangeMult: 1 + canopy * 0.6 + Math.max(0, oxygen - 0.35) * 0.15,
      subdueMult: 1 + canopy * 0.55 + oxygen * 0.1,
      treeGuard: Math.max(0.52, 1 - canopy * 0.34 - Math.max(0, oxygen - 0.25) * 0.14),
    };
  }
}
