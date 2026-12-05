const SAVE_KEY = 'giant_forest_web_swinger_save_v1';

export const STANDARD_PRICES = [250, 500, 900, 1500, 2500];

export const POINT_REWARDS = {
  defeatNormalMonster: 100,
  defeatStrongMonster: 250,
  restrainMonster: 50,
  multiRestrainBonus: 150,
  cleanBind: 75,
  saveTree: 75,
  defendMainTree: 300,
  plantTree: 25,
};

// How many ropes it takes to wear a giant down. Two ropes hold the early,
// lighter giants; every HP tier past that adds one rope, so the deeper waves
// need Rope Capacity upgrades to be tied down at all.
// Capped at four: the ropes a giant can demand stay inside what Rope Capacity
// can reach, so a late run can never hit an unbreakable tie.
export const ROPE_HP_TIERS = [150, 260];

export function ropesForHp(hp) {
  let ropes = 2;
  for (const tier of ROPE_HP_TIERS) {
    if (hp >= tier) ropes++;
  }
  return ropes;
}

// Card rarity follows the level a pick would reach: the deeper you go into an
// upgrade, the rarer (and shinier) the reward card.
export const RARITY_ORDER = ['common', 'rare', 'epic', 'legendary'];

export function rarityForLevel(level) {
  if (level >= 5) return 'legendary';
  if (level >= 4) return 'epic';
  if (level >= 3) return 'rare';
  return 'common';
}

export function rarityRank(rarity) {
  const i = RARITY_ORDER.indexOf(rarity);
  return i < 0 ? 0 : i;
}

/**
 * Rarity is rolled on top of the depth tier: every pick can turn up lucky and
 * land a rare or epic card, and the odds of that rise with the wave. A card's
 * rarity is also how many levels it grants (common +1, rare +2, epic +3).
 */
export function rollUpgradeRarity(baseLevel, wave) {
  const epicChance = Math.min(0.14, 0.02 + wave * 0.012);
  const rareChance = Math.min(0.34, 0.1 + wave * 0.022);
  const roll = Math.random();
  let luck = 0;
  if (roll < epicChance) luck = 2;
  else if (roll < epicChance + rareChance) luck = 1;
  const base = rarityRank(rarityForLevel(baseLevel));
  return RARITY_ORDER[Math.min(RARITY_ORDER.length - 1, Math.max(base, luck))];
}

// Only the essence: one upgrade per core loop, two per category.
// Every upgrade carries a short plain-language line, one gain chip and the
// value before/after, so a reward card reads at a glance.
export const UPGRADE_CATEGORIES = [
  {
    id: 'webMastery',
    name: 'Web Mastery',
    accent: '#7dff9c',
    upgrades: [
      {
        id: 'webStrength',
        name: 'Web Strength',
        desc: 'Grabbed monsters give in faster.',
        stat: (lv) => 100 + lv * 15,
        statUnit: '%',
        effectLabel: () => `+15% Subdue Speed`,
      },
      {
        id: 'deepBind',
        name: 'Rope Capacity',
        desc: 'Tie one more rope on a single monster. The base is 2.',
        stat: (lv) => 2 + lv,
        statUnit: ' ropes',
        effectLabel: (lv) => `Max ${2 + lv} Ropes`,
      },
    ],
  },
  {
    id: 'mobility',
    name: 'Mobility',
    accent: '#5eead4',
    upgrades: [
      {
        id: 'swingSpeed',
        name: 'Swing Speed',
        desc: 'Swing and fly through the forest faster.',
        stat: (lv) => 100 + [0, 5, 10, 15, 22, 30][lv],
        statUnit: '%',
        effectLabel: (lv) => `+${[5, 5, 5, 7, 8][Math.max(0, lv - 1)]}% Max Speed`,
      },
      {
        id: 'jumpPower',
        name: 'Jump Power',
        desc: 'Jump and web-zip higher.',
        stat: (lv) => 100 + lv * 6,
        statUnit: '%',
        effectLabel: () => `+6% Jump Height`,
      },
    ],
  },
  {
    id: 'forestGuardian',
    name: 'Forest Guardian',
    accent: '#4ade80',
    upgrades: [
      {
        id: 'normalTreeHealth',
        name: 'Tree Health',
        desc: 'Ordinary trees get more health.',
        stat: (lv) => 100 + lv * 10,
        statUnit: '%',
        effectLabel: () => `+10% Tree HP`,
      },
      {
        id: 'treeRegen',
        name: 'Tree Regeneration',
        desc: 'Damaged trees heal on their own.',
        stat: (lv) => lv * 0.9,
        statUnit: ' HP/s',
        effectLabel: () => `+0.9 HP/s`,
      },
    ],
  },
  {
    id: 'nature',
    name: 'Nature',
    accent: '#a3e635',
    upgrades: [
      {
        id: 'fasterPlanting',
        name: 'Faster Planting',
        desc: 'Plant again sooner.',
        stat: (lv) => Math.max(3.6, 7.0 - lv * 0.7),
        statUnit: 's',
        effectLabel: (lv) => {
          const a = Math.max(3.6, 7.0 - (lv - 1) * 0.7);
          const b = Math.max(3.6, 7.0 - lv * 0.7);
          return `-${(a - b).toFixed(1)}s Cooldown`;
        },
      },
      {
        id: 'plantingRange',
        name: 'Planting Range',
        desc: 'Plant trees farther away.',
        stat: (lv) => 10 + lv * 1.4,
        statUnit: 'm',
        effectLabel: () => `+1.4m Range`,
      },
    ],
  },
];

