/**
 * 参禅町 Sanzencho · 侧边栏模块偏好
 * 当前应用把模块启停与顺序保存在账号状态的 settings.modules 中；本模块提供规范化、
 * 启停/重排纯函数，并保留旧版本地存储键的读取/保存兼容接口。
 */
import {
  MODULE_CATALOG,
  getDefaultModuleIds,
  getVisibleModules,
  normalizeModuleIds,
} from './module-catalog.js';

export const MODULE_PREFERENCES_KEY = 'sanzencho.modules.v1';

export function normalizeModulePreferences(value, catalog = MODULE_CATALOG) {
  const enabled = Array.isArray(value && value.enabled)
    ? normalizeModuleIds(value.enabled, catalog)
    : [];
  return { enabled: enabled.length > 0 ? enabled : getDefaultModuleIds(catalog) };
}

export function loadModulePreferences(storage = window.localStorage, catalog = MODULE_CATALOG) {
  try {
    const raw = storage.getItem(MODULE_PREFERENCES_KEY);
    if (!raw) return normalizeModulePreferences(null, catalog);
    return normalizeModulePreferences(JSON.parse(raw), catalog);
  } catch {
    return normalizeModulePreferences(null, catalog);
  }
}

export function saveModulePreferences(preferences, storage = window.localStorage, catalog = MODULE_CATALOG) {
  const normalized = normalizeModulePreferences(preferences, catalog);
  try {
    storage.setItem(MODULE_PREFERENCES_KEY, JSON.stringify(normalized));
  } catch {
    // 本地存储不可用时只保留当前页面内的模块选择。
  }
  return normalized;
}

/**
 * 通用的启用/禁用计算（权限过滤由界面在调用前和服务端授权结果共同约束）。
 * 不允许把已启用模块清空。
 */
export function setModuleEnabled(
  preferences,
  moduleId,
  enabled,
  catalog = MODULE_CATALOG,
  permissions = []
) {
  const current = normalizeModulePreferences(preferences, catalog).enabled;
  if (!catalog.some((module) => module.id === moduleId)) return { enabled: current };
  const next = new Set(current);
  if (enabled) next.add(moduleId);
  else next.delete(moduleId);
  const normalized = normalizeModuleIds([...next], catalog);
  if (normalized.length === 0) return { enabled: current };
  if (getVisibleModules(normalized, permissions, catalog).length === 0) return { enabled: current };
  return { enabled: normalized };
}

/**
 * 只重排当前已启用模块中的指定子集；未出现在 orderedIds 中的模块（例如暂无权限的受限模块）
 * 保持原有相对顺序排在后面，不会被启用或删除。
 */
export function reorderModules(preferences, orderedIds, catalog = MODULE_CATALOG) {
  const current = normalizeModulePreferences(preferences, catalog).enabled;
  const requested = normalizeModuleIds(orderedIds, catalog).filter((id) => current.includes(id));
  const remaining = current.filter((id) => !requested.includes(id));
  const enabled = [...requested, ...remaining];
  return { enabled: enabled.length > 0 ? enabled : current };
}
