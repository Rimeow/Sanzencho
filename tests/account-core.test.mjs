import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNT_AVATARS,
  countStateData,
  formatDataCounts,
  hasMeaningfulData,
  mergeAccountStates,
} from '../src/account-core.js';
import { normalizeSettings } from '../src/preferences.js';

function event(id, title, date = '2026-12-30', start = '09:00', end = '10:00') {
  return { id, title, date, start, end, category: 'work', location: '', note: '' };
}
function task(id, title, done = false) {
  return { id, title, dueDate: '', priority: 'medium', done, createdAt: '2026-12-30T01:00:00.000Z' };
}
function state(overrides = {}) {
  return {
    version: 1,
    settings: { theme: 'light', focusDuration: 25 },
    events: [],
    tasks: [],
    notes: {},
    focus: {},
    ...overrides,
  };
}

test('账号头像枚举保持稳定', () => {
  assert.deepEqual([...ACCOUNT_AVATARS], ['initial', 'leaf', 'sun', 'moon', 'shield']);
});

test('统计数据覆盖日程、待办、随记与专注天数', () => {
  const counts = countStateData(
    state({
      events: [event('evt-1', 'A')],
      tasks: [task('task-1', 'B'), task('task-2', 'C')],
      notes: { '2026-12-30': '今天', '2026-12-29': '昨天' },
      focus: { '2026-12-30': { minutes: 25, sessions: 1 } },
    })
  );
  assert.deepEqual(counts, { events: 1, tasks: 2, notes: 2, focusDays: 1 });
  assert.equal(formatDataCounts(counts), '1 条日程 · 2 项待办 · 2 篇随记 · 1 天专注');
  assert.equal(hasMeaningfulData(state({ notes: { '2026-12-30': '一' } })), true);
  assert.equal(hasMeaningfulData(state()), false);
  assert.deepEqual(countStateData(null), { events: 0, tasks: 0, notes: 0, focusDays: 0 });
});

test('合并保留双方独有数据，同一条目本机优先', () => {
  const cloud = state({
    events: [event('evt-a', '云端 A'), event('evt-b', '云端 B')],
    tasks: [task('task-a', '云端待办 A'), task('task-b', '云端待办 B', true)],
    notes: { '2026-12-29': '云端旧随记', '2026-12-28': '云端独有' },
    focus: {
      '2026-12-29': { minutes: 90, sessions: 3 },
      '2026-12-28': { minutes: 25, sessions: 1 },
    },
  });
  const local = state({
    settings: { theme: 'dark', focusDuration: 45 },
    events: [event('evt-b', '本机更新 B'), event('evt-c', '本机 C')],
    tasks: [task('task-b', '本机待办 B')],
    notes: { '2026-12-30': '本机新随记', '2026-12-29': '本机更新随记' },
    focus: {
      '2026-12-30': { minutes: 50, sessions: 2 },
      '2026-12-29': { minutes: 45, sessions: 1 },
    },
  });
  const cloudBefore = JSON.stringify(cloud);
  const localBefore = JSON.stringify(local);
  const merged = mergeAccountStates(local, cloud);
  assert.equal(JSON.stringify(cloud), cloudBefore, '不应修改云端输入');
  assert.equal(JSON.stringify(local), localBefore, '不应修改本机输入');
  assert.deepEqual(
    merged.settings,
    normalizeSettings(),
    '无基线合并到已有账号时，个性化设置采用云端账号值'
  );
  assert.deepEqual(
    merged.events.map((item) => [item.id, item.title]),
    [
      ['evt-a', '云端 A'],
      ['evt-b', '本机更新 B'],
      ['evt-c', '本机 C'],
    ]
  );
  assert.deepEqual(
    merged.tasks.map((item) => [item.id, item.title, item.done]),
    [
      ['task-a', '云端待办 A', false],
      ['task-b', '本机待办 B', false],
    ]
  );
  assert.deepEqual(merged.notes, {
    '2026-12-29': '本机更新随记',
    '2026-12-28': '云端独有',
    '2026-12-30': '本机新随记',
  });
  assert.deepEqual(merged.focus, {
    '2026-12-29': { minutes: 45, sessions: 1 },
    '2026-12-28': { minutes: 25, sessions: 1 },
    '2026-12-30': { minutes: 50, sessions: 2 },
  });
});

