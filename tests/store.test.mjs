import test from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryStorage, createStore, STORAGE_KEY } from '../src/store.js';
import { createSeedState } from '../src/seed.js';
import {
  STORAGE_KEY as CORE_STORAGE_KEY,
  addDays,
  createEmptyState,
  deleteEvent,
  getFocusForDate,
  normalizeSettings,
  recordFocusSession,
  todayStr,
  updateEvent,
  validateBackup,
} from '../src/core.js';

function demoState(overrides = {}) {
  const { settings, ...rest } = overrides;
  return {
    version: 1,
    settings: normalizeSettings(settings || {}),
    events: [
      {
        id: 'e1',
        title: '周会',
        date: '2026-12-29',
        start: '09:00',
        end: '10:00',
        category: 'work',
        location: '会议室',
        note: '',
      },
      {
        id: 'e2',
        title: '读书',
        date: '2026-12-29',
        start: '20:00',
        end: '21:00',
        category: 'study',
        location: '',
        note: '第二章',
      },
    ],
    tasks: [
      {
        id: 't1',
        title: '写周报',
        dueDate: '2026-12-29',
        priority: 'high',
        done: false,
        createdAt: '2026-12-28T08:00:00.000Z',
      },
    ],
    notes: { '2026-12-29': '今天不错。' },
    focus: { '2026-12-29': { minutes: 25, sessions: 1 } },
    ...rest,
  };
}

test('常量一致：store 与 core 共用 sanzencho.v1，缺少 storage 时抛出 TypeError', () => {
  assert.equal(STORAGE_KEY, 'sanzencho.v1');
  assert.equal(STORAGE_KEY, CORE_STORAGE_KEY);
  assert.throws(() => createStore(), /storage/);
  assert.throws(() => createStore({}), /storage/);
  assert.throws(() => createStore({ storage: {} }), /storage/);
});

test('首次 load：调用 seed 一次、写入 localStorage 并返回 seeded 状态', () => {
  const storage = createMemoryStorage();
  let seedCalls = 0;
  const seeded = demoState({ notes: { '2026-12-29': '首次生成' } });
  const store = createStore({
    storage,
    seed: () => {
      seedCalls += 1;
      return seeded;
    },
  });

  assert.equal(store.getLoadStatus(), 'idle');
  const state = store.load();
  assert.equal(seedCalls, 1);
  assert.equal(store.getLoadStatus(), 'seeded');
  assert.equal(state, seeded);
  assert.equal(store.getState(), seeded);
  assert.equal(store.getLastError(), null);
  assert.deepEqual(JSON.parse(storage.getItem('sanzencho.v1')), seeded);
});

test('数据已存在：load 不调用 seed，也不覆盖原始存储内容', () => {
  const existing = demoState({ settings: { theme: 'dark', focusDuration: 45 } });
  const raw = JSON.stringify(existing);
  const storage = createMemoryStorage({ 'sanzencho.v1': raw });
  const store = createStore({
    storage,
    seed: () => {
      throw new Error('数据已存在时不应该调用 seed');
    },
  });

  const state = store.load();
  assert.equal(store.getLoadStatus(), 'loaded');
  assert.deepEqual(state, existing);
  // 原始字符串保持原样（读取不会回写覆盖）
  assert.equal(storage.getItem('sanzencho.v1'), raw);
});

test('save：写入存储，可被新的 store 实例完整读取', () => {
  const storage = createMemoryStorage();
  const store1 = createStore({ storage, seed: () => demoState() });
  const state = store1.load();
  state.events[0].title = '改过的标题';
  state.settings.theme = 'dark';
  state.notes['2026-12-29'] = '更新后的随记';
  store1.save(state);

  assert.deepEqual(JSON.parse(storage.getItem('sanzencho.v1')), state);

  const store2 = createStore({
    storage,
    seed: () => {
      throw new Error('第二次读取不应该 seed');
    },
  });
  const reloaded = store2.load();
  assert.equal(store2.getLoadStatus(), 'loaded');
  assert.deepEqual(reloaded, state);
  assert.equal(reloaded.events[0].title, '改过的标题');
  assert.equal(reloaded.settings.theme, 'dark');
  assert.deepEqual(store2.getState(), state);
});

test('损坏 JSON：回退到 seed，修复存储并记录错误', () => {
  const storage = createMemoryStorage({ 'sanzencho.v1': '{"version":1,"events":[' });
  let seedCalls = 0;
  const fallback = demoState({ notes: { '2026-12-29': '回退数据' } });
  const store = createStore({
    storage,
    seed: () => {
      seedCalls += 1;
      return fallback;
    },
  });

  const state = store.load();
  assert.equal(store.getLoadStatus(), 'recovered');
  assert.equal(seedCalls, 1);
  assert.equal(state, fallback);
  assert.ok(store.getLastError() instanceof Error);
  // 存储已被修复为合法 JSON
  assert.deepEqual(JSON.parse(storage.getItem('sanzencho.v1')), fallback);
});

