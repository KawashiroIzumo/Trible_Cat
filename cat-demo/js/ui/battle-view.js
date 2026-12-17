/**
 * battle-view.js —— 战斗界面（M4）
 * 卡面为 210×297 PNG 整卡美术，文字按卡面坐标叠加（费用 27,24 / 名称 78,24 / 文本 20,172）。
 * 视图只读引擎状态；点击通过事件委托回落到引擎 API，不做任何数值计算。
 */

import { resultPanel } from './result-view.js';
import { AudioDirector } from '../core/audio.js';
import { Animator } from './animator.js';
import { icon } from '../core/icon-sheet.js';

const esc = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const pct = (value, max) => `${Math.max(0, Math.min(100, (value / max) * 100)).toFixed(1)}%`;

/** 资源路径：单文件构建把图片放进 __CD_ASSET_MAP（data URI），开发模式走相对路径 */
const assetSrc = (path) => {
  const map = window.__CD_ASSET_MAP;
  if (map && map[path]) return map[path];
  return /^(data:|https?:|\.\/)/.test(path) ? path : `./${path}`;
};

/** 把卡面描述里的 {dmg}/{shield}/{heal} 换成实际数值 */
function fillDesc(card) {
  const values = {};
  for (const effect of card.effects) {
    if (effect.effect === 'damage' && values.dmg === undefined) values.dmg = effect.value;
    if (effect.effect === 'shield') values.shield = effect.value;
    if (effect.effect === 'heal') values.heal = effect.value;
  }
  return card.desc.replace(/\{(\w+)\}/g, (match, key) => (key in values ? values[key] : match));
}

