/**
 * rng.js —— 单例固定种子随机（mulberry32）
 * 仅战斗逻辑使用；表现层（抖动、飘字偏移）必须用独立随机源，避免破坏可复现性。
 */

export function createRng(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(max) {
      return Math.floor(this.next() * max);
    },
    pick(list) {
      return list[this.int(list.length)];
    },
    range(min, max) {
      return min + this.next() * (max - min);
    }
  };
}
