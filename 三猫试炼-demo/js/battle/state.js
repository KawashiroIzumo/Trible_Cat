/**
 * state.js —— 战斗状态对象与初始化
 * 只读配置来自 Registry；本文件产生的对象是每局可变状态（重开即重建）。
 */

import { createRng } from '../core/rng.js';

export function createState(data, seed) {
  const rules = data.rules;
  const bossDef = data.monsters[0];

  const boss = {
    id: bossDef.id,
    name: bossDef.name,
    element: bossDef.element,
    maxHp: bossDef.maxHp,
    hp: bossDef.maxHp,
    shield: 0,
    burn: null,
    alive: true,
    color: bossDef.color,
    portrait: bossDef.portrait,
    intentCycle: bossDef.intentCycle
  };

  const heroes = data.heroes.map((hero) => ({
    id: hero.id,
    name: hero.name,
    role: hero.role,
    element: hero.element,
    maxHp: hero.maxHp,
    hp: hero.maxHp,
    shield: 0,
    burn: null,
    alive: true,
    order: hero.order,
    passiveId: hero.passive,
    color: hero.color,
    portrait: hero.portrait,
    firstHitThisTurn: true
  }));

  const rng = createRng(seed);
  const drawPile = data.deck.cards.map((cardId, i) => ({ uid: `c${i + 1}`, cardId }));
  shuffleInPlace(drawPile, rng);

  return {
    seed,
    rng,
    turn: 1,
    phase: 'BATTLE_INIT',
    energy: 0,
    energyMax: rules.energyPerTurn,
    heroes,
    boss,
    drawPile,
    hand: [],
    discardPile: [],
    damageCardsThisTurn: 0,
    intentIndex: 0,
    charged: false,
    stats: { dealt: 0, taken: 0, cardsPlayed: 0, cardUse: {} },
    result: null
  };
}

export function shuffleInPlace(list, rng) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
