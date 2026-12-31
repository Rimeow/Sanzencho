/**
 * 账号系统的纯数据逻辑：统计、判空与合并。
 * 不接触 DOM 或网络，可以在浏览器和 Node 测试中直接复用。
 */
import { isPlainObject, validateBackup } from './core.js';

export const ACCOUNT_AVATARS = Object.freeze(['initial', 'leaf', 'sun', 'moon', 'shield']);

export function countStateData(state) {
  const safe = state && typeof state === 'object' ? state : {};
  return {
    events: Array.isArray(safe.events) ? safe.events.length : 0,
    tasks: Array.isArray(safe.tasks) ? safe.tasks.length : 0,
    notes: safe.notes && typeof safe.notes === 'object' ? Object.keys(safe.notes).length : 0,
    focusDays: safe.focus && typeof safe.focus === 'object' ? Object.keys(safe.focus).length : 0,
  };
}

export function formatDataCounts(counts) {
  const c = counts && typeof counts === 'object' ? counts : {};
  return `${c.events || 0} 条日程 · ${c.tasks || 0} 项待办 · ${c.notes || 0} 篇随记 · ${c.focusDays || 0} 天专注`;
}

export function hasMeaningfulData(state) {
  const counts = countStateData(state);
  return counts.events + counts.tasks + counts.notes + counts.focusDays > 0;
}

function sameValue(a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
}

function mergeArrays(localItems, cloudItems, baseItems) {
  const toMap = (items) => new Map(items.map((item) => [item.id, item]));
  const localMap = toMap(localItems);
  const cloudMap = toMap(cloudItems);
  const baseMap = toMap(baseItems);
  const order = [];
  const seen = new Set();
  for (const items of [cloudItems, localItems, baseItems]) {
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        order.push(item.id);
      }
    }
  }
  const result = [];
  for (const id of order) {
    const base = baseMap.get(id);
    const local = localMap.get(id);
    const cloud = cloudMap.get(id);
    let chosen;
    if (base !== undefined) {
      const localChanged = !sameValue(local, base);
      const cloudChanged = !sameValue(cloud, base);
      if (!localChanged && !cloudChanged) chosen = base;
      else if (localChanged && !cloudChanged) chosen = local;
      else if (!localChanged && cloudChanged) chosen = cloud;
      else chosen = sameValue(local, cloud) ? local : cloud;
    } else if (local !== undefined && cloud !== undefined) {
      chosen = sameValue(local, cloud) ? local : cloud;
    } else {
      chosen = local !== undefined ? local : cloud;
    }
    if (chosen !== undefined) result.push(chosen);
  }
  return result;
}

function mergeRecords(localRecords, cloudRecords, baseRecords) {
  const keys = new Set([...Object.keys(baseRecords), ...Object.keys(cloudRecords), ...Object.keys(localRecords)]);
  const result = {};
  for (const key of keys) {
    const base = baseRecords[key];
    const local = localRecords[key];
    const cloud = cloudRecords[key];
    let chosen;
    if (base !== undefined) {
      const localChanged = !sameValue(local, base);
      const cloudChanged = !sameValue(cloud, base);
      if (!localChanged && !cloudChanged) chosen = base;
      else if (localChanged && !cloudChanged) chosen = local;
      else if (!localChanged && cloudChanged) chosen = cloud;
      else chosen = sameValue(local, cloud) ? local : cloud;
    } else if (local !== undefined && cloud !== undefined) {
      chosen = sameValue(local, cloud) ? local : cloud;
    } else {
      chosen = local !== undefined ? local : cloud;
    }
    if (chosen !== undefined) result[key] = chosen;
  }
  return result;
}

/**
 * 个性化设置合并：
 * - 没有共同基线（首次登录把游客数据并入已有账号）时采用云端设置，确保新设备登录后
 *   沿用账号中已有的主题、背景、搜索与模块顺序，而不是被新设备的默认值覆盖；
 * - 有共同基线时按字段三方合并：只有一边修改该字段则采用修改的一边，两边都修改时采用云端；
 * - 背景按亮色、暗色、自动轮换逐项合并，模块 enabled 作为整体顺序偏好合并。
 */
function mergePreferenceValue(local, cloud, base) {
  if (isPlainObject(local) && isPlainObject(cloud) && isPlainObject(base)) {
    const keys = new Set([
      ...Object.keys(base),
      ...Object.keys(local),
      ...Object.keys(cloud),
    ]);
    const result = {};
    for (const key of keys) {
      result[key] = mergePreferenceValue(local[key], cloud[key], base[key]);
    }
    return result;
  }
  const localChanged = !sameValue(local, base);
  const cloudChanged = !sameValue(cloud, base);
  if (!localChanged && !cloudChanged) return base;
  if (localChanged && !cloudChanged) return local;
  if (!localChanged && cloudChanged) return cloud;
  return sameValue(local, cloud) ? local : cloud;
}

/**
 * 合并本机与云端状态。
 * - 没有共同基线（首次登录把游客数据并入账号）时：保留双方独有记录，同一 ID/日期以本机为准；
 * - 传入上一次成功同步的 base 时做三方合并：只有一边修改/删除的记录采用修改的一边；
 *   两边都改了同一条且内容不同时以云端为准，避免陈旧本机覆盖云端较新的记录。
 * 专注记录按日期作为一条记录处理，避免重复累计造成“双倍专注时间”。
 * 个性化设置始终跟随账号：无基线合并采用云端设置，有基线时按字段做三方合并。
 */
export function mergeAccountStates(localState, cloudState, baseState = null) {
  const local = validateBackup(localState);
  if (!local.ok) throw new Error(local.error || '本机数据格式无效');
  const cloud = validateBackup(cloudState);
  if (!cloud.ok) throw new Error(cloud.error || '云端数据格式无效');

  let base = null;
  if (baseState) {
    const parsedBase = validateBackup(baseState);
    if (parsedBase.ok) base = parsedBase.data;
  }

  if (base) {
    return {
      version: local.data.version,
      settings: mergePreferenceValue(local.data.settings, cloud.data.settings, base.settings),
      events: mergeArrays(local.data.events, cloud.data.events, base.events),
      tasks: mergeArrays(local.data.tasks, cloud.data.tasks, base.tasks),
      notes: mergeRecords(local.data.notes, cloud.data.notes, base.notes),
      focus: mergeRecords(local.data.focus, cloud.data.focus, base.focus),
    };
  }

  const eventMap = new Map();
  for (const item of cloud.data.events) eventMap.set(item.id, item);
  for (const item of local.data.events) eventMap.set(item.id, item);

  const taskMap = new Map();
  for (const item of cloud.data.tasks) taskMap.set(item.id, item);
  for (const item of local.data.tasks) taskMap.set(item.id, item);

  const notes = { ...cloud.data.notes };
  for (const [date, text] of Object.entries(local.data.notes)) notes[date] = text;

  const focus = { ...cloud.data.focus };
  for (const [date, record] of Object.entries(local.data.focus)) focus[date] = record;

  return {
    version: local.data.version,
    settings: { ...cloud.data.settings },
    events: [...eventMap.values()],
    tasks: [...taskMap.values()],
    notes,
    focus,
  };
}
