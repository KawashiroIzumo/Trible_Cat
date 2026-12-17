/**
 * autoplay.js —— 调试用自动对战策略（供 20 局模拟与平衡验证）
 * 只调用 BattleEngine 的公开 API，证明「逻辑与表现分离」。
 */

import { BattleEngine } from '../battle/battle-engine.js';

function currentIntent(engine) {
  const state = engine.state;
  const cycle = state.boss.intentCycle;
  return engine.data.intentsById.get(cycle[state.intentIndex % cycle.length]);
}

function lowestHpHero(state) {
  const alive = state.heroes.filter((hero) => hero.alive).sort((a, b) => a.order - b.order);
  if (alive.length === 0) return null;
  return alive.reduce((best, hero) => (hero.hp < best.hp ? hero : best), alive[0]);
}

function affordable(engine) {
  const state = engine.state;
  return state.hand
    .map((instance) => ({ instance, card: engine.data.cardsById.get(instance.cardId) }))
    .filter(({ card }) => card.cost <= state.energy);
}

/** 伤害牌的性价比：伤害 + 燃烧收益，再乘元素倍率 */
function damageValue(engine, card) {
  const data = engine.data;
  const boss = engine.state.boss;
  let base = 0;
  let extra = 0;
  for (const effect of card.effects) {
    if (effect.effect === 'damage') base += effect.value;
    if (effect.effect === 'conditionalBonusDamage' && boss.burn) extra += effect.value;
    if (effect.effect === 'burn') extra += effect.value * effect.turns * 0.6;
  }
  return (base + extra) * data.elements.mult(card.element, boss.element);
}

/**
 * greedy 策略（见开发文档 6.2）：
 * Boss 意图为重击时优先护盾/治疗残血；否则优先最高性价比伤害牌；能量不足则结束回合。
 */
function greedyChoice(engine) {
  const state = engine.state;
  const data = engine.data;
  const intent = currentIntent(engine);
  const danger = intent.type === 'attack' && intent.chargedDamage !== null;
  const cards = affordable(engine);
  const target = lowestHpHero(state);

  const pick = (predicate) => cards.find(({ card }) => predicate(card));

  if (danger) {
    const shieldCard = pick((card) => card.effects.some((e) => e.effect === 'shield'));
    if (shieldCard) return { instance: shieldCard.instance, targetId: target ? target.id : undefined };

    const healCard = pick((card) => card.effects.some((e) => e.effect === 'heal'));
    if (healCard && state.heroes.some((hero) => hero.alive && hero.hp < hero.maxHp)) {
      return { instance: healCard.instance, targetId: undefined };
    }
  }

  const damageCards = cards
    .filter(({ card }) => card.effects.some((e) => e.effect === 'damage'))
    .sort((a, b) => damageValue(engine, b.card) - damageValue(engine, a.card));
  if (damageCards.length) return { instance: damageCards[0].instance, targetId: undefined };

  const healCard = pick((card) => card.effects.some((e) => e.effect === 'heal'));
  if (healCard && state.heroes.some((hero) => hero.alive && hero.hp < hero.maxHp)) {
    return { instance: healCard.instance, targetId: undefined };
  }

  const shieldCard = pick((card) => card.effects.some((e) => e.effect === 'shield'));
  if (shieldCard) return { instance: shieldCard.instance, targetId: target ? target.id : undefined };

  const anyCard = cards[0];
  if (anyCard) {
    return {
      instance: anyCard.instance,
      targetId: anyCard.card.target === 'ally' && target ? target.id : undefined
    };
  }
  return null;
}

function randomChoice(engine) {
  const cards = affordable(engine);
  if (!cards.length) return null;
  const rng = engine.state.rng;
  const choice = cards[rng.int(cards.length)];
  const target = lowestHpHero(engine.state);
  return {
    instance: choice.instance,
    targetId: choice.card.target === 'ally' && target ? target.id : undefined
  };
}

/**
 * 跑完一整局
 * @returns {{seed:number,result:string,turns:number,bossHp:number,allyHp:number,dealt:number,taken:number,cardsPlayed:number,topCards:{card:string,count:number}[]}}
 */
export function playGame(data, seed, policy = 'greedy') {
  const engine = new BattleEngine(data, seed);
  engine.start();

  let steps = 0;
  while (!engine.state.result && steps < 400) {
    steps += 1;
    const state = engine.state;
    const choice = policy === 'random' ? randomChoice(engine) : greedyChoice(engine);
    if (!choice) {
      engine.endTurn();
      continue;
    }
    const result = engine.playCard(choice.instance.uid, choice.targetId);
    if (!result.ok) engine.endTurn();
  }

  const state = engine.state;
  const topCards = Object.entries(state.stats.cardUse)
    .map(([cardId, count]) => ({
      card: data.cardsById.get(cardId) ? data.cardsById.get(cardId).name : cardId,
      count
    }))
    .sort((a, b) => b.count - a.count);

  return {
    seed,
    result: state.result || 'unfinished',
    turns: state.turn,
    bossHp: state.boss.hp,
    allyHp: state.heroes.reduce((sum, hero) => sum + Math.max(0, hero.hp), 0),
    dealt: state.stats.dealt,
    taken: state.stats.taken,
    cardsPlayed: state.stats.cardsPlayed,
    topCards
  };
}

const avg = (list, key) => (list.length ? list.reduce((sum, item) => sum + item[key], 0) / list.length : 0);

export function runSimulation(data, options = {}) {
  const runs = options.runs || data.simulation.runs;
  const seedStart = options.seedStart ?? data.simulation.seedStart;
  const policy = options.policy || data.simulation.policy;

  const details = [];
  for (let i = 0; i < runs; i += 1) {
    details.push(playGame(data, seedStart + i, policy));
  }

  const wins = details.filter((game) => game.result === 'win').length;
  const timeouts = details.filter((game) => game.result === 'timeout').length;
  const losses = details.filter((game) => game.result === 'lose').length;

  const cardTotals = new Map();
  for (const game of details) {
    for (const item of game.topCards) {
      cardTotals.set(item.card, (cardTotals.get(item.card) || 0) + item.count);
    }
  }
  const topCards = [...cardTotals.entries()]
    .map(([card, count]) => ({ card, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  return {
    runs,
    seedStart,
    policy,
    wins,
    losses,
    timeouts,
    winRate: runs ? wins / runs : 0,
    avgTurns: Number(avg(details, 'turns').toFixed(2)),
    avgAllyHp: Number(avg(details, 'allyHp').toFixed(1)),
    avgDealt: Number(avg(details, 'dealt').toFixed(1)),
    avgPlayed: Number(avg(details, 'cardsPlayed').toFixed(1)),
    topCards,
    details
  };
}
