/**
 * battle-engine.js —— 对外 API：playCard / endTurn / restart
 * 状态机：BATTLE_INIT → PLAYER_START → PLAYER_ACTION → END_PHASE → BOSS_ACT → TURN_END → RESULT
 * 逻辑与表现分离：本类只改状态并按序产出事件，不碰 DOM。
 */

import { EventBus } from '../core/event-bus.js';
import { format } from '../core/format.js';
import { createState } from './state.js';
import { runEffects } from './effects.js';
import { passiveAdd } from './passives.js';
import { absorbDamage } from './damage.js';
import { getIntent, advanceIntentIndex, pickIntentTarget } from './intent.js';
import { checkBattleEnd, isTimeout } from './win-check.js';

const publicUnit = (unit) => ({
  id: unit.id,
  name: unit.name,
  hp: unit.hp,
  maxHp: unit.maxHp,
  shield: unit.shield,
  alive: unit.alive,
  element: unit.element,
  color: unit.color,
  portrait: unit.portrait
});

const publicHandCard = (instance) => ({ uid: instance.uid, cardId: instance.cardId });

export class BattleEngine {
  constructor(data, seed = data.rules.seed) {
    this.data = data;
    this.seed = seed;
    this.bus = new EventBus();
    this.events = [];
    this.logs = [];
    this.state = createState(data, seed);
  }

  /* ---------------- 订阅与事件 ---------------- */

  on(type, handler) {
    return this.bus.on(type, handler);
  }

  onAny(handler) {
    return this.bus.on('*', handler);
  }

  /** 取出并清空事件队列（UI 回放用） */
  drainEvents() {
    const list = this.events;
    this.events = [];
    return list;
  }

  emit(type, payload = {}) {
    // type 放在最后，避免 payload 内的同名字段覆盖事件类型
    const event = { turn: this.state ? this.state.turn : 0, ...payload, type };
    this.events.push(event);
    this.bus.emit(type, event);
    return event;
  }

  log(key, params = {}) {
    const template = this.data.strings.log[key];
    if (typeof template !== 'string') {
      console.warn(`[log] strings.json 缺少 log.${key}`);
      return '';
    }
    const text = format(template, params);
    const entry = { turn: this.state.turn, key, text };
    this.logs.push(entry);
    if (this.logs.length > this.data.rules.logLimit) this.logs.shift();
    this.emit('log', entry);
    return text;
  }

  /* ---------------- 查询工具 ---------------- */

  rollVariance() {
    const [low, high] = this.data.rules.damageVariance;
    return low + this.state.rng.next() * (high - low);
  }

  passiveAdd(trigger, ctx) {
    return passiveAdd(this.data, this.state, trigger, ctx);
  }

  elementName(elementId) {
    const element = this.data.elements.byId.get(elementId);
    return element ? element.name : elementId;
  }

  statusName(status) {
    const strings = this.data.strings.status || {};
    return strings[status] || status;
  }

  targetHasStatus(target, status) {
    if (status === 'burn') return Boolean(target.burn);
    return false;
  }

  /* ---------------- 生命周期 ---------------- */

  start() {
    const rules = this.data.rules;
    const state = this.state;
    state.phase = 'BATTLE_INIT';
    this.log('battleStart', { boss: state.boss.name });
    this.emit('battle:start', {
      seed: state.seed,
      boss: publicUnit(state.boss),
      heroes: state.heroes.map(publicUnit)
    });
    this.drawCards(rules.startHandSize);
    this.refreshIntent();
    this.beginTurn(1);
    return this;
  }

  beginTurn(turn) {
    const state = this.state;
    const rules = this.data.rules;
    state.turn = turn;
    state.phase = 'PLAYER_ACTION';
    state.energy = rules.energyPerTurn;
    state.energyMax = rules.energyPerTurn;
    state.damageCardsThisTurn = 0;
    for (const hero of state.heroes) hero.firstHitThisTurn = true;

    this.log('turnStart', { turn });
    if (!(turn === 1 && rules.skipDrawOnFirstTurn)) this.drawCards(rules.drawPerTurn);
    this.emit('turn:start', {
      turn,
      energy: state.energy,
      energyMax: state.energyMax,
      hand: state.hand.map(publicHandCard)
    });
  }

