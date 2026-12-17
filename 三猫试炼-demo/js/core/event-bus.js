/**
 * event-bus.js —— 引擎 → UI 的事件流
 * 引擎只产出事件，UI 按 presentation.json 的时长回放，逻辑与表现彻底分离。
 */

export class EventBus {
  constructor() {
    this.handlers = new Map();
  }

  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.off(type, handler);
  }

  off(type, handler) {
    const set = this.handlers.get(type);
    if (set) set.delete(handler);
  }

  emit(type, payload) {
    const set = this.handlers.get(type);
    if (set) for (const handler of [...set]) handler(payload);
    const any = this.handlers.get('*');
    if (any) for (const handler of [...any]) handler(payload);
  }
}
