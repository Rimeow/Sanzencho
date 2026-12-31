import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  CATEGORY_LABELS,
  addDays,
  buildMonthGrid,
  countNoteChars,
  createBackup,
  createEmptyState,
  daysBetween,
  deleteEvent,
  describeNextEvent,
  endOfWeek,
  eventDurationMinutes,
  eventsOnDate,
  eventsOverlap,
  filterTasks,
  findOverlappingEvents,
  formatClock,
  formatDate,
  formatDurationText,
  formatLongDate,
  formatMonthDay,
  formatTimeRange,
  getCompletionStats,
  getDateParts,
  getDaySummary,
  getFocusForDate,
  getGreeting,
  getNextEventToday,
  getOverdueTasks,
  getTodayBoardTasks,
  getUpcomingEvents,
  getWeekStats,
  getWeekdayName,
  isSameMonth,
  isTaskOverdue,
  isValidDateStr,
  isValidTime,
  minutesToTime,
  normalizeSettings,
  recordFocusSession,
  relativeDayLabel,
  shiftMonth,
  shiftMonthDate,
  sortEvents,
  sortTasks,
  startOfWeek,
  taskDueLabel,
  taskFilterCounts,
  timeToMinutes,
  todayStr,
  updateEvent,
  validateBackup,
  validateEventInput,
  validateTaskInput,
} from '../src/core.js';

const makeEvent = (overrides = {}) => ({
  id: overrides.id || 'evt-1',
  title: '测试日程',
  date: '2026-12-29',
  start: '09:00',
  end: '10:00',
  category: 'work',
  location: '',
  note: '',
  ...overrides,
});

const makeTask = (overrides = {}) => ({
  id: overrides.id || 'task-1',
  title: '测试待办',
  dueDate: '',
  priority: 'medium',
  done: false,
  createdAt: '2026-12-28T08:00:00.000Z',
  ...overrides,
});

/* ------------------------------------------------------------------ */
/* 日期工具                                                             */
/* ------------------------------------------------------------------ */

test('formatDate / todayStr 按本地时区输出，清晨与深夜不会跨日错位', () => {
  assert.equal(formatDate(new Date(2026, 0, 1, 0, 5, 0)), '2026-01-01');
  assert.equal(formatDate(new Date(2026, 11, 31, 23, 55, 0)), '2026-12-31');
  // 本地时间 2026-03-01 00:30 在 UTC 仍是 2 月 28 日，但必须返回本地日期 3 月 1 日
  assert.equal(formatDate(new Date(2026, 2, 1, 0, 30, 0)), '2026-03-01');
  assert.equal(todayStr(new Date(2026, 11, 29, 8, 0, 0)), '2026-12-29');
  assert.equal(todayStr('2026-12-29'), '2026-12-29');
});

test('isValidDateStr / getDateParts 严格校验真实存在的日期', () => {
  assert.equal(isValidDateStr('2026-02-28'), true);
  assert.equal(isValidDateStr('2024-02-29'), true);
  assert.equal(isValidDateStr('2026-02-29'), false);
  assert.equal(isValidDateStr('2026-04-31'), false);
  assert.equal(isValidDateStr('2026-13-01'), false);
  assert.equal(isValidDateStr('2026-00-10'), false);
  assert.equal(isValidDateStr('2026-1-01'), false);
  assert.equal(isValidDateStr(''), false);
  assert.equal(isValidDateStr(null), false);
  assert.deepEqual(getDateParts('2026-12-29'), { year: 2026, month: 12, day: 29 });
  assert.equal(getDateParts('2026-02-30'), null);
});

