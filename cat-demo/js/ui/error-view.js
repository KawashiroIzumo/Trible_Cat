/**
 * error-view.js —— 配置错误覆盖页
 * 每条错误必须能定位到：表名 + 下标 + 字段。
 */

const esc = (v) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * @param {Array<{table:string,index:any,field:string,message:string}>} errors
 */
export function showError(errors) {
  const app = document.getElementById('app');
  if (!app) return;

  const rows = errors
    .map(
      (e) => `<tr>
        <td class="mono">${esc(e.table)}</td>
        <td class="mono">${esc(e.index)}</td>
        <td class="mono">${esc(e.field)}</td>
        <td class="msg">${esc(e.message)}</td>
      </tr>`
    )
    .join('');

  app.innerHTML = `
    <section class="error-view" role="alert">
      <h1 class="error-title">配置校验未通过</h1>
      <p class="error-desc">共 ${errors.length} 处问题，已停在启动阶段，未进入战斗。修复后按 Ctrl+R（手机下拉刷新）重试。</p>
      <table class="error-table">
        <thead>
          <tr><th>表</th><th>下标 / 条目</th><th>字段</th><th>说明</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="error-hint">
        数据文件位于 <code>./data/</code>，下标从 0 开始；表之间只允许用 <code>id</code> 引用。
        如需绕过浏览器缓存，访问 <code>?reloadConfig=1</code>。
      </p>
    </section>`;
}
