/**
 * animator.js —— 表现层（M6）
 * 飘字 / 震屏 / 横幅 / 意图脉冲。只操作 DOM，不改状态；
 * 落点按目标元素实时测量，因此桌面与手机共用一套坐标。
 */

export class Animator {
  constructor(view) {
    this.view = view;
  }

  anchorFor(side, targetId) {
    const el = this.view.el;
    if (!el) return null;
    if (side === 'boss') return el.querySelector('.boss-portrait');
    return el.querySelector(`[data-hero="${targetId}"]`) || el.querySelector('.heroes');
  }

  /** 伤害/治疗/护盾飘字 */
  float({ side, targetId, text, tone = 'dmg' }) {
    const layer = this.view.el?.querySelector('.fx-layer');
    const anchor = this.anchorFor(side, targetId);
    if (!layer || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const l = layer.getBoundingClientRect();
    const span = document.createElement('span');
    span.className = `float float-${tone}`;
    span.textContent = text;
    span.style.left = `${a.left - l.left + a.width / 2}px`;
    span.style.top = `${a.top - l.top + a.height * 0.32}px`;
    layer.appendChild(span);
    span.addEventListener('animationend', () => span.remove());
  }

  /** 震屏：level 1 轻、2 重 */
  shake(level = 1) {
    const el = this.view.el;
    if (!el) return;
    const cls = level >= 2 ? 'shake-strong' : 'shake-light';
    el.classList.remove('shake-strong', 'shake-light');
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 340);
  }

  /** 回合/连击横幅 */
  banner(text, tone = 'turn') {
    const el = this.view.el?.querySelector('.banner');
    if (!el) return;
    el.textContent = text;
    el.className = `banner banner-${tone}`;
    void el.offsetWidth;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 950);
  }

  /** 意图刷新脉冲 */
  pulseIntent() {
    const el = this.view.el?.querySelector('.intent');
    if (!el) return;
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
    setTimeout(() => el.classList.remove('pulse'), 520);
  }
}
