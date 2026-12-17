/**
 * audio.js —— 音频导演（M6）
 * 只负责播放与静音状态，不参与战斗逻辑；缺文件或自动播放被拦时静默降级。
 */

const MUTE_KEY = 'catdemo.muted';

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

export class AudioDirector {
  constructor(config, base = './assets/audio/') {
    this.config = config;
    this.base = base;
    this.masterVolume = clamp01(config.masterVolume);
    this.muted = this.readMuted();
    this.pool = new Map();
    this.bgmEl = null;
  }

  readMuted() {
    try {
      const raw = localStorage.getItem(MUTE_KEY);
      if (raw !== null) return raw === '1';
    } catch (err) {
      /* 隐私模式下 localStorage 可能不可用，忽略 */
    }
    return Boolean(this.config.muted);
  }

  persist() {
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch (err) {
      /* 同上 */
    }
  }

  get isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    this.persist();
    if (this.muted) this.pauseBgm();
    else this.startBgm();
    return this.muted;
  }

  url(file) {
    return new URL(`${this.base}${file}`, document.baseURI).href;
  }

  template(file) {
    if (!this.pool.has(file)) {
      const el = new Audio(this.url(file));
      el.preload = 'auto';
      this.pool.set(file, el);
    }
    return this.pool.get(file);
  }

  /** 播一个事件音效；key 对应 audio.json 的 sfx 键 */
  play(key) {
    if (this.muted) return;
    const def = this.config.sfx[key];
    if (!def) return;
    const el = this.template(def.file).cloneNode();
    el.volume = clamp01(def.volume * this.masterVolume);
    const played = el.play();
    if (played && played.catch) played.catch(() => {});
  }

  startBgm() {
    if (this.muted) return;
    const def = this.config.bgm;
    if (!def) return;
    if (!this.bgmEl) {
      this.bgmEl = new Audio(this.url(def.file));
      this.bgmEl.loop = true;
      this.bgmEl.volume = clamp01(def.volume * this.masterVolume);
      this.bgmEl.preload = 'auto';
    }
    const played = this.bgmEl.play();
    if (played && played.catch) played.catch(() => {});
  }

  pauseBgm() {
    if (this.bgmEl) this.bgmEl.pause();
  }
}
