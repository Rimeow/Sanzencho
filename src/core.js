/**
 * 参禅町 Sanzencho · 核心领域逻辑
 * 纯函数模块：不依赖 DOM、localStorage 或任何第三方库，可直接在 Node 中测试。
 * 所有日期均按本地时区处理，禁止使用 toISOString() 截取日期，避免跨日错位。
 */

export const STORAGE_KEY = 'sanzencho.v1';
export const STATE_VERSION = 1;

export const CATEGORY_LIST = Object.freeze([
  { id: 'work', label: '工作' },
  { id: 'study', label: '学习' },
  { id: 'life', label: '生活' },
  { id: 'health', label: '健康' },
  { id: 'other', label: '其他' },
]);
export const CATEGORY_IDS = Object.freeze(CATEGORY_LIST.map((item) => item.id));
export const CATEGORY_LABELS = Object.freeze(
  Object.fromEntries(CATEGORY_LIST.map((item) => [item.id, item.label]))
);

export const PRIORITY_LABELS = Object.freeze({ high: '高', medium: '中', low: '低' });
export const PRIORITY_RANK = Object.freeze({ high: 3, medium: 2, low: 1 });
export const PRIORITY_LIST = Object.freeze([
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
]);

export const FOCUS_DURATIONS = Object.freeze([25, 45, 60]);
export const THEMES = Object.freeze(['light', 'dark']);
export const TASK_FILTERS = Object.freeze(['all', 'today', 'open', 'done']);

export const WEEKDAY_NAMES = Object.freeze(['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']);
export const WEEKDAY_SHORT = Object.freeze(['日', '一', '二', '三', '四', '五', '六']);

export const LIMITS = Object.freeze({
  eventTitle: 100,
  eventLocation: 120,
  eventNote: 1000,
  taskTitle: 120,
  noteText: 20000,
  importEvents: 5000,
  importTasks: 5000,
  importNotes: 2000,
  importFocusDays: 4000,
  idLength: 64,
});

/* ------------------------------------------------------------------ */
/* 基础工具                                                             */
/* ------------------------------------------------------------------ */

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

export function createId(prefix = 'id') {
  let token;
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    token = globalThis.crypto.randomUUID();
  } else {
    token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return `${prefix}-${token}`;
}

function clampNumber(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, Math.round(num)));
}

/* ------------------------------------------------------------------ */
/* 本地日期工具                                                         */
/* ------------------------------------------------------------------ */

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 解析 YYYY-MM-DD，返回本地日历意义上的 { year, month, day }；不合法返回 null。
 * 会校验真实存在的日期（如 2026-02-30 不合法）。
 */
export function getDateParts(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day);
  probe.setHours(0, 0, 0, 0);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
  return { year, month, day };
}

export function isValidDateStr(dateStr) {
  return getDateParts(dateStr) !== null;
}

/** 将 Date 按本地时区格式化为 YYYY-MM-DD（绝不使用 toISOString 截断）。 */
export function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 今天的本地日期字符串 YYYY-MM-DD。 */
export function todayStr(now = new Date()) {
  if (typeof now === 'string') return isValidDateStr(now) ? now : '';
  return formatDate(now);
}

/** 将 YYYY-MM-DD 解析为本地时区当天 00:00 的 Date；不合法返回 null。 */
export function parseDate(dateStr) {
  const parts = getDateParts(dateStr);
  if (!parts) return null;
  const date = new Date(parts.year, parts.month - 1, parts.day);
  date.setHours(0, 0, 0, 0);
  return date;
}

/** 在本地区历上加减天数，自动处理跨月、跨年与夏令时。 */
export function addDays(dateStr, days) {
  const parts = getDateParts(dateStr);
  if (!parts) return null;
  const amount = Number.isFinite(Number(days)) ? Math.trunc(Number(days)) : 0;
  const date = new Date(parts.year, parts.month - 1, parts.day);
  date.setDate(date.getDate() + amount);
  return formatDate(date);
}

/** 两个日期之间相差的日历天数：to 晚于 from 时为正数。 */
export function daysBetween(from, to) {
  const a = getDateParts(from);
  const b = getDateParts(to);
  if (!a || !b) return null;
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcB - utcA) / 86400000);
}

/** 返回 dateStr 所在周的周一（weekStartsOn 可改为 0 表示周日）。 */
export function startOfWeek(dateStr, weekStartsOn = 1) {
  const parts = getDateParts(dateStr);
  if (!parts) return null;
  const date = new Date(parts.year, parts.month - 1, parts.day);
  const offset = (date.getDay() - weekStartsOn + 7) % 7;
  return addDays(dateStr, -offset);
}

export function endOfWeek(dateStr, weekStartsOn = 1) {
  const start = startOfWeek(dateStr, weekStartsOn);
  return start ? addDays(start, 6) : null;
}

