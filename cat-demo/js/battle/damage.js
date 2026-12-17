/**
 * damage.js —— 伤害 / 治疗 / 护盾公式（唯一口径，见开发文档 4.3）
 * 最终伤害 D = round(B × M × R) + C + P，取整口径统一走 rules.rounding。
 */

export function roundBy(rule, value) {
  if (rule === 'floor') return Math.floor(value);
  if (rule === 'ceil') return Math.ceil(value);
  return Math.round(value);
}

/**
 * @param {object} data 只读配置
 * @param {{base:number, element:string, targetElement:string, varianceRoll:number, comboBonus?:number, passiveBonus?:number}} p
 * @returns {{amount:number, mult:number}}
 */
export function computeDamage(data, { base, element, targetElement, varianceRoll, comboBonus = 0, passiveBonus = 0 }) {
  const mult = data.elements.mult(element, targetElement);
  const scaled = roundBy(data.rules.rounding, base * mult * varianceRoll);
  return { amount: Math.max(0, scaled + comboBonus + passiveBonus), mult };
}

/**
 * 伤害入账：先扣护盾，溢出扣 HP。
 * @returns {{absorbed:number, hpLoss:number}}
 */
export function absorbDamage(unit, amount, tickShield = true) {
  const absorbed = tickShield ? Math.min(unit.shield, amount) : 0;
  if (tickShield) unit.shield -= absorbed;
  const before = unit.hp;
  unit.hp = Math.max(0, before - (amount - absorbed));
  unit.alive = unit.hp > 0;
  // hpLoss 返回实际掉血量，避免溢出伤害把统计撑大
  return { absorbed, hpLoss: before - unit.hp };
}
