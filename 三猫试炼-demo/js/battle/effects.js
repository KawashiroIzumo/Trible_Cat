/**
 * effects.js —— 效果执行器注册表
 * 与 data/effects.json 一一对应；新增效果 = 加执行器 + 加表项。
 * 引擎侧提供 applyDamage / applyShield / applyHeal / applyBurn / cleanse / drawCards，
 * 保证伤害与状态只有一套入账路径。
 */

import { computeDamage } from './damage.js';

export const effectHandlers = {
  damage(ctx, effect) {
    const { engine, card, target, side, conditionalBonus = 0, comboBonus = 0 } = ctx;
    const targetElement = side === 'boss' ? engine.state.boss.element : target.element;
    const passiveBonus = engine.passiveAdd('beforeDealDamage', { target });
    const { amount, mult } = computeDamage(engine.data, {
      base: effect.value + conditionalBonus,
      element: card.element,
      targetElement,
      varianceRoll: engine.rollVariance(),
      comboBonus,
      passiveBonus
    });
    engine.applyDamage(side, target, amount, {
      source: card.name,
      element: card.element,
      elementName: engine.elementName(card.element),
      mult,
      kind: 'card'
    });
  },

  shield(ctx, effect) {
    ctx.engine.applyShield(ctx.side, ctx.target, effect.value);
  },

  heal(ctx, effect) {
    const bonus = ctx.engine.passiveAdd('beforeHeal', { target: ctx.target });
    ctx.engine.applyHeal(ctx.side, ctx.target, Math.max(0, effect.value + bonus));
  },

  burn(ctx, effect) {
    ctx.engine.applyBurn(ctx.side, ctx.target, effect.value, effect.turns);
  },

  draw(ctx, effect) {
    ctx.engine.drawCards(effect.value);
  },

  cleanse(ctx, effect) {
    ctx.engine.cleanse(ctx.side, ctx.target, effect.status);
  },

  /** 目标携带指定状态时追加基础伤害：由引擎在结算前预计算，避免顺序依赖 */
  conditionalBonusDamage() {}
};

export function runEffects(engine, card, effects, target, side, extra = {}) {
  for (const effect of effects) {
    if (engine.state.result) break;
    const handler = effectHandlers[effect.effect];
    if (!handler) {
      console.warn(`[effects] 未实现的效果：${effect.effect}`);
      continue;
    }
    handler({ engine, card, target, side, ...extra }, effect);
  }
}
