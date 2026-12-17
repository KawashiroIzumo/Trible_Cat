/**
 * win-check.js —— 胜负判定
 * 同一结算中双方同时归零时先判 Boss（胜利）。
 */

export function isBossDown(state) {
  return state.boss.hp <= 0;
}

export function isTeamDown(state) {
  return state.heroes.every((hero) => !hero.alive);
}

/** @returns {'win'|'lose'|null} */
export function checkBattleEnd(state) {
  if (isBossDown(state)) return 'win';
  if (isTeamDown(state)) return 'lose';
  return null;
}

/** 第 maxTurns 回合结束后仍未击败 Boss → 超时失败 */
export function isTimeout(state, rules) {
  return state.turn + 1 > rules.maxTurns;
}