test('addDays 正确跨月、跨年与处理闰年', () => {
  assert.equal(addDays('2025-12-31', 1), '2026-01-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(addDays('2026-12-29', 3), '2027-01-01');
  assert.equal(addDays('2026-12-29', 0), '2026-12-29');
  assert.equal(addDays('bad-date', 1), null);
});

test('daysBetween 与 relativeDayLabel 跨年计算正确', () => {
  assert.equal(daysBetween('2025-12-31', '2026-01-01'), 1);
  assert.equal(daysBetween('2026-01-01', '2025-12-31'), -1);
  assert.equal(daysBetween('2026-12-29', '2026-12-29'), 0);
  assert.equal(daysBetween('2026-01-01', '2026-12-31'), 364);
  assert.equal(daysBetween('2024-01-01', '2025-01-01'), 366);
  assert.equal(relativeDayLabel('2026-12-29', '2026-12-29'), '今天');
  assert.equal(relativeDayLabel('2026-12-30', '2026-12-29'), '明天');
  assert.equal(relativeDayLabel('2026-12-31', '2026-12-29'), '后天');
  assert.equal(relativeDayLabel('2026-12-28', '2026-12-29'), '昨天');
  assert.equal(relativeDayLabel('2027-01-02', '2026-12-29'), '2027年1月2日');
  assert.equal(relativeDayLabel('2027-01-01', '2026-12-29'), '2027年1月1日');
  assert.equal(relativeDayLabel('2026-12-20', '2026-12-29'), '12月20日');
});

test('shiftMonth / shiftMonthDate 支持跨年，并在月末自动钳制日号', () => {
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.deepEqual(shiftMonth(2027, 12, -12), { year: 2026, month: 12 });
  assert.equal(shiftMonthDate('2026-01-31', 1), '2026-02-28');
  assert.equal(shiftMonthDate('2024-01-31', 1), '2024-02-29');
  assert.equal(shiftMonthDate('2026-03-31', -1), '2026-02-28');
  assert.equal(shiftMonthDate('2026-12-15', 1), '2027-01-15');
  assert.equal(shiftMonthDate('2027-01-15', -1), '2026-12-15');
});

test('startOfWeek 以周一为起点，endOfWeek 为周日', () => {
  assert.equal(startOfWeek('2026-12-29', 1), '2026-12-28');
  assert.equal(endOfWeek('2026-12-29', 1), '2027-01-03');
  assert.equal(startOfWeek('2026-12-28', 1), '2026-12-28');
  assert.equal(startOfWeek('2027-01-03', 1), '2026-12-28');
  assert.equal(getWeekdayName('2026-12-29'), '星期二');
  assert.equal(formatLongDate('2026-12-29'), '2026年12月29日 星期二');
  assert.equal(formatMonthDay('2026-12-29'), '12月29日');
  assert.equal(formatMonthDay('2026-12-29', { withYear: true }), '2026年12月29日');
});

test('buildMonthGrid 固定 42 格、周一开头，并正确标记本月与今天', () => {
  // 2026 年 2 月 1 日是周日，因此网格应从 2026-01-26（周一）开始
  const feb = buildMonthGrid(2026, 2, { today: '2026-02-14' });
  assert.equal(feb.length, 42);
  assert.equal(feb[0].date, '2026-01-26');
  assert.equal(feb[0].inMonth, false);
  assert.equal(feb[6].date, '2026-02-01');
  assert.equal(feb[6].inMonth, true);
  assert.equal(feb[41].date, '2026-03-08');
  assert.equal(feb.filter((cell) => cell.inMonth).length, 28);
  assert.equal(feb.filter((cell) => cell.isToday).length, 1);
  assert.equal(feb.find((cell) => cell.isToday).date, '2026-02-14');
  assert.equal(new Date(2026, 0, feb[0].day).getDay(), 1);

  // 跨年月份：2026 年 12 月 1 日是周二，网格从 2026-11-30（周一）开始
  const dec = buildMonthGrid(2026, 12, { today: '2026-12-29' });
  assert.equal(dec.length, 42);
  assert.equal(dec[0].date, '2026-11-30');
  assert.equal(dec[0].inMonth, false);
  assert.equal(dec[31].date, '2026-12-31');
  assert.equal(dec[31].inMonth, true);
  assert.equal(dec[32].date, '2027-01-01');
  assert.equal(dec[32].inMonth, false);
  assert.equal(dec.filter((cell) => cell.inMonth).length, 31);
  assert.equal(getDateParts(dec[0].date).day, 30);

  // 2027 年 2 月 1 日恰好是周一
  const feb2027 = buildMonthGrid(2027, 2, {});
  assert.equal(feb2027.length, 42);
  assert.equal(feb2027[0].date, '2027-02-01');
  assert.equal(feb2027[0].inMonth, true);
  assert.deepEqual(buildMonthGrid(2026, 13), []);
  assert.equal(isSameMonth('2026-12-01', 2026, 12), true);
  assert.equal(isSameMonth('2027-01-01', 2026, 12), false);
});

/* ------------------------------------------------------------------ */
/* 时间与表单校验                                                        */
/* ------------------------------------------------------------------ */

test('时间合法性、转换与时长计算', () => {
  assert.equal(isValidTime('00:00'), true);
  assert.equal(isValidTime('23:59'), true);
  assert.equal(isValidTime('24:00'), false);
  assert.equal(isValidTime('9:00'), false);
  assert.equal(isValidTime('12:60'), false);
  assert.equal(isValidTime('12:5'), false);
  assert.equal(timeToMinutes('09:30'), 570);
  assert.equal(timeToMinutes('23:59'), 1439);
  assert.equal(timeToMinutes('25:00'), null);
  assert.equal(minutesToTime(570), '09:30');
  assert.equal(minutesToTime(1439), '23:59');
  assert.equal(minutesToTime(-10), '00:00');
  assert.equal(minutesToTime(2000), '23:59');
  assert.equal(formatClock(1500), '25:00');
  assert.equal(formatClock(59), '00:59');
  assert.equal(formatClock(59.2), '01:00');
  assert.equal(formatClock(-3), '00:00');
  assert.equal(formatTimeRange('09:30', '10:30'), '09:30 – 10:30');
  assert.equal(eventDurationMinutes('09:00', '10:30'), 90);
  assert.equal(eventDurationMinutes('10:00', '10:00'), 0);
  assert.equal(eventDurationMinutes('11:00', '10:00'), 0);
  assert.equal(eventDurationMinutes('bad', '10:00'), 0);
  assert.equal(formatDurationText(45), '45 分钟');
  assert.equal(formatDurationText(60), '1 小时');
  assert.equal(formatDurationText(90), '1 小时 30 分钟');
  assert.equal(formatDurationText(0), '0 分钟');
});

test('validateEventInput：标题必填、日期有效、结束时间必须晚于开始时间', () => {
  const empty = validateEventInput({});
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.title);
  assert.ok(empty.errors.date);
  assert.ok(empty.errors.start);
  assert.ok(empty.errors.end);
  assert.equal(empty.value, null);

  const reversed = validateEventInput({
    title: '  复盘  ',
    date: '2026-12-29',
    start: '11:00',
    end: '10:30',
    category: 'work',
  });
  assert.equal(reversed.ok, false);
  assert.match(reversed.errors.end, /晚于开始时间/);
  assert.equal(reversed.errors.title, undefined);

  const equal = validateEventInput({
    title: '复盘',
    date: '2026-12-29',
    start: '10:00',
    end: '10:00',
    category: 'work',
  });
  assert.equal(equal.ok, false);
  assert.match(equal.errors.end, /晚于开始时间/);

  const badDate = validateEventInput({
    title: '复盘',
    date: '2026-02-30',
    start: '09:00',
    end: '10:00',
    category: 'work',
  });
  assert.equal(badDate.ok, false);
  assert.ok(badDate.errors.date);

  const badCategory = validateEventInput({
    title: '复盘',
    date: '2026-12-29',
    start: '09:00',
    end: '10:00',
    category: 'unknown',
  });
  assert.equal(badCategory.ok, false);
  assert.ok(badCategory.errors.category);

  const valid = validateEventInput({
    title: '  复盘  ',
    date: '2026-12-29',
    start: '09:00',
    end: '10:30',
    category: 'study',
    location: '  图书馆  ',
    note: '  第一行\r\n第二行  ',
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, {
    title: '复盘',
    date: '2026-12-29',
    start: '09:00',
    end: '10:30',
    category: 'study',
    location: '图书馆',
    note: '第一行\n第二行',
  });
});

test('validateTaskInput：到期日可为空，优先级与日期需合法', () => {
  assert.equal(validateTaskInput({ title: '', dueDate: '', priority: 'medium' }).ok, false);
  assert.ok(validateTaskInput({ title: '  ', priority: 'medium' }).errors.title);
  assert.ok(validateTaskInput({ title: '任务', dueDate: '2026-02-30', priority: 'medium' }).errors.dueDate);
  assert.ok(validateTaskInput({ title: '任务', priority: 'urgent' }).errors.priority);

  const noDue = validateTaskInput({ title: '  买花  ', dueDate: '', priority: 'low' });
  assert.equal(noDue.ok, true);
  assert.deepEqual(noDue.value, { title: '买花', dueDate: '', priority: 'low' });

  const valid = validateTaskInput({ title: '写周报', dueDate: '2026-12-31', priority: 'high' });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value, { title: '写周报', dueDate: '2026-12-31', priority: 'high' });
});

