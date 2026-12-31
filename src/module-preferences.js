/**
 * 参禅町 Sanzencho · 侧边栏模块偏好
 * 只保存在当前浏览器，不影响日程与账号数据；默认显示全部内置模块。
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
