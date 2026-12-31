/**
 * 参禅町 Sanzencho · 账号级个性设置
 * 主题、专注时长、主页搜索引擎、氛围背景与模块顺序都保存在账号状态 settings 中，
 * 随本地备份与云端账号数据同步。本模块是纯函数模块，不直接访问 DOM 或浏览器存储。
 */
import { BACKGROUND_SETS, BACKGROUND_DEFAULTS } from './backgrounds.js';
import { normalizeModulePreferences } from './module-preferences.js';
import {
  getDefaultWorkbenchWidgetIds,
  normalizeWorkbenchWidgetIds,
} from './workbench-catalog.js';

export const THEMES = Object.freeze(['light', 'dark']);
export const FOCUS_DURATIONS = Object.freeze([25, 45, 60]);
export const DEFAULT_THEME = 'light';
export const DEFAULT_FOCUS_DURATION = 25;

export const SEARCH_ENGINES = Object.freeze([
  Object.freeze({
    id: 'bing',
    label: '必应',
    domain: 'bing.com',
    mark: 'B',
    endpoint: 'https://www.bing.com/search',
    queryParam: 'q',
  }),
  Object.freeze({
    id: 'baidu',
    label: '百度',
    domain: 'baidu.com',
    mark: '百',
    endpoint: 'https://www.baidu.com/s',
    queryParam: 'wd',
  }),
  Object.freeze({
    id: 'google',
    label: 'Google',
    domain: 'google.com',
    mark: 'G',
    endpoint: 'https://www.google.com/search',
    queryParam: 'q',
  }),
]);
export const SEARCH_ENGINE_IDS = Object.freeze(SEARCH_ENGINES.map((engine) => engine.id));
export const DEFAULT_SEARCH_ENGINE_ID = 'bing';

export const DEFAULT_BACKGROUND_PREFERENCES = Object.freeze({
  auto: true,
  light: BACKGROUND_DEFAULTS.light,
  dark: BACKGROUND_DEFAULTS.dark,
});

export const DEFAULT_WORKBENCH_PREFERENCES = Object.freeze({
  widgets: Object.freeze([...getDefaultWorkbenchWidgetIds()]),
  collapsed: false,
});

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeSearchEngineId(value) {
  return SEARCH_ENGINE_IDS.includes(value) ? value : DEFAULT_SEARCH_ENGINE_ID;
}

/** 根据搜索词与搜索引擎生成外部搜索地址；空搜索返回 null。 */
export function buildSearchUrl(query, engineId = DEFAULT_SEARCH_ENGINE_ID) {
  const text = String(query ?? '').trim();
  if (!text) return null;
  const normalized = normalizeSearchEngineId(engineId);
  const engine = SEARCH_ENGINES.find((item) => item.id === normalized);
  const url = new URL(engine.endpoint);
  url.searchParams.set(engine.queryParam, text);
  return url.href;
}

/** 清理背景偏好：自动轮换开关与亮/暗两套背景 ID；未知 ID 回退默认背景。 */
export function normalizeBackgroundPreferences(value) {
  const prefs = { ...DEFAULT_BACKGROUND_PREFERENCES };
  if (!isRecord(value)) return prefs;
  if (typeof value.auto === 'boolean') prefs.auto = value.auto;
  for (const theme of ['light', 'dark']) {
    const id = value[theme];
    if (typeof id === 'string' && BACKGROUND_SETS[theme].some((item) => item.id === id)) {
      prefs[theme] = id;
    }
  }
  return prefs;
}

/**
 * 小工具栏偏好：widgets 为有序的已显示小工具 ID，显式空数组表示全部关闭并显示空状态；
 * 缺少该字段或数据损坏时恢复全部默认小工具。collapsed 表示是否收起至边框。
 */
export function normalizeWorkbenchPreferences(value) {
  const raw = isRecord(value) ? value : {};
  return {
    widgets: Array.isArray(raw.widgets)
      ? normalizeWorkbenchWidgetIds(raw.widgets)
      : getDefaultWorkbenchWidgetIds(),
    collapsed: raw.collapsed === true,
  };
}

export function normalizeSettings(value = {}) {
  const raw = isRecord(value) ? value : {};
  return {
    theme: THEMES.includes(raw.theme) ? raw.theme : DEFAULT_THEME,
    focusDuration: FOCUS_DURATIONS.includes(raw.focusDuration)
      ? raw.focusDuration
      : DEFAULT_FOCUS_DURATION,
    searchEngine: normalizeSearchEngineId(raw.searchEngine),
    background: normalizeBackgroundPreferences(raw.background),
    modules: normalizeModulePreferences(raw.modules),
    workbench: normalizeWorkbenchPreferences(raw.workbench),
  };
}

/**
 * 把旧版本地偏好（独立 localStorage 键）并入设置。
 * 只覆盖传入的字段；未传入的字段保持当前设置。
 */
export function mergeLegacyPreferences(settings, legacy = {}) {
  const current = normalizeSettings(settings);
  const source = isRecord(legacy) ? legacy : {};
  const next = normalizeSettings({
    ...current,
    ...(isRecord(source.background) ? { background: source.background } : {}),
    ...(isRecord(source.modules) ? { modules: source.modules } : {}),
    ...(typeof source.searchEngine === 'string' ? { searchEngine: source.searchEngine } : {}),
  });
  return {
    settings: next,
    changed: JSON.stringify(current) !== JSON.stringify(next),
  };
}

export { normalizeModulePreferences };
