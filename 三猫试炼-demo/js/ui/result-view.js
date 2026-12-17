/**
 * result-view.js —— 结算面板（胜负标题 + 统计数据 + 重开）
 */

export function resultPanel(data, state) {
  const strings = data.strings.result;
  const win = state.result === 'win';
  const title = win ? strings.titleWin : strings.titleLose;
  const note =
    state.result === 'timeout'
      ? `第 ${data.rules.maxTurns} 回合结束仍未击败 ${state.boss.name}`
      : '';
  const allyHp = state.heroes.reduce((sum, hero) => sum + Math.max(0, hero.hp), 0);
  const rows = [
    [strings.turns, state.turn],
    [strings.bossHp.replace('{boss}', state.boss.name), `${state.boss.hp} / ${state.boss.maxHp}`],
    [strings.allyHp, allyHp],
    [strings.dealt, state.stats.dealt],
    [strings.taken, state.stats.taken],
    [strings.cardsPlayed, state.stats.cardsPlayed]
  ];

  return `<div class="result-mask">
    <div class="result-panel">
      <div class="result-title">${title}</div>
      ${note ? `<div class="result-note">${note}</div>` : ''}
      <div class="result-rows">
        ${rows.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('')}
      </div>
      <button class="btn primary" data-action="restart">${data.strings.ui.restart}</button>
    </div>
  </div>`;
}
