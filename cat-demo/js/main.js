/**
 * main.js —— 启动链
 * 读表 → 校验构建 → 应用表现变量 → 标题页 → 开始战斗。
 */

import { loadAll } from './core/config-loader.js';
import { build } from './core/registry.js';
import { loadIconSheet } from './core/icon-sheet.js';
import { showError } from './ui/error-view.js';
import { BattleEngine } from './battle/battle-engine.js';
import { BattleView } from './ui/battle-view.js';

const PX_KEYS = new Set(['cardWidth', 'cardHeight', 'handGap', 'portraitSize', 'logHeight', 'shakePx', 'cardHoverLift']);
const MS_KEYS = new Set(['cardFly', 'damageFloat', 'turnBanner', 'intentRefresh', 'autoEndDelay']);
const BOOL_KEYS = new Set(['screenShake']);

const kebab = (key) => key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

const esc = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 把 presentation.json 逐项写入 CSS 变量，CSS 只读变量。 */
function applyPresentation(presentation) {
  const style = document.documentElement.style;
  for (const [group, values] of Object.entries(presentation)) {
    for (const [key, value] of Object.entries(values)) {
      const prefix = group === 'floatColors' ? 'float-' : group === 'effects' ? 'fx-' : '';
      let cssValue = value;
      if (group === 'timing' || MS_KEYS.has(key)) cssValue = `${value}ms`;
      else if (PX_KEYS.has(key)) cssValue = `${value}px`;
      else if (BOOL_KEYS.has(key)) cssValue = value ? '1' : '0';
      style.setProperty(`--${prefix}${kebab(key)}`, String(cssValue));
    }
  }
}

function renderTitle(data, onStart) {
  const app = document.getElementById('app');
  if (!app) return;
  const boss = data.monsters[0];
  const bossElement = data.elements.byId.get(boss.element);
  const rules = data.rules;
  const counter = data.elements.list
    .filter((element) => element.strongAgainst)
    .map((element) => {
      const target = data.elements.byId.get(element.strongAgainst);
      return `${element.name}克${target ? target.name : element.strongAgainst} ${data.elements.multipliers.strong}×`;
    })
    .join(' / ');

  app.innerHTML = `
    <section class="title-screen">
      <div class="title-logo">猫咪英雄</div>
      <div class="title-sub">三回合试炼</div>
      <button type="button" class="title-btn" id="start-battle">开始试炼</button>
      <ul class="title-tips">
        <li>三只猫对阵 ${esc(boss.name)}（${boss.maxHp} 生命 · ${esc(bossElement ? bossElement.name : boss.element)}）</li>
        <li>每回合 ${rules.energyPerTurn} 能量 · 牌库 ${data.deck.cards.length} 张 · ${rules.maxTurns} 回合上限</li>
        <li>${esc(counter)}，倍率常驻显示在 Boss 区与卡面</li>
      </ul>
      <p class="title-seed">种子 ${rules.seed} · 重开沿用同一种子</p>
    </section>`;

  const button = app.querySelector('#start-battle');
  if (button) button.addEventListener('click', onStart, { once: true });
}

function startBattle(data) {
  const engine = new BattleEngine(data);
  engine.start();
  const view = new BattleView(engine).mount(document.getElementById('app'));
  // 用户手势已发生（点开始按钮），这里可正常起 BGM；被浏览器拦截时静默
  view.audio.startBgm();
  window.__catdemo = { data, BattleEngine, engine, view };
  console.info('[战斗已开始] 控制台可用 __catdemo.engine.state / __catdemo.engine.logs 查看状态');
}

async function boot() {
  try {
    const { raw, errors } = await loadAll();
    if (errors.length) return showError(errors);

    const result = build(raw);
    if (!result.ok) return showError(result.errors);

    applyPresentation(result.data.presentation);
    await loadIconSheet();
    // 开发期直入口：?start=1 跳过标题页，便于按视口截图与回归
    if (new URLSearchParams(location.search).get('start') === '1') {
      startBattle(result.data);
      // 无手势入口时，等第一次点击再补起 BGM
      document.addEventListener('pointerdown', () => window.__catdemo?.view.audio.startBgm(), { once: true });
    } else renderTitle(result.data, () => startBattle(result.data));
  } catch (err) {
    showError([{ table: '—', index: '—', field: '—', message: `启动异常：${err.message}` }]);
    throw err;
  }
}

boot();