export const LEGENDARY_ABILITIES = [];

export function getWaveReward(wave) {
  const table = {
    1: 200,
    2: 300,
    3: 450,
    4: 600,
    5: 800,
    10: 1500,
  };
  if (table[wave]) return table[wave];
  return Math.round(200 + wave * 130);
}

export class ProgressionSystem {
  constructor() {
    this.points = 0;
    this.tokens = 0;
    this.highestWave = 0;
    this.upgrades = {};
    this.legendaries = {};
    this.rewardedWaves = new Set();
    // Run progress: whether the first-run tutorial is behind the player and
    // which wave they were last playing, so a reload resumes where they were.
    this.tutorialDone = false;
    this.currentWave = 0;
    // Every tree the player planted, so a reload can grow the forest back
    // instead of starting over with only the opening trees.
    this.plantedTrees = [];

    for (const cat of UPGRADE_CATEGORIES) {
      for (const up of cat.upgrades) {
        this.upgrades[up.id] = 0;
      }
    }

    // Combo state
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboMaxDuration = 6.0;
    this.recentRestrainTimestamps = [];
    this.multiRestrainCooldown = 0;

    this.abilityCooldowns = {};
    this.natureShieldTimer = 0;

    this.onPointsEarned = null;
    this.onMilestone = null;

    this.load();
  }

  getLevel(id) {
    return this.upgrades[id] || 0;
  }

  getPrice(id) {
    const lv = this.getLevel(id);
    if (lv >= 5) return Infinity;
    return STANDARD_PRICES[lv];
  }

  canBuyUpgrade(id) {
    const lv = this.getLevel(id);
    if (lv >= 5) return false;
    return this.points >= STANDARD_PRICES[lv];
  }

  buyUpgrade(id) {
    if (!this.canBuyUpgrade(id)) return false;
    const lv = this.getLevel(id);
    const price = STANDARD_PRICES[lv];
    this.points -= price;
    this.upgrades[id] = lv + 1;
    this.save();
    return true;
  }

  canBuyLegendary(id) {
    if (this.legendaries[id]) return false;
    const def = LEGENDARY_ABILITIES.find((a) => a.id === id);
    if (!def) return false;
    const unlocked = this.legendaryUnlocked || this.tokens > 0;
    return unlocked && this.points >= def.price;
  }

  buyLegendary(id) {
    if (!this.canBuyLegendary(id)) return false;
    const def = LEGENDARY_ABILITIES.find((a) => a.id === id);
    this.points -= def.price;
    if (!this.legendaryUnlocked && this.tokens > 0) {
      this.tokens--;
    }
    this.legendaries[id] = true;
    this.save();
    return true;
  }

