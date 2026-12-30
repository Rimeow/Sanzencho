/**
 * 参禅町 Sanzencho · 首次打开的示例数据
 * 所有日期都相对“今天”生成，按本地时区计算，不依赖 toISOString 截取日期。
 */
import { addDays, formatDate, STATE_VERSION } from './core.js';

export function createSeedState(now = new Date()) {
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
    settings: {
      theme: 'light',
      focusDuration: 25,
    },
    events,
    tasks,
    notes,
    focus,
  };
}
