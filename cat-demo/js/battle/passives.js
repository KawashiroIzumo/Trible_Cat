/**
 * passives.js —— 被动触发点
 * 触发器与条件全部来自 passives.json，代码只负责匹配与求和。
 */

/**
 * @param {object} data 只读配置
 * @param {object} state 战斗状态
 * @param {'beforeDamageTaken'|'beforeDealDamage'|'beforeHeal'} trigger
 * @param {{target?:object}} ctx
 * @returns {number} 加成总和（可为负）
 */
export function passiveAdd(data, state, trigger, ctx = {}) {
  let total = 0;
  for (const hero of state.heroes) {
    if (!hero.alive) continue;
    const passive = hero.passiveId ? data.passivesById.get(hero.passiveId) : null;
    if (!passive || passive.trigger !== trigger) continue;
    // 「每回合首次受到伤害 -N」只作用于被动持有者自己
    if (trigger === 'beforeDamageTaken' && ctx.target !== hero) continue;
    if (!conditionMet(passive.condition, hero, ctx)) continue;
    for (const effect of passive.effects) {
      if (effect.op === 'add') total += effect.value;
    }
  }
  return total;
}

function conditionMet(condition, hero, ctx) {
  if (!condition) return true;
  if (condition.selfAlive) return hero.alive;
  if (condition.firstHitThisTurn) return Boolean(ctx.target && ctx.target.firstHitThisTurn);
  if (condition.targetHpBelowPct !== undefined) {
    const target = ctx.target;
    if (!target) return false;
    return target.hp / target.maxHp < condition.targetHpBelowPct;
  }
  return true;
}