/* ------------------------------------------------------------------ */
/* 日程逻辑                                                             */
/* ------------------------------------------------------------------ */

test('sortEvents 按日期、开始时间、结束时间升序，且不修改原数组', () => {
  const input = [
    makeEvent({ id: 'c', date: '2026-12-30', start: '09:00', end: '10:00' }),
    makeEvent({ id: 'b', date: '2026-12-29', start: '11:00', end: '12:00' }),
    makeEvent({ id: 'a2', date: '2026-12-29', start: '09:00', end: '10:00' }),
    makeEvent({ id: 'a1', date: '2026-12-29', start: '09:00', end: '09:30' }),
  ];
  const snapshot = input.map((item) => item.id);
  const sorted = sortEvents(input);
  assert.deepEqual(sorted.map((item) => item.id), ['a1', 'a2', 'b', 'c']);
  assert.deepEqual(input.map((item) => item.id), snapshot);
  assert.notEqual(sorted, input);
});

test('eventsOnDate 只返回当天日程并按开始时间排序', () => {
  const events = [
    makeEvent({ id: '1', date: '2026-12-29', start: '15:00', end: '16:00' }),
    makeEvent({ id: '2', date: '2026-12-30', start: '09:00', end: '10:00' }),
    makeEvent({ id: '3', date: '2026-12-29', start: '09:30', end: '10:30' }),
  ];
  assert.deepEqual(eventsOnDate(events, '2026-12-29').map((item) => item.id), ['3', '1']);
  assert.deepEqual(eventsOnDate(events, '2026-12-31'), []);
});

test('eventsOverlap / findOverlappingEvents 判断半开区间重叠', () => {
  const base = makeEvent({ id: 'base', date: '2026-12-29', start: '09:00', end: '10:00' });
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', start: '09:30', end: '10:30' })), true);
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', start: '08:30', end: '10:30' })), true);
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', start: '09:15', end: '09:45' })), true);
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', start: '10:00', end: '11:00' })), false);
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', start: '08:00', end: '09:00' })), false);
  assert.equal(eventsOverlap(base, makeEvent({ id: 'x', date: '2026-12-30', start: '09:30', end: '10:30' })), false);

  const events = [
    base,
    makeEvent({ id: 'second', date: '2026-12-29', start: '09:30', end: '10:30' }),
    makeEvent({ id: 'third', date: '2026-12-29', start: '11:00', end: '12:00' }),
  ];
  const candidate = { date: '2026-12-29', start: '09:45', end: '10:15' };
  assert.deepEqual(findOverlappingEvents(events, candidate).map((item) => item.id), ['base', 'second']);
  // 编辑自身时不把旧时间算作冲突；避开 second 后无重叠
  assert.deepEqual(
    findOverlappingEvents(events, { ...base, start: '09:10', end: '09:50' }, 'base').map((item) => item.id),
    ['second']
  );
  assert.deepEqual(
    findOverlappingEvents(events, { ...base, start: '08:00', end: '08:30' }, 'base'),
    []
  );
  assert.deepEqual(findOverlappingEvents(events, { date: '2026-12-29', start: '12:00', end: '13:00' }), []);
  assert.deepEqual(findOverlappingEvents(events, { date: '2026-12-29', start: '10:00', end: '09:00' }), []);
});

