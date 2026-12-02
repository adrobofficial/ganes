const SAVE_KEY = 'giant_forest_web_swinger_save_v1';

export const STANDARD_PRICES = [250, 500, 900, 1500, 2500];

export const POINT_REWARDS = {
  defeatNormalMonster: 100,
  defeatStrongMonster: 250,
  restrainMonster: 50,
  multiRestrainBonus: 150,
  saveTree: 75,
  defendMainTree: 300,
  plantTree: 25,
};

export const UPGRADE_CATEGORIES = [
  {
    id: 'webMastery',
    name: 'Web Mastery',
    accent: '#7dff9c',
    upgrades: [
      {
        id: 'webStrength',
        name: 'Web Strength',
        desc: 'Subdues restrained monsters faster and improves restraint grip.',
        effectLabel: (lv) => `+${lv * 15}% Subdue Speed`,
      },
      {
        id: 'multiWeb',
        name: 'Multi-Web',
        desc: 'How many monsters you can restrain at once. Starts at 2.',
        effectLabel: (lv) => `${2 + lv} max restrained`,
      },
      {
        id: 'webRange',
        name: 'Web Range',
        desc: 'Increases maximum web shooting distance.',
        effectLabel: (lv) => `+${lv * 14} Range`,
      },
      {
        id: 'webReload',
        name: 'Web Reload Speed',
        desc: 'Reduces delay between consecutive web shots.',
        effectLabel: (lv) => `-${lv * 14}% Cooldown`,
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
        desc: 'Increases maximum web-swinging and aerial speed.',
        effectLabel: (lv) => `+${[0, 5, 10, 15, 22, 30][lv]}% Max Speed`,
      },
      {
        id: 'airControl',
        name: 'Air Control',
        desc: 'Improves steering responsiveness while airborne and swinging.',
        effectLabel: (lv) => `+${lv * 12}% Air Steer`,
      },
      {
        id: 'jumpPower',
        name: 'Jump Power',
        desc: 'Increases ground jump and web-zip launch strength.',
        effectLabel: (lv) => `+${lv * 6}% Jump Height`,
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
        name: 'Normal Tree Health',
        desc: 'Increases maximum health of all ordinary forest trees.',
        effectLabel: (lv) => `+${lv * 10}% Tree HP`,
      },
      {
        id: 'treeRegen',
        name: 'Tree Regeneration',
        desc: 'Damaged living trees slowly regenerate health over time.',
        effectLabel: (lv) => `+${(lv * 0.9).toFixed(1)} HP/s`,
      },
      {
        id: 'treeResistance',
        name: 'Tree Resistance',
        desc: 'Reduces monster melee damage against ordinary trees.',
        effectLabel: (lv) => `-${lv * 7}% Monster Dmg`,
      },
    ],
  },
  {
    id: 'power',
    name: 'Power',
    accent: '#fbbf24',
    upgrades: [
      {
        id: 'webPull',
        name: 'Stronger Web Pull',
        desc: 'Pulls tethered monsters toward you and deals impact stun.',
        effectLabel: (lv) => `+${lv * 20}% Pull Force`,
      },
      {
        id: 'heavyRestraint',
        name: 'Heavy Monster Restraint',
        desc: 'Restrains large & boss monsters much more effectively.',
        effectLabel: (lv) => `+${lv * 18}% Heavy Grip`,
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
        desc: 'Reduces the cooldown between planting trees.',
        effectLabel: (lv) => `-${(lv * 0.7).toFixed(1)}s Cooldown`,
      },
      {
        id: 'plantingRange',
        name: 'Planting Range',
        desc: 'Increases how far ahead you can plant new trees.',
        effectLabel: (lv) => `+${(lv * 1.4).toFixed(1)}m Range`,
      },
      {
        id: 'strongerSaplings',
        name: 'Stronger Saplings',
        desc: 'Newly planted trees start with bonus maximum health.',
        effectLabel: (lv) => `+${lv * 15}% Sapling HP`,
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
        pool.push({
          kind: 'upgrade',
          id: up.id,
          name: up.name,
          desc: up.desc,
          effect: up.effectLabel(lv + 1),
          levelLabel: `LV ${lv + 1}`,
          accent: cat.accent,
          category: cat.name,
          rarity: lv >= 3 ? 'rare' : 'common',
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
          id: 'treeRegen',
          bonusType: 'healTrees',
          name: 'Forest Blessing',
          desc: 'All upgrades maxed! Restores 35% HP to all living trees.',
          effect: '+35% Tree HP',
          levelLabel: 'MAX BONUS',
          accent: '#4ade80',
          category: 'Bonus',
          rarity: 'rare',
        },
        {
          kind: 'bonus',
          id: 'specialPower',
          bonusType: 'points',
          pointsAmount: bonusPts,
          name: 'Guardian Valor',
          desc: 'All upgrades maxed! Grants bonus points for clearing the wave.',
          effect: `+${bonusPts} Points`,
          levelLabel: 'MAX BONUS',
          accent: '#fbbf24',
          category: 'Bonus',
          rarity: 'rare',
        },
        {
          kind: 'bonus',
          id: 'fasterPlanting',
          bonusType: 'resetPlantCooldown',
          name: 'Swift Saplings',
          desc: 'All upgrades maxed! Resets planting cooldown and heals the Main Tree.',
          effect: 'Instant Plant + Main Tree Heal',
          levelLabel: 'MAX BONUS',
          accent: '#a3e635',
          category: 'Bonus',
          rarity: 'rare',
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
      this.upgrades[card.id] = Math.min(5, this.upgrades[card.id] + 1);
    }
    this.save();
  }

  // Computed gameplay modifiers from upgrades
  getModifiers() {
    const u = this.upgrades;
    const spMult = 1 + (u.specialPower || 0) * 0.1;

    return {
      maxWebRange: 108 + (u.webRange || 0) * 14,
      webShootCooldown: Math.max(0.06, 0.32 * (1 - (u.webReload || 0) * 0.14)),
      maxRestrainedMonsters: 2 + (u.multiWeb || 0),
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
      plantCooldown: Math.max(4.2, 8.5 - (u.fasterPlanting || 0) * 0.7),
      plantRange: 8.5 + (u.plantingRange || 0) * 1.4,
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