/** 某年某月（month 为 1–12）的天数。 */
export function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/** 在“年 + 月”上偏移 delta 个月，返回规范化后的 { year, month }（month 为 1–12）。 */
export function shiftMonth(year, month, delta) {
  const total = Number(year) * 12 + (Number(month) - 1) + Math.trunc(Number(delta) || 0);
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

/** 日期按月份偏移，日号尽量保留（如 1 月 31 日 +1 月 => 2 月 28/29 日）。 */
export function shiftMonthDate(dateStr, delta) {
  const parts = getDateParts(dateStr);
  if (!parts) return null;
  const { year, month } = shiftMonth(parts.year, parts.month, delta);
  const day = Math.min(parts.day, daysInMonth(year, month));
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function isSameMonth(dateStr, year, month) {
  const parts = getDateParts(dateStr);
  return Boolean(parts && parts.year === Number(year) && parts.month === Number(month));
}

export function getWeekdayIndex(dateStr) {
  const parts = getDateParts(dateStr);
  if (!parts) return -1;
  return new Date(parts.year, parts.month - 1, parts.day).getDay();
}

export function getWeekdayName(dateStr) {
  const index = getWeekdayIndex(dateStr);
  return index >= 0 ? WEEKDAY_NAMES[index] : '';
}

export function getYearMonth(dateStr) {
  const parts = getDateParts(dateStr);
  return parts ? { year: parts.year, month: parts.month } : null;
}

/**
 * 生成月历网格：周一开头，固定 6 行 × 7 列 = 42 格。
 * 返回 42 个格子对象：{ date, year, month, day, inMonth, isToday }。
 */
export function buildMonthGrid(year, month, options = {}) {
  const y = Number(year);
  const m = Number(month);
  const today = options.today || null;
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return [];
  const firstDay = `${String(y).padStart(4, '0')}-${pad2(m)}-01`;
  const gridStart = startOfWeek(firstDay, 1);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const date = addDays(gridStart, i);
    const parts = getDateParts(date);
    cells.push({
      date,
      year: parts.year,
      month: parts.month,
      day: parts.day,
      inMonth: parts.year === y && parts.month === m,
      isToday: today === date,
    });
  }
  return cells;
}

/** 例：2026年12月29日 星期二 */
export function formatLongDate(dateStr) {
  const parts = getDateParts(dateStr);
  if (!parts) return '';
  return `${parts.year}年${parts.month}月${parts.day}日 ${getWeekdayName(dateStr)}`;
}

/** 例：12月29日 / 2026年12月29日 */
export function formatMonthDay(dateStr, options = {}) {
  const parts = getDateParts(dateStr);
  if (!parts) return '';
  return options.withYear
    ? `${parts.year}年${parts.month}月${parts.day}日`
    : `${parts.month}月${parts.day}日`;
}

/** 相对今天的自然语言标签：今天 / 明天 / 后天 / 昨天 / 前天 / 具体日期。 */
export function relativeDayLabel(dateStr, today) {
  const diff = daysBetween(today, dateStr);
  if (diff === null) return '';
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  const parts = getDateParts(dateStr);
  const todayParts = getDateParts(today);
  return parts.year === todayParts.year
    ? `${parts.month}月${parts.day}日`
    : `${parts.year}年${parts.month}月${parts.day}日`;
}

/** 按时段问候：5–11 早上好，12–17 下午好，其余晚上好。 */
export function getGreeting(input = new Date()) {
  const hour = typeof input === 'number' ? input : input instanceof Date ? input.getHours() : 0;
  if (hour >= 5 && hour < 12) return '早上好';
  if (hour >= 12 && hour < 18) return '下午好';
  return '晚上好';
}

/* ------------------------------------------------------------------ */
/* 时间工具                                                             */
/* ------------------------------------------------------------------ */

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(timeStr) {
  return typeof timeStr === 'string' && TIME_PATTERN.test(timeStr);
}

/** HH:mm -> 当天分钟数（0–1439）；不合法返回 null。 */
export function timeToMinutes(timeStr) {
  if (!isValidTime(timeStr)) return null;
  const [hour, minute] = timeStr.split(':').map(Number);
  return hour * 60 + minute;
}

/** 分钟数 -> HH:mm（限制在 00:00–23:59）。 */
export function minutesToTime(totalMinutes) {
  const num = Number(totalMinutes);
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  const clamped = Math.min(24 * 60 - 1, Math.max(0, safe));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/** 秒数 -> MM:SS（向上取整，适合倒计时显示）。 */
export function formatClock(totalSeconds) {
  const num = Number(totalSeconds);
  const safe = Number.isFinite(num) ? Math.max(0, Math.ceil(num)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function formatTimeRange(start, end) {
  return `${start} – ${end}`;
}

/** 事件时长（分钟）；时间不合法或结束不晚于开始时返回 0。 */
export function eventDurationMinutes(start, end) {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  if (s === null || e === null || e <= s) return 0;
  return e - s;
}

/** 把分钟数写成中文时长：45 分钟 / 1 小时 / 1 小时 30 分钟。 */
export function formatDurationText(totalMinutes) {
  const num = Number(totalMinutes);
  if (!Number.isFinite(num) || num <= 0) return '0 分钟';
  const minutes = Math.round(num);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} 分钟`;
  if (rest === 0) return `${hours} 小时`;
  return `${hours} 小时 ${rest} 分钟`;
}

/* ------------------------------------------------------------------ */
/* 表单校验                                                             */
/* ------------------------------------------------------------------ */

function normalizeNoteText(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

function normalizeSingleLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** 校验日程表单；返回 { ok, errors, value }。 */
export function validateEventInput(input = {}) {
  const raw = isPlainObject(input) ? input : {};
  const errors = {};
  const title = normalizeSingleLine(raw.title);
  const date = typeof raw.date === 'string' ? raw.date.trim() : '';
  const start = typeof raw.start === 'string' ? raw.start.trim() : '';
  const end = typeof raw.end === 'string' ? raw.end.trim() : '';
  const category = typeof raw.category === 'string' ? raw.category.trim() : '';
  const location = normalizeSingleLine(raw.location);
  const note = normalizeNoteText(raw.note);

  if (!title) errors.title = '请填写日程标题';
  else if (title.length > LIMITS.eventTitle) errors.title = `标题请控制在 ${LIMITS.eventTitle} 字以内`;

  if (!isValidDateStr(date)) errors.date = '请选择有效的日期';

  if (!isValidTime(start)) errors.start = '请输入有效的开始时间（HH:mm）';
  if (!isValidTime(end)) errors.end = '请输入有效的结束时间（HH:mm）';
  if (!errors.start && !errors.end && timeToMinutes(end) <= timeToMinutes(start)) {
    errors.end = '结束时间需晚于开始时间';
  }

  if (!CATEGORY_IDS.includes(category)) errors.category = '请选择有效的日程类别';
  if (location.length > LIMITS.eventLocation) errors.location = `地点请控制在 ${LIMITS.eventLocation} 字以内`;
  if (note.length > LIMITS.eventNote) errors.note = `备注请控制在 ${LIMITS.eventNote} 字以内`;

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    value: ok ? { title, date, start, end, category, location, note } : null,
  };
}

/** 校验待办表单；dueDate 可为空字符串，priority 必须合法。 */
export function validateTaskInput(input = {}) {
  const raw = isPlainObject(input) ? input : {};
  const errors = {};
  const title = normalizeSingleLine(raw.title);
  const dueDate = typeof raw.dueDate === 'string' ? raw.dueDate.trim() : '';
  const priority = typeof raw.priority === 'string' ? raw.priority.trim() : '';

  if (!title) errors.title = '请填写待办标题';
  else if (title.length > LIMITS.taskTitle) errors.title = `标题请控制在 ${LIMITS.taskTitle} 字以内`;

  if (dueDate && !isValidDateStr(dueDate)) errors.dueDate = '到期日期格式不正确';
  if (!Object.prototype.hasOwnProperty.call(PRIORITY_LABELS, priority)) errors.priority = '请选择有效的优先级';

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    value: ok ? { title, dueDate, priority } : null,
  };
}

/* ------------------------------------------------------------------ */
/* 日程：排序、筛选、重叠、下一项、即将到来                               */
/* ------------------------------------------------------------------ */

export function sortEvents(events) {
  const list = Array.isArray(events) ? events.filter((event) => event && typeof event === 'object') : [];
  return [...list].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return da < db ? -1 : 1;
    const sa = String(a.start || '');
    const sb = String(b.start || '');
    if (sa !== sb) return sa < sb ? -1 : 1;
    const ea = String(a.end || '');
    const eb = String(b.end || '');
    if (ea !== eb) return ea < eb ? -1 : 1;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

/** 某一天的日程，按开始时间升序。 */
export function eventsOnDate(events, dateStr) {
  if (!Array.isArray(events)) return [];
  return sortEvents(events.filter((event) => event && event.date === dateStr));
}

/** 指定闭区间 [startDate, endDate] 内的日程，跨天按日期与时间排序。 */
export function eventsInRange(events, startDate, endDate) {
  if (!Array.isArray(events) || !isValidDateStr(startDate) || !isValidDateStr(endDate)) return [];
  return sortEvents(
    events.filter((event) => event && isValidDateStr(event.date) && event.date >= startDate && event.date <= endDate)
  );
}

/** 两个日程是否时间重叠（同一天、半开区间 [start, end)；首尾相接不算重叠）。 */
export function eventsOverlap(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (!a.date || a.date !== b.date) return false;
  const aStart = timeToMinutes(a.start);
  const aEnd = timeToMinutes(a.end);
  const bStart = timeToMinutes(b.start);
  const bEnd = timeToMinutes(b.end);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return false;
  if (aEnd <= aStart || bEnd <= bStart) return false;
  return aStart < bEnd && bStart < aEnd;
}

/** 找出与候选日程重叠的已有日程（可排除正在编辑的 id）。 */
export function findOverlappingEvents(events, candidate, excludeId = null) {
  if (!Array.isArray(events) || !candidate) return [];
  const start = timeToMinutes(candidate.start);
  const end = timeToMinutes(candidate.end);
  if (!isValidDateStr(candidate.date) || start === null || end === null || end <= start) return [];
  return sortEvents(
    events.filter(
      (event) =>
        event &&
        event.id !== excludeId &&
        event.id !== candidate.id &&
        eventsOverlap(event, candidate)
    )
  );
}

/**
 * 判断某一天的“下一项日程”：
 * 1) 正在进行（start <= now < end）优先；
 * 2) 否则取最近一项尚未开始的；
 * 3) 全部结束时返回当天最后结束的一项，状态为 ended。
 * 返回 { event, status: 'ongoing' | 'upcoming' | 'ended', minutesUntil } 或 null。
 */
export function getNextEventToday(events, dateStr, nowMinutes) {
  const list = eventsOnDate(events, dateStr);
  if (list.length === 0) return null;
  const now = Number(nowMinutes);
  const safeNow = Number.isFinite(now) ? now : 0;

  const ongoing = list.find((event) => {
    const start = timeToMinutes(event.start);
    const end = timeToMinutes(event.end);
    return start !== null && end !== null && start <= safeNow && safeNow < end;
  });
  if (ongoing) return { event: ongoing, status: 'ongoing', minutesUntil: 0 };

  const upcoming = list.find((event) => {
    const start = timeToMinutes(event.start);
    return start !== null && start > safeNow;
  });
  if (upcoming) {
    return {
      event: upcoming,
      status: 'upcoming',
      minutesUntil: timeToMinutes(upcoming.start) - safeNow,
    };
  }

  const last = [...list].sort((a, b) => {
    const endDiff = (timeToMinutes(a.end) ?? 0) - (timeToMinutes(b.end) ?? 0);
    if (endDiff !== 0) return endDiff;
    return (timeToMinutes(a.start) ?? 0) - (timeToMinutes(b.start) ?? 0);
  })[list.length - 1];
  return { event: last, status: 'ended', minutesUntil: 0 };
}

/** 下一项日程的状态文案：进行中 / 还有 X 分钟 / 已结束。 */
export function describeNextEvent(result) {
  if (!result) return '暂无日程';
  if (result.status === 'ongoing') return '进行中';
  if (result.status === 'upcoming') return `还有 ${result.minutesUntil} 分钟`;
  return '已结束';
}

/**
 * 即将到来：从今天起共 days 个自然日（默认 3 天：今天、明天、后天）内尚未结束的日程。
 * 今天的日程要求 end > nowMinutes；跨天按日期 + 开始时间排序；最多返回 limit 项。
 */
export function getUpcomingEvents(events, today, nowMinutes, options = {}) {
  if (!Array.isArray(events) || !isValidDateStr(today)) return [];
  const days = Math.max(1, Math.trunc(Number(options.days) || 3));
  const limit = Math.max(0, Math.trunc(Number.isFinite(Number(options.limit)) ? Number(options.limit) : 4));
  const lastDate = addDays(today, days - 1);
  const now = Number.isFinite(Number(nowMinutes)) ? Number(nowMinutes) : 0;

  return sortEvents(events)
    .filter((event) => {
      if (!event || !isValidDateStr(event.date)) return false;
      if (event.date < today || event.date > lastDate) return false;
      if (event.date === today) {
        const end = timeToMinutes(event.end);
        return end !== null && end > now;
      }
      return true;
    })
    .slice(0, limit);
}

/** 纯函数：更新指定 id 的日程，返回新数组（不修改入参，id 不可被覆盖）。 */
export function updateEvent(events, id, updates) {
  const list = Array.isArray(events) ? events : [];
  return list.map((event) => (event && event.id === id ? { ...event, ...updates, id: event.id } : event));
}

/** 纯函数：删除指定 id 的日程，返回新数组。 */
export function deleteEvent(events, id) {
  const list = Array.isArray(events) ? events : [];
  return list.filter((event) => !(event && event.id === id));
}

/* ------------------------------------------------------------------ */
/* 待办：排序、筛选、逾期、今日面板                                       */
/* ------------------------------------------------------------------ */

function compareDueDate(a, b) {
  const da = typeof a === 'string' ? a : '';
  const db = typeof b === 'string' ? b : '';
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  return da < db ? -1 : da > db ? 1 : 0;
}

/**
 * 待办排序：
 * 1) 未完成在前、已完成在后；
 * 2) 到期日早的在前，无到期日排在有到期日之后；
 * 3) 优先级 高 > 中 > 低；
 * 4) 创建时间早的在前；id 字典序兜底。
 */
export function sortTasks(tasks) {
  const list = Array.isArray(tasks) ? tasks.filter((task) => task && typeof task === 'object') : [];
  return [...list].sort((a, b) => {
    const doneDiff = Number(Boolean(a.done)) - Number(Boolean(b.done));
    if (doneDiff !== 0) return doneDiff;
    const dueDiff = compareDueDate(a.dueDate, b.dueDate);
    if (dueDiff !== 0) return dueDiff;
    const priorityDiff = (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
    if (priorityDiff !== 0) return priorityDiff;
    const ca = String(a.createdAt || '');
    const cb = String(b.createdAt || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

/** 筛选待办并保持排序：all / today（今天到期）/ open（未完成）/ done（已完成）。 */
export function filterTasks(tasks, filter = 'all', today = todayStr()) {
  const sorted = sortTasks(tasks);
  switch (filter) {
    case 'today':
      return sorted.filter((task) => task.dueDate === today);
    case 'open':
      return sorted.filter((task) => !task.done);
    case 'done':
      return sorted.filter((task) => task.done);
    case 'all':
    default:
      return sorted;
  }
}

/** 各筛选视图的数量徽标。 */
export function taskFilterCounts(tasks, today = todayStr()) {
  const list = Array.isArray(tasks) ? tasks.filter(Boolean) : [];
  return {
    all: list.length,
    today: list.filter((task) => task.dueDate === today).length,
    open: list.filter((task) => !task.done).length,
    done: list.filter((task) => task.done).length,
  };
}

/** 是否逾期：未完成、有到期日且到期日早于今天。 */
export function isTaskOverdue(task, today = todayStr()) {
  return Boolean(
    task &&
      !task.done &&
      typeof task.dueDate === 'string' &&
      task.dueDate &&
      isValidDateStr(task.dueDate) &&
      isValidDateStr(today) &&
      task.dueDate < today
  );
}

export function getOverdueTasks(tasks, today = todayStr()) {
  const list = Array.isArray(tasks) ? tasks : [];
  return sortTasks(list.filter((task) => isTaskOverdue(task, today)));
}

/** 今日待办面板：今天到期的全部待办 + 尚未完成的逾期待办。 */
export function getTodayBoardTasks(tasks, today = todayStr()) {
  const list = Array.isArray(tasks) ? tasks : [];
  return sortTasks(
    list.filter((task) => task && (task.dueDate === today || isTaskOverdue(task, today)))
  );
}

/** 待办的到期展示文案：今天到期 / 已逾期 N 天 / 明天到期 / 12月31日到期 等。 */
export function taskDueLabel(task, today = todayStr()) {
  if (!task || !task.dueDate) return '无到期日';
  if (!isValidDateStr(task.dueDate) || !isValidDateStr(today)) return '';
  const diff = daysBetween(today, task.dueDate);
  if (diff === 0) return '今天到期';
  if (!task.done && diff < 0) return `已逾期 ${-diff} 天`;
  if (diff === 1) return '明天到期';
  if (diff === 2) return '后天到期';
  if (diff === -1) return '昨天到期';
  const parts = getDateParts(task.dueDate);
  const todayParts = getDateParts(today);
  return parts.year === todayParts.year
    ? `${parts.month}月${parts.day}日到期`
    : `${parts.year}年${parts.month}月${parts.day}日到期`;
}

/* ------------------------------------------------------------------ */
/* 小结、完成率、周统计、专注记录                                         */
/* ------------------------------------------------------------------ */

/** 指定日期到期待办的完成情况：{ total, done, open, rate }，rate 为 0–100 的整数。 */
export function getCompletionStats(tasks, date) {
  const list = Array.isArray(tasks) ? tasks : [];
  const due = list.filter((task) => task && task.dueDate === date);
  const total = due.length;
  const done = due.filter((task) => task.done).length;
  return {
    total,
    done,
    open: total - done,
    rate: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

export function getFocusForDate(state, date) {
  const entry = state && state.focus && typeof state.focus === 'object' ? state.focus[date] : null;
  return {
    minutes: clampNumber(entry && entry.minutes, 0, 1_000_000),
    sessions: clampNumber(entry && entry.sessions, 0, 100_000),
  };
}

/** 某日小结：日程数、到期待办完成数/总数、完成率、专注分钟。 */
export function getDaySummary(state, date) {
  const safeState = state && typeof state === 'object' ? state : {};
  const events = eventsOnDate(safeState.events, date);
  const stats = getCompletionStats(safeState.tasks, date);
  const focus = getFocusForDate(safeState, date);
  return {
    date,
    eventsCount: events.length,
    tasksTotal: stats.total,
    tasksDone: stats.done,
    tasksOpen: stats.open,
    completionRate: stats.rate,
    focusMinutes: focus.minutes,
    focusSessions: focus.sessions,
  };
}

/**
 * 周统计（周一至周日，包含今天所在整周）：
 * 日程数、本周到期待办总数/完成数/完成率、专注分钟与场次。
 */
export function getWeekStats(state, today = todayStr()) {
  const weekStart = startOfWeek(today, 1);
  if (!weekStart) {
    return {
      weekStart: null,
      weekEnd: null,
      eventsCount: 0,
      taskTotal: 0,
      taskDone: 0,
      completionRate: 0,
      focusMinutes: 0,
      focusSessions: 0,
    };
  }
  const safeState = state && typeof state === 'object' ? state : {};
  const weekEnd = addDays(weekStart, 6);
  const eventsCount = eventsInRange(safeState.events, weekStart, weekEnd).length;
  const weekTasks = (Array.isArray(safeState.tasks) ? safeState.tasks : []).filter(
    (task) => task && task.dueDate && task.dueDate >= weekStart && task.dueDate <= weekEnd
  );
  const taskTotal = weekTasks.length;
  const taskDone = weekTasks.filter((task) => task.done).length;

  let focusMinutes = 0;
  let focusSessions = 0;
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(weekStart, i);
    const entry = safeState.focus && typeof safeState.focus === 'object' ? safeState.focus[day] : null;
    if (entry) {
      focusMinutes += clampNumber(entry.minutes, 0, 1_000_000);
      focusSessions += clampNumber(entry.sessions, 0, 100_000);
    }
  }

  return {
    weekStart,
    weekEnd,
    eventsCount,
    taskTotal,
    taskDone,
    completionRate: taskTotal === 0 ? 0 : Math.round((taskDone / taskTotal) * 100),
    focusMinutes,
    focusSessions,
  };
}

/**
 * 记录一次完成的专注：累加当日 minutes 与 sessions。
 * 为方便调用方直接更新 state，此函数会修改 state.focus[date] 并返回最新条目。
 */
export function recordFocusSession(state, date, minutes) {
  if (!state || typeof state !== 'object' || !isValidDateStr(date)) {
    return { minutes: 0, sessions: 0 };
  }
  const add = Math.round(Number(minutes));
  if (!Number.isFinite(add) || add <= 0) return getFocusForDate(state, date);
  if (!state.focus || typeof state.focus !== 'object' || Array.isArray(state.focus)) state.focus = {};
  const current = getFocusForDate(state, date);
  const next = { minutes: current.minutes + add, sessions: current.sessions + 1 };
  state.focus[date] = next;
  return next;
}

/* ------------------------------------------------------------------ */
/* 随记                                                                 */
/* ------------------------------------------------------------------ */

/** 字数统计：不计空白字符；按 Unicode 码点计数（emoji 算 1 个）。 */
export function countNoteChars(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  return [...text.replace(/\s+/g, '')].length;
}

/* ------------------------------------------------------------------ */
/* 状态创建、备份导出、导入校验与清洗                                     */
/* ------------------------------------------------------------------ */

export function createEmptyState(settings = {}) {
  const safeSettings = isPlainObject(settings) ? settings : {};
  return {
    version: STATE_VERSION,
    settings: {
      theme: THEMES.includes(safeSettings.theme) ? safeSettings.theme : 'light',
      focusDuration: FOCUS_DURATIONS.includes(safeSettings.focusDuration) ? safeSettings.focusDuration : 25,
    },
    events: [],
    tasks: [],
    notes: {},
    focus: {},
  };
}

function normalizeId(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.slice(0, LIMITS.idLength);
}

function nextUniqueId(idFactory, prefix, seen) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let candidate = '';
    try {
      candidate = normalizeId(idFactory(prefix));
    } catch {
      candidate = '';
    }
    if (candidate && !seen.has(candidate)) return candidate;
  }
  let counter = seen.size + 1;
  let fallback = `${prefix}-${counter}`;
  while (seen.has(fallback)) {
    counter += 1;
    fallback = `${prefix}-${counter}`;
  }
  return fallback;
}

function clampPlainText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, maxLength);
}

function clampLineText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function failResult(error) {
  return {
    ok: false,
    error,
    data: null,
    warnings: null,
    stats: null,
  };
}

/**
 * 校验并清洗备份（支持导出的信封结构 { app, version, exportedAt, data }，
 * 也兼容直接传入状态对象 { version, settings, events, tasks, notes, focus }）。
 * 顶层结构非法时拒绝；单条脏数据会被清洗或跳过，并在 warnings 中统计。
 */
export function validateBackup(payload, options = {}) {
  const now = options.now instanceof Date ? options.now : options.now ? new Date(options.now) : new Date();
  const nowIso = Number.isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString();
  const idFactory = typeof options.idFactory === 'function' ? options.idFactory : createId;

  if (!isPlainObject(payload)) return failResult('备份文件内容不是有效的 JSON 对象。');

  let candidate;
  if (Object.prototype.hasOwnProperty.call(payload, 'app')) {
    // 兼容更名前导出的旧备份信封（app: "dayflow"）；新备份统一写为 "sanzencho"。
    if (payload.app !== 'sanzencho' && payload.app !== 'dayflow') {
      return failResult('这不是参禅町 Sanzencho 的备份文件。');
    }
    if (payload.version !== STATE_VERSION) {
      return failResult(`不支持的备份版本（${String(payload.version)}），当前仅支持版本 ${STATE_VERSION}。`);
    }
    if (!isPlainObject(payload.data)) return failResult('备份文件缺少有效的 data 数据。');
    candidate = payload.data;
  } else if (
    Object.prototype.hasOwnProperty.call(payload, 'events') ||
    Object.prototype.hasOwnProperty.call(payload, 'tasks') ||
    Object.prototype.hasOwnProperty.call(payload, 'version') ||
    Object.prototype.hasOwnProperty.call(payload, 'settings')
  ) {
    candidate = payload;
  } else {
    return failResult('无法识别该文件，请选择由参禅町导出的备份 JSON。');
  }

  if (candidate.version !== undefined && candidate.version !== STATE_VERSION) {
    return failResult(`不支持的备份数据版本（${String(candidate.version)}）。`);
  }
  if (!Array.isArray(candidate.events)) return failResult('备份数据结构不完整：缺少日程列表（events）。');
  if (!Array.isArray(candidate.tasks)) return failResult('备份数据结构不完整：缺少待办列表（tasks）。');
  if (candidate.notes !== undefined && !isPlainObject(candidate.notes)) {
    return failResult('备份数据结构不正确：随记（notes）应为对象。');
  }
  if (candidate.focus !== undefined && !isPlainObject(candidate.focus)) {
    return failResult('备份数据结构不正确：专注记录（focus）应为对象。');
  }
  if (candidate.settings !== undefined && !isPlainObject(candidate.settings)) {
    return failResult('备份数据结构不正确：设置（settings）应为对象。');
  }
  if (candidate.events.length > LIMITS.importEvents) return failResult('备份中的日程条目过多，无法导入。');
  if (candidate.tasks.length > LIMITS.importTasks) return failResult('备份中的待办条目过多，无法导入。');

  const warnings = { skippedEvents: 0, skippedTasks: 0, skippedNotes: 0, skippedFocus: 0, total: 0 };

  // 设置
  const rawSettings = isPlainObject(candidate.settings) ? candidate.settings : {};
  const settings = {
    theme: THEMES.includes(rawSettings.theme) ? rawSettings.theme : 'light',
    focusDuration: FOCUS_DURATIONS.includes(rawSettings.focusDuration) ? rawSettings.focusDuration : 25,
  };

  // 日程
  const events = [];
  const seenEventIds = new Set();
  for (const item of candidate.events) {
    if (!isPlainObject(item)) {
      warnings.skippedEvents += 1;
      continue;
    }
    const title = clampLineText(item.title, LIMITS.eventTitle);
    const date = typeof item.date === 'string' ? item.date.trim() : '';
    const start = typeof item.start === 'string' ? item.start.trim() : '';
    const end = typeof item.end === 'string' ? item.end.trim() : '';
    const startMinutes = timeToMinutes(start);
    const endMinutes = timeToMinutes(end);
    if (!title || !isValidDateStr(date) || startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
      warnings.skippedEvents += 1;
      continue;
    }
    let id = normalizeId(item.id);
    if (!id || seenEventIds.has(id)) id = nextUniqueId(idFactory, 'evt', seenEventIds);
    seenEventIds.add(id);
    events.push({
      id,
      title,
      date,
      start,
      end,
      category: CATEGORY_IDS.includes(item.category) ? item.category : 'other',
      location: clampLineText(item.location, LIMITS.eventLocation),
      note: clampPlainText(item.note, LIMITS.eventNote),
    });
  }

  // 待办
  const tasks = [];
  const seenTaskIds = new Set();
  for (const item of candidate.tasks) {
    if (!isPlainObject(item)) {
      warnings.skippedTasks += 1;
      continue;
    }
    const title = clampLineText(item.title, LIMITS.taskTitle);
    if (!title) {
      warnings.skippedTasks += 1;
      continue;
    }
    let id = normalizeId(item.id);
    if (!id || seenTaskIds.has(id)) id = nextUniqueId(idFactory, 'task', seenTaskIds);
    seenTaskIds.add(id);
    const dueRaw = typeof item.dueDate === 'string' ? item.dueDate.trim() : '';
    const createdAtRaw = typeof item.createdAt === 'string' ? item.createdAt.trim() : '';
    tasks.push({
      id,
      title,
      dueDate: isValidDateStr(dueRaw) ? dueRaw : '',
      priority: Object.prototype.hasOwnProperty.call(PRIORITY_LABELS, item.priority) ? item.priority : 'medium',
      done: item.done === true,
      createdAt: createdAtRaw ? createdAtRaw.slice(0, 64) : nowIso,
    });
  }

  // 随记
  const notes = {};
  let noteCount = 0;
  if (isPlainObject(candidate.notes)) {
    const keys = Object.keys(candidate.notes);
    for (const key of keys) {
      if (!isValidDateStr(key)) {
        warnings.skippedNotes += 1;
        continue;
      }
      const value = candidate.notes[key];
      if (typeof value !== 'string') {
        warnings.skippedNotes += 1;
        continue;
      }
      const text = value.replace(/\r\n?/g, '\n').trim().slice(0, LIMITS.noteText);
      if (!text) continue;
      if (noteCount >= LIMITS.importNotes) {
        warnings.skippedNotes += 1;
        continue;
      }
      notes[key] = text;
      noteCount += 1;
    }
  }

  // 专注记录
  const focus = {};
  let focusCount = 0;
  if (isPlainObject(candidate.focus)) {
    const keys = Object.keys(candidate.focus);
    for (const key of keys) {
      if (!isValidDateStr(key)) {
        warnings.skippedFocus += 1;
        continue;
      }
      const value = candidate.focus[key];
      if (!isPlainObject(value)) {
        warnings.skippedFocus += 1;
        continue;
      }
      const minutes = Number(value.minutes);
      const sessions = Number(value.sessions);
      if (
        !Number.isFinite(minutes) ||
        !Number.isFinite(sessions) ||
        minutes < 0 ||
        sessions < 0 ||
        focusCount >= LIMITS.importFocusDays
      ) {
        warnings.skippedFocus += 1;
        continue;
      }
      const cleanMinutes = Math.min(LIMITS.importEvents * 1000, Math.floor(minutes));
      const cleanSessions = Math.min(100_000, Math.floor(sessions));
      if (cleanMinutes === 0 && cleanSessions === 0) continue;
      focus[key] = { minutes: cleanMinutes, sessions: cleanSessions };
      focusCount += 1;
    }
  }

  warnings.total =
    warnings.skippedEvents + warnings.skippedTasks + warnings.skippedNotes + warnings.skippedFocus;

  return {
    ok: true,
    error: null,
    data: {
      version: STATE_VERSION,
      settings,
      events,
      tasks,
      notes,
      focus,
    },
    warnings,
    stats: {
      events: events.length,
      tasks: tasks.length,
      notes: noteCount,
      focusDays: focusCount,
    },
  };
}

/**
 * 生成备份信封：{ app: 'sanzencho', version: 1, exportedAt, data }。
 * exportedAt 可传 Date 或 ISO 字符串；默认当前时间。
 */
export function createBackup(state, exportedAt = new Date()) {
  let iso;
  if (exportedAt instanceof Date) {
    iso = Number.isNaN(exportedAt.getTime()) ? new Date().toISOString() : exportedAt.toISOString();
  } else if (typeof exportedAt === 'string' && exportedAt.trim()) {
    iso = exportedAt.trim();
  } else {
    iso = new Date().toISOString();
  }
  const source = isPlainObject(state) ? state : createEmptyState();
  const rawSettings = isPlainObject(source.settings) ? source.settings : {};
  const events = Array.isArray(source.events) ? source.events.filter(isPlainObject) : [];
  const tasks = Array.isArray(source.tasks) ? source.tasks.filter(isPlainObject) : [];
  const notes = isPlainObject(source.notes) ? source.notes : {};
  const focus = isPlainObject(source.focus) ? source.focus : {};

  const data = {
    version: STATE_VERSION,
    settings: {
      theme: THEMES.includes(rawSettings.theme) ? rawSettings.theme : 'light',
      focusDuration: FOCUS_DURATIONS.includes(rawSettings.focusDuration) ? rawSettings.focusDuration : 25,
    },
    events: events.map((event) => ({
      id: event.id,
      title: event.title,
      date: event.date,
      start: event.start,
      end: event.end,
      category: event.category,
      location: event.location ?? '',
      note: event.note ?? '',
    })),
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.dueDate ?? '',
      priority: task.priority,
      done: Boolean(task.done),
      createdAt: task.createdAt,
    })),
    notes: Object.fromEntries(
      Object.entries(notes)
        .filter(([, value]) => typeof value === 'string')
        .map(([key, value]) => [key, value])
    ),
    focus: Object.fromEntries(
      Object.entries(focus)
        .filter(([, value]) => isPlainObject(value))
        .map(([key, value]) => [key, { minutes: value.minutes, sessions: value.sessions }])
    ),
  };

  return {
    app: 'sanzencho',
    version: STATE_VERSION,
    exportedAt: iso,
    data,
  };
}