  getComboMultiplier() {
    if (this.comboCount <= 1) return 1.0;
    return Math.min(3.0, 1.0 + (this.comboCount - 1) * 0.25);
  }

  awardPoints(baseAmount, reason, { countCombo = true } = {}) {
    if (baseAmount <= 0) return 0;

    if (countCombo) {
      this.comboCount++;
      this.comboTimer = this.comboMaxDuration;
    }

    const mult = countCombo ? this.getComboMultiplier() : 1.0;
    const total = Math.round(baseAmount * mult);
    this.points += total;
    this.save();

    if (this.onPointsEarned) {
      this.onPointsEarned(total, reason, mult, this.comboCount);
    }
    return total;
  }

  recordRestraint() {
    const now = performance.now();
    this.recentRestrainTimestamps = this.recentRestrainTimestamps.filter((t) => now - t < 4500);
    this.recentRestrainTimestamps.push(now);

    if (this.recentRestrainTimestamps.length >= 2 && this.multiRestrainCooldown <= 0) {
      this.multiRestrainCooldown = 5.0;
      this.awardPoints(POINT_REWARDS.multiRestrainBonus, 'Multi-Restraint Combo!');
    }
  }

  /** Remembers the wave the player is currently playing. */
  setWave(wave) {
    const w = Math.max(0, Math.floor(wave) || 0);
    if (w === this.currentWave) return;
    this.currentWave = w;
    this.save();
  }

  /** Remembers a planted tree so a reload can grow it back in place. */
  recordPlantedTree(tree, isAncientSeed = false) {
    if (!tree) return;
    this.plantedTrees.push({
      x: Math.round(tree.x * 10) / 10,
      z: Math.round(tree.z * 10) / 10,
      h: Math.round(tree.height || 46),
      a: isAncientSeed ? 1 : 0,
    });
    // A long run can plant a lot; the oldest entries age out of the save.
    if (this.plantedTrees.length > 400) this.plantedTrees.shift();
    this.save();
  }

  /** Drops a tree from the save once it falls, so it stays fallen. */
  forgetPlantedTree(tree) {
    if (!tree) return;
    for (let i = 0; i < this.plantedTrees.length; i++) {
      const saved = this.plantedTrees[i];
      if (Math.abs(saved.x - tree.x) < 1.5 && Math.abs(saved.z - tree.z) < 1.5) {
        this.plantedTrees.splice(i, 1);
        this.save();
        return;
      }
    }
  }

  markTutorialDone() {
    if (this.tutorialDone) return;
    this.tutorialDone = true;
    this.save();
  }

  completeWave(wave) {
    if (this.rewardedWaves.has(wave)) return;
    this.rewardedWaves.add(wave);
    if (wave > this.highestWave) this.highestWave = wave;
    this.save();
  }