test('合法 JSON 但结构非法时同样安全回退', () => {
  const badPayloads = [
    'null',
    '[]',
    '"just a string"',
    '{"foo":1}',
    '{"version":1,"events":[],"tasks":"oops"}',
    '{"version":99,"events":[],"tasks":[]}',
    '{"app":"someone-else","version":1,"data":{}}',
  ];
  for (const raw of badPayloads) {
    const storage = createMemoryStorage({ 'sanzencho.v1': raw });
    let seedCalls = 0;
    const fallback = { ...createEmptyState(), marker: raw };
    const store = createStore({
      storage,
      seed: () => {
        seedCalls += 1;
        return fallback;
      },
    });
    const state = store.load();
    assert.equal(store.getLoadStatus(), 'recovered', `应回退：${raw}`);
    assert.equal(seedCalls, 1);
    assert.deepEqual(state, fallback);
    assert.doesNotThrow(() => JSON.parse(storage.getItem('sanzencho.v1')));
  }
});

test('默认 seed：生成相对今天的完整示例数据，且二次加载不会覆盖', () => {
  const storage = createMemoryStorage();
  const store = createStore({ storage });
  const state = store.load();
  const today = todayStr();

  assert.equal(store.getLoadStatus(), 'seeded');
  assert.equal(state.version, 1);
  assert.deepEqual(state.settings, normalizeSettings());

  // 至少 5 条日程，分布在今天 / 明天 / 后天
  assert.ok(state.events.length >= 5);
  const dates = new Set(state.events.map((event) => event.date));
  assert.ok(dates.has(today));
  assert.ok(dates.has(addDays(today, 1)));
  assert.ok(dates.has(addDays(today, 2)));
  for (const event of state.events) {
    assert.ok(event.title.length > 0);
    assert.ok(event.start < event.end);
  }

  // 6 条待办：含今天到期、已逾期与已完成
  assert.equal(state.tasks.length, 6);
  assert.ok(state.tasks.some((task) => !task.done && task.dueDate === today));
  assert.ok(state.tasks.some((task) => !task.done && task.dueDate && task.dueDate < today));
  assert.ok(state.tasks.some((task) => task.done));

  // 今天一条随记、今天 50 分钟专注记录
  assert.ok(typeof state.notes[today] === 'string' && state.notes[today].length > 0);
  assert.deepEqual(state.focus[today], { minutes: 50, sessions: 2 });

  // 再次打开：从存储读取，绝不重新生成
  const store2 = createStore({
    storage,
    seed: () => {
      throw new Error('已有数据时不应重新 seed');
    },
  });
  const reloaded = store2.load();
  assert.equal(store2.getLoadStatus(), 'loaded');
  assert.deepEqual(reloaded, state);
});

test('示例数据每次生成都是独立对象（可安全修改）', () => {
  const fixedNow = new Date(2026, 11, 29, 14, 0, 0);
  const first = createSeedState(fixedNow);
  const second = createSeedState(fixedNow);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.events, second.events);
  assert.equal(first.events[0].date, '2026-12-29');
  assert.equal(first.focus['2026-12-29'].minutes, 50);
  first.events[0].title = '修改';
  assert.notEqual(second.events[0].title, '修改');
});

test('更新与删除事件：保存后重新加载结果保持一致', () => {
  const storage = createMemoryStorage();
  const store = createStore({ storage, seed: () => demoState() });
  const state = store.load();
  assert.equal(state.events.length, 2);

  state.events = updateEvent(state.events, 'e1', {
    title: '周会（改期）',
    date: '2026-12-30',
    start: '10:00',
    end: '11:30',
    location: '线上会议室',
  });
  state.events = deleteEvent(state.events, 'e2');
  store.save(state);

  const reloaded = createStore({
    storage,
    seed: () => {
      throw new Error('不应重新 seed');
    },
  }).load();

  assert.equal(reloaded.events.length, 1);
  assert.equal(reloaded.events[0].id, 'e1');
  assert.equal(reloaded.events[0].title, '周会（改期）');
  assert.equal(reloaded.events[0].date, '2026-12-30');
  assert.equal(reloaded.events[0].start, '10:00');
  assert.equal(reloaded.events[0].end, '11:30');
  assert.equal(reloaded.events[0].location, '线上会议室');
  assert.equal(reloaded.events.find((event) => event.id === 'e2'), undefined);
});

