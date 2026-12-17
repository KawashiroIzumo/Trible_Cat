/**
 * registry.js —— 配置校验与运行时只读数据构建
 * 顺序：校验各表 → 建 id 索引 → 建元素倍率 → 展开牌库 → 深冻结。
 * 任一表非法即返回错误列表（表名 + 下标 + 字段），主流程停在错误页。
 */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ROLE_SET = new Set(['tank', 'dps', 'healer']);
const TRIGGER_SET = new Set(['beforeDamageTaken', 'beforeDealDamage', 'beforeHeal']);
const OP_SET = new Set(['add']);
const CONDITION_KEYS = new Set(['firstHitThisTurn', 'targetHpBelowPct', 'selfAlive']);
const INTENT_TYPE_SET = new Set(['attack', 'charge']);
const INTENT_TARGET_SET = new Set(['highestHp', 'lowestHp', 'none', 'random']);
const CARD_TYPE_SET = new Set(['damage', 'defense', 'heal', 'buff']);
const CARD_TARGET_SET = new Set(['enemy', 'ally', 'allyLowest']);
const ROUNDING_SET = new Set(['round', 'floor', 'ceil']);
const POLICY_SET = new Set(['greedy', 'random']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isArr = (v) => Array.isArray(v);
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isBool = (v) => typeof v === 'boolean';
const isHex = (v) => isStr(v) && HEX.test(v);

const REQUIRED_STRINGS = {
  log: ['battleStart', 'turnStart', 'damage', 'shield', 'heal', 'burn', 'combo',
    'handBurn', 'reshuffle', 'intent', 'win', 'lose', 'timeout'],
  ui: ['energy', 'endTurn', 'restart', 'turn', 'deck', 'discard', 'cancel', 'targetHint'],
  result: ['titleWin', 'titleLose', 'turns', 'bossHp', 'allyHp', 'dealt', 'taken', 'cardsPlayed']
};

/**
 * @param {Record<string, any>} raw 由 config-loader 读到的原始表
 * @returns {{ok:boolean, data?:object, errors:Array}}
 */
export function build(raw) {
  const errors = [];
  const push = (table, index, field, message) => errors.push({ table, index, field, message });

  /* ---------------- elements ---------------- */
  const elementById = new Map();
  const elements = [];
  const multipliers = { strong: 1.5, weak: 0.75, neutral: 1 };

  if (!isObj(raw.elements) || !isArr(raw.elements.elements)) {
    push('elements.json', '—', 'elements', '缺少 elements 数组');
  } else {
    if (!isObj(raw.elements.multipliers)) {
      push('elements.json', '—', 'multipliers', '缺少 multipliers 对象');
    } else {
      for (const key of ['strong', 'weak', 'neutral']) {
        const v = raw.elements.multipliers[key];
        if (!isNum(v) || v <= 0) push('elements.json', '—', `multipliers.${key}`, '必须是大于 0 的数字');
        else multipliers[key] = v;
      }
    }

    raw.elements.elements.forEach((el, i) => {
      if (!isObj(el)) return push('elements.json', i, '—', '条目必须是对象');
      if (!isStr(el.id)) return push('elements.json', i, 'id', '缺少非空字符串');
      if (elementById.has(el.id)) return push('elements.json', i, 'id', `id 重复：${el.id}`);
      if (!isStr(el.name)) push('elements.json', i, 'name', '缺少非空字符串');
      if (!isHex(el.color)) push('elements.json', i, 'color', '必须是 #RGB/#RRGGBB 颜色');
      if (!isStr(el.icon)) push('elements.json', i, 'icon', '缺少图标 id');
      elementById.set(el.id, el);
      elements.push(el);
    });

    raw.elements.elements.forEach((el, i) => {
      if (!isObj(el) || !isStr(el.id)) return;
      const target = el.strongAgainst;
      if (target !== null && !elementById.has(target)) {
        push('elements.json', i, 'strongAgainst', `引用了不存在或未定义的元素：${target}`);
      }
      if (target === el.id) push('elements.json', i, 'strongAgainst', '不能克制自己');
    });
  }

  const mult = (a, b) => {
    const A = elementById.get(a);
    const B = elementById.get(b);
    if (!A || !B) return multipliers.neutral;
    if (A.strongAgainst === b) return multipliers.strong;
    if (B.strongAgainst === a) return multipliers.weak;
    return multipliers.neutral;
  };

  /* ---------------- effects（效果库） ---------------- */
  const effectsById = new Map();
  if (!isObj(raw.effects) || !isArr(raw.effects.effects)) {
    push('effects.json', '—', 'effects', '缺少 effects 数组');
  } else {
    raw.effects.effects.forEach((fx, i) => {
      if (!isObj(fx)) return push('effects.json', i, '—', '条目必须是对象');
      if (!isStr(fx.effect)) return push('effects.json', i, 'effect', '缺少非空字符串');
      if (effectsById.has(fx.effect)) return push('effects.json', i, 'effect', `effect 重复：${fx.effect}`);
      if (!isArr(fx.params) || fx.params.some((p) => !isStr(p))) {
        push('effects.json', i, 'params', '必须是字符串数组');
      }
      if (!isBool(fx.targetable)) push('effects.json', i, 'targetable', '必须是布尔值');
      if (!isStr(fx.desc)) push('effects.json', i, 'desc', '缺少说明文案');
      effectsById.set(fx.effect, fx);
    });
  }

  /* ---------------- passives ---------------- */
  const passivesById = new Map();
  if (!isObj(raw.passives) || !isArr(raw.passives.passives)) {
    push('passives.json', '—', 'passives', '缺少 passives 数组');
  } else {
    raw.passives.passives.forEach((ps, i) => {
      if (!isObj(ps)) return push('passives.json', i, '—', '条目必须是对象');
      if (!isStr(ps.id)) return push('passives.json', i, 'id', '缺少非空字符串');
      if (passivesById.has(ps.id)) return push('passives.json', i, 'id', `id 重复：${ps.id}`);
      if (!isStr(ps.name)) push('passives.json', i, 'name', '缺少非空字符串');
      if (!TRIGGER_SET.has(ps.trigger)) push('passives.json', i, 'trigger', `必须是 ${[...TRIGGER_SET].join(' / ')}`);
      if (!isObj(ps.condition)) {
        push('passives.json', i, 'condition', '缺少 condition 对象');
      } else {
        for (const key of Object.keys(ps.condition)) {
          if (!CONDITION_KEYS.has(key)) push('passives.json', i, `condition.${key}`, '未知条件字段');
        }
        const pct = ps.condition.targetHpBelowPct;
        if (pct !== undefined && (!isNum(pct) || pct <= 0 || pct > 1)) {
          push('passives.json', i, 'condition.targetHpBelowPct', '必须是 (0, 1] 之间的数字');
        }
      }
      if (!isArr(ps.effects) || ps.effects.length === 0) {
        push('passives.json', i, 'effects', '必须是非空数组');
      } else {
        ps.effects.forEach((eff, j) => {
          if (!isObj(eff)) return push('passives.json', i, `effects[${j}]`, '必须是对象');
          if (!OP_SET.has(eff.op)) push('passives.json', i, `effects[${j}].op`, `必须是 ${[...OP_SET].join(' / ')}`);
          if (!isNum(eff.value)) push('passives.json', i, `effects[${j}].value`, '必须是数字');
        });
      }
      if (!isStr(ps.desc)) push('passives.json', i, 'desc', '缺少说明文案');
      passivesById.set(ps.id, ps);
    });
  }

  /* ---------------- intents ---------------- */
  const intentsById = new Map();
  if (!isObj(raw.intents) || !isArr(raw.intents.intents)) {
    push('intents.json', '—', 'intents', '缺少 intents 数组');
  } else {
    raw.intents.intents.forEach((it, i) => {
      if (!isObj(it)) return push('intents.json', i, '—', '条目必须是对象');
      if (!isStr(it.id)) return push('intents.json', i, 'id', '缺少非空字符串');
      if (intentsById.has(it.id)) return push('intents.json', i, 'id', `id 重复：${it.id}`);
      if (!isStr(it.name)) push('intents.json', i, 'name', '缺少非空字符串');
      if (!INTENT_TYPE_SET.has(it.type)) push('intents.json', i, 'type', `必须是 ${[...INTENT_TYPE_SET].join(' / ')}`);
      if (!isInt(it.damage) || it.damage < 0) push('intents.json', i, 'damage', '必须是非负整数');
      if (it.chargedDamage !== null && (!isInt(it.chargedDamage) || it.chargedDamage < 0)) {
        push('intents.json', i, 'chargedDamage', '必须是非负整数或 null');
      }
      if (!INTENT_TARGET_SET.has(it.target)) push('intents.json', i, 'target', `必须是 ${[...INTENT_TARGET_SET].join(' / ')}`);
      if (it.buff !== null && !isObj(it.buff)) push('intents.json', i, 'buff', '必须是对象或 null');
      if (!isStr(it.icon)) push('intents.json', i, 'icon', '缺少图标 id');
      if (!isStr(it.telegraph)) push('intents.json', i, 'telegraph', '缺少预告文案');
      intentsById.set(it.id, it);
    });
  }

  /* ---------------- cards ---------------- */
  const cardsById = new Map();
  if (!isObj(raw.cards) || !isArr(raw.cards.cards)) {
    push('cards.json', '—', 'cards', '缺少 cards 数组');
  } else {
    raw.cards.cards.forEach((card, i) => {
      if (!isObj(card)) return push('cards.json', i, '—', '条目必须是对象');
      if (!isStr(card.id)) return push('cards.json', i, 'id', '缺少非空字符串');
      if (cardsById.has(card.id)) return push('cards.json', i, 'id', `id 重复：${card.id}`);
      if (!isStr(card.name)) push('cards.json', i, 'name', '缺少非空字符串');
      if (!isInt(card.cost) || card.cost < 0 || card.cost > 3) {
        push('cards.json', i, 'cost', '必须是 0-3 的整数');
      }
      if (!elementById.has(card.element)) {
        push('cards.json', i, 'element', `引用了不存在的元素：${card.element}`);
      }
      if (!CARD_TYPE_SET.has(card.type)) push('cards.json', i, 'type', `必须是 ${[...CARD_TYPE_SET].join(' / ')}`);
      if (!CARD_TARGET_SET.has(card.target)) push('cards.json', i, 'target', `必须是 ${[...CARD_TARGET_SET].join(' / ')}`);
      if (!isStr(card.icon)) push('cards.json', i, 'icon', '缺少图标 id');
      if (card.art !== undefined) {
        if (!isStr(card.art) || !/^assets\/cards\/card-[a-z0-9_]+\.png$/.test(card.art)) {
          push('cards.json', i, 'art', '必须以 assets/cards/card-<id>.png 形式给出');
        } else if (card.art !== `assets/cards/card-${card.id}.png`) {
          push('cards.json', i, 'art', `文件名必须与 id 一致：assets/cards/card-${card.id}.png`);
        }
      }
      if (!isStr(card.desc)) push('cards.json', i, 'desc', '缺少描述模板');

      if (!isArr(card.effects) || card.effects.length === 0) {
        push('cards.json', i, 'effects', '必须是非空数组');
      } else {
        card.effects.forEach((eff, j) => {
          if (!isObj(eff)) return push('cards.json', i, `effects[${j}]`, '必须是对象');
          const def = effectsById.get(eff.effect);
          if (!def) {
            return push('cards.json', i, `effects[${j}].effect`, `未知效果：${eff.effect}`);
          }
          def.params.forEach((param) => {
            if (!(param in eff)) {
              return push('cards.json', i, `effects[${j}].${param}`, `缺少参数 ${param}`);
            }
            const v = eff[param];
            if (param === 'value' && !isNum(v)) push('cards.json', i, `effects[${j}].value`, '必须是数字');
            if (param === 'turns' && (!isInt(v) || v <= 0)) push('cards.json', i, `effects[${j}].turns`, '必须是正整数');
            if (param === 'status' && !isStr(v)) push('cards.json', i, `effects[${j}].status`, '必须是非空字符串');
          });
        });
      }
      cardsById.set(card.id, card);
    });
  }

  /* ---------------- decks ---------------- */
  const decksById = new Map();
  if (!isObj(raw.decks) || !isArr(raw.decks.decks)) {
    push('decks.json', '—', 'decks', '缺少 decks 数组');
  } else {
    raw.decks.decks.forEach((deck, i) => {
      if (!isObj(deck)) return push('decks.json', i, '—', '条目必须是对象');
      if (!isStr(deck.id)) return push('decks.json', i, 'id', '缺少非空字符串');
      if (decksById.has(deck.id)) return push('decks.json', i, 'id', `id 重复：${deck.id}`);
      if (!isStr(deck.name)) push('decks.json', i, 'name', '缺少非空字符串');
      if (!isArr(deck.cards) || deck.cards.length === 0) {
        push('decks.json', i, 'cards', '必须是非空数组');
      } else {
        deck.cards.forEach((entry, j) => {
          if (!isObj(entry)) return push('decks.json', i, `cards[${j}]`, '必须是对象');
          if (!cardsById.has(entry.card)) {
            push('decks.json', i, `cards[${j}].card`, `引用了不存在的卡牌：${entry.card}`);
          }
          if (!isInt(entry.copies) || entry.copies <= 0) {
            push('decks.json', i, `cards[${j}].copies`, '必须是正整数');
          }
        });
      }
      decksById.set(deck.id, deck);
    });
  }

  /* ---------------- heroes ---------------- */
  const heroesById = new Map();
  const heroes = [];
  const orderSeen = new Map();
  if (!isObj(raw.heroes) || !isArr(raw.heroes.heroes)) {
    push('heroes.json', '—', 'heroes', '缺少 heroes 数组');
  } else {
    raw.heroes.heroes.forEach((hero, i) => {
      if (!isObj(hero)) return push('heroes.json', i, '—', '条目必须是对象');
      if (!isStr(hero.id)) return push('heroes.json', i, 'id', '缺少非空字符串');
      if (heroesById.has(hero.id)) return push('heroes.json', i, 'id', `id 重复：${hero.id}`);
      if (!isStr(hero.name)) push('heroes.json', i, 'name', '缺少非空字符串');
      if (!ROLE_SET.has(hero.role)) push('heroes.json', i, 'role', `必须是 ${[...ROLE_SET].join(' / ')}`);
      if (!elementById.has(hero.element)) push('heroes.json', i, 'element', `引用了不存在的元素：${hero.element}`);
      if (!isInt(hero.maxHp) || hero.maxHp <= 0) push('heroes.json', i, 'maxHp', '必须是正整数');
      if (hero.passive !== null && !passivesById.has(hero.passive)) {
        push('heroes.json', i, 'passive', `引用了不存在的被动：${hero.passive}`);
      }
      if (!isStr(hero.portrait)) push('heroes.json', i, 'portrait', '缺少立绘路径');
      if (!isHex(hero.color)) push('heroes.json', i, 'color', '必须是 #RGB/#RRGGBB 颜色');
      if (!isInt(hero.order) || hero.order <= 0) {
        push('heroes.json', i, 'order', '必须是正整数');
      } else if (orderSeen.has(hero.order)) {
        push('heroes.json', i, 'order', `站位顺序与 heroes.json[${orderSeen.get(hero.order)}] 重复`);
      } else {
        orderSeen.set(hero.order, i);
      }
      heroesById.set(hero.id, hero);
      heroes.push(hero);
    });
  }

  /* ---------------- monsters ---------------- */
  const monstersById = new Map();
  if (!isObj(raw.monsters) || !isArr(raw.monsters.monsters)) {
    push('monsters.json', '—', 'monsters', '缺少 monsters 数组');
  } else {
    raw.monsters.monsters.forEach((mon, i) => {
      if (!isObj(mon)) return push('monsters.json', i, '—', '条目必须是对象');
      if (!isStr(mon.id)) return push('monsters.json', i, 'id', '缺少非空字符串');
      if (monstersById.has(mon.id)) return push('monsters.json', i, 'id', `id 重复：${mon.id}`);
      if (!isStr(mon.name)) push('monsters.json', i, 'name', '缺少非空字符串');
      if (!elementById.has(mon.element)) push('monsters.json', i, 'element', `引用了不存在的元素：${mon.element}`);
      if (!isInt(mon.maxHp) || mon.maxHp <= 0) push('monsters.json', i, 'maxHp', '必须是正整数');
      if (!isArr(mon.intentCycle) || mon.intentCycle.length === 0) {
        push('monsters.json', i, 'intentCycle', '必须是非空数组');
      } else {
        mon.intentCycle.forEach((id, j) => {
          if (!intentsById.has(id)) push('monsters.json', i, `intentCycle[${j}]`, `引用了不存在的意图：${id}`);
        });
      }
      if (mon.passive !== null && !passivesById.has(mon.passive)) {
        push('monsters.json', i, 'passive', `引用了不存在的被动：${mon.passive}`);
      }
      if (!isStr(mon.portrait)) push('monsters.json', i, 'portrait', '缺少立绘路径');
      if (!isHex(mon.color)) push('monsters.json', i, 'color', '必须是 #RGB/#RRGGBB 颜色');
      monstersById.set(mon.id, mon);
    });
  }

  /* ---------------- rules ---------------- */
  const rules = raw.rules;
  const INT_RULES = [
    ['energyPerTurn', 0], ['startHandSize', 0], ['drawPerTurn', 0], ['handLimit', 1],
    ['maxTurns', 1], ['comboStartIndex', 1], ['comboBonus', 0], ['shieldCap', 0], ['logLimit', 1]
  ];
  const BOOL_RULES = ['skipDrawOnFirstTurn', 'burnTicksShield', 'randomizeSeedOnRestart', 'confirmEndTurnWithEnergy'];
  if (!isObj(rules)) {
    push('rules.json', '—', '—', '文件必须是对象');
  } else {
    INT_RULES.forEach(([key, min]) => {
      if (!isInt(rules[key]) || rules[key] < min) push('rules.json', '—', key, `必须是 ≥ ${min} 的整数`);
    });
    BOOL_RULES.forEach((key) => {
      if (!isBool(rules[key])) push('rules.json', '—', key, '必须是布尔值');
    });
    if (!isInt(rules.seed)) push('rules.json', '—', 'seed', '必须是整数');
    if (!ROUNDING_SET.has(rules.rounding)) {
      push('rules.json', '—', 'rounding', `必须是 ${[...ROUNDING_SET].join(' / ')}`);
    }
    const dv = rules.damageVariance;
    if (!isArr(dv) || dv.length !== 2 || !dv.every(isNum)) {
      push('rules.json', '—', 'damageVariance', '必须是两个数字的数组');
    } else if (!(dv[0] > 0 && dv[0] <= dv[1])) {
      push('rules.json', '—', 'damageVariance', '需满足 0 < 下限 ≤ 上限');
    }
    if (!isStr(rules.deckId)) {
      push('rules.json', '—', 'deckId', '缺少牌库 id');
    } else if (!decksById.has(rules.deckId)) {
      push('rules.json', '—', 'deckId', `引用了不存在的牌库：${rules.deckId}`);
    }
  }

  /* ---------------- presentation ---------------- */
  const presentation = raw.presentation;
  if (!isObj(presentation)) {
    push('presentation.json', '—', '—', '文件必须是对象');
  } else {
    const groups = {
      theme: ['bgTop', 'bgBottom', 'accent', 'text', 'muted', 'cardRadius', 'fontFamily'],
      layout: ['cardWidth', 'cardHeight', 'handGap', 'portraitSize', 'logHeight', 'handMaxSlots'],
      timing: ['cardFly', 'damageFloat', 'turnBanner', 'intentRefresh', 'autoEndDelay'],
      floatColors: ['damage', 'heal', 'shield', 'burn', 'crit'],
      effects: ['screenShake', 'shakePx', 'cardHoverLift']
    };
    const numeric = new Set(['cardWidth', 'cardHeight', 'handGap', 'portraitSize', 'logHeight',
      'handMaxSlots', 'cardFly', 'damageFloat', 'turnBanner', 'intentRefresh', 'autoEndDelay',
      'shakePx', 'cardHoverLift']);
    const colors = new Set(['bgTop', 'bgBottom', 'accent', 'text', 'muted', 'damage', 'heal', 'shield', 'burn', 'crit']);

    for (const [group, keys] of Object.entries(groups)) {
      if (!isObj(presentation[group])) {
        push('presentation.json', '—', group, '缺少该分组对象');
        continue;
      }
      keys.forEach((key) => {
        const v = presentation[group][key];
        const field = `${group}.${key}`;
        if (v === undefined) return push('presentation.json', '—', field, '缺少字段');
        if (key === 'screenShake') {
          if (!isBool(v)) push('presentation.json', '—', field, '必须是布尔值');
        } else if (colors.has(key)) {
          if (!isHex(v)) push('presentation.json', '—', field, '必须是颜色值');
        } else if (numeric.has(key)) {
          if (!isNum(v) || v < 0) push('presentation.json', '—', field, '必须是非负数字');
        } else if (!isStr(v)) {
          push('presentation.json', '—', field, '必须是非空字符串');
        }
      });
    }
  }

  /* ---------------- strings ---------------- */
  const strings = raw.strings;
  if (!isObj(strings)) {
    push('strings.json', '—', '—', '文件必须是对象');
  } else {
    for (const [group, keys] of Object.entries(REQUIRED_STRINGS)) {
      if (!isObj(strings[group])) {
        push('strings.json', '—', group, '缺少该分组对象');
        continue;
      }
      keys.forEach((key) => {
        if (!isStr(strings[group][key])) push('strings.json', '—', `${group}.${key}`, '缺少非空文案');
      });
    }
  }

  /* ---------------- simulation ---------------- */
  const simulation = raw.simulation;
  if (!isObj(simulation)) {
    push('simulation.json', '—', '—', '文件必须是对象');
  } else {
    if (!isInt(simulation.runs) || simulation.runs <= 0) push('simulation.json', '—', 'runs', '必须是正整数');
    if (!POLICY_SET.has(simulation.policy)) push('simulation.json', '—', 'policy', `必须是 ${[...POLICY_SET].join(' / ')}`);
    if (!isInt(simulation.seedStart)) push('simulation.json', '—', 'seedStart', '必须是整数');
    if (!isBool(simulation.stopOnLose)) push('simulation.json', '—', 'stopOnLose', '必须是布尔值');
  }

  /* ---------------- audio ---------------- */
  const REQUIRED_SFX = [
    'ui:click',
    'card:play',
    'damage:hit',
    'damage:strong',
    'heal',
    'shield',
    'shield:block',
    'burn',
    'turn:start',
    'intent:charge',
    'card:burned',
    'win',
    'lose'
  ];
  const audio = raw.audio;
  if (!isObj(audio)) {
    push('audio.json', '—', '—', '文件必须是对象');
  } else {
    if (!isNum(audio.masterVolume) || audio.masterVolume < 0 || audio.masterVolume > 1) {
      push('audio.json', '—', 'masterVolume', '必须是 0-1 的数字');
    }
    if (!isBool(audio.muted)) push('audio.json', '—', 'muted', '必须是布尔值');
    if (!isObj(audio.bgm)) {
      push('audio.json', '—', 'bgm', '缺少 bgm 对象');
    } else {
      if (!isStr(audio.bgm.file)) push('audio.json', '—', 'bgm.file', '必须是非空字符串');
      if (!isNum(audio.bgm.volume) || audio.bgm.volume < 0 || audio.bgm.volume > 1) {
        push('audio.json', '—', 'bgm.volume', '必须是 0-1 的数字');
      }
    }
    if (!isObj(audio.sfx)) {
      push('audio.json', '—', 'sfx', '缺少 sfx 对象');
    } else {
      REQUIRED_SFX.forEach((key) => {
        const def = audio.sfx[key];
        if (!isObj(def)) {
          push('audio.json', '—', `sfx.${key}`, '缺少该音效定义');
          return;
        }
        if (!isStr(def.file)) push('audio.json', '—', `sfx.${key}.file`, '必须是非空字符串');
        if (!isNum(def.volume) || def.volume < 0 || def.volume > 1) {
          push('audio.json', '—', `sfx.${key}.volume`, '必须是 0-1 的数字');
        }
      });
    }
  }

  /* ---------------- 汇总 ---------------- */
  if (errors.length) return { ok: false, errors };

  const matrix = elements.map((a) => ({
    id: a.id,
    row: elements.map((b) => mult(a.id, b.id))
  }));

  const deckDef = decksById.get(rules.deckId);
  const deckCards = [];
  deckDef.cards.forEach((entry) => {
    for (let i = 0; i < entry.copies; i += 1) deckCards.push(entry.card);
  });

  const data = deepFreeze({
    rules,
    presentation,
    strings,
    simulation,
    audio,
    elements: {
      list: elements,
      byId: elementById,
      multipliers,
      mult,
      matrix
    },
    heroes: heroes.slice().sort((a, b) => a.order - b.order),
    heroesById,
    passivesById,
    monsters: raw.monsters.monsters.slice(),
    monstersById,
    intentsById,
    cardsById,
    effectsById,
    decksById,
    deck: {
      id: deckDef.id,
      name: deckDef.name,
      totals: deckDef.cards.map((entry) => ({ card: entry.card, copies: entry.copies })),
      cards: deckCards
    }
  });

  return { ok: true, data };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    if (value instanceof Map) {
      for (const v of value.values()) deepFreeze(v);
    }
  }
  return value;
}