  rollRewardCards(wave) {
    const pool = [];
    for (const cat of UPGRADE_CATEGORIES) {
      for (const up of cat.upgrades) {
        const lv = this.getLevel(up.id);
        if (lv >= 5) continue;
        const rarity = rollUpgradeRarity(lv + 1, wave);
        // Rarer cards are worth more levels: common +1, rare +2, epic +3.
        const levels = rarityRank(rarity) + 1;
        const targetLevel = Math.min(5, lv + levels);
        pool.push({
          kind: 'upgrade',
          id: up.id,
          name: up.name,
          desc: up.desc,
          effect: up.effectLabel(targetLevel),
          levelLabel: lv > 0 ? `LV ${lv} → ${targetLevel}` : `LV ${targetLevel}`,
          fromLevel: lv,
          level: targetLevel,
          targetLevel,
          maxLevel: 5,
          before: up.stat(lv),
          after: up.stat(targetLevel),
          statUnit: up.statUnit,
          accent: cat.accent,
          category: cat.name,
          rarity,
          weight: lv >= 3 ? 2 : 5,
        });
      }
    }
    for (const leg of LEGENDARY_ABILITIES) {
      if (this.legendaries[leg.id]) continue;
      pool.push({
        kind: 'legendary',
        id: leg.id,
        name: leg.name,
        desc: leg.desc,
        effect: `Unlock [${leg.key}]`,
        levelLabel: 'LEGENDARY',
        accent: '#ffd166',
        category: 'Legendary',
        rarity: 'legendary',
        weight: wave >= 4 ? 1.35 : 0.32,
      });
    }

    const picked = [];
    const bag = pool.slice();
    // Safety net: while the player can tie fewer ropes than any giant can ask
    // for, Rope Capacity is always one of the three offers, so the run cannot
    // stall on an unbreakable tie.
    const maxRopesNeeded = ropesForHp(ROPE_HP_TIERS[ROPE_HP_TIERS.length - 1]);
    const ropeShort = wave >= 3 && 2 + (this.upgrades.deepBind || 0) < maxRopesNeeded;
    if (ropeShort) {
      const ropeIdx = bag.findIndex((c) => c.id === 'deepBind');
      if (ropeIdx >= 0) picked.push(bag.splice(ropeIdx, 1)[0]);
    }
    while (picked.length < 3 && bag.length > 0) {
      const total = bag.reduce((sum, card) => sum + card.weight, 0);
      let roll = Math.random() * total;
      let idx = bag.length - 1;
      for (let i = 0; i < bag.length; i++) {
        roll -= bag[i].weight;
        if (roll <= 0) {
          idx = i;
          break;
        }
      }
      picked.push(bag.splice(idx, 1)[0]);
    }
    if (picked.length === 0) {
      const bonusPts = 500 + wave * 100;
      return [
        {
          kind: 'bonus',
          id: 'blessing',
          bonusType: 'healTrees',
          name: 'Forest Blessing',
          desc: 'Heals every living tree by 35%.',
          effect: '+35% Tree HP',
          levelLabel: 'MAX BONUS',
          accent: '#4ade80',
          category: 'Bonus',
          rarity: 'legendary',
        },
        {
          kind: 'bonus',
          id: 'valor',
          bonusType: 'points',
          pointsAmount: bonusPts,
          name: 'Guardian Valor',
          desc: 'Bonus points for the clear.',
          effect: `+${bonusPts} Points`,
          levelLabel: 'MAX BONUS',
          accent: '#fbbf24',
          category: 'Bonus',
          rarity: 'legendary',
        },
        {
          kind: 'bonus',
          id: 'saplingRush',
          bonusType: 'resetPlantCooldown',
          name: 'Swift Saplings',
          desc: 'Plant now and heal the Main Tree.',
          effect: 'Instant Plant + Main Tree Heal',
          levelLabel: 'MAX BONUS',
          accent: '#a3e635',
          category: 'Bonus',
          rarity: 'legendary',
        },
      ];
    }
    return picked;
  }

  applyReward(card) {
    if (!card) return;
    if (card.kind === 'bonus') {
      if (card.bonusType === 'points') {
        this.awardPoints(card.pointsAmount || 500, 'Max Upgrade Bonus', { countCombo: false });
      }
      this.save();
      return;
    }
    if (this.upgrades[card.id] != null) {
      const next = card.targetLevel != null ? card.targetLevel : this.upgrades[card.id] + 1;
      this.upgrades[card.id] = Math.min(5, Math.max(this.upgrades[card.id], next));
    }
    this.save();
  }

