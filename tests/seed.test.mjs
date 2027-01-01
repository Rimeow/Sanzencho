import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SEED_EVENT_ID_PREFIX,
  SEED_TASK_ID_PREFIX,
  WELCOME_EVENT_ID,
  WELCOME_TASK_ID,
  createSampleState,
  createSeedState,
  stripSeedItems,
} from '../src/seed.js';
import { normalizeSettings } from '../src/core.js';

const FIXED_NOW = new Date(2026, 11, 29, 14, 0, 0);

test('首次启动模板：一个提醒注册的日程与一个待办，不含示例随记和专注记录', () => {
  const state = createSeedState(FIXED_NOW);
  assert.deepEqual(state.settings, normalizeSettings());
  assert.equal(state.events.length, 1);
  assert.equal(state.tasks.length, 1);
  assert.deepEqual(state.notes, {});
  assert.deepEqual(state.focus, {});

  const event = state.events[0];
  assert.equal(event.id, WELCOME_EVENT_ID);
  assert.equal(event.date, '2026-12-29');
  assert.equal(event.start, '09:00');
  assert.equal(event.end, '09:30');
  assert.match(event.title, /注册账号/);
  assert.match(event.note, /注册/);
  assert.match(event.note, /未登录体验模式/);

  const task = state.tasks[0];
  assert.equal(task.id, WELCOME_TASK_ID);
  assert.equal(task.dueDate, '2026-12-29');
  assert.equal(task.done, false);
  assert.match(task.title, /注册账号/);

  const next = createSeedState(FIXED_NOW);
  assert.deepEqual(next, state);
  assert.notEqual(next, state);
  assert.notEqual(next.events, state.events);
  assert.notEqual(next.tasks, state.tasks);
});

test('完整示例数据保留给手动恢复，包含多条种子日程、待办、随记与专注记录', () => {
  const sample = createSampleState(FIXED_NOW);
  assert.equal(sample.events.length, 7);
  assert.equal(sample.tasks.length, 6);
  assert.ok(sample.events.every((event) => event.id.startsWith(SEED_EVENT_ID_PREFIX)));
  assert.ok(sample.tasks.every((task) => task.id.startsWith(SEED_TASK_ID_PREFIX)));
  assert.ok(sample.notes['2026-12-29']);
  assert.deepEqual(sample.focus['2026-12-29'], { minutes: 50, sessions: 2 });

  const first = createSampleState(FIXED_NOW);
  const second = createSampleState(FIXED_NOW);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.events, second.events);
  first.events[0].title = '修改';
  assert.notEqual(second.events[0].title, '修改');
});

test('stripSeedItems：首次登录空账号前移除欢迎模板和历史示例，只保留用户内容', () => {
  const seed = createSeedState(FIXED_NOW);
  const cleanedSeed = stripSeedItems(seed);
  assert.notEqual(cleanedSeed, seed);
  assert.deepEqual(cleanedSeed.events, []);
  assert.deepEqual(cleanedSeed.tasks, []);
  assert.deepEqual(cleanedSeed.settings, seed.settings);
  assert.deepEqual(cleanedSeed.notes, {});
  assert.deepEqual(cleanedSeed.focus, {});

  const sample = createSampleState(FIXED_NOW);
  const userEvent = {
    ...sample.events[0],
    id: 'evt-user-1',
    title: '用户自己的日程',
  };
  const userTask = {
    ...sample.tasks[0],
    id: 'task-user-1',
    title: '用户自己的待办',
  };
  const settings = normalizeSettings({ theme: 'dark', focusDuration: 45 });
  const mixed = {
    ...sample,
    settings,
    events: [...sample.events, userEvent],
    tasks: [...sample.tasks, userTask],
  };
  const cleanedMixed = stripSeedItems(mixed);
  assert.deepEqual(cleanedMixed.events, [userEvent]);
  assert.deepEqual(cleanedMixed.tasks, [userTask]);
  assert.deepEqual(cleanedMixed.notes, sample.notes);
  assert.deepEqual(cleanedMixed.focus, sample.focus);
  assert.deepEqual(cleanedMixed.settings, settings);

  const withoutSeed = { ...cleanedMixed };
  assert.equal(stripSeedItems(withoutSeed), withoutSeed, '没有种子项时应返回原对象');
  assert.equal(stripSeedItems(null), null);
});