  /** 重开：同一 seed 重建状态，不重新读表 */
  restart() {
    const rules = this.data.rules;
    if (rules.randomizeSeedOnRestart) {
      this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    }
    this.events = [];
    this.logs = [];
    this.state = createState(this.data, this.seed);
    this.start();
    return this;
  }

  /* ---------------- 出牌 ---------------- */

  /**
   * @param {string} uid 手牌实例 uid
   * @param {string} [targetId] ally 类卡牌的目标英雄 id
   * @returns {{ok:boolean, reason?:string, card?:string}}
   */
  playCard(uid, targetId) {
    const state = this.state;
    const data = this.data;
    const rules = data.rules;

    if (state.result) return { ok: false, reason: 'battle-ended' };
    if (state.phase !== 'PLAYER_ACTION') return { ok: false, reason: 'not-player-phase' };

    const index = state.hand.findIndex((item) => item.uid === uid);
    if (index < 0) return { ok: false, reason: 'not-in-hand' };

    const instance = state.hand[index];
    const card = data.cardsById.get(instance.cardId);
    if (!card) return { ok: false, reason: 'unknown-card' };

    if (card.cost > state.energy) {
      this.log('noEnergy', { card: card.name });
      return { ok: false, reason: 'no-energy' };
    }

    const target = this.resolveCardTarget(card, targetId);
    if (!target) {
      this.log('noTarget', { card: card.name });
      return { ok: false, reason: 'invalid-target' };
    }

    state.hand.splice(index, 1);
    state.energy -= card.cost;
    state.discardPile.push(instance);
    state.stats.cardsPlayed += 1;
    state.stats.cardUse[card.id] = (state.stats.cardUse[card.id] || 0) + 1;

    const isDamageCard = card.effects.some((effect) => effect.effect === 'damage');
    if (isDamageCard) state.damageCardsThisTurn += 1;
    const comboBonus =
      isDamageCard && state.damageCardsThisTurn >= rules.comboStartIndex ? rules.comboBonus : 0;

    // 条件加成需在倍率前叠加，因此结算前统一预计算
    const conditionalBonus = card.effects.reduce((sum, effect) => {
      if (effect.effect !== 'conditionalBonusDamage') return sum;
      if (!this.targetHasStatus(target.unit, effect.status)) return sum;
      return sum + effect.value;
    }, 0);

    this.emit('card:play', {
      uid: instance.uid,
      cardId: card.id,
      name: card.name,
      cost: card.cost,
      element: card.element,
      cardType: card.type,
      target: { side: target.side, id: target.unit.id, name: target.unit.name },
      comboBonus,
      conditionalBonus,
      energy: state.energy
    });
    if (comboBonus > 0) this.log('combo', { card: card.name, value: comboBonus });

    runEffects(this, card, card.effects, target.unit, target.side, {
      comboBonus,
      conditionalBonus
    });

    return { ok: true, card: card.id };
  }

  resolveCardTarget(card, targetId) {
    const state = this.state;
    if (card.target === 'enemy') {
      return { side: 'boss', unit: state.boss };
    }
    if (card.target === 'allyLowest') {
      const alive = state.heroes.filter((hero) => hero.alive).sort((a, b) => a.order - b.order);
      if (alive.length === 0) return null;
      const lowest = alive.reduce((best, hero) => (hero.hp < best.hp ? hero : best), alive[0]);
      return { side: 'hero', unit: lowest };
    }
    // ally：必须显式点选一只存活猫
    const hero = state.heroes.find((item) => item.id === targetId);
    if (!hero || !hero.alive) return null;
    return { side: 'hero', unit: hero };
  }

  /* ---------------- 结束回合 ---------------- */

