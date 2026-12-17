/**
 * intent.js —— Boss 意图循环
 * 意图按 monsters.intentCycle 取模，玩家行动前必须可见。
 */

export function getIntent(data, state) {
  const cycle = state.boss.intentCycle;
  const id = cycle[state.intentIndex % cycle.length];
  return data.intentsById.get(id);
}

export function advanceIntentIndex(state) {
  const len = state.boss.intentCycle.length;
  state.intentIndex = (state.intentIndex + 1) % len;
  return state.intentIndex;
}

/** 目标选择：highestHp / lowestHp / random / none（并列时取 order 最小） */
export function pickIntentTarget(state, intent, rng) {
  const alive = state.heroes.filter((h) => h.alive).sort((a, b) => a.order - b.order);
  if (alive.length === 0) return null;
  switch (intent.target) {
    case 'highestHp':
      return alive.reduce((best, h) => (h.hp > best.hp ? h : best), alive[0]);
    case 'lowestHp':
      return alive.reduce((best, h) => (h.hp < best.hp ? h : best), alive[0]);
    case 'random':
      return alive[rng.int(alive.length)];
    default:
      return null;
  }
}