test('getNextEventToday：下一项 / 进行中 / 已结束 / 无日程，并生成中文状态文案', () => {
  const events = [
    makeEvent({ id: 'e1', start: '09:00', end: '10:00', title: '晨会' }),
    makeEvent({ id: 'e2', start: '11:00', end: '12:00', title: '评审' }),
    makeEvent({ id: 'e3', start: '14:00', end: '15:00', title: '复盘' }),
  ];
  const date = '2026-12-29';

  assert.equal(getNextEventToday(events, '2026-12-28', 420), null);
  assert.equal(describeNextEvent(null), '暂无日程');

  const morning = getNextEventToday(events, date, 8 * 60);
  assert.equal(morning.event.id, 'e1');
  assert.equal(morning.status, 'upcoming');
  assert.equal(morning.minutesUntil, 60);
  assert.equal(describeNextEvent(morning), '还有 60 分钟');

  const ongoingFirst = getNextEventToday(events, date, 9 * 60 + 30);
  assert.equal(ongoingFirst.event.id, 'e1');
  assert.equal(ongoingFirst.status, 'ongoing');
  assert.equal(describeNextEvent(ongoingFirst), '进行中');

  // 09:00–10:00 在 10:00 已结束，下一项是 11:00
  const afterFirst = getNextEventToday(events, date, 10 * 60);
  assert.equal(afterFirst.event.id, 'e2');
  assert.equal(afterFirst.status, 'upcoming');
  assert.equal(afterFirst.minutesUntil, 60);

  const ongoingSecond = getNextEventToday(events, date, 11 * 60 + 45);
  assert.equal(ongoingSecond.event.id, 'e2');
  assert.equal(ongoingSecond.status, 'ongoing');

  const later = getNextEventToday(events, date, 13 * 60);
  assert.equal(later.event.id, 'e3');
  assert.equal(later.minutesUntil, 60);

  const ended = getNextEventToday(events, date, 16 * 60);
  assert.equal(ended.event.id, 'e3');
  assert.equal(ended.status, 'ended');
  assert.equal(describeNextEvent(ended), '已结束');

  // 进行中的多个日程：优先取开始更早的一项
  const overlapping = [
    makeEvent({ id: 'long', start: '09:00', end: '12:00' }),
    makeEvent({ id: 'short', start: '10:00', end: '11:00' }),
  ];
  assert.equal(getNextEventToday(overlapping, date, 10 * 60 + 30).event.id, 'long');

  // 其它日期的日程不会干扰
  assert.equal(getNextEventToday(events, '2026-12-30', 8 * 60), null);
});

test('getUpcomingEvents：未来 3 天跨天排序、跳过已结束、最多 4 项', () => {
  const today = '2026-12-29';
  const events = [
    makeEvent({ id: 'past', date: today, start: '08:00', end: '09:00' }),
    makeEvent({ id: 'ongoing', date: today, start: '11:30', end: '12:30' }),
    makeEvent({ id: 'today-late', date: today, start: '18:00', end: '19:00' }),
    makeEvent({ id: 'tomorrow-b', date: '2026-12-30', start: '15:00', end: '16:00' }),
    makeEvent({ id: 'tomorrow-a', date: '2026-12-30', start: '09:00', end: '10:00' }),
    makeEvent({ id: 'day2', date: '2026-12-31', start: '10:00', end: '11:00' }),
    makeEvent({ id: 'day3', date: '2027-01-01', start: '10:00', end: '11:00' }),
  ];
  // 12:30 时 11:30–12:30 的日程刚好结束（end == now），应被排除
  const midday = 12 * 60 + 30;
  const upcoming = getUpcomingEvents(events, today, midday, { days: 3, limit: 4 });
  assert.deepEqual(upcoming.map((item) => item.id), ['today-late', 'tomorrow-a', 'tomorrow-b', 'day2']);

  const all = getUpcomingEvents(events, today, midday, { days: 3, limit: 10 });
  assert.deepEqual(all.map((item) => item.id), ['today-late', 'tomorrow-a', 'tomorrow-b', 'day2']);

  const withFourDays = getUpcomingEvents(events, today, midday, { days: 4, limit: 10 });
  assert.deepEqual(withFourDays.map((item) => item.id), ['today-late', 'tomorrow-a', 'tomorrow-b', 'day2', 'day3']);

  // 正在进行的日程（end > now）仍在“即将到来”中
  const early = getUpcomingEvents(events, today, 11 * 60, { days: 3, limit: 10 });
  assert.equal(early[0].id, 'ongoing');
  assert.equal(early.length, 5);
  assert.equal(getUpcomingEvents(events, today, midday, { limit: 0 }).length, 0);
});

test('updateEvent / deleteEvent 为纯函数，且更新时不允许篡改 id', () => {
  const events = [
    makeEvent({ id: 'e1', title: '旧标题' }),
    makeEvent({ id: 'e2', title: '保留' }),
  ];
  const snapshot = events.map((item) => ({ ...item }));
  const updated = updateEvent(events, 'e1', { title: '新标题', start: '10:00', id: 'hacked' });
  assert.equal(updated[0].title, '新标题');
  assert.equal(updated[0].start, '10:00');
  assert.equal(updated[0].id, 'e1');
  assert.equal(events[0].title, '旧标题');
  assert.deepEqual(events, snapshot);

  const removed = deleteEvent(events, 'e1');
  assert.deepEqual(removed.map((item) => item.id), ['e2']);
  assert.equal(events.length, 2);
  assert.deepEqual(deleteEvent(events, 'missing').map((item) => item.id), ['e1', 'e2']);
});

/* ------------------------------------------------------------------ */
/* 待办逻辑                                                             */
/* ------------------------------------------------------------------ */

