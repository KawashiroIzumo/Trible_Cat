/**
 * config-loader.js —— 并行读取 data/*.json
 * 读取失败不抛出，收集为错误项交给错误页，保证「表名」可定位。
 */

export const TABLE_NAMES = [
  'rules',
  'elements',
  'heroes',
  'passives',
  'monsters',
  'intents',
  'cards',
  'effects',
  'decks',
  'presentation',
  'strings',
  'simulation',
  'audio'
];

/**
 * @param {string} base 数据目录（默认 ./data/，tools/sim.html 传 ../data/）
 * @returns {Promise<{ raw: Record<string, any>, errors: Array<{table:string,index:any,field:string,message:string}> }>}
 */
export async function loadAll(base = './data/') {
  const noStore = new URLSearchParams(location.search).get('reloadConfig') === '1';
  const errors = [];

  const pairs = await Promise.all(
    TABLE_NAMES.map(async (name) => {
      const url = `${base}${name}.json`;
      try {
        const res = await fetch(url, noStore ? { cache: 'no-store' } : undefined);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        if (!text.trim()) throw new Error('文件为空');
        return [name, JSON.parse(text)];
      } catch (err) {
        errors.push({
          table: `${name}.json`,
          index: '—',
          field: '—',
          message: `读取/解析失败：${err.message}`
        });
        return [name, null];
      }
    })
  );

  return { raw: Object.fromEntries(pairs), errors };
}