  endTurn() {
    const state = this.state;
    const rules = this.data.rules;
    if (state.result) return { ok: false, reason: 'battle-ended' };
    if (state.phase !== 'PLAYER_ACTION') return { ok: false, reason: 'not-player-phase' };

    state.phase = 'END_PHASE';
    this.runEndPhase();

    if (!state.result) {
      state.phase = 'BOSS_ACT';
      this.runBossAct();
    }
    if (state.result) return { ok: true };

    if (isTimeout(state, rules)) {
      state.result = 'timeout';
      state.phase = 'RESULT';
      this.log('timeout', { maxTurns: rules.maxTurns, boss: state.boss.name });
      this.emitBattleEnd();
      return { ok: true };
    }

    this.emit('turn:end', { turn: state.turn });
    advanceIntentIndex(state);
    this.refreshIntent();
    this.beginTurn(state.turn + 1);
    return { ok: true };
  }

  runEndPhase() {
    const state = this.state;
    const order = state.heroes.slice().sort((a, b) => a.order - b.order);
    for (const hero of order) {
      if (!hero.alive || !hero.burn) continue;
      this.tickBurn('hero', hero);
      if (state.result) return;
    }
    if (state.boss.burn && !state.result) this.tickBurn('boss', state.boss);
  }

  tickBurn(side, unit) {
    const state = this.state;
    const rules = this.data.rules;
    const value = unit.burn.value;
    unit.burn.turns -= 1;
    const remaining = Math.max(0, unit.burn.turns);

    this.log('burn', { target: unit.name, value });
    this.emit('dot:tick', {
      side,
      targetId: unit.id,
      targetName: unit.name,
      value,
      remaining
    });
    if (remaining === 0) unit.burn = null;

    this.applyDamage(side, unit, value, {
      kind: 'burn',
      tickShield: rules.burnTicksShield,
      elementName: this.statusName('burn'),
      log: false
    });
  }

  runBossAct() {
    const state = this.state;
    const intent = getIntent(this.data, state);
    const target = pickIntentTarget(state, intent, state.rng);

    this.log('bossAct', { boss: state.boss.name, intent: intent.name });
    this.emit('boss:act', {
      intentId: intent.id,
      name: intent.name,
      intentType: intent.type,
      target: target ? { id: target.id, name: target.name } : null,
      damage: intent.damage,
      charged: state.charged
    });

    if (intent.type === 'charge') {
      state.charged = true;
      return;
    }
    if (!target) return;

    let damage = intent.damage;
    if (state.charged && intent.chargedDamage !== null) {
      damage = intent.chargedDamage;
    }
    state.charged = false;

    this.applyDamage('hero', target, damage, {
      source: state.boss.name,
      element: state.boss.element,
      elementName: this.elementName(state.boss.element),
      mult: 1,
      kind: 'boss'
    });
  }

  refreshIntent() {
    const state = this.state;
    const intent = getIntent(this.data, state);
    this.emit('intent:refresh', {
      intentId: intent.id,
      name: intent.name,
      intentType: intent.type,
      icon: intent.icon,
      telegraph: intent.telegraph,
      damage: intent.damage,
      chargedDamage: intent.chargedDamage,
      charged: state.charged,
      turn: state.turn + (state.phase === 'PLAYER_ACTION' || state.phase === 'END_PHASE' ? 0 : 1)
    });
    this.log('intent', { boss: state.boss.name, intent: intent.name, detail: intent.telegraph });
  }

  /* ---------------- 统一入账 ---------------- */

  applyDamage(side, unit, amount, meta = {}) {
    const state = this.state;
    let value = amount;
    // 燃烧是固定值伤害，不吃被动减伤，也不消耗「本回合首次受击」标记
    const isDot = meta.kind === 'burn';
    if (side === 'hero' && !isDot) {
      value = Math.max(0, value + this.passiveAdd('beforeDamageTaken', { target: unit }));
    }

    const tickShield = meta.tickShield !== undefined ? meta.tickShield : true;
    const { absorbed, hpLoss } = absorbDamage(unit, value, tickShield);

    if (side === 'hero') {
      if (!isDot) unit.firstHitThisTurn = false;
      state.stats.taken += hpLoss;
    } else {
      state.stats.dealt += hpLoss;
    }

    this.emit('damage', {
      side,
      targetId: unit.id,
      targetName: unit.name,
      amount: value,
      absorbed,
      hpLoss,
      hp: unit.hp,
      maxHp: unit.maxHp,
      shield: unit.shield,
      element: meta.element || null,
      mult: meta.mult || 1,
      source: meta.source || '',
      kind: meta.kind || 'attack'
    });

    if (meta.log !== false) {
      this.log('damage', {
        actor: meta.source || '—',
        target: unit.name,
        value,
        element: meta.elementName || '—',
        mult: meta.mult || 1
      });
    }

    this.settleEnd();
    return { absorbed, hpLoss };
  }