test('sortTasks：未完成优先，到期日近的优先，其次优先级高，再按创建时间', () => {
  const tasks = [
    makeTask({ id: 'done-today', done: true, dueDate: '2026-12-29', priority: 'high' }),
    makeTask({ id: 'no-due', dueDate: '', priority: 'high' }),
    makeTask({ id: 'future', dueDate: '2026-12-31', priority: 'medium' }),
    makeTask({ id: 'today-low', dueDate: '2026-12-29', priority: 'low', createdAt: '2026-12-28T01:00:00.000Z' }),
    makeTask({ id: 'today-high-old', dueDate: '2026-12-29', priority: 'high', createdAt: '2026-12-28T01:00:00.000Z' }),
    makeTask({ id: 'today-high-new', dueDate: '2026-12-29', priority: 'high', createdAt: '2026-12-28T02:00:00.000Z' }),
    makeTask({ id: 'overdue', dueDate: '2026-12-27', priority: 'low' }),
    makeTask({ id: 'done-no-due', done: true, dueDate: '', priority: 'high' }),
    makeTask({ id: 'today-medium', dueDate: '2026-12-29', priority: 'medium' }),
  ];
  const sorted = sortTasks(tasks);
  assert.deepEqual(sorted.map((item) => item.id), [
    'overdue',
    'today-high-old',
    'today-high-new',
    'today-medium',
    'today-low',
    'future',
    'no-due',
    'done-today',
    'done-no-due',
  ]);
  assert.equal(tasks[0].id, 'done-today');
});

test('filterTasks 与 taskFilterCounts：全部 / 今天 / 未完成 / 已完成', () => {
  const today = '2026-12-29';
  const tasks = [
    makeTask({ id: 't1', dueDate: today, done: false, priority: 'low' }),
    makeTask({ id: 't2', dueDate: today, done: true, priority: 'high' }),
    makeTask({ id: 't3', dueDate: '2026-12-27', done: false, priority: 'high' }),
    makeTask({ id: 't4', dueDate: '2026-12-31', done: false, priority: 'medium' }),
    makeTask({ id: 't5', dueDate: '', done: true, priority: 'low' }),
  ];
  assert.deepEqual(taskFilterCounts(tasks, today), { all: 5, today: 2, open: 3, done: 2 });

  assert.deepEqual(filterTasks(tasks, 'all', today).map((t) => t.id), ['t3', 't1', 't4', 't2', 't5']);
  assert.deepEqual(filterTasks(tasks, 'today', today).map((t) => t.id), ['t1', 't2']);
  assert.deepEqual(filterTasks(tasks, 'open', today).map((t) => t.id), ['t3', 't1', 't4']);
  assert.deepEqual(filterTasks(tasks, 'done', today).map((t) => t.id), ['t2', 't5']);
  // 未知筛选回退为全部
  assert.equal(filterTasks(tasks, 'weird', today).length, 5);
});

test('逾期判断、到期文案与今日待办面板', () => {
  const today = '2026-12-29';
  const tasks = [
    makeTask({ id: 'overdue', dueDate: '2026-12-27', done: false, priority: 'high' }),
    makeTask({ id: 'today-open', dueDate: today, done: false, priority: 'low' }),
    makeTask({ id: 'today-done', dueDate: today, done: true, priority: 'medium' }),
    makeTask({ id: 'future', dueDate: '2026-12-31', done: false }),
    makeTask({ id: 'yesterday-done', dueDate: '2026-12-28', done: true }),
    makeTask({ id: 'no-due', dueDate: '', done: false }),
    makeTask({ id: 'tomorrow', dueDate: '2026-12-30', done: false, priority: 'low' }),
  ];
  assert.equal(isTaskOverdue(tasks[0], today), true);
  assert.equal(isTaskOverdue(tasks[2], today), false);
  assert.equal(isTaskOverdue(tasks[4], today), false);
  assert.equal(isTaskOverdue(tasks[5], today), false);

  assert.deepEqual(getOverdueTasks(tasks, today).map((t) => t.id), ['overdue']);
  assert.deepEqual(getTodayBoardTasks(tasks, today).map((t) => t.id), ['overdue', 'today-open', 'today-done']);

  assert.equal(taskDueLabel(tasks[0], today), '已逾期 2 天');
  assert.equal(taskDueLabel(tasks[1], today), '今天到期');
  assert.equal(taskDueLabel(tasks[2], today), '今天到期');
  assert.equal(taskDueLabel(tasks[3], today), '后天到期');
  assert.equal(taskDueLabel(makeTask({ dueDate: '2026-12-20', done: true }), today), '12月20日到期');
  // 已完成的过期任务不再标记“逾期”
  assert.equal(taskDueLabel(tasks[4], today), '昨天到期');
  assert.equal(taskDueLabel(tasks[6], today), '明天到期');
  assert.equal(taskDueLabel(tasks[5], today), '无到期日');
  assert.equal(taskDueLabel(makeTask({ dueDate: '2027-01-02' }), today), '2027年1月2日到期');
});

/* ------------------------------------------------------------------ */
/* 完成率、周统计、专注、随记                                             */
/* ------------------------------------------------------------------ */

