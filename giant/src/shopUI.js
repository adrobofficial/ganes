import { UPGRADE_CATEGORIES, STANDARD_PRICES } from './progression.js';

export class ShopUI {
  constructor(progression, onToggle, onUpgradePurchased) {
    this.progression = progression;
    this.onToggle = onToggle;
    this.onUpgradePurchased = onUpgradePurchased;

    this.isOpen = false;
    this.activeTab = UPGRADE_CATEGORIES[0].id;

    this.modalEl = document.getElementById('shop-modal');
    this.pointsEl = document.getElementById('shop-points');
    this.tokensEl = document.getElementById('shop-tokens');
    this.tabsEl = document.getElementById('shop-tabs');
    this.gridEl = document.getElementById('shop-grid');
    this.closeBtn = document.getElementById('shop-close-btn');

    this.closeBtn.addEventListener('click', () => this.close());
    this._renderTabs();
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.modalEl.classList.remove('hidden');
    this.render();
    if (this.onToggle) this.onToggle(true);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.modalEl.classList.add('hidden');
    if (this.onToggle) this.onToggle(false);
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  _renderTabs() {
    this.tabsEl.innerHTML = '';

    for (const cat of UPGRADE_CATEGORIES) {
      const btn = document.createElement('button');
      btn.className = 'shop-tab';
      btn.dataset.tab = cat.id;
      btn.textContent = cat.name;
      btn.addEventListener('click', () => {
        this.activeTab = cat.id;
        this.render();
      });
      this.tabsEl.appendChild(btn);
    }
  }

  render() {
    this.pointsEl.textContent = this.progression.points.toLocaleString();
    this.tokensEl.textContent = this.progression.tokens;

    for (const btn of this.tabsEl.children) {
      btn.classList.toggle('active', btn.dataset.tab === this.activeTab);
    }

    this.gridEl.innerHTML = '';

    const cat = UPGRADE_CATEGORIES.find((c) => c.id === this.activeTab);
    if (!cat) return;

    for (const up of cat.upgrades) {
      const lv = this.progression.getLevel(up.id);
      const isMax = lv >= 5;
      const price = isMax ? 0 : STANDARD_PRICES[lv];
      const canBuy = this.progression.canBuyUpgrade(up.id);

      const card = document.createElement('div');
      card.className = `upgrade-card${isMax ? ' maxed' : ''}`;

      const pips = Array.from({ length: 5 }, (_, i) =>
        `<span class="lvl-pip${i < lv ? ' filled' : ''}"></span>`
      ).join('');

      card.innerHTML = `
        <div class="up-top">
          <div class="up-name">${up.name}</div>
          <div class="up-lvl">Lv ${lv}/5</div>
        </div>
        <div class="up-pips">${pips}</div>
        <div class="up-desc">${up.desc}</div>
        <div class="up-effect">
          <span>Current: <b>${up.effectLabel(lv)}</b></span>
          ${!isMax ? `<span class="up-next">Next: <b>${up.effectLabel(lv + 1)}</b></span>` : ''}
        </div>
        <button class="up-buy-btn" ${!canBuy ? 'disabled' : ''}>
          ${isMax ? 'MAX LEVEL' : `UPGRADE • ${price.toLocaleString()} PTS`}
        </button>
      `;

      const buyBtn = card.querySelector('.up-buy-btn');
      buyBtn.addEventListener('click', () => {
        if (this.progression.buyUpgrade(up.id)) {
          if (this.onUpgradePurchased) this.onUpgradePurchased(up.id, up.name, lv + 1);
          this.render();
        }
      });

      this.gridEl.appendChild(card);
    }
  }

  _renderLegendaries() {
    const unlockedByMilestone = this.progression.legendaryUnlocked;
    const hasToken = this.progression.tokens > 0;

    if (!unlockedByMilestone) {
      const notice = document.createElement('div');
      notice.className = 'legendary-notice';
      notice.innerHTML = hasToken
        ? `You have <b>${this.progression.tokens} Special Token</b> — you can unlock a Legendary early, or reach <b>Wave 10</b> to unlock all Legendaries!`
        : `Reach <b>Wave 10</b> (or earn a <b>Special Token</b> at Wave 5) to unlock Legendary Abilities.`;
      this.gridEl.appendChild(notice);
    }

    for (const leg of LEGENDARY_ABILITIES) {
      const owned = this.progression.legendaries[leg.id];
      const canBuy = this.progression.canBuyLegendary(leg.id);
      const locked = !unlockedByMilestone && !hasToken && !owned;

      const card = document.createElement('div');
      card.className = `upgrade-card legendary-card${owned ? ' maxed' : ''}${locked ? ' locked' : ''}`;
      card.innerHTML = `
        <div class="up-top">
          <div class="up-name">★ ${leg.name}</div>
          <div class="up-lvl">KEY [${leg.key}]</div>
        </div>
        <div class="up-desc">${leg.desc}</div>
        <div class="up-effect">
          <span>Cooldown: <b>${leg.cooldown}s</b></span>
          ${leg.duration ? `<span>Duration: <b>${leg.duration}s</b></span>` : ''}
        </div>
        <button class="up-buy-btn legendary-btn" ${owned || !canBuy ? 'disabled' : ''}>
          ${
            owned
              ? 'UNLOCKED'
              : locked
              ? `LOCKED (WAVE 10 / TOKEN)`
              : `UNLOCK • ${leg.price.toLocaleString()} PTS`
          }
        </button>
      `;

      const buyBtn = card.querySelector('.up-buy-btn');
      buyBtn.addEventListener('click', () => {
        if (this.progression.buyLegendary(leg.id)) {
          if (this.onUpgradePurchased) this.onUpgradePurchased(leg.id, leg.name, 1, true);
          this.render();
        }
      });

      this.gridEl.appendChild(card);
    }
  }
}