  // Computed gameplay modifiers from upgrades
  getModifiers() {
    const u = this.upgrades;
    const spMult = 1 + (u.specialPower || 0) * 0.1;
    // Total upgrade levels across every category: the monsters use this as a
    // light adaptive-pressure signal so the challenge follows the player.
    let upgradeLevels = 0;
    for (const key in u) upgradeLevels += u[key] || 0;

    return {
      upgradeLevels,
      maxWebRange: 108 + (u.webRange || 0) * 14,
      webShootCooldown: Math.max(0.06, 0.32 * (1 - (u.webReload || 0) * 0.14)),
      maxRestrainedMonsters: 3,
      // Ropes that can hang on one monster at the same time. Base is 2.
      ropeCapacity: 2 + (u.deepBind || 0),
      subdueSpeedMult: 1 + (u.webStrength || 0) * 0.15,
      heavySubdueMult: 1 + (u.heavyRestraint || 0) * 0.18,
      treeStrainMult: 1,
      webSwitchSpeedMult: 1,
      maxAirSpeedMult: 1 + [0, 0.05, 0.1, 0.15, 0.22, 0.3][u.swingSpeed || 0],
      airControlMult: 1 + (u.airControl || 0) * 0.12,
      jumpPowerMult: 1 + (u.jumpPower || 0) * 0.06,
      airDragMult: 1,
      normalTreeHpMult: 1 + (u.normalTreeHealth || 0) * 0.1,
      mainTreeDmgMult: this.natureShieldTimer > 0 ? 0.15 : 1,
      treeRegenPerSec: (u.treeRegen || 0) * 0.9,
      treeGrowthSpeedMult: 1,
      normalTreeDmgMult: Math.max(0.35, 1 - (u.treeResistance || 0) * 0.07),
      webPullForce: 1 + (u.webPull || 0) * 0.2,
      webTrapSlow: 0,
      struggleMult: 1,
      specialPowerMult: spMult,
      plantCostMult: 1,
      plantCooldown: Math.max(3.6, 7.0 - (u.fasterPlanting || 0) * 0.7),
      plantRange: 10 + (u.plantingRange || 0) * 1.4,
      saplingHpMult: 1 + (u.strongerSaplings || 0) * 0.15,
      saplingSlow: 0,
      natureShieldActive: this.natureShieldTimer > 0,
    };
  }

  update(dt) {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.comboCount = 0;
      }
    }
    if (this.multiRestrainCooldown > 0) {
      this.multiRestrainCooldown -= dt;
    }
    for (const key of Object.keys(this.abilityCooldowns)) {
      if (this.abilityCooldowns[key] > 0) {
        this.abilityCooldowns[key] = Math.max(0, this.abilityCooldowns[key] - dt);
      }
    }
    if (this.natureShieldTimer > 0) {
      this.natureShieldTimer = Math.max(0, this.natureShieldTimer - dt);
    }
  }

  save() {
    try {
      const payload = {
        points: this.points,
        tokens: this.tokens,
        highestWave: this.highestWave,
        legendaryUnlocked: this.legendaryUnlocked,
        upgrades: this.upgrades,
        legendaries: this.legendaries,
        tutorialDone: this.tutorialDone,
        wave: this.currentWave,
        trees: this.plantedTrees,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (typeof data.points === 'number') this.points = data.points;
      if (typeof data.tokens === 'number') this.tokens = data.tokens;
      if (typeof data.highestWave === 'number') this.highestWave = data.highestWave;
      if (typeof data.legendaryUnlocked === 'boolean') {
        this.legendaryUnlocked = data.legendaryUnlocked;
      }
      if (typeof data.tutorialDone === 'boolean') {
        this.tutorialDone = data.tutorialDone;
      }
      if (typeof data.wave === 'number') {
        this.currentWave = Math.max(0, Math.floor(data.wave));
      }
      if (Array.isArray(data.trees)) {
        this.plantedTrees = data.trees
          .filter((t) => t && Number.isFinite(t.x) && Number.isFinite(t.z))
          .slice(0, 400)
          .map((t) => ({
            x: t.x,
            z: t.z,
            h: Number.isFinite(t.h) ? t.h : 46,
            a: t.a ? 1 : 0,
          }));
      }
      if (data.upgrades && typeof data.upgrades === 'object') {
        for (const k of Object.keys(this.upgrades)) {
          if (typeof data.upgrades[k] === 'number') {
            this.upgrades[k] = Math.min(5, Math.max(0, data.upgrades[k]));
          }
        }
      }
      if (data.legendaries && typeof data.legendaries === 'object') {
        for (const k of Object.keys(this.legendaries)) {
          if (typeof data.legendaries[k] === 'boolean') {
            this.legendaries[k] = data.legendaries[k];
          }
        }
      }
    } catch {
      // Ignore corrupted save
    }
  }
}
