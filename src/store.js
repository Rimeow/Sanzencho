/**
 * 参禅町 Sanzencho · 本地持久化层
 * 支持注入 storage（localStorage 兼容接口），因此可以在纯 Node 中测试，无需 jsdom。
 */
import { STORAGE_KEY, createEmptyState, isPlainObject, validateBackup } from './core.js';
import { createSeedState } from './seed.js';

export { STORAGE_KEY };

/**
 * 创建一个内存版 Storage（与 localStorage 接口兼容），便于测试与降级。
 * @param {Record<string, string>} [initial]
 */
export function createMemoryStorage(initial = {}) {
  const map = new Map();
  if (initial && typeof initial === 'object') {
    for (const [key, value] of Object.entries(initial)) {
      map.set(String(key), String(value));
    }
  }
  return {
    getItem(key) {
      const k = String(key);
      return map.has(k) ? map.get(k) : null;
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(String(key));
    },
    clear() {
      map.clear();
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    get length() {
      return map.size;
    },
    /** 仅供测试观察：返回内部键值快照。 */
    snapshot() {
      return Object.fromEntries(map.entries());
    },
  };
}

/**
 * 创建状态仓库。
 * @param {object} options
 * @param {Storage} options.storage 必填，需实现 getItem / setItem
 * @param {string} [options.key='sanzencho.v1']
 * @param {() => object} [options.seed] 首次打开或数据损坏时生成状态；默认使用相对今天的示例数据
 */
export function createStore(options = {}) {
  const { storage, key = STORAGE_KEY, seed } = options || {};

  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('createStore 需要传入可用的 storage（需实现 getItem 与 setItem）。');
  }

  const seedFactory = typeof seed === 'function' ? seed : () => createSeedState(new Date());
  let state = null;
  let loadStatus = 'idle';
  let lastError = null;

  function write(nextState) {
    const raw = JSON.stringify(nextState);
    storage.setItem(key, raw);
    return raw;
  }

  /**
   * 载入状态：
   * - 键不存在：调用 seed 生成示例数据并写入，状态 'seeded'；
   * - 数据有效：读取并规范化，绝不覆盖用户数据，状态 'loaded'；
   * - JSON 损坏或结构非法：回退到 seed 并修复存储，状态 'recovered'。
   */
  function load() {
    lastError = null;
    let raw = null;

    try {
      raw = storage.getItem(key);
    } catch (err) {
      lastError = err;
      raw = null;
    }

    if (raw === null || raw === undefined || raw === '') {
      const initial = seedFactory();
      state = initial;
      loadStatus = 'seeded';
      try {
        write(state);
      } catch (err) {
        lastError = err;
      }
      return state;
    }

    try {
      const parsed = JSON.parse(String(raw));
      const result = validateBackup(parsed, { now: new Date() });
      if (!result.ok) throw new Error(result.error || '本地数据格式无效');
      state = result.data;
      loadStatus = 'loaded';
      return state;
    } catch (err) {
      lastError = err;
      const fallback = seedFactory();
      state = fallback;
      loadStatus = 'recovered';
      try {
        write(state);
      } catch (writeErr) {
        lastError = writeErr;
      }
      return state;
    }
  }

  /** 持久化并记住当前状态；写入失败（如配额已满）时抛出异常，由调用方提示。 */
  function save(nextState) {
    if (!isPlainObject(nextState)) throw new TypeError('save() 需要一个状态对象。');
    write(nextState);
    state = nextState;
    return state;
  }

  /**
   * 用空状态重置（不会触发示例数据，刷新后仍保持为空）。
   * @param {object} [settings] 希望保留的偏好设置（如 { theme, focusDuration }），非法字段会回退默认值
   */
  function clear(settings = {}) {
    const next = createEmptyState(isPlainObject(settings) ? settings : {});
    write(next);
    state = next;
    loadStatus = 'seeded';
    return state;
  }

  /** 重新调用 seed 生成数据并写入。 */
  function reseed() {
    const next = seedFactory();
    write(next);
    state = next;
    loadStatus = 'seeded';
    return state;
  }

  return {
    key,
    load,
    save,
    clear,
    reseed,
    getState: () => state,
    getLoadStatus: () => loadStatus,
    getLastError: () => lastError,
  };
}