test('getCompletionStats / getDaySummary 计算完成率与当日小结', () => {
  const today = '2026-12-29';
  const state = {
    events: [
      makeEvent({ id: 'e1', date: today }),
      makeEvent({ id: 'e2', date: today, start: '11:00', end: '12:00' }),
      makeEvent({ id: 'e3', date: '2026-12-30' }),
    ],
    tasks: [
      makeTask({ id: 't1', dueDate: today, done: true }),
      makeTask({ id: 't2', dueDate: today, done: false }),
      makeTask({ id: 't3', dueDate: today, done: false }),
      makeTask({ id: 't4', dueDate: '2026-12-27', done: false }),
    ],
    focus: { [today]: { minutes: 50, sessions: 2 } },
  };
  assert.deepEqual(getCompletionStats(state.tasks, today), { total: 3, done: 1, open: 2, rate: 33 });
  assert.deepEqual(getCompletionStats([], today), { total: 0, done: 0, open: 0, rate: 0 });
  assert.equal(getCompletionStats([makeTask({ dueDate: today, done: true }), makeTask({ dueDate: today, done: true })], today).rate, 100);
  assert.equal(
    getCompletionStats(
      [makeTask({ dueDate: today, done: true }), makeTask({ dueDate: today, done: false }), makeTask({ dueDate: today, done: false })],
      today
    ).rate,
    33
  );
  assert.equal(
    getCompletionStats(
      [makeTask({ dueDate: today, done: true }), makeTask({ dueDate: today, done: true }), makeTask({ dueDate: today, done: false })],
      today
    ).rate,
    67
  );

  assert.deepEqual(getDaySummary(state, today), {
    date: today,
    eventsCount: 2,
    tasksTotal: 3,
    tasksDone: 1,
    tasksOpen: 2,
    completionRate: 33,
    focusMinutes: 50,
    focusSessions: 2,
  });
  assert.equal(getDaySummary(state, '2026-12-30').eventsCount, 1);
  assert.equal(getDaySummary(state, '2026-12-30').tasksTotal, 0);
});

test('getWeekStats 按周一至周日统计日程、待办与专注（跨年周）', () => {
  const today = '2026-12-30'; // 周三，所在周为 2026-12-28 至 2027-01-03
  const state = {
    events: [
      makeEvent({ id: 'e-in-1', date: '2026-12-28' }),
      makeEvent({ id: 'e-in-2', date: '2027-01-03' }),
      makeEvent({ id: 'e-out-1', date: '2026-12-27' }),
      makeEvent({ id: 'e-out-2', date: '2027-01-04' }),
    ],
    tasks: [
      makeTask({ id: 't-in-1', dueDate: '2026-12-28', done: true }),
      makeTask({ id: 't-in-2', dueDate: '2026-12-31', done: false }),
      makeTask({ id: 't-in-3', dueDate: '2027-01-03', done: true }),
      makeTask({ id: 't-out-1', dueDate: '2026-12-27', done: true }),
      makeTask({ id: 't-out-2', dueDate: '2027-01-04', done: false }),
      makeTask({ id: 't-no-due', dueDate: '', done: false }),
    ],
    focus: {
      '2026-12-28': { minutes: 25, sessions: 1 },
      '2027-01-02': { minutes: 50, sessions: 2 },
      '2026-12-27': { minutes: 60, sessions: 2 },
      '2027-01-04': { minutes: 45, sessions: 1 },
    },
  };
  const stats = getWeekStats(state, today);
  assert.equal(stats.weekStart, '2026-12-28');
  assert.equal(stats.weekEnd, '2027-01-03');
  assert.equal(stats.eventsCount, 2);
  assert.equal(stats.taskTotal, 3);
  assert.equal(stats.taskDone, 2);
  assert.equal(stats.completionRate, 67);
  assert.equal(stats.focusMinutes, 75);
  assert.equal(stats.focusSessions, 3);
  assert.equal(getWeekStats(state, 'bad-date').eventsCount, 0);
});

test('recordFocusSession 累加当日分钟与场次，非法输入不产生副作用', () => {
  const state = createEmptyState();
  assert.deepEqual(recordFocusSession(state, '2026-12-29', 25), { minutes: 25, sessions: 1 });
  assert.deepEqual(recordFocusSession(state, '2026-12-29', 45), { minutes: 70, sessions: 2 });
  assert.deepEqual(state.focus['2026-12-29'], { minutes: 70, sessions: 2 });
  assert.deepEqual(getFocusForDate(state, '2026-12-29'), { minutes: 70, sessions: 2 });
  assert.deepEqual(getFocusForDate(state, '2026-12-30'), { minutes: 0, sessions: 0 });

  // 其它日期互不影响
  assert.deepEqual(recordFocusSession(state, '2026-12-30', 60), { minutes: 60, sessions: 1 });
  // 非正数或非法日期不累加
  assert.deepEqual(recordFocusSession(state, '2026-12-29', 0), { minutes: 70, sessions: 2 });
  assert.deepEqual(recordFocusSession(state, '2026-12-29', -25), { minutes: 70, sessions: 2 });
  assert.deepEqual(recordFocusSession(state, 'not-a-date', 25), { minutes: 0, sessions: 0 });
  assert.equal('not-a-date' in state.focus, false);
});

test('countNoteChars 统计非空白字符（按码点，emoji 算 1 个）', () => {
  assert.equal(countNoteChars(''), 0);
  assert.equal(countNoteChars('  \n\t '), 0);
  assert.equal(countNoteChars('今天 天气 很好。'), 7);
  assert.equal(countNoteChars('第一行\n第二行'), 6);
  assert.equal(countNoteChars('hi 😀'), 3);
  assert.equal(countNoteChars(null), 0);
});

test('getGreeting 按小时返回早上好 / 下午好 / 晚上好', () => {
  assert.equal(getGreeting(5), '早上好');
  assert.equal(getGreeting(11), '早上好');
  assert.equal(getGreeting(12), '下午好');
  assert.equal(getGreeting(17), '下午好');
  assert.equal(getGreeting(18), '晚上好');
  assert.equal(getGreeting(23), '晚上好');
  assert.equal(getGreeting(0), '晚上好');
  assert.equal(getGreeting(4), '晚上好');
  assert.equal(getGreeting(new Date(2026, 11, 29, 14, 0, 0)), '下午好');
});

