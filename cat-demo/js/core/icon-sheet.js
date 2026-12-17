/**
 * icon-sheet.js —— 把 assets/icons/*.svg 收成内联 symbol 精灵图。
 * 为什么不用 <img>：图标用 currentColor，内联后才能跟随文字色（元素色、警示色）。
 */

const ICON_NAMES = [
  'intent-attack',
  'intent-charge',
  'intent-heavy',
  'ui-energy',
  'ui-shield',
  'ui-burn',
  'ui-deck',
  'ui-discard',
  'ui-restart',
  'ui-target',
  'ui-passive',
  'ui-log-toggle',
  'ui-close',
  'ui-swipe',
  'ui-sound',
  'ui-combo',
  'el-fire',
  'el-wind',
  'el-water',
  'el-nature',
  'el-phys'
];

const BASE = './assets/icons/';

export async function loadIconSheet() {
  if (document.getElementById('icon-sheet')) return;
  const parts = await Promise.all(
    ICON_NAMES.map(async (name) => {
      try {
        const res = await fetch(`${BASE}${name}.svg`);
        if (!res.ok) return '';
        const text = await res.text();
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        const svg = doc.querySelector('svg');
        if (!svg) return '';
        const viewBox = svg.getAttribute('viewBox') || '0 0 24 24';
        // 根节点上的呈现属性（stroke / fill / stroke-width…）必须搬到 symbol 上，
        // 否则子路径会退回默认 fill:black，图标变成黑块。
        const carry = [...svg.attributes]
          .filter((attr) => !['xmlns', 'viewBox', 'width', 'height'].includes(attr.name))
          .map((attr) => `${attr.name}="${attr.value}"`)
          .join(' ');
        return `<symbol id="icon-${name}" viewBox="${viewBox}" ${carry}>${svg.innerHTML}</symbol>`;
      } catch (err) {
        return '';
      }
    })
  );

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('id', 'icon-sheet');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.display = 'none';
  svg.innerHTML = parts.join('');
  document.body.prepend(svg);
}

/** 生成 <svg><use></svg>，颜色继承 currentColor */
export function icon(name, className = '') {
  return `<svg class="icon ${className}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
}