export class BattleView {
  constructor(engine) {
    this.engine = engine;
    this.data = engine.data;
    this.selected = null;
    this.chartOpen = false;
    this.logCollapsed = window.matchMedia('(max-width: 560px)').matches;
    this.audio = new AudioDirector(this.data.audio);
    this.animator = new Animator(this);
    this.fxQueue = [];
    this.el = null;
    this.onClick = this.onClick.bind(this);
    this.onEngineEvent = (event) => this.handleEngineEvent(event);
    this.onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if (this.chartOpen) {
        this.chartOpen = false;
        this.render();
      } else if (this.selected) {
        this.selected = null;
        this.render();
      }
    };
  }

  mount(root) {
    root.innerHTML = '<section class="battle"></section>';
    this.el = root.querySelector('.battle');
    this.el.addEventListener('click', this.onClick);
    document.addEventListener('keydown', this.onKeyDown);
    this.onResize = () => this.layoutFan();
    window.addEventListener('resize', this.onResize);
    this.engine.onAny(this.onEngineEvent);
    this.render();
    return this;
  }

  /**
   * 按容器实际宽度算叠压量：够放就少叠，放不下才收紧。
   * 上限 single card 的 18% 叠压，下限 33% 的卡宽露出。
   */
  layoutFan() {
    const hand = this.el ? this.el.querySelector('.hand') : null;
    if (!hand) return;
    const cards = hand.querySelectorAll('.card');
    if (!cards.length) return;
    const cardWidth = cards[0].getBoundingClientRect().width;
    if (!cardWidth) return;
    const count = cards.length;
    // 用视口宽度推算，避免阅读「手牌撑开容器」后测出的偏大值形成反馈环
    const plain = Math.max(200, Math.min(document.documentElement.clientWidth, 1080) - 32);
    const step = count > 1
      ? Math.max(cardWidth * 0.33, Math.min(cardWidth * 0.82, (plain - cardWidth) / (count - 1)))
      : cardWidth;
    hand.style.setProperty('--fan-overlap', `${(cardWidth - step).toFixed(1)}px`);
  }

  /**
   * 引擎事件 → 音效立刻播（与 DOM 无关），视觉表现入队。
   * 原因：出牌后的 render() 会重建 innerHTML，飘字必须在重绘之后再落。
   */
  handleEngineEvent(event) {
    switch (event.type) {
      case 'card:play':
        this.audio.play('card:play');
        if (event.comboBonus > 0) {
          this.fxQueue.push({ kind: 'banner', text: `连击 +${event.comboBonus}`, tone: 'combo' });
        }
        break;
      case 'damage':
        this.handleDamageEvent(event);
        break;
      case 'heal':
        this.audio.play('heal');
        this.fxQueue.push({ kind: 'float', side: event.side, targetId: event.targetId, text: `+${event.amount}`, tone: 'heal' });
        break;
      case 'shield':
        this.audio.play('shield');
        this.fxQueue.push({
          kind: 'float',
          side: event.side,
          targetId: event.targetId,
          text: `盾 +${event.amount}`,
          tone: 'shield'
        });
        break;
      case 'dot:tick':
        this.audio.play('burn');
        this.fxQueue.push({
          kind: 'float',
          side: event.side,
          targetId: event.targetId,
          text: `燃烧 ${event.value}`,
          tone: 'burn'
        });
        break;
      case 'turn:start':
        this.audio.play('turn:start');
        this.fxQueue.push({ kind: 'banner', text: `第 ${event.turn} 回合`, tone: 'turn' });
        break;
      case 'intent:refresh':
        this.fxQueue.push({ kind: 'pulse' });
        if (event.intentType === 'charge') this.audio.play('intent:charge');
        break;
      case 'card:burned':
        this.audio.play('card:burned');
        break;
      case 'battle:end':
        setTimeout(() => this.audio.play(event.result === 'win' ? 'win' : 'lose'), 320);
        break;
      default:
        break;
    }
  }

  handleDamageEvent(event) {
    const { side, targetId, absorbed, hpLoss, kind, mult } = event;
    if (absorbed > 0) {
      this.audio.play('shield:block');
      this.fxQueue.push({ kind: 'float', side, targetId, text: `盾 -${absorbed}`, tone: 'block' });
    }
    if (hpLoss <= 0) return;
    if (kind !== 'burn') {
      this.audio.play(kind === 'boss' || mult > 1 ? 'damage:strong' : 'damage:hit');
      if (kind === 'boss') this.fxQueue.push({ kind: 'shake' });
    }
    this.fxQueue.push({
      kind: 'float',
      side,
      targetId,
      text: `-${hpLoss}`,
      tone: side === 'boss' ? 'dmg' : 'hurt'
    });
  }

  flushFx() {
    const queue = this.fxQueue.splice(0);
    queue.forEach((item) => {
      if (item.kind === 'float') this.animator.float(item);
      else if (item.kind === 'shake') this.animator.shake(2);
      else if (item.kind === 'banner') this.animator.banner(item.text, item.tone);
      else if (item.kind === 'pulse') this.animator.pulseIntent();
    });
  }

  onClick(event) {
    if (event.target.closest('[data-action="chart-close"]')) {
      this.chartOpen = false;
      this.render();
      return;
    }
    if (this.chartOpen && !event.target.closest('.chart-panel')) {
      this.chartOpen = false;
      this.render();
      return;
    }

    const target = event.target.closest('[data-action]');
    if (!target || !this.el.contains(target)) return;
    const action = target.dataset.action;
    if (action !== 'confirm') this.audio.play('ui:click');

    if (action === 'mute') {
      this.audio.toggleMute();
      this.render();
    } else if (action === 'play') this.handlePlay(target.dataset.uid);
    else if (action === 'target') this.selectTarget(target.dataset.hero);
    else if (action === 'confirm') this.confirmPlay();
    else if (action === 'log') {
      this.logCollapsed = !this.logCollapsed;
      this.render();
    } else if (action === 'chart') {
      this.chartOpen = true;
      this.render();
    } else if (action === 'cancel') {
      this.selected = null;
      this.render();
    } else if (action === 'end') {
      this.selected = null;
      this.engine.endTurn();
      this.render();
    } else if (action === 'restart') {
      this.selected = null;
      this.chartOpen = false;
      this.engine.restart();
      this.render();
    }
  }

  /** 点卡牌只做选中/取消选中，不直接打出；能量不足的牌不可点 */
  handlePlay(uid) {
    const state = this.engine.state;
    if (state.result) return;
    const instance = state.hand.find((item) => item.uid === uid);
    if (!instance) return;
    const card = this.data.cardsById.get(instance.cardId);
    if (card.cost > state.energy) return;
    if (this.selected && this.selected.uid === uid) {
      this.selected = null;
      this.render();
      return;
    }
    this.selected = { uid, targetId: null };
    this.render();
  }

  /** 选中需要指定目标的卡牌后，点我方单位只记录目标 */
  selectTarget(heroId) {
    if (!this.selected) return;
    this.selected.targetId = heroId;
    this.render();
  }

  /** 二次确认：点「出牌」才真正落到引擎 */
  confirmPlay() {
    if (!this.selected) return;
    const { engine, data } = this;
    const instance = engine.state.hand.find((item) => item.uid === this.selected.uid);
    if (!instance) {
      this.selected = null;
      this.render();
      return;
    }
    const card = data.cardsById.get(instance.cardId);
    if (card.target === 'ally' && !this.selected.targetId) return;
    engine.playCard(this.selected.uid, card.target === 'ally' ? this.selected.targetId : undefined);
    this.selected = null;
    this.render();
  }

  /** 元素克制矩阵（行 = 我方元素，列 = 目标元素），数值全部来自 elements.mult() */
  renderChartTable() {
    const { data } = this;
    const elements = data.elements.list;
    const bossElementId = this.engine.state.boss.element;
    const head = elements
      .map((element) => {
        const isBoss = element.id === bossElementId;
        return `<th class="${isBoss ? 'boss-col' : ''}" style="color:${esc(element.color)}">${esc(element.name)}${
          isBoss ? '<span class="boss-flag">Boss</span>' : ''
        }</th>`;
      })
      .join('');
    const rows = elements
      .map((rowElement) => {
        const cells = elements
          .map((colElement) => {
            const mult = data.elements.mult(rowElement.id, colElement.id);
            const tone = mult > 1 ? 'strong' : mult < 1 ? 'weak' : 'neutral';
            const isBoss = colElement.id === bossElementId;
            return `<td class="${tone} ${isBoss ? 'boss-col' : ''}">×${mult}</td>`;
          })
          .join('');
        return `<tr><th style="color:${esc(rowElement.color)}">${esc(rowElement.name)}</th>${cells}</tr>`;
      })
      .join('');

    return `<div class="chart-table-wrap"><table class="chart-table">
      <thead><tr><th class="corner"></th>${head}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  renderChart() {
    if (!this.chartOpen) return '';
    const { data } = this;
    const ui = data.strings.ui;
    const bossElement = data.elements.byId.get(this.engine.state.boss.element);
    return `<div class="chart-mask">
      <div class="chart-panel">
        <div class="chart-head">
          <span class="chart-title">${esc(ui.elementChart)}</span>
          <button type="button" class="btn small" data-action="chart-close">${icon('ui-close')}</button>
        </div>
        <div class="chart-hint">${esc(ui.elementChartHint)}</div>
        ${this.renderChartTable()}
        <div class="chart-note">${esc(this.engine.state.boss.name)} · ${esc(bossElement ? bossElement.name : '')}
          <span class="legend strong">×${data.elements.multipliers.strong} 克制</span>
          <span class="legend weak">×${data.elements.multipliers.weak} 被克</span>
          <span class="legend neutral">×1 中性</span>
        </div>
      </div>
    </div>`;
  }

  render() {
    const { engine, data } = this;
    const state = engine.state;
    if (this.el) this.el.className = `battle${this.logCollapsed ? ' log-collapsed' : ''}`;
    const boss = state.boss;
    const bossElement = data.elements.byId.get(boss.element);
    const intent = data.intentsById.get(boss.intentCycle[state.intentIndex % boss.intentCycle.length]);
    const roles = data.strings.roles || {};
    const ui = data.strings.ui;

    const bossChips = data.elements.list
      .map((element) => ({ element, mult: data.elements.mult(element.id, boss.element) }))
      .filter((item) => item.mult !== 1)
      .map(
        (item) =>
          `<span class="chip ${item.mult > 1 ? 'strong' : 'weak'}" style="--el:${esc(item.element.color)}">${
            item.element.name
          } ×${item.mult}</span>`
      )
      .join('');

    const selectedCard = this.selected
      ? data.cardsById.get(state.hand.find((item) => item.uid === this.selected.uid)?.cardId)
      : null;
    const needTarget = Boolean(selectedCard && selectedCard.target === 'ally' && !this.selected.targetId);

    const heroCards = state.heroes
      .map((hero) => {
        const passive = hero.passiveId ? data.passivesById.get(hero.passiveId) : null;
        const targetable = Boolean(selectedCard && selectedCard.target === 'ally') && hero.alive;
        const tags = [
          hero.shield > 0 ? `<span class="tag shield">盾 ${hero.shield}</span>` : '',
          hero.burn ? `<span class="tag burn">燃烧 ${hero.burn.value}×${hero.burn.turns}</span>` : ''
        ].join('');
        return `<div class="hero-card ${hero.alive ? '' : 'dead'} ${targetable ? 'targetable' : ''}"
            ${targetable ? `data-action="target" data-hero="${hero.id}"` : ''}>
          <div class="hero-top">
            <img src="${esc(assetSrc(hero.portrait))}" alt="${esc(hero.name)}" />
            <div>
              <div class="hero-name">${esc(hero.name)}</div>
              <div class="hero-role">${icon('ui-passive', 'inline-icon')}${esc(roles[hero.role] || hero.role)}${
                passive ? ` · ${esc(passive.name)}` : ''
              }</div>
            </div>
          </div>
          <div class="bar"><i style="width:${pct(hero.hp, hero.maxHp)};background:${esc(hero.color)}"></i></div>
          <div class="hero-hp">${hero.hp} / ${hero.maxHp}</div>
          ${tags ? `<div class="hero-tags">${tags}</div>` : ''}
        </div>`;
      })
      .join('');

    // 扇形叠压：居中对称张角，边缘略下沉；4 张起启用叠压
    const handCount = state.hand.length;
    const mid = (handCount - 1) / 2;
    const spread = handCount > 1 ? Math.min(3, 24 / (handCount - 1)) : 0;

    const handCards = state.hand
      .map((instance, index) => {
        const card = data.cardsById.get(instance.cardId);
        const element = data.elements.byId.get(card.element);
        const elementColor = element ? element.color : '#c9d2e3';
        const isDamage = card.effects.some((effect) => effect.effect === 'damage');
        const mult = isDamage ? data.elements.mult(card.element, boss.element) : null;
        const disabled = card.cost > state.energy;
        const pending = this.selected !== null && this.selected.uid === instance.uid;
        const offset = index - mid;
        const rot = (offset * spread).toFixed(2);
        const lift = (Math.abs(offset) * 2.2).toFixed(1);
        return `<button type="button" class="card ${disabled ? 'disabled' : ''} ${pending ? 'pending' : ''}"
            data-action="play" data-uid="${instance.uid}" ${disabled ? 'disabled' : ''}
            style="--el:${esc(elementColor)};--rot:${rot}deg;--lift:${lift}px;--z:${index + 1}">
          ${card.art ? `<img class="card-art" src="${esc(assetSrc(card.art))}" alt="${esc(card.name)}" draggable="false" />` : ''}
          <span class="card-cost">${card.cost}</span>
          <span class="card-name">${esc(card.name)}</span>
          <span class="card-desc">${esc(fillDesc(card))}</span>
          <span class="card-el">${esc(element ? element.name : card.element)}</span>
          ${mult !== null ? `<span class="card-mult">×${mult}</span>` : ''}
        </button>`;
      })
      .join('');

    const logLines = engine.logs
      .slice(-8)
      .map((line) => `<div class="log-line">[T${line.turn}] ${esc(line.text)}</div>`)
      .join('');

    const pendingCard = selectedCard || null;

    this.el.innerHTML = `
      <header class="topbar">
        <div class="tb-title">${esc(boss.name)}<span class="tb-sub">${esc(bossElement ? bossElement.name : boss.element)}</span></div>
        <div class="tb-meta">回合 ${state.turn} / ${data.rules.maxTurns}</div>
        <button type="button" class="btn small icon-btn ${this.audio.isMuted ? 'muted' : ''}"
          data-action="mute" title="${esc(ui.soundToggle)}" aria-label="${esc(ui.soundToggle)}">${icon('ui-sound')}</button>
        <button type="button" class="btn small" data-action="restart">${icon('ui-restart')}<span>${esc(ui.restart)}</span></button>
      </header>

      <div class="boss-area">
        <div class="boss-portrait"><img src="${esc(assetSrc(boss.portrait))}" alt="${esc(boss.name)}" /></div>
        <div class="boss-main">
          <div class="boss-name">${esc(boss.name)}</div>
          <div class="bar"><i style="width:${pct(boss.hp, boss.maxHp)};background:${esc(boss.color)}"></i></div>
          <div class="boss-hp">${boss.hp} / ${boss.maxHp}${
            boss.burn ? ` · 燃烧 ${boss.burn.value}×${boss.burn.turns}` : ''
          }</div>
          <div class="intent">${icon(intent.icon || 'intent-attack', 'intent-icon')}<span>下回合：${esc(intent.name)} — ${esc(
            intent.telegraph
          )}${state.charged ? '（已蓄力）' : ''}</span></div>
          <div class="elem-row">
            ${bossChips}
            <span class="chip neutral">其余 ×1</span>
            <button type="button" class="btn small chart-btn" data-action="chart">${esc(ui.elementChart)}</button>
          </div>
        </div>
      </div>

      <div class="heroes">${heroCards}</div>

      <div class="log-panel ${this.logCollapsed ? 'collapsed' : ''}">
        <div class="log-head">
          <span class="log-title">${icon('ui-log-toggle', 'inline-icon')}${esc(ui.logTitle)}</span>
          <button type="button" class="btn small" data-action="log">${esc(
            this.logCollapsed ? ui.logExpand : ui.logCollapse
          )}</button>
        </div>
        <div class="log">${logLines}</div>
      </div>

      <div class="hand ${handCount >= 4 ? 'dense' : ''}">${handCards}</div>

      <div class="actionbar">
        <span class="energy">${icon('ui-energy', 'inline-icon')}${esc(
          ui.energy.replace('{cur}', state.energy).replace('{max}', state.energyMax)
        )}</span>
        <span class="pile">${icon('ui-deck', 'inline-icon')}${esc(ui.deck.replace('{n}', state.drawPile.length))} ·
          ${icon('ui-discard', 'inline-icon')}${esc(ui.discard.replace('{n}', state.discardPile.length))}</span>
        ${
          pendingCard
            ? `<span class="spacer-hint">${
                needTarget
                  ? `${icon('ui-target', 'inline-icon')}${esc(ui.targetHint)}`
                  : esc(ui.selectedCard.replace('{card}', pendingCard.name))
              }</span>
               <button type="button" class="btn primary" data-action="confirm" ${needTarget ? 'disabled' : ''}>${esc(
                 ui.confirmPlay
               )}</button>
               <button type="button" class="btn small" data-action="cancel">${esc(ui.cancel)}</button>`
            : ''
        }
        <span style="flex:1"></span>
        <button type="button" class="btn ${pendingCard ? '' : 'primary'}" data-action="end">${esc(ui.endTurn)}</button>
      </div>

      <div class="fx-layer"></div>
      <div class="banner"></div>
      ${this.renderChart()}
      ${state.result ? resultPanel(data, state) : ''}
    `;

    const logEl = this.el.querySelector('.log');
    if (logEl && !this.logCollapsed) logEl.scrollTop = logEl.scrollHeight;
    // 图片加载失败时保留版面：隐藏破图，给容器一个占位底，避免整屏空白
    this.el.querySelectorAll('img').forEach((img) => {
      img.addEventListener(
        'error',
        () => {
          img.classList.add('img-broken');
          if (img.parentElement) img.parentElement.classList.add('img-fallback');
        },
        { once: true }
      );
    });
    requestAnimationFrame(() => {
      this.layoutFan();
      this.flushFx();
    });
  }
}