test('合并拒绝无效状态，避免把坏数据写入云端', () => {
  assert.throws(() => mergeAccountStates(state(), { foo: 'bar' }), /无法识别|数据结构/);
  assert.throws(
    () => mergeAccountStates({ version: 1, events: 'oops', tasks: [] }, state()),
    /数据结构/
  );
});

test('合并会按现有校验规则清洗脏条目', () => {
  const local = state({
    events: [event('evt-1', '有效日程'), { id: 'evt-bad', title: '', date: 'bad' }],
    tasks: [{ id: 'task-1', title: '可清洗待办', done: 'yes', priority: 'urgent' }],
  });
  const merged = mergeAccountStates(local, state());
  assert.equal(merged.events.length, 1);
  assert.equal(merged.tasks.length, 1);
  assert.equal(merged.tasks[0].done, false);
  assert.equal(merged.tasks[0].priority, 'medium');
});

test('三方合并：云端较新且本机未改的记录保留云端，本机独有修改保留', () => {
  const base = state({
    events: [event('evt-a', '原始 A'), event('evt-b', '原始 B')],
    tasks: [task('task-a', '原始待办 A')],
    notes: { '2026-12-29': '原始随记', '2026-12-28': '将删除的随记' },
    focus: { '2026-12-29': { minutes: 25, sessions: 1 } },
  });
  const cloud = state({
    events: [event('evt-a', '云端更新 A'), event('evt-b', '原始 B')],
    tasks: [task('task-a', '原始待办 A', true)],
    notes: { '2026-12-29': '云端更新随记' },
    focus: { '2026-12-29': { minutes: 50, sessions: 2 } },
  });
  const local = state({
    events: [event('evt-a', '原始 A'), event('evt-b', '本机更新 B'), event('evt-c', '本机新增 C')],
    tasks: [task('task-a', '原始待办 A')],
    notes: { '2026-12-29': '原始随记', '2026-12-27': '本机新增随记' },
    focus: { '2026-12-29': { minutes: 25, sessions: 1 }, '2026-12-27': { minutes: 25, sessions: 1 } },
  });
  const merged = mergeAccountStates(local, cloud, base);
  assert.deepEqual(
    merged.events.map((item) => item.title),
    ['云端更新 A', '本机更新 B', '本机新增 C']
  );
  assert.equal(merged.tasks[0].done, true, '云端改动的待办应保留');
  assert.equal(merged.notes['2026-12-29'], '云端更新随记', '云端更新且本机未改的随记应保留');
  assert.equal(merged.notes['2026-12-27'], '本机新增随记');
  assert.equal(merged.notes['2026-12-28'], undefined, '云端删除且本机未改的随记应保持删除');
  assert.deepEqual(merged.focus['2026-12-29'], { minutes: 50, sessions: 2 });
  assert.deepEqual(merged.focus['2026-12-27'], { minutes: 25, sessions: 1 });
});

test('三方合并：双方都改同一条且内容不同时以云端为准，避免旧本机覆盖较新云端', () => {
  const base = state({
    events: [event('evt-same', '原始标题')],
    notes: { '2026-12-29': '原始随记' },
  });
  const cloud = state({
    events: [event('evt-same', '云端较新标题')],
    notes: { '2026-12-29': '云端较新随记' },
  });
  const local = state({
    events: [event('evt-same', '本机较旧标题')],
    notes: { '2026-12-29': '本机较旧随记' },
  });
  const merged = mergeAccountStates(local, cloud, base);
  assert.equal(merged.events[0].title, '云端较新标题');
  assert.equal(merged.notes['2026-12-29'], '云端较新随记');
});