  applyHeal(side, unit, amount) {
    const gained = Math.max(0, Math.min(amount, unit.maxHp - unit.hp));
    unit.hp += gained;
    this.emit('heal', {
      side,
      targetId: unit.id,
      targetName: unit.name,
      amount: gained,
      hp: unit.hp,
      maxHp: unit.maxHp
    });
    this.log('heal', { target: unit.name, value: gained });
    return gained;
  }

  applyShield(side, unit, value) {
    const cap = this.data.rules.shieldCap;
    const next = Math.min(cap, unit.shield + value);
    const gained = next - unit.shield;
    unit.shield = next;

    if (gained <= 0) {
      this.log('shieldCap', { target: unit.name, cap });
      return 0;
    }
    this.emit('shield', {
      side,
      targetId: unit.id,
      targetName: unit.name,
      amount: gained,
      total: unit.shield,
      cap
    });
    this.log('shield', { target: unit.name, value: gained, shield: unit.shield, cap });
    return gained;
  }

  applyBurn(side, unit, value, turns) {
    const refreshed = Boolean(unit.burn);
    unit.burn = { value, turns };
    this.emit('status', {
      side,
      targetId: unit.id,
      targetName: unit.name,
      status: 'burn',
      value,
      turns
    });
    this.log(refreshed ? 'burnRefresh' : 'burnApply', { target: unit.name, value, turns });
  }

  cleanse(side, unit, status) {
    if (status !== 'burn' || !unit.burn) return false;
    unit.burn = null;
    this.emit('status:clear', { side, targetId: unit.id, status });
    this.log('cleanse', { target: unit.name, status: this.statusName(status) });
    return true;
  }

  /* ---------------- 抽牌 ---------------- */

  drawCards(count) {
    const drawn = [];
    for (let i = 0; i < count; i += 1) {
      const instance = this.drawOne();
      if (instance) drawn.push(publicHandCard(instance));
    }
    return drawn;
  }

  drawOne() {
    const state = this.state;
    const rules = this.data.rules;

    if (state.drawPile.length === 0) {
      if (state.discardPile.length === 0) return null;
      state.drawPile = state.discardPile;
      state.discardPile = [];
      shuffle(state.drawPile, state.rng);
      this.log('reshuffle', {});
      this.emit('deck:reshuffle', { drawPile: state.drawPile.length });
    }

    const instance = state.drawPile.pop();
    const card = this.data.cardsById.get(instance.cardId);

    if (state.hand.length >= rules.handLimit) {
      state.discardPile.push(instance);
      this.log('handBurn', { limit: rules.handLimit, card: card.name });
      this.emit('card:burned', { uid: instance.uid, cardId: instance.cardId, name: card.name });
      return null;
    }

    state.hand.push(instance);
    this.emit('card:draw', {
      uid: instance.uid,
      cardId: instance.cardId,
      name: card.name,
      handSize: state.hand.length,
      drawPile: state.drawPile.length
    });
    return instance;
  }

  /* ---------------- 结算 ---------------- */

  settleEnd() {
    const state = this.state;
    if (state.result) return state.result;
    const result = checkBattleEnd(state);
    if (!result) return null;

    state.result = result;
    state.phase = 'RESULT';
    if (result === 'win') this.log('win', { boss: state.boss.name });
    else this.log('lose', {});
    this.emitBattleEnd();
    return result;
  }

  emitBattleEnd() {
    const state = this.state;
    this.emit('battle:end', {
      result: state.result,
      turn: state.turn,
      bossHp: state.boss.hp,
      allyHp: state.heroes.reduce((sum, hero) => sum + Math.max(0, hero.hp), 0),
      streak: { ...state.stats }
    });
  }
}

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
