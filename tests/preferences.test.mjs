import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_BACKGROUND_PREFERENCES,
  DEFAULT_FOCUS_DURATION,
  DEFAULT_SEARCH_ENGINE_ID,
  DEFAULT_THEME,
  DEFAULT_WORKBENCH_PREFERENCES,
  FOCUS_DURATIONS,
  SEARCH_ENGINES,
  THEMES,
  mergeLegacyPreferences,
  normalizeBackgroundPreferences,
  normalizeSearchEngineId,
  normalizeSettings,
  normalizeWorkbenchPreferences,
} from '../src/preferences.js';
import { MODULE_CATALOG } from '../src/module-catalog.js';
import {
  WORKBENCH_WIDGET_CATALOG,
  getDefaultWorkbenchWidgetIds,
  normalizeWorkbenchWidgetIds,
} from '../src/workbench-catalog.js';

test('账号级个性设置：规范化默认值、搜索/背景/模块顺序与非法值回退', () => {
  assert.deepEqual([...THEMES], ['light', 'dark']);
  assert.deepEqual([...FOCUS_DURATIONS], [25, 45, 60]);
  assert.deepEqual(SEARCH_ENGINES.map((engine) => engine.id), ['bing', 'baidu', 'google']);
  assert.equal(DEFAULT_THEME, 'light');
  assert.equal(DEFAULT_FOCUS_DURATION, 25);
  assert.equal(DEFAULT_SEARCH_ENGINE_ID, 'bing');

  const defaults = normalizeSettings();
  assert.deepEqual(defaults, {
    theme: 'light',
    focusDuration: 25,
    searchEngine: 'bing',
    background: { ...DEFAULT_BACKGROUND_PREFERENCES },
    modules: { enabled: ['home', 'today', 'calendar', 'tasks', 'notes', 'admin'] },
    workbench: {
      widgets: [...DEFAULT_WORKBENCH_PREFERENCES.widgets],
      collapsed: false,
    },
  });
  assert.notEqual(defaults.background, DEFAULT_BACKGROUND_PREFERENCES);
  assert.notEqual(defaults.modules, normalizeSettings().modules);
  assert.notEqual(defaults.workbench, normalizeSettings().workbench);
  assert.notEqual(defaults.workbench.widgets, normalizeSettings().workbench.widgets);

  const custom = normalizeSettings({
    theme: 'dark',
    focusDuration: 60,
    searchEngine: 'google',
    background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
    modules: { enabled: ['notes', 'missing', 'home', 'notes'] },
    workbench: { widgets: ['data', 'missing', 'focus', 'data'], collapsed: true },
    unknown: 'drop-me',
  });
  assert.deepEqual(custom, {
    theme: 'dark',
    focusDuration: 60,
    searchEngine: 'google',
    background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
    modules: { enabled: ['notes', 'home'] },
    workbench: { widgets: ['data', 'focus'], collapsed: true },
  });
  assert.equal('unknown' in custom, false);

  assert.deepEqual(normalizeSettings({ theme: 'purple', focusDuration: 30 }).theme, 'light');
  assert.equal(normalizeSettings({ focusDuration: 30 }).focusDuration, 25);
  assert.equal(normalizeSearchEngineId('not-an-engine'), 'bing');
  assert.deepEqual(
    normalizeBackgroundPreferences({
      auto: 'yes',
      light: 'missing',
      dark: 'KURO_e101b2',
    }),
    { auto: true, light: DEFAULT_BACKGROUND_PREFERENCES.light, dark: 'KURO_e101b2' }
  );
  assert.deepEqual(normalizeBackgroundPreferences(null), { ...DEFAULT_BACKGROUND_PREFERENCES });

  // 模块偏好即使只剩空白/非法值也至少保留默认模块，且顺序按输入保留。
  assert.deepEqual(normalizeSettings({ modules: { enabled: [] } }).modules.enabled, [
    'home',
    'today',
    'calendar',
    'tasks',
    'notes',
    'admin',
  ]);
  assert.deepEqual(normalizeSettings({ modules: { enabled: ['notes'] } }).modules.enabled, ['notes']);
  assert.equal(
    MODULE_CATALOG.every((module) => typeof module.id === 'string'),
    true
  );

  assert.deepEqual(
    WORKBENCH_WIDGET_CATALOG.map((widget) => widget.id),
    ['focus', 'summary', 'upcoming', 'data']
  );
  assert.deepEqual(getDefaultWorkbenchWidgetIds(), ['focus', 'summary', 'upcoming', 'data']);
  assert.deepEqual(normalizeWorkbenchWidgetIds(['data', 'focus', 'missing', 'data']), [
    'data',
    'focus',
  ]);
  assert.deepEqual(normalizeWorkbenchPreferences({ widgets: [] }), {
    widgets: [],
    collapsed: false,
  });
  assert.deepEqual(normalizeWorkbenchPreferences({ collapsed: 'yes' }), {
    widgets: ['focus', 'summary', 'upcoming', 'data'],
    collapsed: false,
  });
  assert.deepEqual(normalizeWorkbenchPreferences(null), {
    widgets: ['focus', 'summary', 'upcoming', 'data'],
    collapsed: false,
  });
});

test('旧版本地偏好迁移：只合并存在的字段并保留当前账号设置', () => {
  const current = normalizeSettings({
    theme: 'dark',
    focusDuration: 45,
    searchEngine: 'google',
    background: { auto: true, light: 'KURO_e013e', dark: 'ZETC_e103a' },
    modules: { enabled: ['notes', 'home'] },
  });

  const unchanged = mergeLegacyPreferences(current, {});
  assert.deepEqual(unchanged.settings, current);
  assert.equal(unchanged.changed, false);

  const merged = mergeLegacyPreferences(current, {
    background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
    modules: { enabled: ['tasks', 'home', 'missing', 'tasks'] },
    searchEngine: 'baidu',
  });
  assert.deepEqual(merged.settings, {
    theme: 'dark',
    focusDuration: 45,
    searchEngine: 'baidu',
    background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
    modules: { enabled: ['tasks', 'home'] },
    workbench: {
      widgets: [...DEFAULT_WORKBENCH_PREFERENCES.widgets],
      collapsed: false,
    },
  });
  assert.equal(merged.changed, true);

  const onlyModules = mergeLegacyPreferences(current, {
    modules: { enabled: ['calendar', 'home', 'today'] },
  });
  assert.equal(onlyModules.settings.theme, 'dark');
  assert.equal(onlyModules.settings.focusDuration, 45);
  assert.equal(onlyModules.settings.searchEngine, 'google');
  assert.deepEqual(onlyModules.settings.background, current.background);
  assert.deepEqual(onlyModules.settings.modules.enabled, ['calendar', 'home', 'today']);
  assert.deepEqual(onlyModules.settings.workbench, current.workbench);
  assert.equal(onlyModules.changed, true);

  const invalid = mergeLegacyPreferences(current, {
    background: { light: 'missing', dark: 42 },
    searchEngine: 'unknown',
  });
  assert.deepEqual(invalid.settings.background, { ...DEFAULT_BACKGROUND_PREFERENCES });
  assert.equal(invalid.settings.searchEngine, 'bing');
  assert.equal(invalid.settings.modules.enabled.join(','), 'notes,home');
  assert.equal(invalid.changed, true);
});