test('三方合并：一方删除且另一方未改时保持删除，本机新增记录保留', () => {
  const base = state({
    tasks: [
      task('task-local-deleted', '本机删掉的待办'),
      task('task-cloud-deleted', '云端删掉的待办'),
      task('task-keep', '双方都保留的待办'),
    ],
  });
  const cloud = state({
    tasks: [task('task-keep', '双方都保留的待办')],
  });
  const local = state({
    tasks: [
      task('task-cloud-deleted', '云端删掉的待办'),
      task('task-keep', '双方都保留的待办'),
      task('task-new', '本机新增待办'),
    ],
  });
  const merged = mergeAccountStates(local, cloud, base);
  assert.deepEqual(merged.tasks.map((item) => item.id), ['task-keep', 'task-new']);
});

test('无基线合并：个性设置采用云端账号值，不被新设备默认值覆盖', () => {
  const localSettings = normalizeSettings({
    theme: 'dark',
    focusDuration: 45,
    searchEngine: 'baidu',
    background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
    modules: { enabled: ['tasks', 'home'] },
  });
  const cloudSettings = normalizeSettings({
    theme: 'light',
    focusDuration: 60,
    searchEngine: 'google',
    background: { auto: false, light: 'KURO_e013e', dark: 'ZETC_e103a' },
    modules: { enabled: ['notes', 'calendar', 'home', 'today', 'tasks'] },
  });
  const local = state({ settings: localSettings });
  const cloud = state({ settings: cloudSettings });
  const localBefore = JSON.stringify(local);
  const cloudBefore = JSON.stringify(cloud);
  const merged = mergeAccountStates(local, cloud);
  assert.deepEqual(merged.settings, cloudSettings);
  assert.equal(JSON.stringify(local), localBefore);
  assert.equal(JSON.stringify(cloud), cloudBefore);
});

test('三方合并：个性设置按字段合并，双方都修改的字段采用云端', () => {
  const baseSettings = normalizeSettings();
  const localSettings = normalizeSettings({
    theme: 'dark',
    focusDuration: 45,
    searchEngine: 'baidu',
    background: { auto: true, light: 'KURO_e012a', dark: 'ZETC_e020a' },
    modules: { enabled: ['tasks', 'home', 'today', 'calendar', 'notes'] },
  });
  const cloudSettings = normalizeSettings({
    theme: 'light',
    focusDuration: 60,
    searchEngine: 'bing',
    background: { auto: true, light: 'ZETC_e202a', dark: 'KURO_e101b2' },
    modules: { enabled: ['notes', 'calendar', 'home', 'today', 'tasks'] },
  });
  const merged = mergeAccountStates(
    state({ settings: localSettings }),
    state({ settings: cloudSettings }),
    state({ settings: baseSettings })
  );
  assert.deepEqual(
    merged.settings,
    normalizeSettings({
      theme: 'dark',
      focusDuration: 60,
      searchEngine: 'baidu',
      background: { auto: true, light: 'KURO_e012a', dark: 'KURO_e101b2' },
      modules: { enabled: ['notes', 'calendar', 'home', 'today', 'tasks'] },
    }),
    '本机单独修改的主题、搜索和亮色背景保留；双方都改的专注时长、模块顺序与云端修改的暗色背景采用云端'
  );

  const bothModules = mergeAccountStates(
    state({ settings: normalizeSettings({ modules: { enabled: ['tasks', 'home'] } }) }),
    state({ settings: normalizeSettings({ modules: { enabled: ['notes', 'home'] } }) }),
    state({ settings: baseSettings })
  );
  assert.deepEqual(
    bothModules.settings.modules.enabled,
    ['notes', 'home'],
    '模块顺序作为一个整体偏好，两边都修改时采用云端'
  );
});