/* ------------------------------------------------------------------ */
/* 状态、导出与导入                                                      */
/* ------------------------------------------------------------------ */

test('createEmptyState 提供完整结构并校验 settings', () => {
  const empty = createEmptyState();
  assert.deepEqual(empty, {
    version: 1,
    settings: normalizeSettings(),
    events: [],
    tasks: [],
    notes: {},
    focus: {},
  });
  assert.deepEqual(
    createEmptyState({ theme: 'dark', focusDuration: 45 }).settings,
    normalizeSettings({ theme: 'dark', focusDuration: 45 })
  );
  assert.deepEqual(
    createEmptyState({ theme: 'purple', focusDuration: 30 }).settings,
    normalizeSettings({ theme: 'purple', focusDuration: 30 })
  );
  assert.equal(STORAGE_KEY, 'sanzencho.v1');
  assert.equal(CATEGORY_LABELS.work, '工作');
});

test('createBackup 导出稳定的信封结构，包含完整且相互隔离的数据副本', () => {
  const state = {
    version: 1,
    settings: normalizeSettings({ theme: 'dark', focusDuration: 45 }),
    events: [makeEvent({ id: 'e1', title: '评审', category: 'study', location: 'A', note: 'n' })],
    tasks: [makeTask({ id: 't1', title: '交报告', dueDate: '2026-12-30', priority: 'high', done: true, createdAt: '2026-12-28T01:00:00.000Z' })],
    notes: { '2026-12-29': '一行\n两行' },
    focus: { '2026-12-29': { minutes: 50, sessions: 2 } },
  };
  const backup = createBackup(state, new Date('2026-12-29T06:00:00.000Z'));
  assert.equal(backup.app, 'sanzencho');
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, '2026-12-29T06:00:00.000Z');
  assert.deepEqual(backup.data, {
    version: 1,
    settings: normalizeSettings({ theme: 'dark', focusDuration: 45 }),
    events: [makeEvent({ id: 'e1', title: '评审', category: 'study', location: 'A', note: 'n' })],
    tasks: [makeTask({ id: 't1', title: '交报告', dueDate: '2026-12-30', priority: 'high', done: true, createdAt: '2026-12-28T01:00:00.000Z' })],
    notes: { '2026-12-29': '一行\n两行' },
    focus: { '2026-12-29': { minutes: 50, sessions: 2 } },
  });
  // 导出为深拷贝：修改导出结果不会影响原状态
  backup.data.events[0].title = '被改动';
  backup.data.notes['2026-12-29'] = '被改动';
  assert.equal(state.events[0].title, '评审');
  assert.equal(state.notes['2026-12-29'], '一行\n两行');

  // 导出的内容可被导入校验直接接受
  const roundtrip = validateBackup(createBackup(state, '2026-12-29T06:00:00.000Z'));
  assert.equal(roundtrip.ok, true);
  assert.deepEqual(roundtrip.data, createBackup(state).data);
  assert.equal(roundtrip.warnings.total, 0);
  assert.equal(JSON.parse(JSON.stringify(backup)).data.events.length, 1);
});

test('validateBackup 清洗字段：非法类别、优先级、日期、随记与专注记录', () => {
  const payload = {
    app: 'sanzencho',
    version: 1,
    exportedAt: '2026-12-29T06:00:00.000Z',
    data: {
      version: 1,
      settings: {
        theme: 'neon',
        focusDuration: 30,
        extra: 'drop-me',
        searchEngine: 'baidu',
        background: { auto: false, light: 'KURO_e012a', dark: 'not-a-background' },
        modules: { enabled: ['notes', 'missing', 'home', 'notes'] },
      },
      events: [
        {
          id: 'e1',
          title: '  保留的日程  ',
          date: '2026-12-29',
          start: '09:00',
          end: '10:00',
          category: 'not-a-category',
          location: '  地点  ',
          note: '  备注\r\n第二行  ',
          injected: 'drop-me',
        },
        { id: 'bad-time', title: '时间倒置', date: '2026-12-29', start: '11:00', end: '10:00', category: 'work' },
        { id: 'bad-date', title: '日期非法', date: '2026-02-30', start: '09:00', end: '10:00', category: 'work' },
        { id: 'no-title', title: '   ', date: '2026-12-29', start: '09:00', end: '10:00', category: 'work' },
        'not-an-object',
      ],
      tasks: [
        {
          id: 't1',
          title: '  待办一  ',
          dueDate: '2026-02-30',
          priority: 'urgent',
          done: 'yes',
          createdAt: '',
          injected: 1,
        },
        { id: 't2', title: '待办二', dueDate: '2026-12-31', priority: 'high', done: true, createdAt: '2026-12-28T00:00:00.000Z' },
        { id: 't3', title: '' },
      ],
      notes: {
        '2026-12-29': '  第一行\n第二行  ',
        '2026-12-30': '   ',
        '2026-12-31': 123,
        'not-a-date': '应被忽略',
      },
      focus: {
        '2026-12-29': { minutes: 50.9, sessions: 2.8 },
        '2026-12-30': { minutes: -5, sessions: 1 },
        '2026-12-31': { minutes: 0, sessions: 0 },
        'bad-key': { minutes: 25, sessions: 1 },
        '2027-01-01': 'not-an-object',
      },
    },
  };
  const now = new Date('2026-12-29T08:00:00.000Z');
  const result = validateBackup(payload, { now, idFactory: (() => { let n = 0; return () => `gen-${++n}`; })() });
  assert.equal(result.ok, true);
  assert.equal(result.data.settings.theme, 'light');
  assert.equal(result.data.settings.focusDuration, 25);
  assert.equal('extra' in result.data.settings, false);
  assert.equal(result.data.settings.searchEngine, 'baidu');
  assert.deepEqual(result.data.settings.background, {
    auto: false,
    light: 'KURO_e012a',
    dark: 'ZETC_e020a',
  });
  assert.deepEqual(result.data.settings.modules.enabled, ['notes', 'home']);

  assert.equal(result.data.events.length, 1);
  assert.deepEqual(result.data.events[0], {
    id: 'e1',
    title: '保留的日程',
    date: '2026-12-29',
    start: '09:00',
    end: '10:00',
    category: 'other',
    location: '地点',
    note: '备注\n第二行',
  });
  assert.equal('injected' in result.data.events[0], false);
  assert.equal(result.warnings.skippedEvents, 4);

  assert.equal(result.data.tasks.length, 2);
  assert.deepEqual(result.data.tasks[0], {
    id: 't1',
    title: '待办一',
    dueDate: '',
    priority: 'medium',
    done: false,
    createdAt: '2026-12-29T08:00:00.000Z',
  });
  assert.deepEqual(result.data.tasks[1], {
    id: 't2',
    title: '待办二',
    dueDate: '2026-12-31',
    priority: 'high',
    done: true,
    createdAt: '2026-12-28T00:00:00.000Z',
  });
  assert.equal(result.warnings.skippedTasks, 1);

  assert.deepEqual(result.data.notes, { '2026-12-29': '第一行\n第二行' });
  assert.equal(result.warnings.skippedNotes, 2);

  assert.deepEqual(result.data.focus, {
    '2026-12-29': { minutes: 50, sessions: 2 },
  });
  assert.equal(result.warnings.skippedFocus, 3);
  assert.equal(result.warnings.total, 4 + 1 + 2 + 3);
  assert.deepEqual(result.stats, { events: 1, tasks: 2, notes: 1, focusDays: 1 });
});

