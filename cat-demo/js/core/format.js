/**
 * format.js —— 文案模板渲染
 * 缺占位符只告警不阻塞，避免调表时因文案缺失打断战斗。
 */

export function format(template, params = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, key) => {
    if (!(key in params)) {
      console.warn(`[format] 缺少占位符参数：{${key}} → ${template}`);
      return match;
    }
    return String(params[key]);
  });
}