test('专注记录累加：recordFocusSession 写入后通过 store 持久化', () => {
  const storage = createMemoryStorage();
  const store = createStore({ storage, seed: () => demoState() });
  const state = store.load();
  const date = '2026-12-29';

  assert.deepEqual(recordFocusSession(state, date, 25), { minutes: 50, sessions: 2 });
  assert.deepEqual(recordFocusSession(state, date, 25), { minutes: 75, sessions: 3 });
  store.save(state);

  const reloaded = createStore({ storage, seed: () => demoState() }).load();
  assert.deepEqual(getFocusForDate(reloaded, date), { minutes: 75, sessions: 3 });
  assert.deepEqual(reloaded.focus[date], { minutes: 75, sessions: 3 });
});

test('导入：validateBackup 清洗后的数据写入 store 后可再次读取', () => {
  const payload = {
    app: 'sanzencho',
    version: 1,
    data: {
      version: 1,
      settings: { theme: 'dark', focusDuration: 60 },
      events: [
        { id: 'ok', title: '有效日程', date: '2026-12-29', start: '09:00', end: '10:00', category: 'life' },
        { id: 'bad', title: '无效日程', date: '2026-12-29', start: '10:00', end: '09:00', category: 'life' },
      ],
      tasks: [{ id: 't1', title: '有效待办', dueDate: '2026-12-29', priority: 'high', done: true }],
      notes: { '2026-12-29': '导入的随记' },
      focus: { '2026-12-29': { minutes: 45, sessions: 1 } },
    },
  };
  const result = validateBackup(payload, { now: new Date('2026-12-29T08:00:00.000Z') });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.skippedEvents, 1);

  const storage = createMemoryStorage();
  const store = createStore({ storage, seed: () => demoState() });
  store.load();
  store.save(result.data);

  const reloaded = createStore({ storage, seed: () => demoState() }).load();
  assert.deepEqual(reloaded, result.data);
  assert.equal(reloaded.events.length, 1);
  assert.equal(reloaded.settings.focusDuration, 60);
  assert.equal(reloaded.tasks[0].createdAt, '2026-12-29T08:00:00.000Z');
});

test('clear：清空后刷新仍为空状态，不会重新生成示例数据', () => {
  const storage = createMemoryStorage();
  let seedCalls = 0;
  const store = createStore({
    storage,
    seed: () => {
      seedCalls += 1;
      return demoState();
    },
  });
  store.load();
  assert.equal(seedCalls, 1);

  const cleared = store.clear();
  assert.deepEqual(cleared, createEmptyState());
  assert.equal(seedCalls, 1);
  assert.deepEqual(JSON.parse(storage.getItem('sanzencho.v1')), createEmptyState());

  const next = createStore({
    storage,
    seed: () => {
      throw new Error('清空后刷新不应重新 seed');
    },
  });
  const reloaded = next.load();
  assert.equal(next.getLoadStatus(), 'loaded');
  assert.equal(reloaded.events.length, 0);
  assert.equal(reloaded.tasks.length, 0);
  assert.deepEqual(reloaded.notes, {});
  assert.deepEqual(reloaded.focus, {});

  // 保留设置时只清空内容数据
  const preserved = store.clear({ theme: 'dark', focusDuration: 45 });
  assert.deepEqual(
    preserved.settings,
    normalizeSettings({ theme: 'dark', focusDuration: 45 })
  );
  assert.equal(preserved.events.length, 0);
});

test('reseed：重新生成示例数据并覆盖当前内容', () => {
  const storage = createMemoryStorage();
  let seedCalls = 0;
  const store = createStore({
    storage,
    seed: () => {
      seedCalls += 1;
      return demoState({ notes: { '2026-12-29': `第 ${seedCalls} 次` } });
    },
  });
  store.load();
  store.clear();
  const next = store.reseed();
  assert.equal(seedCalls, 2);
  assert.equal(store.getLoadStatus(), 'seeded');
  assert.equal(next.notes['2026-12-29'], '第 2 次');
  assert.deepEqual(JSON.parse(storage.getItem('sanzencho.v1')), next);
});

test('支持自定义存储 key，并兼容空字符串视为无数据', () => {
  const storage = createMemoryStorage({ 'sanzencho.custom': '' });
  const store = createStore({ storage, key: 'sanzencho.custom', seed: () => demoState() });
  const state = store.load();
  assert.equal(store.getLoadStatus(), 'seeded');
  assert.deepEqual(state, demoState());
  assert.equal(storage.getItem('sanzencho.v1'), null);
  assert.ok(storage.getItem('sanzencho.custom'));
});

test('写入失败（配额已满）时 save 抛出异常，load 仍能返回内存状态并记录错误', () => {
  const memory = createMemoryStorage();
  const faulty = {
    getItem: (key) => memory.getItem(key),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const store = createStore({ storage: faulty, seed: () => demoState() });

  const state = store.load();
  assert.deepEqual(state, demoState());
  assert.equal(store.getLoadStatus(), 'seeded');
  assert.match(store.getLastError().message, /QuotaExceededError/);

  assert.throws(() => store.save(state), /QuotaExceededError/);
  assert.equal(memory.getItem('sanzencho.v1'), null);
});
