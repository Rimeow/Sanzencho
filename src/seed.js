/**
 * 参禅町 Sanzencho · 首次启动的模板提示与手动恢复用的完整示例数据
 * 所有日期都相对“今天”生成，按本地时区计算，不依赖 toISOString 截取日期。
 */
import { addDays, formatDate, normalizeSettings, STATE_VERSION } from './core.js';

export const SEED_EVENT_ID_PREFIX = 'evt-seed-';
export const SEED_TASK_ID_PREFIX = 'task-seed-';
export const WELCOME_EVENT_ID = `${SEED_EVENT_ID_PREFIX}welcome`;
export const WELCOME_TASK_ID = `${SEED_TASK_ID_PREFIX}welcome`;

export function isSeedEventId(id) {
  return typeof id === 'string' && id.startsWith(SEED_EVENT_ID_PREFIX);
}

export function isSeedTaskId(id) {
  return typeof id === 'string' && id.startsWith(SEED_TASK_ID_PREFIX);
}

/**
 * 移除首次启动模板和历史示例数据，只保留用户自己创建的内容。
 * 首次登录空账号时用它阻止欢迎模板被上传为账号日程；没有任何示例项时返回原对象。
 */
export function stripSeedItems(state) {
  if (!state || typeof state !== 'object') return state;
  const events = Array.isArray(state.events) ? state.events : [];
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  const remainingEvents = events.filter((event) => !isSeedEventId(event && event.id));
  const remainingTasks = tasks.filter((task) => !isSeedTaskId(task && task.id));
  if (remainingEvents.length === events.length && remainingTasks.length === tasks.length) {
    return state;
  }
  return { ...state, events: remainingEvents, tasks: remainingTasks };
}

/**
 * 默认 seed：未登录首次启动只生成一个注册提醒日程和一个待办。
 * 这些条目的 ID 都带种子前缀，登录空账号时会被移除，不会成为新账号的默认日程。
 */
export function createSeedState(now = new Date()) {
  const safeNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const today = formatDate(safeNow);
  const createdAt = safeNow.toISOString();

  return {
    version: STATE_VERSION,
    settings: normalizeSettings(),
    events: [
      {
        id: WELCOME_EVENT_ID,
        title: '注册账号，让日程跟着你',
        date: today,
        start: '09:00',
        end: '09:30',
        category: 'other',
        location: '账号与云同步',
        note: '当前是未登录体验模式，内容只保存在这台设备。注册并登录后，日程、待办、随记与专注记录可以同步到云端，换设备也能继续使用。',
      },
    ],
    tasks: [
      {
        id: WELCOME_TASK_ID,
        title: '注册账号，开启云端同步',
        dueDate: today,
        priority: 'medium',
        done: false,
        createdAt,
      },
    ],
    notes: {},
    focus: {},
  };
}

/** 「恢复示例数据」使用的完整示例内容；它不是首次启动的默认 seed。 */
export function createSampleState(now = new Date()) {
  const safeNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const today = formatDate(safeNow);
  const tomorrow = addDays(today, 1);
  const dayAfter = addDays(today, 2);
  const yesterday = addDays(today, -1);
  const threeDaysAgo = addDays(today, -3);
  const base = safeNow.getTime();
  const stamp = (offsetMs) => new Date(base + offsetMs).toISOString();

  const events = [
    {
      id: 'evt-seed-01',
      title: '晨间专注：梳理本周重点',
      date: today,
      start: '09:30',
      end: '10:30',
      category: 'work',
      location: '书桌 · 安静模式',
      note: '先写下三件最重要的事，再打开消息。',
    },
    {
      id: 'evt-seed-02',
      title: '午间散步与拉伸',
      date: today,
      start: '12:30',
      end: '13:15',
      category: 'health',
      location: '楼下小公园',
      note: '晒十分钟太阳，让眼睛歇一歇。',
    },
    {
      id: 'evt-seed-03',
      title: '设计评审 · 参禅町首页',
      date: today,
      start: '15:00',
      end: '16:00',
      category: 'work',
      location: '线上会议室',
      note: '确认排版节奏、空状态文案与移动端断点。',
    },
    {
      id: 'evt-seed-04',
      title: '夜读《慢煮生活》',
      date: today,
      start: '20:30',
      end: '21:15',
      category: 'life',
      location: '客厅沙发',
      note: '读两章，记一句想留下的话。',
    },
    {
      id: 'evt-seed-05',
      title: '用户访谈整理',
      date: tomorrow,
      start: '10:00',
      end: '11:30',
      category: 'study',
      location: '书房',
      note: '把三位访谈对象的反馈归类成主题，附上原话。',
    },
    {
      id: 'evt-seed-06',
      title: '瑜伽基础课',
      date: tomorrow,
      start: '18:30',
      end: '19:30',
      category: 'health',
      location: '街角瑜伽馆',
      note: '带上水杯和毛巾，提前十分钟到。',
    },
    {
      id: 'evt-seed-07',
      title: '咖啡馆小聚 · 阿岚',
      date: dayAfter,
      start: '14:00',
      end: '15:00',
      category: 'life',
      location: '山茶咖啡',
      note: '靠窗的位置，聊聊彼此的近况。',
    },
  ];

  const tasks = [
    {
      id: 'task-seed-01',
      title: '给客户回一封确认邮件',
      dueDate: today,
      priority: 'high',
      done: false,
      createdAt: stamp(-5 * 3600 * 1000),
    },
    {
      id: 'task-seed-02',
      title: '整理会议纪要并发给团队',
      dueDate: today,
      priority: 'medium',
      done: false,
      createdAt: stamp(-4 * 3600 * 1000),
    },
    {
      id: 'task-seed-03',
      title: '预约年度体检',
      dueDate: today,
      priority: 'low',
      done: true,
      createdAt: stamp(-26 * 3600 * 1000),
    },
    {
      id: 'task-seed-04',
      title: '提交上个月的报销单',
      dueDate: yesterday,
      priority: 'high',
      done: false,
      createdAt: stamp(-3 * 24 * 3600 * 1000),
    },
    {
      id: 'task-seed-05',
      title: '更新作品集首页案例',
      dueDate: threeDaysAgo,
      priority: 'medium',
      done: false,
      createdAt: stamp(-5 * 24 * 3600 * 1000),
    },
    {
      id: 'task-seed-06',
      title: '读完《慢煮生活》第二章',
      dueDate: dayAfter,
      priority: 'low',
      done: false,
      createdAt: stamp(-8 * 3600 * 1000),
    },
  ];

  const notes = {
    [today]:
      '今天想把节奏放慢一点。\n\n上午先把最重要的一件事做完，下午留半小时整理桌面和思绪。\n晚上出门走一走，回来读几页书。',
  };

  const focus = {
    [today]: { minutes: 50, sessions: 2 },
    [yesterday]: { minutes: 25, sessions: 1 },
  };

  return {
    version: STATE_VERSION,
    settings: normalizeSettings(),
    events,
    tasks,
    notes,
    focus,
  };
}