test('更名兼容：旧 dayflow 备份信封仍可导入，新备份统一使用 sanzencho', () => {
  const state = createEmptyState({ theme: 'dark', focusDuration: 45 });
  const legacy = { app: 'dayflow', version: 1, exportedAt: '2026-12-30T00:00:00.000Z', data: state };
  const result = validateBackup(legacy);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, state);
  assert.equal(createBackup(state).app, 'sanzencho');
});

test('validateBackup 为缺失或重复的 id 生成唯一 id，并支持精简状态输入', () => {
  let seq = 0;
  const idFactory = () => `id-${++seq}`;
  const rawState = {
    version: 1,
    events: [
      { id: 'dup', title: 'A', date: '2026-12-29', start: '09:00', end: '10:00', category: 'life' },
      { id: 'dup', title: 'B', date: '2026-12-29', start: '10:00', end: '11:00', category: 'life' },
      { title: 'C', date: '2026-12-29', start: '11:00', end: '12:00', category: 'life' },
    ],
    tasks: [
      { id: 'dup', title: '任务 A', priority: 'low', done: true },
      { id: 'dup', title: '任务 B' },
      { title: '任务 C' },
    ],
  };
  const result = validateBackup(rawState, { idFactory, now: new Date('2026-12-29T00:00:00.000Z') });
  assert.equal(result.ok, true);
  const eventIds = result.data.events.map((item) => item.id);
  assert.equal(new Set(eventIds).size, 3);
  assert.equal(eventIds[0], 'dup');
  assert.ok(eventIds.every((id) => typeof id === 'string' && id.length > 0));
  const taskIds = result.data.tasks.map((item) => item.id);
  assert.equal(new Set(taskIds).size, 3);
  // 缺失的可选字段被补齐
  assert.deepEqual(result.data.settings, normalizeSettings());
  assert.deepEqual(result.data.notes, {});
  assert.deepEqual(result.data.focus, {});
  assert.equal(result.data.tasks[1].priority, 'medium');
  assert.equal(result.data.tasks[1].done, false);
  assert.equal(result.data.tasks[1].dueDate, '');
  assert.equal(result.data.tasks[1].createdAt, '2026-12-29T00:00:00.000Z');
});

test('validateBackup 拒绝非法格式并给出可读错误信息', () => {
  const invalidInputs = [
    [null, /JSON 对象/],
    [[], /JSON 对象/],
    ['hello', /JSON 对象/],
    [{}, /无法识别/],
    [{ app: 'other-app', version: 1, data: {} }, /不是参禅町/],
    [{ app: 'sanzencho', version: 2, data: {} }, /不支持的备份版本/],
    [{ app: 'sanzencho', version: 1 }, /缺少有效的 data/],
    [{ app: 'sanzencho', version: 1, data: [] }, /缺少有效的 data/],
    [{ app: 'sanzencho', version: 1, data: { version: 2, events: [], tasks: [] } }, /不支持的备份数据版本/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, tasks: [] } }, /缺少日程列表/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, events: [] } }, /缺少待办列表/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, events: {}, tasks: [] } }, /缺少日程列表/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, events: [], tasks: [], notes: [] } }, /随记（notes）应为对象/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, events: [], tasks: [], focus: 'x' } }, /专注记录（focus）应为对象/],
    [{ app: 'sanzencho', version: 1, data: { version: 1, events: [], tasks: [], settings: 3 } }, /设置（settings）应为对象/],
    [{ events: 'nope', tasks: [] }, /缺少日程列表/],
  ];
  for (const [input, pattern] of invalidInputs) {
    const result = validateBackup(input);
    assert.equal(result.ok, false, `应拒绝：${JSON.stringify(input)}`);
    assert.equal(result.data, null);
    assert.match(result.error, pattern);
  }
});
