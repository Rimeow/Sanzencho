/**
 * 参禅町 Sanzencho · 界面与交互层
 * 纯原生 ES Module，无任何第三方依赖；所有用户内容都通过 textContent / DOM API 写入。
 */
import {
  CATEGORY_LIST,
  CATEGORY_LABELS,
  CATEGORY_IDS,
  PRIORITY_LABELS,
  FOCUS_DURATIONS,
  THEMES,
  TASK_FILTERS,
  WEEKDAY_SHORT,
  LIMITS,
  createId,
  addDays,
  todayStr,
  isValidDateStr,
  getDateParts,
  getWeekdayIndex,
  getWeekdayName,
  getYearMonth,
  buildMonthGrid,
  shiftMonthDate,
  formatMonthDay,
  relativeDayLabel,
  getGreeting,
  timeToMinutes,
  minutesToTime,
  formatClock,
  formatTimeRange,
  eventDurationMinutes,
  formatDurationText,
  validateEventInput,
  validateTaskInput,
  sortTasks,
  findOverlappingEvents,
  getNextEventToday,
  describeNextEvent,
  getUpcomingEvents,
  updateEvent,
  deleteEvent,
  eventsOnDate,
  eventsInRange,
  filterTasks,
  taskFilterCounts,
  isTaskOverdue,
  getOverdueTasks,
  getTodayBoardTasks,
  taskDueLabel,
  getDaySummary,
  getWeekStats,
  recordFocusSession,
  countNoteChars,
  createEmptyState,
  createBackup,
  validateBackup,
} from './core.js';
import { createSampleState, createSeedState, WELCOME_EVENT_ID } from './seed.js';
import { createStore, createMemoryStorage } from './store.js';
import {
  BACKGROUND_SETS,
  backgroundSrc,
  backgroundThumbSrc,
} from './backgrounds.js';
import { initAccount } from './account.js';
import { HOME_ENGINE_STORAGE_KEY, renderHomeView } from './home.js';
import { renderAdminView } from './admin.js';
import {
  mergeLegacyPreferences,
  normalizeSearchEngineId,
} from './preferences.js';
import {
  MODULE_CATALOG,
  canDisableModule,
  getModuleById,
  getVisibleModules,
  isModulePermitted,
} from './module-catalog.js';
import {
  MODULE_PREFERENCES_KEY,
  reorderModules,
  setModuleEnabled,
} from './module-preferences.js';
import {
  renderModuleManager,
  setModuleManagerStatus,
} from './module-manager.js';
import {
  WORKBENCH_WIDGET_CATALOG,
  getWorkbenchWidgetById,
  normalizeWorkbenchWidgetIds,
} from './workbench-catalog.js';
import {
  renderWorkbenchTools,
  setWorkbenchAddMenuOpen as setWorkbenchAddMenuVisibility,
} from './workbench-manager.js';
import { createApiClient } from './api-client.js';

/* ------------------------------------------------------------------ */
/* 常量与模块级状态                                                     */
/* ------------------------------------------------------------------ */

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_TITLES = Object.freeze(
  Object.fromEntries(MODULE_CATALOG.map((module) => [module.id, module.label]))
);
const WEEKDAYS_MON_FIRST = Object.freeze(['一', '二', '三', '四', '五', '六', '日']);
const FILTER_LABELS = Object.freeze({ all: '全部', today: '今天', open: '未完成', done: '已完成' });
const FILTER_ORDER = Object.freeze(['all', 'today', 'open', 'done']);
const EVENT_FIELD_IDS = Object.freeze({
  title: 'event-title',
  date: 'event-date',
  category: 'event-category',
  start: 'event-start',
  end: 'event-end',
  location: 'event-location',
  note: 'event-note',
});
const EVENT_ERROR_ORDER = Object.freeze(['title', 'date', 'start', 'end', 'category', 'location', 'note']);

const NOTE_SAVE_DELAY = 300;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const FOCUS_RING_RADIUS = 56;
const FOCUS_RING_CIRCUMFERENCE = 2 * Math.PI * FOCUS_RING_RADIUS;

function probeStorage() {
  try {
    const ls = window.localStorage;
    const probeKey = '__sanzencho_probe__';
    ls.setItem(probeKey, '1');
    ls.removeItem(probeKey);
    return { storage: ls, ok: true, error: null };
  } catch (err) {
    return { storage: createMemoryStorage(), ok: false, error: err };
  }
}

const storageProbe = probeStorage();

/** 更名兼容：把旧名称下的 localStorage 数据迁移到新键。 */
function migrateLegacyStorage(storage) {
  const legacyKeys = {
    'dayflow.v1': 'sanzencho.v1',
    'dayflow.background.v1': 'sanzencho.background.v1',
    'dayflow.account.v1': 'sanzencho.account.v1',
    'dayflow.account.owner.v1': 'sanzencho.account.owner.v1',
    'dayflow.account.base.v1': 'sanzencho.account.base.v1',
  };
  try {
    for (const [oldKey, newKey] of Object.entries(legacyKeys)) {
      if (storage.getItem(newKey) === null) {
        const oldValue = storage.getItem(oldKey);
        if (oldValue !== null) storage.setItem(newKey, oldValue);
      }
      if (storage.getItem(newKey) !== null) storage.removeItem(oldKey);
    }
  } catch {
    // 本地存储不可用时由现有的降级与提示逻辑处理。
  }
}

migrateLegacyStorage(storageProbe.storage);

const store = createStore({
  storage: storageProbe.storage,
  seed: () => createSeedState(new Date()),
});
let state = store.load();

const BG_STORAGE_KEY = 'sanzencho.background.v1';
const PREFERENCES_MIGRATION_KEY = 'sanzencho.preferences.migrated.v1';
let pendingPreferenceMigrationSync = migrateLegacyPreferences();
const BG_ROTATE_MS = 60_000;
const BACKGROUND_FADE_MS = 320;
let backgroundRotationTimer = null;
let backgroundTransitionTimer = null;
let appliedBackgroundKey = '';
let account = null;
const moduleApi = createApiClient({ timeoutMs: 15_000 });
let moduleAccessState = { permissions: [], modules: [] };
let moduleAccessUserId = null;
let moduleBusyId = null;
let workbenchAddMenuOpen = false;

let knownToday = todayStr(new Date());
const initialYearMonth = getYearMonth(knownToday);
const initialVisibleModules = getVisibleModules(
  state.settings.modules.enabled,
  [],
  MODULE_CATALOG
);

const ui = {
  view: initialVisibleModules.some((module) => module.id === 'home')
    ? 'home'
    : initialVisibleModules[0]?.id || 'today',
  todayDate: knownToday,
  calendar: {
    year: initialYearMonth.year,
    month: initialYearMonth.month,
    selectedDate: knownToday,
  },
  taskFilter: 'all',
  notesDate: knownToday,
  notesHistoryQuery: '',
};

let eventDialogState = { mode: 'create', eventId: null };
let taskDialogState = { mode: 'create', taskId: null };
let confirmAction = null;
let confirmCancelAction = null;

// 随记自动保存
let noteDirty = false;
let noteSaveTimer = null;
let noteSaveDate = null;

// 时钟与即将到来签名
let upcomingSignature = '';
let lastMinuteKey = '';
let clockIntervalId = null;

// 专注计时器：使用绝对结束时间，倒计时不随视图切换重置
const focusTimer = {
  phase: 'idle',
  minutes: state.settings.focusDuration,
  totalMs: state.settings.focusDuration * 60 * 1000,
  remainingMs: state.settings.focusDuration * 60 * 1000,
  endAt: 0,
  intervalId: null,
};

/* ------------------------------------------------------------------ */
/* 基础 DOM 工具（禁止把用户内容拼接进 innerHTML）                        */
/* ------------------------------------------------------------------ */

function $(selector, root = document) {
  return root.querySelector(selector);
}

function $all(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) appendChildren(parent, child);
    else if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

/**
 * 安全创建元素：text 属性走 textContent，属性走 setAttribute，事件走 addEventListener。
 * 绝不接受 HTML 字符串。
 */
function h(tag, props = null, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (
        key === 'value' ||
        key === 'checked' ||
        key === 'disabled' ||
        key === 'hidden' ||
        key === 'selected' ||
        key === 'tabIndex' ||
        key === 'textContent'
      ) {
        el[key] = value;
      } else {
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  appendChildren(el, children);
  return el;
}

function svgNode(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

function icon(name, className = '') {
  const svg = svgNode('svg', {
    class: className ? `icon ${className}` : 'icon',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const use = svgNode('use', { href: `#i-${name}` });
  svg.appendChild(use);
  return svg;
}

function iconWithUseId(name, useId) {
  const svg = icon(name);
  const use = svg.querySelector('use');
  if (use) use.id = useId;
  return svg;
}

function setUseIcon(useEl, name) {
  if (useEl) useEl.setAttribute('href', `#i-${name}`);
}

function cssEscape(value) {
  if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value));
  return String(value).replace(/["\\]/g, '\\$&');
}

function focusSoon(selector, options = {}) {
  window.requestAnimationFrame(() => {
    const el = typeof selector === 'string' ? $(selector) : selector;
    if (el && typeof el.focus === 'function' && !el.disabled) {
      try {
        el.focus({ preventScroll: Boolean(options.preventScroll) });
      } catch {
        el.focus();
      }
    }
  });
}

function createButton({
  label,
  iconName = null,
  className = 'btn btn-ghost',
  onClick = null,
  ariaLabel = null,
  title = null,
  id = null,
  type = 'button',
}) {
  return h(
    'button',
    { type, id, class: className, 'aria-label': ariaLabel, title, onclick: onClick },
    iconName ? icon(iconName) : null,
    h('span', { text: label })
  );
}

/**
 * 关闭所有已打开的日期下拉选择器。
 * @param {Element|null} [except] 保持打开的 .date-jump-popover
 */
function closeDateJumpPopovers(except = null) {
  $all('.date-jump-popover').forEach((popover) => {
    if (popover === except || popover.hidden) return;
    popover.hidden = true;
    const toggle = popover.closest('.date-jump')?.querySelector('.date-jump-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  });
}

/** 点击日期下拉之外的区域时收起它。 */
function handleDateJumpOutsideClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  for (const popover of $all('.date-jump-popover')) {
    if (popover.hidden) continue;
    const jump = popover.closest('.date-jump');
    if (jump && jump.contains(target)) continue;
    closeDateJumpPopovers();
    break;
  }
}

/**
 * 构建自定义下拉月历：可用年月下拉快速跳到远期月份，也可点击任意日期或快捷入口。
 * @param {object} options
 * @param {string} options.prefix 唯一 id 前缀（today / note）
 * @param {string} options.selectedDate 当前查看日期
 * @param {(date: string) => void} options.onSelect 选择合法日期后的回调
 */
function buildDateJumpPicker({ prefix, selectedDate, onSelect }) {
  const popoverId = `${prefix}-date-popover`;
  const toggleId = `${prefix}-date-toggle`;
  const fallbackParts = getDateParts(knownToday);
  const selectedParts = getDateParts(selectedDate) || fallbackParts;
  const todayYM = getYearMonth(knownToday) || { year: fallbackParts.year, month: fallbackParts.month };
  const display = { year: selectedParts.year, month: selectedParts.month };
  const presets = [
    { label: '明天', date: addDays(knownToday, 1) },
    { label: '一周后', date: addDays(knownToday, 7) },
    { label: '下个月', date: shiftMonthDate(knownToday, 1) },
  ];

  const monthSelect = h('select', {
    class: 'date-jump-select',
    id: `${prefix}-date-month`,
    'aria-label': '选择月份',
  });
  for (let month = 1; month <= 12; month += 1) {
    monthSelect.appendChild(h('option', { value: String(month), text: `${month}月` }));
  }

  const yearSelect = h('select', {
    class: 'date-jump-select date-jump-select--year',
    id: `${prefix}-date-year`,
    'aria-label': '选择年份',
  });

  const prevButton = h(
    'button',
    {
      type: 'button',
      class: 'date-jump-arrow',
      'aria-label': '上个月',
      title: '上个月',
    },
    icon('chev-left')
  );
  const nextButton = h(
    'button',
    {
      type: 'button',
      class: 'date-jump-arrow',
      'aria-label': '下个月',
      title: '下个月',
    },
    icon('chev-right')
  );

  const weekdays = h(
    'div',
    { class: 'date-jump-weekdays', 'aria-hidden': 'true' },
    WEEKDAYS_MON_FIRST.map((label, index) =>
      h('span', { class: index >= 5 ? 'is-weekend' : null, text: label })
    )
  );

  const grid = h('div', {
    class: 'date-jump-grid',
    role: 'group',
    'aria-label': '选择日期',
  });

  function refreshCalendar() {
    const startYear = Math.min(todayYM.year - 3, display.year);
    const endYear = Math.max(todayYM.year + 10, display.year);
    const yearOptions = [];
    for (let year = startYear; year <= endYear; year += 1) {
      yearOptions.push(h('option', { value: String(year), text: `${year}年` }));
    }
    yearSelect.replaceChildren(...yearOptions);
    yearSelect.value = String(display.year);
    monthSelect.value = String(display.month);

    const cells = buildMonthGrid(display.year, display.month, { today: knownToday });
    grid.replaceChildren(
      ...cells.map((cell) => {
        const classes = ['date-jump-day'];
        if (!cell.inMonth) classes.push('is-outside');
        if (cell.date === knownToday) classes.push('is-today');
        if (cell.date === selectedDate) classes.push('is-selected');
        const ariaParts = [`${cell.year}年${cell.month}月${cell.day}日`, getWeekdayName(cell.date)];
        if (cell.date === knownToday) ariaParts.push('今天');
        if (cell.date === selectedDate) ariaParts.push('已选中');
        return h(
          'button',
          {
            type: 'button',
            class: classes.join(' '),
            dataset: { date: cell.date },
            'aria-pressed': cell.date === selectedDate ? 'true' : 'false',
            'aria-label': ariaParts.join('，'),
            onclick: () => onSelect(cell.date),
          },
          h('span', { class: 'date-jump-daynum', text: String(cell.day) })
        );
      })
    );
  }

  function moveMonth(delta) {
    const anchor = `${display.year}-${String(display.month).padStart(2, '0')}-01`;
    const moved = getYearMonth(shiftMonthDate(anchor, delta));
    if (!moved) return;
    display.year = moved.year;
    display.month = moved.month;
    refreshCalendar();
  }

  prevButton.addEventListener('click', () => moveMonth(-1));
  nextButton.addEventListener('click', () => moveMonth(1));
  monthSelect.addEventListener('change', () => {
    display.month = Number(monthSelect.value);
    refreshCalendar();
  });
  yearSelect.addEventListener('change', () => {
    display.year = Number(yearSelect.value);
    refreshCalendar();
  });

  const header = h(
    'header',
    { class: 'date-jump-head' },
    h(
      'div',
      { class: 'date-jump-heading' },
      h('p', { class: 'eyebrow date-jump-eyebrow', text: 'JUMP TO' }),
      h('h2', { class: 'date-jump-title', text: '跳转到日期' })
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'link-btn date-jump-today',
        onclick: () => onSelect(knownToday),
      },
      '回到今天'
    )
  );

  const nav = h(
    'div',
    { class: 'date-jump-nav' },
    prevButton,
    h(
      'div',
      { class: 'date-jump-selects' },
      h('span', { class: 'date-jump-select-wrap' }, yearSelect),
      h('span', { class: 'date-jump-select-wrap' }, monthSelect)
    ),
    nextButton
  );

  const quick = h(
    'div',
    { class: 'date-jump-quick' },
    h('span', { class: 'date-jump-quick-label', text: '快捷' }),
    h(
      'div',
      { class: 'date-jump-presets', role: 'group', 'aria-label': '快捷跳转' },
      presets.map((preset) =>
        h(
          'button',
          {
            type: 'button',
            class: 'date-jump-chip',
            onclick: () => {
              if (isValidDateStr(preset.date)) onSelect(preset.date);
            },
          },
          preset.label
        )
      )
    )
  );

  const popover = h(
    'div',
    {
      class: 'date-jump-popover',
      id: popoverId,
      role: 'dialog',
      'aria-label': '选择日期',
      hidden: true,
    },
    header,
    nav,
    weekdays,
    grid,
    quick
  );
  refreshCalendar();

  const toggle = h(
    'button',
    {
      type: 'button',
      id: toggleId,
      class: 'date-jump-toggle',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-controls': popoverId,
      'aria-label': '选择日期',
      title: '选择日期',
    },
    icon('calendar'),
    h('span', { class: 'date-jump-toggle-label', text: '选日期' })
  );
  toggle.addEventListener('click', () => {
    const willOpen = popover.hidden;
    closeDateJumpPopovers();
    if (willOpen) {
      display.year = selectedParts.year;
      display.month = selectedParts.month;
      refreshCalendar();
      popover.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      if (!window.matchMedia('(max-width: 820px)').matches) {
        const focusTarget =
          grid.querySelector('.date-jump-day.is-selected') || grid.querySelector('.date-jump-day');
        if (focusTarget && typeof focusTarget.focus === 'function') {
          focusTarget.focus({ preventScroll: true });
        }
      }
    }
  });

  return h('div', { class: 'date-jump' }, toggle, popover);
}

/** 装饰性空状态插画（纯 DOM 构建的 SVG，无外部图片）。 */
function emptyArt(variant = 'timeline') {
  const svg = svgNode('svg', {
    class: 'empty-art',
    viewBox: '0 0 160 108',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.appendChild(svgNode('ellipse', { cx: 80, cy: 97, rx: 44, ry: 4.5, fill: 'var(--line-soft)' }));

  if (variant === 'calendar') {
    svg.appendChild(
      svgNode('rect', {
        x: 40,
        y: 18,
        width: 80,
        height: 70,
        rx: 10,
        fill: 'var(--paper-soft)',
        stroke: 'var(--line-strong)',
        'stroke-width': 1.5,
      })
    );
    svg.appendChild(svgNode('path', { d: 'M40 34h80', stroke: 'var(--line-strong)', 'stroke-width': 1.5 }));
    svg.appendChild(svgNode('rect', { x: 53, y: 13, width: 4, height: 11, rx: 2, fill: 'var(--line-strong)' }));
    svg.appendChild(svgNode('rect', { x: 103, y: 13, width: 4, height: 11, rx: 2, fill: 'var(--line-strong)' }));
    const slots = [
      [50, 43],
      [72, 43],
      [94, 43],
      [50, 61],
      [72, 61],
      [94, 61],
    ];
    slots.forEach(([x, y], index) => {
      svg.appendChild(
        svgNode('rect', {
          x,
          y,
          width: 16,
          height: 12,
          rx: 3,
          fill: index === 1 ? 'var(--accent)' : 'var(--paper)',
          stroke: index === 1 ? 'none' : 'var(--line)',
          'stroke-width': 1,
        })
      );
    });
    svg.appendChild(svgNode('circle', { cx: 80, cy: 67, r: 3, fill: 'var(--clay)' }));
    return svg;
  }

  if (variant === 'tasks') {
    svg.appendChild(
      svgNode('rect', {
        x: 48,
        y: 16,
        width: 64,
        height: 74,
        rx: 10,
        fill: 'var(--paper-soft)',
        stroke: 'var(--line-strong)',
        'stroke-width': 1.5,
      })
    );
    [28, 47, 66].forEach((y, index) => {
      svg.appendChild(
        svgNode('rect', {
          x: 58,
          y,
          width: 11,
          height: 11,
          rx: 3,
          fill: index === 0 ? 'var(--accent)' : 'none',
          stroke: index === 0 ? 'none' : 'var(--accent)',
          'stroke-width': 1.6,
        })
      );
      if (index === 0) {
        svg.appendChild(
          svgNode('path', {
            d: `M60.5 ${y + 5.6}l2.2 2.2 3.7-4.3`,
            fill: 'none',
            stroke: 'var(--on-accent)',
            'stroke-width': 1.6,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          })
        );
      }
      svg.appendChild(
        svgNode('path', {
          d: `M77 ${y + 5.5}h${index === 2 ? 15 : 23}`,
          stroke: 'var(--line-strong)',
          'stroke-width': 2,
          'stroke-linecap': 'round',
        })
      );
    });
    svg.appendChild(svgNode('circle', { cx: 103, cy: 77, r: 2.6, fill: 'var(--clay)' }));
    return svg;
  }

  if (variant === 'notes') {
    svg.appendChild(
      svgNode('rect', {
        x: 48,
        y: 16,
        width: 64,
        height: 74,
        rx: 8,
        fill: 'var(--paper-soft)',
        stroke: 'var(--line-strong)',
        'stroke-width': 1.5,
      })
    );
    svg.appendChild(
      svgNode('path', { d: 'M60 22v62', stroke: 'var(--clay-line)', 'stroke-width': 1.4 })
    );
    [33, 46, 59, 72].forEach((y, index) => {
      svg.appendChild(
        svgNode('path', {
          d: `M68 ${y}h${index === 1 ? 24 : index === 2 ? 32 : 28}`,
          stroke: 'var(--line-strong)',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
        })
      );
    });
    svg.appendChild(
      svgNode('path', {
        d: 'M68 82h19',
        stroke: 'var(--accent)',
        'stroke-width': 2.4,
        'stroke-linecap': 'round',
      })
    );
    svg.appendChild(svgNode('circle', { cx: 101, cy: 28, r: 3.2, fill: 'var(--clay)' }));
    return svg;
  }

  if (variant === 'upcoming') {
    svg.appendChild(
      svgNode('circle', {
        cx: 104,
        cy: 30,
        r: 8,
        fill: 'none',
        stroke: 'var(--clay)',
        'stroke-width': 1.6,
      })
    );
    svg.appendChild(
      svgNode('path', {
        d: 'M104 16v4M104 40v4M90 30h4M114 30h4M94.2 20.2l2.8 2.8M111 37l2.8 2.8M113.8 20.2l-2.8 2.8M97 37l-2.8 2.8',
        stroke: 'var(--clay)',
        'stroke-width': 1.4,
        'stroke-linecap': 'round',
      })
    );
    svg.appendChild(
      svgNode('path', {
        d: 'M49 84c0-18 11-30 32-31 0 21-11 32-30 32',
        fill: 'none',
        stroke: 'var(--accent)',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(
      svgNode('path', {
        d: 'M50 85c7-10 16-17 26-21',
        fill: 'none',
        stroke: 'var(--accent)',
        'stroke-width': 1.6,
        'stroke-linecap': 'round',
      })
    );
    return svg;
  }

  // timeline / 默认
  svg.appendChild(
    svgNode('rect', {
      x: 44,
      y: 15,
      width: 72,
      height: 72,
      rx: 10,
      fill: 'var(--paper-soft)',
      stroke: 'var(--line-strong)',
      'stroke-width': 1.5,
    })
  );
  svg.appendChild(
    svgNode('circle', {
      cx: 80,
      cy: 36,
      r: 11,
      fill: 'none',
      stroke: 'var(--accent)',
      'stroke-width': 1.8,
    })
  );
  svg.appendChild(
    svgNode('path', {
      d: 'M80 30v6l4 2.6',
      fill: 'none',
      stroke: 'var(--accent)',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  );
  [
    [59, 104],
    [59, 94],
    [59, 86],
  ].forEach(([x1, x2], index) => {
    svg.appendChild(
      svgNode('path', {
        d: `M${x1} ${58 + index * 9}h${x2 - x1}`,
        stroke: 'var(--line-strong)',
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
    svg.appendChild(svgNode('circle', { cx: 53, cy: 58 + index * 9, r: 2, fill: index === 0 ? 'var(--clay)' : 'var(--line-strong)' }));
  });
  svg.appendChild(
    svgNode('path', {
      d: 'M118 79c0-11 6-17 18-17 0 11-6 17-16 17',
      fill: 'none',
      stroke: 'var(--accent)',
      'stroke-width': 1.6,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  );
  return svg;
}

/** 项目内置的 Q 版角色贴纸（local-first，无外部请求）。 */
function chibiImage(name, className = '') {
  return h('img', {
    class: className || null,
    src: `./resource/SQ/${name}.webp`,
    alt: '',
    'aria-hidden': 'true',
    width: 512,
    height: 512,
    loading: 'lazy',
    decoding: 'async',
    draggable: 'false',
  });
}

function emptyState({ variant = 'timeline', title, text, actions = [], compact = false, image = null }) {
  return h(
    'div',
    { class: `empty-state${compact ? ' empty-state--compact' : ''}` },
    image ? chibiImage(image, 'empty-art empty-art--chibi') : emptyArt(variant),
    h('h3', { class: 'empty-title', text: title }),
    h('p', { class: 'empty-text', text }),
    actions.length ? h('div', { class: 'empty-actions' }, actions) : null
  );
}

function emptyInline(text, image = null) {
  return h(
    'div',
    { class: 'empty-inline' },
    image ? chibiImage(image, 'empty-inline-art') : icon('leaf'),
    h('p', { text })
  );
}

/* ------------------------------------------------------------------ */
/* Toast 通知                                                          */
/* ------------------------------------------------------------------ */

function toast(message, type = 'success', options = {}) {
  const region = $('#toast-region');
  if (!region) return null;
  const iconName = type === 'error' ? 'alert' : type === 'info' ? 'info' : 'circle-check';
  const artName = options.image === undefined ? (type === 'error' ? 'SQ17' : null) : options.image;
  const duration = options.duration ?? (type === 'error' ? 5400 : 3200);
  let removeTimer = 0;

  const el = h(
    'div',
    {
      class: `toast toast--${type}${artName ? ' toast--art' : ''}`,
      role: type === 'error' ? 'alert' : 'status',
    },
    artName ? chibiImage(artName, 'toast-art') : icon(iconName, 'toast-icon'),
    h('span', { class: 'toast-message', text: message })
  );

  const remove = () => {
    if (!el.isConnected) return;
    window.clearTimeout(removeTimer);
    el.classList.add('is-leaving');
    window.setTimeout(() => el.remove(), 210);
  };

  const closeBtn = h(
    'button',
    { type: 'button', class: 'toast-close', 'aria-label': '关闭通知', onclick: remove },
    icon('x')
  );
  el.appendChild(closeBtn);
  region.appendChild(el);

  while (region.children.length > 4) {
    region.firstElementChild?.remove();
  }
  if (duration > 0) removeTimer = window.setTimeout(remove, duration);
  return el;
}

/* ------------------------------------------------------------------ */
/* 持久化与通用刷新                                                     */
/* ------------------------------------------------------------------ */

function persist(options = {}) {
  try {
    store.save(state);
    if (options.sync !== false && account) account.notifyLocalChange();
    return true;
  } catch (err) {
    console.error('[Sanzencho] 保存到本地存储失败', err);
    toast('保存失败：浏览器本地存储可能已满或被禁用，请先导出备份。', 'error', { duration: 6000 });
    return false;
  }
}

/** 用云端/合并后的状态替换当前数据，供账号模块调用。 */
function applyAccountState(nextState) {
  const result = validateBackup(nextState, { now: new Date() });
  if (!result.ok) throw new Error(result.error || '云端数据格式无效。');
  const previous = state;
  cancelPendingNoteSave();
  state = result.data;
  if (!persist()) {
    state = previous;
    throw new Error('无法写入浏览器本地存储。');
  }
  applyTheme();
  startBackgroundRotation();
  if (!isViewAvailable(ui.view)) ui.view = getFallbackView();
  if (focusTimer.phase === 'idle') focusResetFromSettings();
  renderModuleNav();
  renderCurrentView();
  updateWorkbench();
  syncNav();
  renderModuleEditor();
  applyWorkbenchPreferences();
}

function getVisibleModulesNow() {
  return getVisibleModules(
    state.settings.modules.enabled,
    moduleAccessState.permissions,
    MODULE_CATALOG
  );
}

function isViewAvailable(viewId) {
  return getVisibleModulesNow().some((module) => module.id === viewId);
}

function getFallbackView() {
  const visible = getVisibleModulesNow();
  if (visible.some((module) => module.id === 'home')) return 'home';
  return visible[0]?.id || 'today';
}

function renderModuleNav() {
  const nav = $('#module-nav');
  if (!nav) return;
  const buttons = getVisibleModulesNow().map((module) => {
    const children = [
      icon(module.icon, 'nav-icon'),
      h('span', { class: 'nav-label', text: module.label }),
    ];
    if (module.id === 'tasks') {
      children.push(h('span', { class: 'nav-badge', id: 'nav-task-badge', hidden: true }));
    }
    return h(
      'button',
      { type: 'button', class: 'nav-item', dataset: { view: module.id } },
      ...children
    );
  });
  nav.replaceChildren(...buttons);
  updateNavBadge();
}

function syncNav() {
  const title = VIEW_TITLES[ui.view] || getModuleById(ui.view)?.label || VIEW_TITLES.home;
  const topbarView = $('#topbar-view');
  if (topbarView) topbarView.textContent = title;
  const app = $('#app');
  if (app) app.classList.toggle('is-home', ui.view === 'home');
  $all('.nav-item').forEach((btn) => {
    const active = btn.dataset.view === ui.view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function scrollMainTop() {
  const main = $('#main-pane');
  if (main) main.scrollTop = 0;
  if (window.scrollY !== 0) window.scrollTo(0, 0);
}

const VIEW_RENDERERS = Object.freeze({
  home: () =>
    renderHomeView({
      searchEngine: state.settings.searchEngine,
      onSearchEngineChange: setSearchEngine,
    }),
  today: renderTodayView,
  calendar: renderCalendarView,
  tasks: renderTasksView,
  notes: renderNotesView,
  admin: renderAdminView,
});

function renderCurrentView() {
  const root = $('#view-root');
  if (!root) return;
  const renderer = VIEW_RENDERERS[ui.view] || VIEW_RENDERERS.today;
  root.replaceChildren(renderer());
  if (ui.view === 'notes') renderNotesHistoryBody();
}

function refreshAfterDataChange() {
  renderCurrentView();
  updateWorkbench();
}

function navigate(view) {
  if (view === ui.view || !isViewAvailable(view)) return;
  if (ui.view === 'notes') flushNoteSave();
  ui.view = view;
  syncNav();
  renderCurrentView();
  scrollMainTop();
}

function getContextDate() {
  if (ui.view === 'today') return ui.todayDate;
  if (ui.view === 'calendar') return ui.calendar.selectedDate;
  if (ui.view === 'notes') return ui.notesDate;
  return knownToday;
}

function weekdayShortCN(dateStr) {
  const index = getWeekdayIndex(dateStr);
  return index >= 0 ? `周${WEEKDAY_SHORT[index]}` : '';
}

/* ------------------------------------------------------------------ */
/* 主题与设置界面同步                                                   */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 氛围背景：轮换、用户选择与持久化                                     */
/* ------------------------------------------------------------------ */

function currentBackgroundMode() {
  return state.settings.theme === 'dark' ? 'dark' : 'light';
}

/**
 * 旧版本把模块、背景与搜索引擎偏好分别保存在独立 localStorage 键中。
 * 首次升级时把这些值并入 state.settings，之后统一随账号数据同步。
 */
function migrateLegacyPreferences() {
  const storage = storageProbe.storage;
  const legacyKeys = [BG_STORAGE_KEY, MODULE_PREFERENCES_KEY, HOME_ENGINE_STORAGE_KEY];
  let changed = false;
  try {
    if (storage.getItem(PREFERENCES_MIGRATION_KEY) !== '1') {
      const legacy = {};
      try {
        const rawBackground = storage.getItem(BG_STORAGE_KEY);
        if (rawBackground !== null) {
          const parsed = JSON.parse(rawBackground);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            legacy.background = parsed;
          }
        }
      } catch {
        // 旧背景偏好损坏时忽略，保留当前设置。
      }
      try {
        const rawModules = storage.getItem(MODULE_PREFERENCES_KEY);
        if (rawModules !== null) {
          const parsed = JSON.parse(rawModules);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            legacy.modules = parsed;
          }
        }
      } catch {
        // 旧模块偏好损坏时忽略，保留当前设置。
      }
      try {
        const rawEngine = storage.getItem(HOME_ENGINE_STORAGE_KEY);
        if (rawEngine !== null) legacy.searchEngine = rawEngine;
      } catch {
        // 旧搜索引擎偏好读取失败时保留当前设置。
      }
      const result = mergeLegacyPreferences(state.settings, legacy);
      if (result.changed) {
        state = store.save({ ...state, settings: result.settings });
        changed = true;
      }
    }
  } catch {
    return false;
  }
  try {
    for (const key of legacyKeys) storage.removeItem(key);
    storage.setItem(PREFERENCES_MIGRATION_KEY, '1');
  } catch {
    // 清理旧键或写入迁移标记失败不影响已保存到主状态中的设置。
  }
  return changed;
}

function backgroundPosition(mode) {
  const set = BACKGROUND_SETS[mode] || BACKGROUND_SETS.light;
  let index = set.findIndex((item) => item.id === state.settings.background[mode]);
  if (index < 0) index = 0;
  return { set, index };
}

function parseHexColor(hex) {
  const value = String(hex || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

function mixColor(from, to, amount) {
  return from.map((value, index) => Math.round(value + (to[index] - value) * amount));
}

function rgbaColor(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function prefersReducedMotion() {
  return Boolean(
    typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** 在下层背景切换前，把当前视口背景完整捕获到固定图层，用于短暂淡出。 */
function captureBackgroundForTransition() {
  const layer = $('#bg-transition-layer');
  if (!layer) return null;
  if (backgroundTransitionTimer) {
    window.clearTimeout(backgroundTransitionTimer);
    backgroundTransitionTimer = null;
  }
  const computed = window.getComputedStyle(document.body);
  layer.style.transition = 'none';
  layer.style.backgroundImage = computed.backgroundImage;
  layer.style.backgroundColor = computed.backgroundColor;
  layer.style.backgroundSize = computed.backgroundSize;
  layer.style.backgroundPosition = computed.backgroundPosition;
  layer.style.backgroundRepeat = computed.backgroundRepeat;
  layer.style.opacity = '1';
  layer.style.visibility = 'visible';
  return layer;
}

function fadeBackgroundLayer(layer) {
  if (!layer) return;
  // 先提交 opacity: 1，再开启过渡，避免旧背景直接跳到透明。
  void layer.offsetWidth;
  layer.style.transition = `opacity ${BACKGROUND_FADE_MS}ms ease`;
  layer.style.opacity = '0';
  backgroundTransitionTimer = window.setTimeout(() => {
    layer.style.visibility = 'hidden';
    layer.style.transition = 'none';
    backgroundTransitionTimer = null;
  }, BACKGROUND_FADE_MS + 30);
}

/**
 * 整页共用同一张背景图，仅用同一主色派生的底色深浅与透明度区分侧栏、右栏和顶栏。
 * 页面底色与各面板色都由当前背景的 tone 计算，轮换或手动选图时同步更新。
 */
function applyBackground(theme = currentBackgroundMode()) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  const { set, index } = backgroundPosition(mode);
  const item = set[index];
  const root = document.documentElement;
  const isDark = mode === 'dark';
  const tone = parseHexColor(item.tone) || (isDark ? [23, 36, 45] : [222, 234, 220]);
  const toneHex = parseHexColor(item.tone) ? item.tone : isDark ? '#17242d' : '#deeadc';
  const backgroundKey = `${mode}:${item.id}`;
  const shouldFade = Boolean(
    appliedBackgroundKey &&
      appliedBackgroundKey !== backgroundKey &&
      !prefersReducedMotion()
  );
  const transitionLayer = shouldFade ? captureBackgroundForTransition() : null;

  let sideTone;
  let workbenchTone;
  let topbarTone;
  if (isDark) {
    sideTone = mixColor(tone, [0, 0, 0], 0.24);
    workbenchTone = mixColor(tone, [255, 255, 255], 0.05);
    topbarTone = mixColor(tone, [255, 255, 255], 0.11);
  } else {
    sideTone = mixColor(tone, [0, 0, 0], 0.10);
    workbenchTone = mixColor(tone, [255, 255, 255], 0.18);
    topbarTone = mixColor(tone, [255, 255, 255], 0.30);
  }

  root.style.setProperty('--bg', toneHex);
  root.style.setProperty('--bg-image', `url("${backgroundSrc(mode, item.id)}")`);
  root.style.setProperty('--bg-wash', rgbaColor(tone, isDark ? 0.58 : 0.52));
  root.style.setProperty('--bg-panel-side', rgbaColor(sideTone, 0.78));
  root.style.setProperty('--bg-panel-workbench', rgbaColor(workbenchTone, isDark ? 0.74 : 0.72));
  root.style.setProperty('--bg-panel-topbar', rgbaColor(topbarTone, isDark ? 0.56 : 0.52));
  root.style.setProperty('--bg-panel-border', isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.60)');
  root.style.setProperty(
    '--bg-panel-shadow',
    isDark
      ? '0 24px 56px -24px rgba(0, 0, 0, 0.62), 0 2px 10px rgba(0, 0, 0, 0.24)'
      : '0 22px 50px -24px rgba(52, 42, 26, 0.30), 0 2px 10px rgba(52, 42, 26, 0.07)'
  );
  root.style.setProperty(
    '--bg-topbar-shadow',
    isDark
      ? '0 14px 34px -18px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
      : '0 14px 34px -18px rgba(52, 42, 26, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.55)'
  );
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', toneHex);
  if ($('#bg-dialog')?.open) refreshBackgroundPicker();
  if (transitionLayer) fadeBackgroundLayer(transitionLayer);
  appliedBackgroundKey = backgroundKey;
}

function refreshBackgroundPicker() {
  const dialog = $('#bg-dialog');
  if (!dialog) return;
  const mode = currentBackgroundMode();
  const set = BACKGROUND_SETS[mode];
  const note = $('#bg-mode-note');
  if (note) {
    note.textContent = `当前：${mode === 'dark' ? '暗色' : '亮色'}模式 · 共 ${set.length} 张 · 每 60 秒自动轮换`;
  }
  const autoBtn = $('#bg-auto-toggle');
  if (autoBtn) {
    autoBtn.setAttribute('aria-pressed', state.settings.background.auto ? 'true' : 'false');
  }
  const grid = $('#bg-grid');
  if (!grid) return;
  grid.replaceChildren(
    ...set.map((item) => {
      const active = state.settings.background[mode] === item.id;
      return h(
        'button',
        {
          type: 'button',
          class: `bg-option${active ? ' is-active' : ''}`,
          dataset: { bgId: item.id },
          'aria-pressed': active ? 'true' : 'false',
          'aria-label': `使用背景：${item.title}`,
          onclick: () => setBackgroundChoice(item.id),
        },
        h('img', {
          class: 'bg-option-thumb',
          src: backgroundThumbSrc(mode, item.id),
          alt: '',
          width: 480,
          height: 270,
          loading: 'eager',
          decoding: 'async',
          draggable: 'false',
        }),
        h('span', { class: 'bg-option-name', text: item.title })
      );
    })
  );
}

function openBackgroundDialog() {
  const dialog = $('#bg-dialog');
  if (!dialog) return;
  refreshBackgroundPicker();
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  window.requestAnimationFrame(() => {
    const active = $('#bg-grid .bg-option.is-active');
    if (active && typeof active.focus === 'function') active.focus({ preventScroll: true });
  });
}

function stopBackgroundRotation() {
  if (backgroundRotationTimer) {
    window.clearInterval(backgroundRotationTimer);
    backgroundRotationTimer = null;
  }
}

function startBackgroundRotation() {
  stopBackgroundRotation();
  if (!state.settings.background.auto) return;
  backgroundRotationTimer = window.setInterval(() => {
    if (document.hidden) return;
    rotateBackground();
  }, BG_ROTATE_MS);
}

function rotateBackground() {
  const mode = currentBackgroundMode();
  const { set, index } = backgroundPosition(mode);
  state.settings.background[mode] = set[(index + 1) % set.length].id;
  // 自动轮换只是本机展示进度，不把它当作账号偏好改动频繁上传；
  // 用户手动选择背景或切换自动轮换时会正常同步。
  persist({ sync: false });
  applyBackground(mode);
}

function setBackgroundChoice(id) {
  const mode = currentBackgroundMode();
  if (!BACKGROUND_SETS[mode].some((item) => item.id === id)) return;
  state.settings.background[mode] = id;
  state.settings.background.auto = false;
  persist();
  stopBackgroundRotation();
  applyBackground(mode);
  refreshBackgroundPicker();
}

function toggleBackgroundAuto() {
  state.settings.background.auto = !state.settings.background.auto;
  persist();
  startBackgroundRotation();
  refreshBackgroundPicker();
}

function applyTheme() {
  const theme = THEMES.includes(state.settings.theme) ? state.settings.theme : 'light';
  // 先捕获旧主题下的完整背景并应用新背景变量，再切换 data-theme；
  // 这样交叉淡出的旧图层仍使用旧主题的纸张纹理。
  applyBackground(theme);
  document.documentElement.dataset.theme = theme;
  const label = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
  $all('[data-theme-toggle]').forEach((toggle) => {
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('title', label);
    toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  });
  syncSettingsUI();
}

function syncSettingsUI() {
  $all('[data-theme-choice]').forEach((btn) => {
    const on = btn.dataset.themeChoice === state.settings.theme;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const locked = focusTimer.phase !== 'idle';
  $all('[data-focus-pref]').forEach((btn) => {
    const on = Number(btn.dataset.focusPref) === state.settings.focusDuration;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.disabled = locked;
  });
  const hint = $('#settings-focus-hint');
  if (hint) hint.hidden = !locked;
}

function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  if (state.settings.theme === theme) {
    applyTheme();
    return;
  }
  state.settings.theme = theme;
  applyTheme();
  persist();
  startBackgroundRotation();
}

function toggleTheme() {
  setTheme(state.settings.theme === 'dark' ? 'light' : 'dark');
}

/** 主页搜索引擎偏好属于账号个性设置，由主页视图通过回调更新并保存。 */
function setSearchEngine(engineId) {
  const next = normalizeSearchEngineId(engineId);
  if (state.settings.searchEngine === next) return;
  state.settings.searchEngine = next;
  persist();
}

/* ------------------------------------------------------------------ */
/* 今日视图                                                             */
/* ------------------------------------------------------------------ */

function buildNowLine(nowMin) {
  const timeLabel = minutesToTime(nowMin);
  return h(
    'div',
    { class: 'now-line', role: 'separator', 'aria-label': `当前时间 ${timeLabel}` },
    h('span', { class: 'now-dot', 'aria-hidden': 'true' }),
    h('span', { class: 'now-label', text: `当前 ${timeLabel}` }),
    h('span', { class: 'now-rule', 'aria-hidden': 'true' })
  );
}

function insertNowLine(list, nowMin) {
  if (!list) return;
  const line = buildNowLine(nowMin);
  const cards = Array.from(list.querySelectorAll('.event-card'));
  const target = cards.find((card) => {
    const start = timeToMinutes(card.dataset.start || '');
    return start !== null && start > nowMin;
  });
  if (target) list.insertBefore(line, target);
  else list.appendChild(line);
}

function buildNextEmptyCard(date, isToday) {
  return h(
    'article',
    { class: 'next-card next-card--empty' },
    h(
      'div',
      { class: 'next-card__top' },
      h('span', { class: 'next-eyebrow', text: isToday ? '下一项日程' : '当日安排' })
    ),
    h('h3', {
      class: 'next-title',
      text: isToday ? '今天还没有安排日程' : `${formatMonthDay(date)} 还没有安排日程`,
    }),
    h('p', {
      class: 'next-meta',
      text: isToday
        ? '留一点空白，或者为今天添上一项日程。'
        : '把想做的事放进这一天，或者先享受一段留白。',
    }),
    h(
      'div',
      { class: 'next-empty-actions' },
      createButton({
        label: isToday ? '添加今日日程' : '为这一天添加日程',
        iconName: 'plus',
        className: 'btn btn-primary btn-sm',
        onClick: () => openEventDialog({ date }),
      })
    )
  );
}

function buildNextEventCard(event, info) {
  const duration = eventDurationMinutes(event.start, event.end);
  const timeText = `${formatTimeRange(event.start, event.end)}${
    duration > 0 ? ` · ${formatDurationText(duration)}` : ''
  }`;
  const categoryLabel = CATEGORY_LABELS[event.category] || '其他';
  return h(
    'article',
    { class: `next-card cat-${event.category}` },
    h(
      'div',
      { class: 'next-card__top' },
      h('span', { class: 'next-eyebrow', text: info.eyebrow }),
      h('span', { class: `next-status status--${info.statusClass}`, text: info.statusText })
    ),
    h('h3', { class: 'next-title', text: event.title }),
    h(
      'div',
      { class: 'next-meta' },
      h('span', { class: 'next-meta-item' }, icon('clock'), h('span', { text: timeText })),
      event.location
        ? h('span', { class: 'next-meta-item' }, icon('pin'), h('span', { text: event.location }))
        : null,
      h(
        'span',
        { class: 'next-meta-item' },
        icon('leaf'),
        h('span', { text: `${categoryLabel} · ${relativeDayLabel(info.date, knownToday)}` })
      )
    ),
    event.note ? h('p', { class: 'next-note', text: event.note }) : null,
    h('span', {
      class: 'next-watermark',
      'aria-hidden': 'true',
      text: String(info.dayNumber).padStart(2, '0'),
    })
  );
}

function buildNextCard(viewedDate, events, isToday, nowMin) {
  const parts = getDateParts(viewedDate) || getDateParts(knownToday);
  if (!isToday) {
    if (events.length === 0) return buildNextEmptyCard(viewedDate, false);
    return buildNextEventCard(events[0], {
      eyebrow: '当日首项日程',
      statusText: relativeDayLabel(viewedDate, knownToday),
      statusClass: 'planned',
      date: viewedDate,
      dayNumber: parts.day,
    });
  }
  const result = getNextEventToday(state.events, viewedDate, nowMin);
  if (!result) return buildNextEmptyCard(viewedDate, true);
  let eyebrow = '下一项日程';
  if (result.status === 'ongoing') eyebrow = '正在进行';
  else if (result.status === 'ended') eyebrow = '今日最后一项';
  return buildNextEventCard(result.event, {
    eyebrow,
    statusText: describeNextEvent(result),
    statusClass: result.status,
    date: viewedDate,
    dayNumber: parts.day,
  });
}

function buildEventCard(event) {
  const showRegisterCta =
    event.id === WELCOME_EVENT_ID && !account?.getCurrentUser?.();
  return h(
    'article',
    {
      class: `event-card cat-${event.category}${showRegisterCta ? ' is-welcome-template' : ''}`,
      dataset: { eventId: event.id, start: event.start },
    },
    h('span', { class: 'event-stripe', 'aria-hidden': 'true' }),
    h(
      'div',
      { class: 'event-body' },
      h(
        'div',
        { class: 'event-head' },
        h('span', { class: 'event-time', text: formatTimeRange(event.start, event.end) }),
        h(
          'span',
          { class: `cat-chip cat-${event.category}` },
          h('i', { class: 'cat-dot', 'aria-hidden': 'true' }),
          h('span', { text: CATEGORY_LABELS[event.category] || '其他' })
        )
      ),
      h('h3', { class: 'event-title', text: event.title }),
      event.location
        ? h('p', { class: 'event-meta' }, icon('pin'), h('span', { text: event.location }))
        : null,
      event.note ? h('p', { class: 'event-note', text: event.note }) : null,
      showRegisterCta
        ? h(
            'div',
            { class: 'event-welcome-action' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-primary btn-sm event-welcome-button',
                'aria-label': '注册账号，开启云端同步',
                onclick: () => account?.openAuth?.('register'),
              },
              icon('user'),
              h('span', { text: '注册账号' })
            )
          )
        : null
    ),
    h(
      'div',
      { class: 'event-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn',
          'aria-label': `编辑日程：${event.title}`,
          title: '编辑日程',
          onclick: () => openEventDialog({ event }),
        },
        icon('edit')
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn icon-btn--danger',
          'aria-label': `删除日程：${event.title}`,
          title: '删除日程',
          onclick: () => deleteEventById(event.id),
        },
        icon('trash')
      )
    )
  );
}

function buildTaskItem(task, options = {}) {
  const overdue = isTaskOverdue(task, knownToday);
  const dueLabel = taskDueLabel(task, knownToday);
  const isTodayDue = task.dueDate === knownToday;
  const checkbox = h('input', {
    type: 'checkbox',
    class: 'task-check',
    checked: Boolean(task.done),
    'aria-label': task.done ? `标记为未完成：${task.title}` : `标记为已完成：${task.title}`,
  });
  checkbox.addEventListener('change', () => handleToggleTask(task.id, checkbox.checked, options));

  const meta = h(
    'div',
    { class: 'task-meta' },
    h(
      'span',
      { class: 'priority-text' },
      h('i', { class: `priority-dot p-${task.priority}`, 'aria-hidden': 'true' }),
      h('span', { text: `优先级 ${PRIORITY_LABELS[task.priority] || '中'}` })
    ),
    h('span', {
      class: `due-text${overdue ? ' is-overdue' : ''}${isTodayDue && !task.done ? ' is-today' : ''}`,
      text: dueLabel,
    })
  );

  return h(
    'li',
    { class: `task-item${task.done ? ' is-done' : ''}`, dataset: { taskId: task.id } },
    checkbox,
    h('div', { class: 'task-body' }, h('span', { class: 'task-title', text: task.title }), meta),
    h(
      'div',
      { class: 'task-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn',
          'aria-label': `编辑待办：${task.title}`,
          title: '编辑待办',
          onclick: () => openTaskDialog({ task }),
        },
        icon('edit')
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn icon-btn--danger',
          'aria-label': `删除待办：${task.title}`,
          title: '删除待办',
          onclick: () => deleteTaskById(task.id),
        },
        icon('trash')
      )
    )
  );
}

function renderTodayView() {
  const viewed = ui.todayDate;
  const isToday = viewed === knownToday;
  const parts = getDateParts(viewed) || getDateParts(knownToday);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const events = eventsOnDate(state.events, viewed);
  const boardTasks = isToday
    ? getTodayBoardTasks(state.tasks, knownToday)
    : sortTasks(state.tasks.filter((task) => task && task.dueDate === viewed));
  const doneBoard = boardTasks.filter((task) => task.done).length;
  const openBoard = boardTasks.length - doneBoard;
  const greeting = getGreeting(now);

  // 问候区
  const heroTopline = h(
    'div',
    { class: 'hero-topline' },
    h('p', { class: 'eyebrow', text: isToday ? 'TODAY' : 'SCHEDULE' }),
    h('span', { class: 'eyebrow-dot', 'aria-hidden': 'true' }),
    h('span', { class: 'hero-topline-date', text: relativeDayLabel(viewed, knownToday) })
  );

  const heroSub = isToday
    ? h(
        'p',
        { class: 'hero-sub' },
        '今天有 ',
        h('strong', { text: String(events.length) }),
        ' 项日程，',
        h('strong', { text: String(openBoard) }),
        ' 件待办等待完成。'
      )
    : h(
        'p',
        { class: 'hero-sub' },
        '这一天有 ',
        h('strong', { text: String(events.length) }),
        ' 项日程，',
        h('strong', { text: String(openBoard) }),
        ' 件待办尚未完成。'
      );

  const heroCopy = h(
    'div',
    { class: 'hero-copy' },
    heroTopline,
    h(
      'h1',
      { class: 'hero-greeting' },
      `${greeting}，`,
      h('span', {
        class: 'greeting-tail',
        text: isToday ? '把今天过得从容一点。' : `这是 ${formatMonthDay(viewed)} 的一页。`,
      })
    ),
    heroSub
  );

  const dateSwitcher = h(
    'div',
    { class: 'date-switcher', role: 'group', 'aria-label': '切换查看日期' },
    h(
      'button',
      {
        type: 'button',
        id: 'today-prev',
        class: 'switch-btn',
        'aria-label': '查看前一天',
        title: '前一天',
        onclick: () => changeTodayDate(addDays(viewed, -1), '#today-prev'),
      },
      icon('chev-left')
    ),
    h(
      'button',
      {
        type: 'button',
        id: 'today-today',
        class: 'switch-today',
        disabled: isToday,
        'aria-label': '回到今天',
        onclick: () => changeTodayDate(knownToday, '#today-next'),
      },
      '回到今天'
    ),
    h(
      'button',
      {
        type: 'button',
        id: 'today-next',
        class: 'switch-btn',
        'aria-label': '查看后一天',
        title: '后一天',
        onclick: () => changeTodayDate(addDays(viewed, 1), '#today-next'),
      },
      icon('chev-right')
    ),
    buildDateJumpPicker({
      prefix: 'today',
      selectedDate: viewed,
      onSelect: (date) => changeTodayDate(date, '#today-date-toggle'),
    })
  );

  const heroDate = h(
    'div',
    { class: 'hero-date' },
    h('span', { class: 'hero-day', 'aria-hidden': 'true', text: String(parts.day).padStart(2, '0') }),
    h(
      'div',
      { class: 'hero-date-side' },
      h('span', {
        class: 'hero-month',
        text: `${parts.year}年${parts.month}月 · ${getWeekdayName(viewed)}`,
      }),
      dateSwitcher
    )
  );

  const hero = h('section', { class: 'day-hero', 'aria-label': '日期与问候' }, heroCopy, heroDate);

  // 下一项日程高亮
  const nextSlot = h(
    'div',
    { class: 'next-wrap', id: 'next-event-slot' },
    buildNextCard(viewed, events, isToday, nowMin)
  );

  // 时间线
  const addEventButton = createButton({
    label: '添加日程',
    iconName: 'plus',
    className: 'btn btn-soft btn-sm',
    onClick: () => openEventDialog({ date: viewed }),
  });
  const timelineHeading = h(
    'div',
    { class: 'section-heading' },
    h(
      'div',
      {},
      h('p', { class: 'eyebrow', text: 'TIMELINE' }),
      h('h2', {
        class: 'section-title',
        id: 'timeline-heading',
        text: isToday ? '今日时间线' : `${formatMonthDay(viewed)} 时间线`,
      })
    ),
    h(
      'div',
      { class: 'section-actions' },
      h('span', { class: 'count-pill', text: `${events.length} 项日程` }),
      addEventButton
    )
  );

  let timelineBody;
  if (events.length === 0) {
    timelineBody = emptyState({
      variant: 'timeline',
      title: isToday ? '今天还没有日程' : '这一天还没有日程',
      text: isToday
        ? '给今天定下第一件想做的事，剩下的时间慢慢展开。'
        : '把想做的事安排进来，或者先享受一段留白。',
      image: 'SQ10',
      actions: [
        createButton({
          label: '添加日程',
          iconName: 'plus',
          className: 'btn btn-primary',
          onClick: () => openEventDialog({ date: viewed }),
        }),
      ],
    });
  } else {
    const list = h('div', { class: 'timeline-list', 'data-today-timeline': 'true' });
    events.forEach((event) => list.appendChild(buildEventCard(event)));
    if (isToday) insertNowLine(list, nowMin);
    timelineBody = list;
  }

  const timelineSection = h(
    'section',
    { class: 'timeline-panel', 'aria-labelledby': 'timeline-heading' },
    timelineHeading,
    timelineBody
  );

  // 今日待办
  const quickInput = h('input', {
    type: 'text',
    id: 'quick-task-input',
    maxlength: LIMITS.taskTitle,
    placeholder: isToday ? '添加待办，回车保存' : '为这一天添加待办',
    autocomplete: 'off',
    'aria-label': '快速添加待办',
  });
  const quickForm = h(
    'form',
    {
      class: 'quick-add',
      onsubmit: (event) => {
        event.preventDefault();
        handleQuickAddTask(quickInput.value, viewed);
      },
    },
    icon('tasks', 'quick-add-icon'),
    quickInput,
    h(
      'button',
      { type: 'submit', class: 'quick-add-btn', 'aria-label': '添加待办', title: '添加待办' },
      icon('plus')
    )
  );

  const todoHeading = h(
    'div',
    { class: 'section-heading' },
    h(
      'div',
      {},
      h('p', { class: 'eyebrow', text: isToday ? 'TODAY TASKS' : 'TASKS' }),
      h('h2', {
        class: 'section-title',
        id: 'today-tasks-heading',
        text: isToday ? '今日待办' : '当日待办',
      })
    ),
    h(
      'div',
      { class: 'section-actions' },
      h('span', { class: 'count-pill', text: `${doneBoard} / ${boardTasks.length} 已完成` })
    )
  );

  const boardList = boardTasks.length
    ? h(
        'ul',
        { class: 'task-list' },
        boardTasks.map((task) => buildTaskItem(task, { context: 'today' }))
      )
    : emptyInline(
        isToday ? '今天还没有待办，写下一件小事开始吧。' : '这一天没有到期的待办。',
        'SQ7'
      );

  const overdueInBoard = isToday ? boardTasks.filter((task) => isTaskOverdue(task, knownToday)).length : 0;
  const overdueNote =
    overdueInBoard > 0
      ? h(
          'p',
          { class: 'panel-note' },
          icon('alert'),
          h('span', { text: `${overdueInBoard} 件待办已逾期，已排在最前。` })
        )
      : null;

  const todoPanel = h(
    'section',
    { class: 'todo-panel', 'aria-labelledby': 'today-tasks-heading' },
    todoHeading,
    quickForm,
    boardList,
    overdueNote
  );

  const columns = h('div', { class: 'today-columns' }, timelineSection, todoPanel);
  return h('div', { class: 'view today-view' }, hero, nextSlot, columns);
}

function changeTodayDate(date, focusSelector) {
  if (!isValidDateStr(date)) return;
  ui.todayDate = date;
  renderCurrentView();
  if (focusSelector) focusSoon(focusSelector);
}

function refreshTodayLive(now) {
  if (ui.view !== 'today' || ui.todayDate !== knownToday) return;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const slot = $('#next-event-slot');
  if (slot) {
    const events = eventsOnDate(state.events, ui.todayDate);
    slot.replaceChildren(buildNextCard(ui.todayDate, events, true, nowMin));
  }
  const list = $('.timeline-list[data-today-timeline="true"]');
  if (list) {
    const existing = list.querySelector('.now-line');
    if (existing) existing.remove();
    insertNowLine(list, nowMin);
  }
}

/* ------------------------------------------------------------------ */
/* 日历视图                                                             */
/* ------------------------------------------------------------------ */

function selectCalendarDate(date, options = {}) {
  if (!isValidDateStr(date)) return;
  const ym = getYearMonth(date);
  if (!ym) return;
  ui.calendar.selectedDate = date;
  ui.calendar.year = ym.year;
  ui.calendar.month = ym.month;
  renderCurrentView();
  if (options.focusSelector) focusSoon(options.focusSelector);
  else if (options.refocusCell) focusSoon(`.cal-cell[data-date="${date}"]`, { preventScroll: true });
}

function handleCalendarCellKeydown(event, date) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const jsDay = getWeekdayIndex(date);
  if (jsDay < 0) return;
  const mondayOffset = (jsDay + 6) % 7;
  let target = null;
  switch (event.key) {
    case 'ArrowLeft':
      target = addDays(date, -1);
      break;
    case 'ArrowRight':
      target = addDays(date, 1);
      break;
    case 'ArrowUp':
      target = addDays(date, -7);
      break;
    case 'ArrowDown':
      target = addDays(date, 7);
      break;
    case 'Home':
      target = addDays(date, -mondayOffset);
      break;
    case 'End':
      target = addDays(date, 6 - mondayOffset);
      break;
    case 'PageUp':
      target = shiftMonthDate(date, -1);
      break;
    case 'PageDown':
      target = shiftMonthDate(date, 1);
      break;
    default:
      return;
  }
  event.preventDefault();
  selectCalendarDate(target, { refocusCell: true });
}

function renderCalendarView() {
  const { year, month, selectedDate } = ui.calendar;
  const today = knownToday;
  const cells = buildMonthGrid(year, month, { today });
  const gridStart = cells.length ? cells[0].date : null;
  const gridEnd = cells.length ? cells[cells.length - 1].date : null;
  const gridEvents = gridStart && gridEnd ? eventsInRange(state.events, gridStart, gridEnd) : [];

  const eventsByDate = new Map();
  for (const event of gridEvents) {
    const bucket = eventsByDate.get(event.date);
    if (bucket) bucket.push(event);
    else eventsByDate.set(event.date, [event]);
  }

  const pendingByDate = new Map();
  for (const task of state.tasks) {
    if (task && !task.done && task.dueDate) {
      pendingByDate.set(task.dueDate, (pendingByDate.get(task.dueDate) || 0) + 1);
    }
  }

  const inMonthCells = cells.filter((cell) => cell.inMonth);
  const monthCount =
    inMonthCells.length > 0
      ? eventsInRange(state.events, inMonthCells[0].date, inMonthCells[inMonthCells.length - 1].date)
          .length
      : 0;

  const currentYM = getYearMonth(knownToday);
  const isCurrentMonth = year === currentYM.year && month === currentYM.month;
  const isBackHome = isCurrentMonth && selectedDate === knownToday;

  const pageHead = h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      { class: 'page-head-copy' },
      h('p', { class: 'eyebrow', text: 'CALENDAR' }),
      h(
        'div',
        { class: 'page-title-row' },
        h('h1', { class: 'page-title', text: '日历' }),
        chibiImage('SQ6', 'page-title-art')
      ),
      h('p', {
        class: 'page-lead',
        text: '以月为单位回望与安排。点击任意日期，查看当天的日程与待办，或直接为它新增日程。',
      })
    ),
    h(
      'div',
      { class: 'page-actions' },
      createButton({
        label: '添加日程',
        iconName: 'plus',
        className: 'btn btn-primary',
        onClick: () => openEventDialog({ date: selectedDate }),
      })
    )
  );

  const toolbar = h(
    'div',
    { class: 'cal-toolbar' },
    h(
      'div',
      { class: 'cal-toolbar-left' },
      h(
        'div',
        { class: 'cal-nav', role: 'group', 'aria-label': '切换月份' },
        h(
          'button',
          {
            type: 'button',
            id: 'cal-prev',
            class: 'switch-btn',
            'aria-label': '上个月',
            title: '上个月',
            onclick: () =>
              selectCalendarDate(shiftMonthDate(selectedDate, -1), { focusSelector: '#cal-prev' }),
          },
          icon('chev-left')
        ),
        h(
          'button',
          {
            type: 'button',
            id: 'cal-next',
            class: 'switch-btn',
            'aria-label': '下个月',
            title: '下个月',
            onclick: () =>
              selectCalendarDate(shiftMonthDate(selectedDate, 1), { focusSelector: '#cal-next' }),
          },
          icon('chev-right')
        )
      ),
      h('h2', { class: 'cal-month', text: `${year}年${month}月` }),
      h('span', { class: 'cal-count', text: `本月 ${monthCount} 项日程` }),
      h(
        'button',
        {
          type: 'button',
          id: 'cal-today-btn',
          class: 'btn btn-ghost btn-sm',
          disabled: isBackHome,
          onclick: () => selectCalendarDate(knownToday, { refocusCell: true }),
        },
        '回到本月'
      )
    ),
    h(
      'div',
      { class: 'cal-legend', 'aria-label': '日程类别图例' },
      CATEGORY_LIST.map((category) =>
        h(
          'span',
          { class: `legend-item cat-${category.id}` },
          h('i', { class: 'cat-dot', 'aria-hidden': 'true' }),
          h('span', { text: category.label })
        )
      )
    )
  );

  const weekdayRow = h(
    'div',
    { class: 'cal-weekdays', 'aria-hidden': 'true' },
    WEEKDAYS_MON_FIRST.map((label, index) =>
      h('span', { class: index >= 5 ? 'is-weekend' : null, text: label })
    )
  );

  const grid = h('div', {
    class: 'cal-grid',
    role: 'grid',
    'aria-label': `${year}年${month}月 月历，使用方向键切换日期`,
  });

  for (const cell of cells) {
    const dayEvents = eventsByDate.get(cell.date) || [];
    const pending = pendingByDate.get(cell.date) || 0;
    const isSelected = cell.date === selectedDate;
    const weekdayName = getWeekdayName(cell.date);

    const ariaParts = [`${cell.year}年${cell.month}月${cell.day}日`, weekdayName];
    if (cell.date === today) ariaParts.push('今天');
    if (isSelected) ariaParts.push('已选中');
    if (dayEvents.length > 0) {
      const titlePreview = dayEvents
        .slice(0, 2)
        .map((event) => event.title)
        .join('、');
      ariaParts.push(`${dayEvents.length} 项日程：${titlePreview}${dayEvents.length > 2 ? ' 等' : ''}`);
    }
    if (pending > 0) ariaParts.push(`${pending} 项未完成待办`);

    const classes = ['cal-cell'];
    if (!cell.inMonth) classes.push('is-outside');
    if (cell.date === today) classes.push('is-today');
    if (isSelected) classes.push('is-selected');

    const cellEl = h(
      'button',
      {
        type: 'button',
        class: classes.join(' '),
        role: 'gridcell',
        dataset: { date: cell.date },
        tabIndex: isSelected ? 0 : -1,
        'aria-pressed': isSelected ? 'true' : 'false',
        'aria-label': ariaParts.join('，'),
        onclick: () => selectCalendarDate(cell.date, { refocusCell: true }),
        onkeydown: (event) => handleCalendarCellKeydown(event, cell.date),
      },
      h(
        'span',
        { class: 'cal-cell-top' },
        h('span', { class: 'cal-daynum', text: String(cell.day) }),
        pending > 0
          ? h(
              'span',
              { class: 'cal-todo-count', title: `${pending} 项未完成待办` },
              h('i', { class: 'cal-todo-dot', 'aria-hidden': 'true' }),
              h('span', { class: 'cal-todo-num', text: String(pending) })
            )
          : null
      ),
      dayEvents.length > 0
        ? h(
            'span',
            { class: 'cal-events' },
            dayEvents.slice(0, 2).map((event) =>
              h(
                'span',
                { class: `cal-event cat-${event.category}` },
                h('i', { class: 'cal-dot', 'aria-hidden': 'true' }),
                h('span', { class: 'cal-event-title', text: event.title })
              )
            ),
            dayEvents.length > 2
              ? h('span', { class: 'cal-more', text: `+${dayEvents.length - 2}` })
              : null
          )
        : null
    );
    grid.appendChild(cellEl);
  }

  const shell = h(
    'section',
    { class: 'calendar-shell', 'aria-label': `${year}年${month}月 月历` },
    toolbar,
    weekdayRow,
    grid
  );

  // 选中日期详情
  const dayEvents = eventsOnDate(state.events, selectedDate);
  const dayTasks = sortTasks(state.tasks.filter((task) => task && task.dueDate === selectedDate));
  const selectedParts = getDateParts(selectedDate) || getDateParts(knownToday);
  const isSelectedToday = selectedDate === knownToday;

  const detailHead = h(
    'div',
    { class: 'cal-detail-head' },
    h(
      'h2',
      { class: 'cal-detail-title', id: 'cal-detail-heading' },
      `${selectedParts.year}年${selectedParts.month}月${selectedParts.day}日`,
      h('span', {
        class: 'cal-detail-weekday',
        text: isSelectedToday ? getWeekdayName(selectedDate) : `${getWeekdayName(selectedDate)} · ${relativeDayLabel(selectedDate, knownToday)}`,
      }),
      isSelectedToday ? h('span', { class: 'cal-detail-badge', text: '今天' }) : null
    ),
    createButton({
      label: '添加日程',
      iconName: 'plus',
      className: 'btn btn-primary btn-sm',
      ariaLabel: `为 ${formatMonthDay(selectedDate, { withYear: true })} 添加日程`,
      onClick: () => openEventDialog({ date: selectedDate }),
    })
  );

  const eventsCol = h(
    'div',
    { class: 'cal-detail-col' },
    h(
      'div',
      { class: 'cal-detail-col-head' },
      h('h3', { text: '当日日程' }),
      h('span', { class: 'count-pill', text: `${dayEvents.length} 项` })
    ),
    dayEvents.length > 0
      ? h(
          'div',
          { class: 'timeline-list' },
          dayEvents.map((event) => buildEventCard(event))
        )
      : h(
          'div',
          { class: 'cal-detail-empty' },
          chibiImage('SQ9', 'cal-detail-empty-art'),
          h('span', { text: '这一天还没有日程，点击“添加日程”写下第一项。' })
        )
  );

  const tasksCol = h(
    'div',
    { class: 'cal-detail-col' },
    h(
      'div',
      { class: 'cal-detail-col-head' },
      h('h3', { text: '当期待办' }),
      h('span', { class: 'count-pill', text: `${dayTasks.length} 项` })
    ),
    dayTasks.length > 0
      ? h(
          'ul',
          { class: 'task-list' },
          dayTasks.map((task) => buildTaskItem(task, { context: 'calendar' }))
        )
      : h('div', { class: 'cal-detail-empty', text: '这一天没有到期的待办。' })
  );

  const selectedPanel = h(
    'section',
    { class: 'cal-selected', 'aria-labelledby': 'cal-detail-heading' },
    detailHead,
    h('div', { class: 'cal-detail-grid' }, eventsCol, tasksCol)
  );

  return h('div', { class: 'view calendar-view' }, pageHead, shell, selectedPanel);
}

/* ------------------------------------------------------------------ */
/* 待办视图                                                             */
/* ------------------------------------------------------------------ */

function setTaskFilter(filter) {
  if (!TASK_FILTERS.includes(filter)) return;
  ui.taskFilter = filter;
  renderCurrentView();
  focusSoon(`.filter-tab[data-filter="${filter}"]`, { preventScroll: true });
}

function renderTasksView() {
  const counts = taskFilterCounts(state.tasks, knownToday);
  const activeFilter = TASK_FILTERS.includes(ui.taskFilter) ? ui.taskFilter : 'all';
  const filtered = filterTasks(state.tasks, activeFilter, knownToday);
  const overdue = getOverdueTasks(state.tasks, knownToday);

  const pageHead = h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      { class: 'page-head-copy' },
      h('p', { class: 'eyebrow', text: 'TASKS' }),
      h('h1', { class: 'page-title', text: '待办' }),
      h('p', {
        class: 'page-lead',
        text: '把脑海里的事情放到这里，按到期与优先级一件件完成。未完成、到期更近、优先级更高的排在前面。',
      })
    ),
    h(
      'div',
      { class: 'page-actions' },
      createButton({
        id: 'tasks-add-btn',
        label: '新增待办',
        iconName: 'plus',
        className: 'btn btn-primary',
        onClick: () => openTaskDialog({}),
      })
    )
  );

  const filterTabs = h(
    'div',
    { class: 'filter-tabs', role: 'group', 'aria-label': '筛选待办' },
    FILTER_ORDER.map((filter) =>
      h(
        'button',
        {
          type: 'button',
          class: 'filter-tab',
          dataset: { filter },
          'aria-pressed': activeFilter === filter ? 'true' : 'false',
          onclick: () => setTaskFilter(filter),
        },
        h('span', { text: FILTER_LABELS[filter] }),
        h('span', { class: 'filter-count', text: String(counts[filter] ?? 0) })
      )
    )
  );

  const toolbar = h(
    'div',
    { class: 'tasks-toolbar' },
    filterTabs,
    h('span', { class: 'tasks-sort-note', text: '未完成在前 · 到期越近越前 · 优先级高在前' })
  );

  const overdueBanner =
    overdue.length > 0 && activeFilter !== 'done'
      ? h(
          'div',
          { class: 'overdue-banner', role: 'note' },
          h(
            'div',
            { class: 'overdue-banner-main' },
            chibiImage('SQ3', 'overdue-banner-art'),
            h(
              'div',
              { class: 'overdue-banner-copy' },
              h('strong', { text: `${overdue.length} 项待办已逾期` }),
              h('span', { text: '已按到期时间排在最前面，先挑一件最小的开始吧。' })
            )
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => setTaskFilter('open'),
            },
            '只看未完成'
          )
        )
      : null;

  let panelBody;
  if (filtered.length === 0) {
    let title = '还没有待办';
    let text = '把想做的事写下来，给今天一个轻盈的开始。';
    let emptyImage = 'SQ13';
    let actions = [
      createButton({
        label: '新增待办',
        iconName: 'plus',
        className: 'btn btn-primary',
        onClick: () => openTaskDialog({}),
      }),
    ];

    if (activeFilter === 'today') {
      title = '今天没有到期的待办';
      text = '可以给自己留一点空白，或者添加一件今天想完成的小事。';
      emptyImage = 'SQ15';
      actions = [
        createButton({
          label: '新增今日待办',
          iconName: 'plus',
          className: 'btn btn-primary',
          onClick: () => openTaskDialog({}),
        }),
        createButton({ label: '查看全部', className: 'btn btn-ghost', onClick: () => setTaskFilter('all') }),
      ];
    } else if (activeFilter === 'open') {
      if (state.tasks.length === 0) {
        title = '还没有待办';
        text = '把想做的事写下来，给今天一个轻盈的开始。';
      } else {
        title = '未完成列表是空的';
        text = '所有待办都已完成，做得很好。可以休息一下，或添加新的计划。';
        emptyImage = 'SQ5';
        actions = [
          createButton({
            label: '新增待办',
            iconName: 'plus',
            className: 'btn btn-primary',
            onClick: () => openTaskDialog({}),
          }),
          createButton({ label: '查看全部', className: 'btn btn-ghost', onClick: () => setTaskFilter('all') }),
        ];
      }
    } else if (activeFilter === 'done') {
      title = '还没有已完成的待办';
      text = '完成一件小事后，它会带着安静的划痕出现在这里。';
      emptyImage = 'SQ16';
      actions = [
        createButton({ label: '查看未完成', className: 'btn btn-ghost', onClick: () => setTaskFilter('open') }),
      ];
    }

    panelBody = emptyState({ variant: 'tasks', title, text, actions, image: emptyImage });
  } else {
    const list = h('ul', { class: 'task-list task-list--full' });
    const hasOpen = filtered.some((task) => !task.done);
    let dividerAdded = false;
    for (const task of filtered) {
      if (task.done && hasOpen && !dividerAdded) {
        list.appendChild(
          h('li', { class: 'task-divider', 'aria-hidden': 'true' }, h('span', { text: '已完成' }))
        );
        dividerAdded = true;
      }
      list.appendChild(buildTaskItem(task, { context: 'tasks' }));
    }
    panelBody = list;
  }

  const panel = h('section', { class: 'tasks-panel', 'aria-label': '待办列表' }, panelBody);
  return h('div', { class: 'view tasks-view' }, pageHead, toolbar, overdueBanner, panel);
}

/* ------------------------------------------------------------------ */
/* 待办操作                                                             */
/* ------------------------------------------------------------------ */

function refocusTaskCheckbox(taskId, fallbackSelector) {
  window.requestAnimationFrame(() => {
    const row = document.querySelector(`.task-item[data-task-id="${cssEscape(taskId)}"]`);
    const target = row
      ? row.querySelector('.task-check')
      : fallbackSelector
        ? document.querySelector(fallbackSelector)
        : null;
    if (target && typeof target.focus === 'function') target.focus();
  });
}

function handleToggleTask(id, checked, options = {}) {
  const task = state.tasks.find((item) => item.id === id);
  if (!task) return;
  if (Boolean(task.done) === Boolean(checked)) return;
  task.done = Boolean(checked);
  persist();
  refreshAfterDataChange();
  const fallback =
    options.context === 'tasks'
      ? '.filter-tab[aria-pressed="true"]'
      : options.context === 'calendar'
        ? '.cal-cell.is-selected'
        : '#quick-task-input';
  refocusTaskCheckbox(id, fallback);
  toast(checked ? '待办已完成' : '已恢复为未完成', 'success', { duration: 1600 });
}

function deleteTaskById(id) {
  const task = state.tasks.find((item) => item.id === id);
  if (!task) return;
  state.tasks = state.tasks.filter((item) => item.id !== id);
  persist();
  refreshAfterDataChange();
  toast(`已删除待办「${task.title}」`, 'info');
}

function handleQuickAddTask(rawTitle, dueDate) {
  const result = validateTaskInput({ title: rawTitle, dueDate, priority: 'medium' });
  if (!result.ok) {
    toast(result.errors.title || result.errors.dueDate || '请填写待办标题', 'error');
    focusSoon('#quick-task-input');
    return;
  }
  const task = {
    id: createId('task'),
    title: result.value.title,
    dueDate: result.value.dueDate,
    priority: result.value.priority,
    done: false,
    createdAt: new Date().toISOString(),
  };
  state.tasks = [...state.tasks, task];
  persist();
  refreshAfterDataChange();
  focusSoon('#quick-task-input');
  toast('已添加待办', 'success', { duration: 1800 });
}

function clearTaskErrors() {
  const pairs = [
    ['task-title-error', 'task-title'],
    ['task-due-error', 'task-due'],
  ];
  for (const [errorId, inputId] of pairs) {
    const errEl = $(`#${errorId}`);
    if (errEl) {
      errEl.textContent = '';
      errEl.hidden = true;
    }
    const input = $(`#${inputId}`);
    if (input) input.removeAttribute('aria-invalid');
  }
  const priorityError = $('#task-priority-error');
  if (priorityError) {
    priorityError.textContent = '';
    priorityError.hidden = true;
  }
  const formError = $('#task-form-error');
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
}

function applyTaskErrors(errors = {}) {
  clearTaskErrors();
  if (errors.title) {
    const err = $('#task-title-error');
    const input = $('#task-title');
    if (err) {
      err.textContent = errors.title;
      err.hidden = false;
    }
    if (input) input.setAttribute('aria-invalid', 'true');
  }
  if (errors.dueDate) {
    const err = $('#task-due-error');
    const input = $('#task-due');
    if (err) {
      err.textContent = errors.dueDate;
      err.hidden = false;
    }
    if (input) input.setAttribute('aria-invalid', 'true');
  }
  if (errors.priority) {
    const err = $('#task-priority-error');
    if (err) {
      err.textContent = errors.priority;
      err.hidden = false;
    }
  }
}

function openTaskDialog({ task = null } = {}) {
  flushNoteSaveIfNeeded();
  const form = $('#task-form');
  if (!form) return;
  form.reset();
  clearTaskErrors();

  taskDialogState = { mode: task ? 'edit' : 'create', taskId: task ? task.id : null };
  const titleEl = $('#task-dialog-title');
  const submitEl = $('#task-submit');
  if (titleEl) titleEl.textContent = task ? '编辑待办' : '新增待办';
  if (submitEl) submitEl.textContent = task ? '保存修改' : '保存待办';

  $('#task-title').value = task ? task.title : '';
  $('#task-due').value = task ? task.dueDate || '' : knownToday;

  const priority = task && PRIORITY_LABELS[task.priority] ? task.priority : 'medium';
  const radio = form.querySelector(`input[name="priority"][value="${priority}"]`);
  if (radio) radio.checked = true;

  const dialog = $('#task-dialog');
  if (dialog && !dialog.open) dialog.showModal();
  window.setTimeout(() => $('#task-title')?.focus(), 0);
}

function handleTaskFormInput(event) {
  const target = event.target;
  if (!target) return;
  if (target.id === 'task-title') hideFieldError('task-title-error', target);
  else if (target.id === 'task-due') hideFieldError('task-due-error', target);
  else if (target.name === 'priority') {
    const err = $('#task-priority-error');
    if (err) {
      err.hidden = true;
      err.textContent = '';
    }
  }
}

function handleTaskSubmit(event) {
  event.preventDefault();
  const form = $('#task-form');
  const priorityEl = form.querySelector('input[name="priority"]:checked');
  const result = validateTaskInput({
    title: $('#task-title').value,
    dueDate: $('#task-due').value.trim(),
    priority: priorityEl ? priorityEl.value : '',
  });
  applyTaskErrors(result.errors);
  if (!result.ok) {
    if (result.errors.title) $('#task-title')?.focus();
    else if (result.errors.dueDate) $('#task-due')?.focus();
    else if (result.errors.priority) {
      const selected = form.querySelector('input[name="priority"]:checked') || form.querySelector('input[name="priority"]');
      selected?.focus();
    }
    return;
  }

  const dialog = $('#task-dialog');
  if (taskDialogState.mode === 'edit') {
    const id = taskDialogState.taskId;
    if (!state.tasks.some((item) => item.id === id)) {
      closeDialog(dialog);
      toast('该待办已不存在，可能已被删除。', 'error');
      refreshAfterDataChange();
      return;
    }
    state.tasks = state.tasks.map((item) => (item.id === id ? { ...item, ...result.value } : item));
    persist();
    closeDialog(dialog);
    refreshAfterDataChange();
    toast('待办已更新', 'success');
  } else {
    const newTask = {
      id: createId('task'),
      ...result.value,
      done: false,
      createdAt: new Date().toISOString(),
    };
    state.tasks = [...state.tasks, newTask];
    persist();
    closeDialog(dialog);
    refreshAfterDataChange();
    toast('已添加待办', 'success');
  }
}

/* ------------------------------------------------------------------ */
/* 日程操作                                                             */
/* ------------------------------------------------------------------ */

function deleteEventById(id) {
  const event = state.events.find((item) => item.id === id);
  if (!event) return;
  state.events = deleteEvent(state.events, id);
  persist();
  refreshAfterDataChange();
  toast(`已删除日程「${event.title}」`, 'info');
}

function suggestEventTimes(dateStr) {
  if (dateStr === knownToday) {
    const now = new Date();
    let startMin = Math.ceil((now.getHours() * 60 + now.getMinutes() + 20) / 30) * 30;
    if (startMin < 8 * 60) startMin = 9 * 60;
    if (startMin > 21 * 60) startMin = 20 * 60;
    const endMin = Math.min(startMin + 60, 23 * 60 + 59);
    return { start: minutesToTime(startMin), end: minutesToTime(endMin) };
  }
  return { start: '09:00', end: '10:00' };
}

function clearEventErrors() {
  for (const key of Object.keys(EVENT_FIELD_IDS)) {
    const errEl = $(`#event-${key}-error`);
    if (errEl) {
      errEl.textContent = '';
      errEl.hidden = true;
    }
    const input = $(`#${EVENT_FIELD_IDS[key]}`);
    if (input) input.removeAttribute('aria-invalid');
  }
  const formError = $('#event-form-error');
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
  const hint = $('#event-conflict-hint');
  if (hint) {
    hint.textContent = '';
    hint.hidden = true;
  }
}

function applyEventErrors(errors = {}) {
  clearEventErrors();
  for (const key of Object.keys(EVENT_FIELD_IDS)) {
    const message = errors[key];
    if (!message) continue;
    const errEl = $(`#event-${key}-error`);
    const input = $(`#${EVENT_FIELD_IDS[key]}`);
    if (errEl) {
      errEl.textContent = message;
      errEl.hidden = false;
    }
    if (input) input.setAttribute('aria-invalid', 'true');
  }
}

function openEventDialog({ event = null, date = null } = {}) {
  flushNoteSaveIfNeeded();
  const form = $('#event-form');
  if (!form) return;
  form.reset();
  clearEventErrors();

  eventDialogState = { mode: event ? 'edit' : 'create', eventId: event ? event.id : null };
  const titleEl = $('#event-dialog-title');
  const submitEl = $('#event-submit');
  if (titleEl) titleEl.textContent = event ? '编辑日程' : '新增日程';
  if (submitEl) submitEl.textContent = event ? '保存修改' : '保存日程';

  if (event) {
    $('#event-title').value = event.title || '';
    $('#event-date').value = isValidDateStr(event.date) ? event.date : knownToday;
    $('#event-start').value = event.start || '09:00';
    $('#event-end').value = event.end || '10:00';
    $('#event-category').value = CATEGORY_IDS.includes(event.category) ? event.category : 'other';
    $('#event-location').value = event.location || '';
    $('#event-note').value = event.note || '';
  } else {
    const targetDate = isValidDateStr(date) ? date : getContextDate();
    const times = suggestEventTimes(targetDate);
    $('#event-title').value = '';
    $('#event-date').value = targetDate;
    $('#event-start').value = times.start;
    $('#event-end').value = times.end;
    $('#event-category').value = 'work';
    $('#event-location').value = '';
    $('#event-note').value = '';
  }

  updateEventConflictHint();
  const dialog = $('#event-dialog');
  if (dialog && !dialog.open) dialog.showModal();
  window.setTimeout(() => $('#event-title')?.focus(), 0);
}

function updateEventConflictHint() {
  const hint = $('#event-conflict-hint');
  if (!hint) return;
  const date = $('#event-date')?.value || '';
  const start = $('#event-start')?.value || '';
  const end = $('#event-end')?.value || '';
  const startMin = timeToMinutes(start);
  const endMin = timeToMinutes(end);
  if (!isValidDateStr(date) || startMin === null || endMin === null || endMin <= startMin) {
    hint.hidden = true;
    hint.textContent = '';
    return;
  }
  const excludeId = eventDialogState.mode === 'edit' ? eventDialogState.eventId : null;
  const overlapping = findOverlappingEvents(state.events, { date, start, end }, excludeId);
  if (overlapping.length === 0) {
    hint.hidden = true;
    hint.textContent = '';
    return;
  }
  const names = overlapping
    .slice(0, 2)
    .map((item) => `「${item.title}」${formatTimeRange(item.start, item.end)}`)
    .join('、');
  hint.textContent = `与已有日程时间重叠：${names}${
    overlapping.length > 2 ? ` 等 ${overlapping.length} 项` : ''
  }。仍可保存，请确认安排。`;
  hint.hidden = false;
}

function applySavedEventDate(date) {
  if (!isValidDateStr(date)) return;
  if (ui.view === 'today') {
    ui.todayDate = date;
  } else if (ui.view === 'calendar') {
    const ym = getYearMonth(date);
    ui.calendar.selectedDate = date;
    if (ym) {
      ui.calendar.year = ym.year;
      ui.calendar.month = ym.month;
    }
  }
}

function handleEventFormInput(event) {
  const target = event.target;
  if (!target || !target.id) return;
  const key = Object.keys(EVENT_FIELD_IDS).find((name) => target.id === `event-${name}`);
  if (key) hideFieldError(`event-${key}-error`, target);
  if (
    target.id === 'event-date' ||
    target.id === 'event-start' ||
    target.id === 'event-end' ||
    target.id === 'event-category'
  ) {
    updateEventConflictHint();
  }
}

function handleEventSubmit(event) {
  event.preventDefault();
  const payload = {
    title: $('#event-title').value,
    date: $('#event-date').value,
    start: $('#event-start').value,
    end: $('#event-end').value,
    category: $('#event-category').value,
    location: $('#event-location').value,
    note: $('#event-note').value,
  };
  const result = validateEventInput(payload);
  applyEventErrors(result.errors);
  if (!result.ok) {
    const firstKey = EVENT_ERROR_ORDER.find((key) => result.errors[key]);
    if (firstKey) $(`#${EVENT_FIELD_IDS[firstKey]}`)?.focus();
    return;
  }

  const dialog = $('#event-dialog');
  const value = result.value;

  if (eventDialogState.mode === 'edit') {
    const id = eventDialogState.eventId;
    if (!state.events.some((item) => item.id === id)) {
      closeDialog(dialog);
      toast('该日程已不存在，可能已被删除。', 'error');
      refreshAfterDataChange();
      return;
    }
    const overlaps = findOverlappingEvents(state.events, { ...value, id }, id);
    state.events = updateEvent(state.events, id, value);
    persist();
    closeDialog(dialog);
    applySavedEventDate(value.date);
    refreshAfterDataChange();
    toast(
      overlaps.length > 0 ? `日程已更新（与「${overlaps[0].title}」时间重叠）` : '日程已更新',
      overlaps.length > 0 ? 'info' : 'success'
    );
  } else {
    const newEvent = { id: createId('evt'), ...value };
    const overlaps = findOverlappingEvents(state.events, newEvent);
    state.events = [...state.events, newEvent];
    persist();
    closeDialog(dialog);
    applySavedEventDate(value.date);
    refreshAfterDataChange();
    toast(
      overlaps.length > 0 ? `已添加日程（与「${overlaps[0].title}」时间重叠）` : '已添加日程',
      overlaps.length > 0 ? 'info' : 'success'
    );
  }
}

/* ------------------------------------------------------------------ */
/* 表单字段错误辅助                                                     */
/* ------------------------------------------------------------------ */

function hideFieldError(errorId, input) {
  const errEl = $(`#${errorId}`);
  if (errEl) {
    errEl.textContent = '';
    errEl.hidden = true;
  }
  if (input) input.removeAttribute('aria-invalid');
}

function closeDialog(dialog) {
  if (!dialog) return;
  if (dialog.open) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
}

/* ------------------------------------------------------------------ */
/* 随记视图                                                             */
/* ------------------------------------------------------------------ */

function setNoteStatus(stateName, label) {
  const statusEl = $('#note-status');
  if (!statusEl) return;
  statusEl.dataset.state = stateName;
  const textEl = $('#note-status-text');
  if (textEl) textEl.textContent = label;
  const useEl = $('#note-status-icon');
  if (useEl) {
    const iconName = stateName === 'saved' ? 'circle-check' : stateName === 'saving' ? 'clock' : 'alert';
    setUseIcon(useEl, iconName);
  }
}

function commitNoteSave() {
  if (noteSaveTimer) {
    window.clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  if (!noteDirty || !noteSaveDate) return;
  const saved = persist();
  if (saved) {
    noteDirty = false;
    setNoteStatus('saved', '已保存');
    refreshNotesHistoryBody();
  } else {
    setNoteStatus('error', '保存失败');
  }
}

function flushNoteSave() {
  if (noteSaveTimer) {
    window.clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  if (noteDirty) commitNoteSave();
}

function flushNoteSaveIfNeeded() {
  if (noteDirty || noteSaveTimer) flushNoteSave();
}

function cancelPendingNoteSave() {
  if (noteSaveTimer) {
    window.clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  noteDirty = false;
  noteSaveDate = null;
}

function handleNoteInput(event) {
  if (!noteSaveDate || event.target.id !== 'note-editor') return;
  let raw = event.target.value;
  if (raw.length > LIMITS.noteText) raw = raw.slice(0, LIMITS.noteText);
  const normalized = raw.replace(/\r\n?/g, '\n');
  if (normalized !== event.target.value) event.target.value = normalized;

  const key = noteSaveDate;
  if (normalized.trim()) state.notes[key] = normalized;
  else delete state.notes[key];

  noteDirty = true;
  setNoteStatus('saving', '保存中…');
  const countEl = $('#note-count');
  if (countEl) countEl.textContent = `${countNoteChars(normalized)} 字`;

  if (noteSaveTimer) window.clearTimeout(noteSaveTimer);
  noteSaveTimer = window.setTimeout(() => {
    noteSaveTimer = null;
    commitNoteSave();
  }, NOTE_SAVE_DELAY);
}

function changeNotesDate(date, focusSelector) {
  if (!isValidDateStr(date)) return;
  flushNoteSave();
  ui.notesDate = date;
  renderCurrentView();
  if (focusSelector) focusSoon(focusSelector);
}

/** 返回按日期从新到旧排列的全部非空随记。 */
function sortedNoteEntries() {
  return Object.entries(state.notes)
    .filter(
      ([noteDate, value]) =>
        isValidDateStr(noteDate) && typeof value === 'string' && value.trim().length > 0
    )
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
}

/** 生成归档卡片中的单段摘要，避免把超长正文全部放进 DOM。 */
function noteHistoryPreview(value, maxLength = 180) {
  const compact = value.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength).trimEnd()}…`;
}

function clearNotesHistorySearch() {
  ui.notesHistoryQuery = '';
  const input = $('#notes-history-search');
  if (input) {
    input.value = '';
    if (typeof input.focus === 'function') input.focus();
  }
  const clearBtn = $('#notes-history-clear');
  if (clearBtn) clearBtn.hidden = true;
  renderNotesHistoryBody();
}

function buildNoteHistoryCard(noteDate, value) {
  const parts = getDateParts(noteDate) || getDateParts(knownToday);
  const isCurrent = noteDate === ui.notesDate;
  const relative = relativeDayLabel(noteDate, knownToday);
  const showRelative =
    !isCurrent && ['今天', '明天', '后天', '昨天', '前天'].includes(relative);
  const classes = ['note-history-card'];
  if (isCurrent) classes.push('is-current');

  return h(
    'button',
    {
      type: 'button',
      class: classes.join(' '),
      dataset: { noteDate },
      'aria-label': `打开 ${formatMonthDay(noteDate, { withYear: true })} 的随记${isCurrent ? '（当前）' : ''}`,
      onclick: () => {
        closeNotesArchive();
        if (noteDate === ui.notesDate) {
          focusSoon('#note-editor');
          return;
        }
        changeNotesDate(noteDate, '#note-editor');
      },
    },
    h(
      'span',
      { class: 'note-history-card-head' },
      h('span', {
        class: 'note-history-day',
        'aria-hidden': 'true',
        text: String(parts.day).padStart(2, '0'),
      }),
      h(
        'span',
        { class: 'note-history-meta' },
        h('span', { class: 'note-history-weekday', text: getWeekdayName(noteDate) }),
        showRelative ? h('span', { class: 'note-history-rel', text: relative }) : null
      ),
      isCurrent ? h('span', { class: 'note-history-current', text: '当前' }) : null
    ),
    h('span', { class: 'note-history-excerpt', text: noteHistoryPreview(value) }),
    h(
      'span',
      { class: 'note-history-foot' },
      h('span', { class: 'note-history-count', text: `${countNoteChars(value)} 字` }),
      h('span', { class: 'note-history-open' }, '打开随记', icon('arrow-right'))
    )
  );
}

/** 渲染“全部随记”归档：按年月分组，支持按日期、星期与内容多关键词过滤。 */
function renderNotesHistoryBody() {
  const body = $('#notes-history-body');
  if (!body) return;
  const entries = sortedNoteEntries();
  const query = ui.notesHistoryQuery.trim();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible =
    terms.length === 0
      ? entries
      : entries.filter(([noteDate, value]) => {
          const parts = getDateParts(noteDate);
          const dateLabel = parts
            ? `${parts.year}年${parts.month}月${parts.day}日 ${getWeekdayName(noteDate)}`
            : '';
          const haystack = `${noteDate} ${dateLabel} ${value}`.toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });

  const countEl = $('#notes-history-count');
  if (countEl) countEl.textContent = query ? `找到 ${visible.length} 篇` : `共 ${entries.length} 篇`;
  const clearBtn = $('#notes-history-clear');
  if (clearBtn) clearBtn.hidden = query.length === 0;

  if (entries.length === 0) {
    body.replaceChildren(
      emptyState({
        variant: 'notes',
        title: '还没有历史随记',
        text: '写下第一篇随记后，它会安静地收在这里，随时可以回来翻看。',
        image: 'SQ14',
        compact: true,
      })
    );
    return;
  }

  if (visible.length === 0) {
    body.replaceChildren(
      emptyState({
        variant: 'notes',
        title: '没有找到匹配的随记',
        text: '换一个日期或关键词再试试。',
        image: 'SQ2',
        actions: [
          createButton({
            label: '清空搜索',
            className: 'btn btn-ghost btn-sm',
            onClick: clearNotesHistorySearch,
          }),
        ],
        compact: true,
      })
    );
    return;
  }

  const groups = [];
  const groupMap = new Map();
  for (const [noteDate, value] of visible) {
    const parts = getDateParts(noteDate);
    if (!parts) continue;
    const key = `${parts.year}-${String(parts.month).padStart(2, '0')}`;
    let group = groupMap.get(key);
    if (!group) {
      group = { year: parts.year, month: parts.month, items: [] };
      groupMap.set(key, group);
      groups.push(group);
    }
    group.items.push([noteDate, value]);
  }

  body.replaceChildren(
    ...groups.map((group) =>
      h(
        'section',
        {
          class: 'note-history-group',
          'aria-label': `${group.year}年${group.month}月的历史随记`,
        },
        h(
          'div',
          { class: 'note-history-month' },
          h('h3', {
            class: 'note-history-month-title',
            text: `${group.year}年${group.month}月`,
          }),
          h('span', { class: 'note-history-month-count', text: `${group.items.length} 篇` })
        ),
        h(
          'div',
          { class: 'note-history-grid' },
          group.items.map(([noteDate, value]) => buildNoteHistoryCard(noteDate, value))
        )
      )
    )
  );
}

function updateNotesArchiveButtonCount() {
  const countEl = $('#notes-archive-button-count');
  if (countEl) countEl.textContent = String(sortedNoteEntries().length);
}

function openNotesArchive() {
  const dialog = $('#notes-archive-dialog');
  if (!dialog) return;
  const searchInput = $('#notes-history-search');
  if (searchInput) searchInput.value = ui.notesHistoryQuery;
  renderNotesHistoryBody();
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  if (searchInput && !window.matchMedia('(max-width: 820px)').matches) {
    window.requestAnimationFrame(() => searchInput.focus());
  }
}

function closeNotesArchive() {
  const dialog = $('#notes-archive-dialog');
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  else dialog.removeAttribute('open');
}

function refreshNotesHistoryBody() {
  updateNotesArchiveButtonCount();
  if (ui.view === 'notes') renderNotesHistoryBody();
}

function bindNotesArchiveEvents() {
  const dialog = $('#notes-archive-dialog');
  const searchInput = $('#notes-history-search');
  const clearBtn = $('#notes-history-clear');
  if (!dialog || !searchInput || !clearBtn) return;

  searchInput.addEventListener('input', () => {
    ui.notesHistoryQuery = searchInput.value;
    clearBtn.hidden = searchInput.value.length === 0;
    renderNotesHistoryBody();
  });
  clearBtn.addEventListener('click', clearNotesHistorySearch);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeNotesArchive();
  });
  dialog.addEventListener('close', () => {
    ui.notesHistoryQuery = '';
    searchInput.value = '';
    clearBtn.hidden = true;
    renderNotesHistoryBody();
    const trigger = $('#open-notes-archive');
    if (trigger && document.activeElement === document.body) trigger.focus();
  });
}

function renderNotesView() {
  const date = ui.notesDate;
  const parts = getDateParts(date) || getDateParts(knownToday);
  const text = typeof state.notes[date] === 'string' ? state.notes[date] : '';
  if (noteSaveTimer) {
    window.clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  noteDirty = false;
  noteSaveDate = date;

  const isToday = date === knownToday;
  const chars = countNoteChars(text);

  const dateSwitcher = h(
    'div',
    { class: 'date-switcher', role: 'group', 'aria-label': '切换随记日期' },
    h(
      'button',
      {
        type: 'button',
        id: 'note-prev',
        class: 'switch-btn',
        'aria-label': '写前一天',
        title: '前一天',
        onclick: () => changeNotesDate(addDays(date, -1), '#note-prev'),
      },
      icon('chev-left')
    ),
    h(
      'button',
      {
        type: 'button',
        id: 'note-today',
        class: 'switch-today',
        disabled: isToday,
        'aria-label': '回到今天',
        onclick: () => changeNotesDate(knownToday, '#note-editor'),
      },
      '回到今天'
    ),
    h(
      'button',
      {
        type: 'button',
        id: 'note-next',
        class: 'switch-btn',
        'aria-label': '写后一天',
        title: '后一天',
        onclick: () => changeNotesDate(addDays(date, 1), '#note-next'),
      },
      icon('chev-right')
    ),
    buildDateJumpPicker({
      prefix: 'note',
      selectedDate: date,
      onSelect: (nextDate) => changeNotesDate(nextDate, '#note-date-toggle'),
    })
  );

  const pageHead = h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      { class: 'page-head-copy' },
      h('p', { class: 'eyebrow', text: 'NOTES' }),
      h('h1', { class: 'page-title', text: '随记' })
    ),
    h('div', { class: 'page-actions' }, dateSwitcher)
  );

  const statusEl = h(
    'span',
    {
      id: 'note-status',
      class: 'note-status',
      role: 'status',
      'aria-live': 'polite',
      dataset: { state: 'saved' },
    },
    iconWithUseId('circle-check', 'note-status-icon'),
    h('span', { id: 'note-status-text', text: '已保存' })
  );

  const archiveButton = h(
    'button',
    {
      type: 'button',
      id: 'open-notes-archive',
      class: 'btn btn-ghost btn-sm note-archive-button',
      'aria-haspopup': 'dialog',
      'aria-label': '打开全部随记',
      title: '查看全部随记',
      onclick: openNotesArchive,
    },
    icon('note'),
    h('span', { text: '全部随记' }),
    h('span', {
      class: 'note-archive-count',
      id: 'notes-archive-button-count',
      text: String(sortedNoteEntries().length),
    })
  );

  const sheetActions = h('div', { class: 'note-sheet-actions' }, archiveButton, statusEl);

  const sheetHead = h(
    'div',
    { class: 'note-sheet-head' },
    h(
      'div',
      { class: 'note-date' },
      h('span', {
        class: 'note-day',
        'aria-hidden': 'true',
        text: String(parts.day).padStart(2, '0'),
      }),
      h(
        'div',
        { class: 'note-date-meta' },
        h('span', { class: 'note-date-main', text: `${parts.month}月 · ${getWeekdayName(date)}` }),
        h(
          'span',
          { class: 'note-date-sub' },
          h('span', { text: `${parts.year}年` }),
          h('span', { 'aria-hidden': 'true', text: '·' }),
          h('span', { text: relativeDayLabel(date, knownToday) })
        )
      )
    ),
    sheetActions
  );

  const editor = h('textarea', {
    id: 'note-editor',
    class: 'note-editor',
    rows: 12,
    maxlength: LIMITS.noteText,
    placeholder: '在这一页写下今天的心情、想法，或一件值得记住的小事…',
    'aria-label': `${formatMonthDay(date, { withYear: true })} 随记内容`,
    spellcheck: 'false',
  });
  editor.value = text;
  editor.addEventListener('input', handleNoteInput);

  const sheetFoot = h(
    'div',
    { class: 'note-foot' },
    h('span', { text: '随写随存 · 切换日期或视图前会先写入本地' }),
    h('span', { id: 'note-count', class: 'note-count', text: `${chars} 字` })
  );

  const sheet = h(
    'section',
    { class: 'note-sheet', 'aria-label': `${formatMonthDay(date, { withYear: true })} 随记` },
    sheetHead,
    editor,
    sheetFoot
  );

  return h('div', { class: 'view notes-view' }, pageHead, sheet);
}

/* ------------------------------------------------------------------ */
/* 专注计时器                                                           */
/* ------------------------------------------------------------------ */

function focusStartInterval() {
  if (focusTimer.intervalId) window.clearInterval(focusTimer.intervalId);
  focusTimer.intervalId = window.setInterval(focusTick, 250);
}

function focusTick() {
  if (focusTimer.phase !== 'running') return;
  const remaining = focusTimer.endAt - Date.now();
  if (remaining <= 0) {
    focusTimer.remainingMs = 0;
    completeFocusSession();
    return;
  }
  focusTimer.remainingMs = remaining;
  focusRender();
}

function startFocusTimer() {
  const minutes = FOCUS_DURATIONS.includes(state.settings.focusDuration)
    ? state.settings.focusDuration
    : 25;
  focusTimer.minutes = minutes;
  focusTimer.totalMs = minutes * 60 * 1000;
  focusTimer.remainingMs = focusTimer.totalMs;
  focusTimer.endAt = Date.now() + focusTimer.totalMs;
  focusTimer.phase = 'running';
  focusStartInterval();
  focusRender();
}

function pauseFocusTimer() {
  if (focusTimer.phase !== 'running') return;
  focusTimer.remainingMs = Math.max(0, focusTimer.endAt - Date.now());
  if (focusTimer.intervalId) {
    window.clearInterval(focusTimer.intervalId);
    focusTimer.intervalId = null;
  }
  focusTimer.phase = 'paused';
  focusRender();
}

function resumeFocusTimer() {
  if (focusTimer.phase !== 'paused') return;
  focusTimer.endAt = Date.now() + focusTimer.remainingMs;
  focusTimer.phase = 'running';
  focusStartInterval();
  focusRender();
}

function resetFocusTimer() {
  if (focusTimer.intervalId) {
    window.clearInterval(focusTimer.intervalId);
    focusTimer.intervalId = null;
  }
  const minutes = FOCUS_DURATIONS.includes(state.settings.focusDuration)
    ? state.settings.focusDuration
    : 25;
  focusTimer.phase = 'idle';
  focusTimer.minutes = minutes;
  focusTimer.totalMs = minutes * 60 * 1000;
  focusTimer.remainingMs = focusTimer.totalMs;
  focusTimer.endAt = 0;
  focusRender();
}

function completeFocusSession() {
  if (focusTimer.intervalId) {
    window.clearInterval(focusTimer.intervalId);
    focusTimer.intervalId = null;
  }
  const minutes = focusTimer.minutes;
  const date = todayStr(new Date());
  recordFocusSession(state, date, minutes);
  const saved = persist();

  const pref = FOCUS_DURATIONS.includes(state.settings.focusDuration)
    ? state.settings.focusDuration
    : 25;
  focusTimer.phase = 'idle';
  focusTimer.endAt = 0;
  focusTimer.minutes = pref;
  focusTimer.totalMs = pref * 60 * 1000;
  focusTimer.remainingMs = focusTimer.totalMs;
  focusRender();

  const card = $('#focus-card');
  if (card) {
    card.classList.remove('is-complete');
    void card.offsetWidth;
    card.classList.add('is-complete');
    window.setTimeout(() => card.classList.remove('is-complete'), 900);
  }
  updateWorkbench();
  if (saved) {
    toast(`专注完成！${minutes} 分钟已计入今日`, 'success', {
      duration: 4500,
      image: 'SQ12',
    });
  } else {
    toast('专注完成，但本地保存失败，请及时导出备份。', 'error', { duration: 6000 });
  }
}

function toggleFocusTimer() {
  if (focusTimer.phase === 'idle') startFocusTimer();
  else if (focusTimer.phase === 'running') pauseFocusTimer();
  else resumeFocusTimer();
}

function setFocusDuration(minutes) {
  if (!FOCUS_DURATIONS.includes(minutes)) return;
  if (focusTimer.phase !== 'idle') {
    focusRender();
    return;
  }
  if (state.settings.focusDuration !== minutes) {
    state.settings.focusDuration = minutes;
    persist();
  }
  focusTimer.minutes = minutes;
  focusTimer.totalMs = minutes * 60 * 1000;
  focusTimer.remainingMs = focusTimer.totalMs;
  focusTimer.endAt = 0;
  focusRender();
}

function focusResetFromSettings() {
  if (focusTimer.intervalId) {
    window.clearInterval(focusTimer.intervalId);
    focusTimer.intervalId = null;
  }
  const minutes = FOCUS_DURATIONS.includes(state.settings.focusDuration)
    ? state.settings.focusDuration
    : 25;
  focusTimer.phase = 'idle';
  focusTimer.minutes = minutes;
  focusTimer.totalMs = minutes * 60 * 1000;
  focusTimer.remainingMs = focusTimer.totalMs;
  focusTimer.endAt = 0;
  focusRender();
}

function focusInit() {
  const ring = $('#focus-ring-progress');
  if (ring) {
    ring.setAttribute('stroke-dasharray', `${FOCUS_RING_CIRCUMFERENCE} ${FOCUS_RING_CIRCUMFERENCE}`);
    ring.setAttribute('stroke-dashoffset', '0');
  }
  focusRender();
}

function focusRender() {
  const card = $('#focus-card');
  if (!card) return;
  card.dataset.phase = focusTimer.phase;
  const locked = focusTimer.phase !== 'idle';
  const mascotEl = $('#focus-mascot');
  if (mascotEl) mascotEl.hidden = focusTimer.phase !== 'running';

  const statusEl = $('#focus-status-label');
  if (statusEl) {
    statusEl.textContent =
      focusTimer.phase === 'running' ? '专注中' : focusTimer.phase === 'paused' ? '已暂停' : '准备开始';
  }

  const timeEl = $('#focus-time');
  if (timeEl) {
    timeEl.textContent = formatClock(Math.ceil(Math.max(0, focusTimer.remainingMs) / 1000));
  }

  const captionEl = $('#focus-caption');
  if (captionEl) {
    captionEl.textContent =
      focusTimer.phase === 'running' ? '专注中' : focusTimer.phase === 'paused' ? '已暂停' : '分钟专注';
  }

  const ring = $('#focus-ring-progress');
  if (ring) {
    const ratio =
      focusTimer.totalMs > 0
        ? Math.min(1, Math.max(0, focusTimer.remainingMs / focusTimer.totalMs))
        : 0;
    ring.setAttribute('stroke-dasharray', `${FOCUS_RING_CIRCUMFERENCE} ${FOCUS_RING_CIRCUMFERENCE}`);
    ring.setAttribute('stroke-dashoffset', String(FOCUS_RING_CIRCUMFERENCE * (1 - ratio)));
  }

  $all('#focus-durations [data-minutes]').forEach((btn) => {
    const minutes = Number(btn.dataset.minutes);
    btn.setAttribute('aria-pressed', minutes === focusTimer.minutes ? 'true' : 'false');
    btn.disabled = locked;
  });

  const toggle = $('#focus-toggle');
  if (toggle) {
    const action = focusTimer.phase === 'running' ? 'pause' : focusTimer.phase === 'paused' ? 'resume' : 'start';
    const labelText = action === 'pause' ? '暂停' : action === 'resume' ? '继续' : '开始';
    const ariaLabel = action === 'pause' ? '暂停专注' : action === 'resume' ? '继续专注' : '开始专注';
    const iconName = action === 'pause' ? 'pause' : 'play';
    const labelEl = $('#focus-toggle-label');
    if (labelEl) labelEl.textContent = labelText;
    toggle.setAttribute('aria-label', ariaLabel);
    setUseIcon($('#focus-toggle-icon'), iconName);
  }

  const resetBtn = $('#focus-reset');
  if (resetBtn) resetBtn.disabled = !locked;

  const hintEl = $('#focus-hint');
  if (hintEl) {
    hintEl.textContent =
      focusTimer.phase === 'running'
        ? '专注中，倒计时不会因切换页面而中断。'
        : focusTimer.phase === 'paused'
          ? '已暂停，点击“继续”完成这段专注；重置后可切换时长。'
          : '选择时长，开始一段不被打扰的时间。';
  }

  syncSettingsUI();
}

/* ------------------------------------------------------------------ */
/* 右侧工作台：小结、即将到来、导航徽标                                   */
/* ------------------------------------------------------------------ */

function updateSummary() {
  const summary = getDaySummary(state, knownToday);
  const week = getWeekStats(state, knownToday);

  const eventsEl = $('#summary-events');
  if (eventsEl) eventsEl.textContent = String(summary.eventsCount);
  const tasksEl = $('#summary-tasks');
  if (tasksEl) tasksEl.textContent = `${summary.tasksDone} / ${summary.tasksTotal}`;
  const focusEl = $('#summary-focus');
  if (focusEl) focusEl.textContent = String(summary.focusMinutes);
  const rateEl = $('#summary-rate');
  if (rateEl) rateEl.textContent = `${summary.completionRate}%`;

  const fill = $('#summary-progress-fill');
  if (fill) fill.style.width = `${summary.completionRate}%`;
  const progress = $('#summary-progress');
  if (progress) progress.setAttribute('aria-valuenow', String(summary.completionRate));

  const rateNote = $('#summary-rate-note');
  if (rateNote) {
    let note = '今天暂无到期待办';
    if (summary.tasksTotal > 0) {
      note =
        summary.tasksOpen === 0
          ? `到期的 ${summary.tasksTotal} 项待办已全部完成。`
          : `还有 ${summary.tasksOpen} 项到期待办，慢慢来。`;
    }
    rateNote.textContent = note;
  }

  const weekEl = $('#summary-week');
  if (weekEl) {
    weekEl.textContent =
      week.weekStart && week.weekEnd
        ? `本周（${formatMonthDay(week.weekStart)} – ${formatMonthDay(week.weekEnd)}）：${week.eventsCount} 项日程 · 待办 ${week.taskDone}/${week.taskTotal} · 专注 ${week.focusMinutes} 分钟（${week.focusSessions} 次）`
        : '本周暂无统计';
  }

  const dateEl = $('#summary-date');
  if (dateEl) dateEl.textContent = `${formatMonthDay(knownToday)} · ${weekdayShortCN(knownToday)}`;
}

function updateNavBadge() {
  const openCount = state.tasks.filter((task) => task && !task.done).length;
  const badge = $('#nav-task-badge');
  if (!badge) return;
  if (openCount > 0) {
    badge.hidden = false;
    badge.textContent = openCount > 99 ? '99+' : String(openCount);
    badge.setAttribute('aria-label', `${openCount} 项未完成待办`);
  } else {
    badge.hidden = true;
    badge.textContent = '';
    badge.removeAttribute('aria-label');
  }
}

function jumpToDate(date) {
  if (!isValidDateStr(date)) return;
  if (!isViewAvailable('today')) {
    if (isViewAvailable('calendar')) {
      const ym = getYearMonth(date);
      ui.calendar.year = ym.year;
      ui.calendar.month = ym.month;
      ui.calendar.selectedDate = date;
      if (ui.view === 'calendar') {
        renderCurrentView();
      } else {
        navigate('calendar');
      }
      return;
    }
    toast('“今日”模块当前未显示，请在“编辑模块”中重新添加。', 'info');
    return;
  }
  if (ui.view === 'notes') flushNoteSave();
  ui.view = 'today';
  ui.todayDate = date;
  syncNav();
  renderCurrentView();
  scrollMainTop();
}

function updateUpcoming(force = false) {
  const list = $('#upcoming-list');
  if (!list) return;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const upcoming = getUpcomingEvents(state.events, knownToday, nowMin, { days: 3, limit: 4 });
  const signature = [
    knownToday,
    ...upcoming.map(
      (event) =>
        `${event.id}|${event.date}|${event.start}|${event.end}|${event.title}|${event.category}|${event.location || ''}`
    ),
  ].join('##');
  if (!force && signature === upcomingSignature) return;
  upcomingSignature = signature;

  if (upcoming.length === 0) {
    list.replaceChildren(
      h(
        'div',
        { class: 'wb-empty' },
        chibiImage('SQ4', 'wb-empty-art'),
        h('p', { text: '未来三天没有日程，享受一段留白。' })
      )
    );
    return;
  }

  const items = upcoming.map((event) => {
    const relative = relativeDayLabel(event.date, knownToday);
    const categoryLabel = CATEGORY_LABELS[event.category] || '其他';
    const metaText = `${categoryLabel}${event.location ? ` · ${event.location}` : ''}`;
    return h(
      'button',
      {
        type: 'button',
        class: `upcoming-item cat-${event.category}`,
        'aria-label': `${relative} ${event.start} ${event.title}，点击查看当天`,
        onclick: () => jumpToDate(event.date),
      },
      h(
        'span',
        { class: 'upcoming-when' },
        h('span', { class: 'up-relative', text: relative }),
        h('span', { class: 'up-time', text: event.start })
      ),
      h(
        'span',
        { class: 'upcoming-body' },
        h('span', { class: 'upcoming-title', text: event.title }),
        h(
          'span',
          { class: 'upcoming-meta' },
          h('i', { class: 'cat-dot', 'aria-hidden': 'true' }),
          h('span', { text: metaText })
        )
      ),
      icon('arrow-right', 'upcoming-arrow')
    );
  });
  list.replaceChildren(...items);
}

function updateWorkbench() {
  updateSummary();
  updateUpcoming();
  updateNavBadge();
}

/* ------------------------------------------------------------------ */
/* 右侧小工具栏自定义：关闭、添加、收起与账号同步                         */
/* ------------------------------------------------------------------ */

/** 应用小工具栏显隐顺序与收起状态；设置保存在 state.settings.workbench。 */
function applyWorkbenchPreferences() {
  const root = $('#workbench');
  if (!root) return;
  const collapsed = state.settings.workbench.collapsed === true;
  renderWorkbenchTools(root, {
    widgetIds: state.settings.workbench.widgets,
    collapsed,
    onReorder: reorderWorkbenchWidgets,
  });
  const app = $('#app');
  if (app) app.classList.toggle('is-workbench-collapsed', collapsed);
  if (collapsed) {
    workbenchAddMenuOpen = false;
    setWorkbenchAddMenuVisibility(root, false);
  }
}

function reorderWorkbenchWidgets(nextOrder) {
  const normalized = normalizeWorkbenchWidgetIds(nextOrder, WORKBENCH_WIDGET_CATALOG);
  const current = state.settings.workbench.widgets;
  if (normalized.length === current.length && normalized.every((id, index) => id === current[index])) {
    return;
  }
  state.settings.workbench = {
    ...state.settings.workbench,
    widgets: normalized,
  };
  persist();
  applyWorkbenchPreferences();
}

function setWorkbenchAddMenuOpen(open, options = {}) {
  const root = $('#workbench');
  if (!root) return;
  const canOpen = Boolean(open) && !state.settings.workbench.collapsed;
  workbenchAddMenuOpen = setWorkbenchAddMenuVisibility(root, canOpen, options);
}

function addWorkbenchWidget(widgetId) {
  const widget = getWorkbenchWidgetById(widgetId, WORKBENCH_WIDGET_CATALOG);
  if (!widget) return;
  const current = state.settings.workbench.widgets;
  if (current.includes(widgetId)) return;
  state.settings.workbench = {
    ...state.settings.workbench,
    widgets: [...current, widgetId],
  };
  persist();
  setWorkbenchAddMenuOpen(false);
  applyWorkbenchPreferences();
  const card = document.querySelector(`[data-workbench-widget="${widgetId}"]`);
  if (card && typeof card.scrollIntoView === 'function') {
    card.scrollIntoView({ block: 'nearest' });
  }
  const control = card ? card.querySelector('.wb-widget-close') : null;
  if (control) control.focus({ preventScroll: true });
  else $('#workbench-add')?.focus({ preventScroll: true });
  toast(`已添加“${widget.label}”小工具。`, 'success');
}

function closeWorkbenchWidget(widgetId) {
  const widget = getWorkbenchWidgetById(widgetId, WORKBENCH_WIDGET_CATALOG);
  if (!widget) return;
  const current = state.settings.workbench.widgets;
  if (!current.includes(widgetId)) return;
  state.settings.workbench = {
    ...state.settings.workbench,
    widgets: current.filter((id) => id !== widgetId),
  };
  persist();
  applyWorkbenchPreferences();
  const addButton = $('#workbench-add');
  if (addButton) addButton.focus({ preventScroll: true });
  toast(`已关闭“${widget.label}”小工具，可在底部“添加小工具”中重新添加。`, 'info');
}

function toggleWorkbenchCollapsed() {
  const nextCollapsed = !state.settings.workbench.collapsed;
  setWorkbenchAddMenuOpen(false);
  state.settings.workbench = {
    ...state.settings.workbench,
    collapsed: nextCollapsed,
  };
  persist();
  applyWorkbenchPreferences();
  const target = nextCollapsed ? $('#workbench-expand') : $('#workbench-collapse');
  if (target) target.focus({ preventScroll: true });
  toast(
    nextCollapsed ? '小工具栏已收起至边框，点击右侧标签可展开。' : '已展开小工具栏。',
    'info'
  );
}

function handleWorkbenchClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const remove = target.closest('[data-workbench-remove]');
  if (remove) {
    closeWorkbenchWidget(remove.dataset.workbenchRemove);
    return;
  }
  const add = target.closest('[data-workbench-add]');
  if (add) {
    addWorkbenchWidget(add.dataset.workbenchAdd);
    return;
  }
  if (target.closest('#workbench-add')) {
    setWorkbenchAddMenuOpen(!workbenchAddMenuOpen, { focus: !workbenchAddMenuOpen });
    return;
  }
  if (target.closest('#workbench-collapse') || target.closest('#workbench-expand')) {
    toggleWorkbenchCollapsed();
    return;
  }
  if (workbenchAddMenuOpen) setWorkbenchAddMenuOpen(false);
}

function handleWorkbenchAddMenuKeydown(event) {
  const menu = event.currentTarget;
  if (!(menu instanceof Element)) return;
  const items = Array.from(menu.querySelectorAll('[data-workbench-add]'));
  if (items.length === 0) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    setWorkbenchAddMenuOpen(false, { returnFocus: true });
    return;
  }
  const currentIndex = items.indexOf(document.activeElement);
  let nextIndex = -1;
  if (event.key === 'ArrowDown') nextIndex = (Math.max(currentIndex, -1) + 1) % items.length;
  else if (event.key === 'ArrowUp') {
    nextIndex = (Math.max(currentIndex, 0) - 1 + items.length) % items.length;
  } else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = items.length - 1;
  if (nextIndex < 0) return;
  event.preventDefault();
  items[nextIndex].focus({ preventScroll: true });
}

function handleWorkbenchOutsidePointerDown(event) {
  if (!workbenchAddMenuOpen) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target && target.closest('.workbench-foot')) return;
  setWorkbenchAddMenuOpen(false);
}

/* ------------------------------------------------------------------ */
/* 模块栏自定义、模块权限与编辑弹窗                                     */
/* ------------------------------------------------------------------ */

function renderModuleEditor() {
  const list = $('#modules-list');
  if (!list) return;
  const editorCatalog = MODULE_CATALOG.filter(
    (module) =>
      !module.adminOnly ||
      isModulePermitted(module, moduleAccessState.permissions, MODULE_CATALOG)
  );
  renderModuleManager(list, {
    catalog: editorCatalog,
    enabledIds: state.settings.modules.enabled,
    permissions: moduleAccessState.permissions,
    accessModules: moduleAccessState.modules,
    authenticated: Boolean(account?.getCurrentUser()),
    busyModuleId: moduleBusyId,
    onReorder: reorderModuleItems,
  });
}

/** 应用模块偏好或权限变化；仅当前视图失效时才重新渲染视图，避免打断其他区域的输入。 */
function applyModuleUiChange() {
  const previousView = ui.view;
  if (!isViewAvailable(ui.view)) {
    if (ui.view === 'notes') flushNoteSave();
    ui.view = getFallbackView();
  }
  renderModuleNav();
  syncNav();
  if (ui.view !== previousView) {
    renderCurrentView();
    scrollMainTop();
  }
  updateWorkbench();
  renderModuleEditor();
}

async function refreshModuleAccessState(user = account?.getCurrentUser() || null) {
  if (!user) {
    moduleAccessUserId = null;
    moduleBusyId = null;
    moduleAccessState = { permissions: [], modules: [] };
    applyModuleUiChange();
    return;
  }
  const userId = user.id;
  try {
    const result = await moduleApi.modules.getAccess();
    if ((account?.getCurrentUser()?.id || null) !== userId) return;
    moduleAccessState = {
      permissions: Array.isArray(result.permissions)
        ? result.permissions.filter((permission) => typeof permission === 'string')
        : [],
      modules: Array.isArray(result.modules) ? result.modules : [],
    };
    moduleAccessUserId = userId;
    applyModuleUiChange();
  } catch (error) {
    if ((account?.getCurrentUser()?.id || null) !== userId) return;
    if (moduleAccessUserId !== userId) {
      moduleAccessState = { permissions: [], modules: [] };
      moduleAccessUserId = userId;
      applyModuleUiChange();
    }
    if ($('#modules-dialog')?.open) {
      setModuleManagerStatus(
        $('#modules-status'),
        error.message || '读取模块权限失败，请稍后重试。',
        'error'
      );
    }
  }
}

function openModuleManager() {
  const dialog = $('#modules-dialog');
  if (!dialog) return;
  setModuleManagerStatus($('#modules-status'), '', 'info');
  renderModuleEditor();
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  const user = account?.getCurrentUser();
  if (user) refreshModuleAccessState(user);
}

function toggleModule(moduleId) {
  const module = getModuleById(moduleId, MODULE_CATALOG);
  if (!module) return;
  const previous = state.settings.modules.enabled;
  const currentlyEnabled = previous.includes(moduleId);
  if (!currentlyEnabled && !isModulePermitted(module, moduleAccessState.permissions, MODULE_CATALOG)) {
    setModuleManagerStatus($('#modules-status'), `“${module.label}”需要管理员授权后才能添加。`, 'error');
    return;
  }
  if (currentlyEnabled && !canDisableModule(moduleId, previous, moduleAccessState.permissions, MODULE_CATALOG)) {
    setModuleManagerStatus($('#modules-status'), '至少需要保留一个可用模块。', 'error');
    return;
  }
  const next = setModuleEnabled(
    state.settings.modules,
    moduleId,
    !currentlyEnabled,
    MODULE_CATALOG,
    moduleAccessState.permissions
  );
  if (next.enabled.length === previous.length && next.enabled.every((id, index) => id === previous[index])) {
    setModuleManagerStatus($('#modules-status'), '模块栏未发生变化。', 'info');
    return;
  }
  state.settings.modules = next;
  persist();
  applyModuleUiChange();
  setModuleManagerStatus(
    $('#modules-status'),
    currentlyEnabled ? `已从左侧栏移除“${module.label}”。` : `已添加“${module.label}”到左侧栏。`,
    'success'
  );
  const control = document.querySelector(`[data-module-toggle="${moduleId}"]`);
  if (control) control.focus({ preventScroll: true });
}

/** 保存拖动或键盘调整后的顺序，并立即同步左侧导航。 */
function reorderModuleItems(nextOrder, movedModuleId) {
  const previous = state.settings.modules.enabled;
  const next = reorderModules(state.settings.modules, nextOrder, MODULE_CATALOG);
  if (
    next.enabled.length === previous.length &&
    next.enabled.every((id, index) => id === previous[index])
  ) {
    return;
  }
  state.settings.modules = next;
  persist();
  applyModuleUiChange();
  const module = getModuleById(movedModuleId, MODULE_CATALOG);
  setModuleManagerStatus(
    $('#modules-status'),
    `已调整“${module ? module.label : '模块'}”的顺序。`,
    'success'
  );
  const handle = document.querySelector(`[data-module-drag-handle="${movedModuleId}"]`);
  if (handle) handle.focus({ preventScroll: true });
}

async function requestModuleAccess(moduleId) {
  const user = account?.getCurrentUser();
  if (!user) {
    setModuleManagerStatus($('#modules-status'), '请先登录账号后再申请模块权限。', 'error');
    return;
  }
  if (moduleBusyId) return;
  moduleBusyId = moduleId;
  renderModuleEditor();
  try {
    const result = await moduleApi.modules.requestAccess(moduleId);
    if ((account?.getCurrentUser()?.id || null) !== user.id) return;
    await refreshModuleAccessState(user);
    const module = getModuleById(moduleId, MODULE_CATALOG);
    const label = module ? module.label : moduleId;
    if (result && result.alreadyGranted) {
      setModuleManagerStatus($('#modules-status'), `已拥有“${label}”的使用权限。`, 'success');
    } else if (result && result.alreadyPending) {
      setModuleManagerStatus($('#modules-status'), `“${label}”的权限申请已在等待管理员审核。`, 'info');
    } else {
      setModuleManagerStatus($('#modules-status'), `“${label}”的权限申请已提交，等待管理员审核。`, 'success');
    }
  } catch (error) {
    if ((account?.getCurrentUser()?.id || null) === user.id) {
      setModuleManagerStatus($('#modules-status'), error.message || '提交权限申请失败，请稍后重试。', 'error');
    }
  } finally {
    moduleBusyId = null;
    renderModuleEditor();
  }
}

/* ------------------------------------------------------------------ */
/* 设置、备份、导入、恢复与清空                                          */
/* ------------------------------------------------------------------ */

function setImportStatus(text, type = 'info') {
  const el = $('#settings-import-status');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.removeAttribute('data-type');
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.dataset.type = type;
}

function setDataStatus(text, type = 'info') {
  const el = $('#data-card-status');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.removeAttribute('data-type');
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.dataset.type = type;
}

function openSettings() {
  flushNoteSaveIfNeeded();
  syncSettingsUI();
  setImportStatus('', 'info');
  const dialog = $('#settings-dialog');
  if (dialog && !dialog.open) dialog.showModal();
}

function closeConfirmDialog() {
  closeDialog($('#confirm-dialog'));
}

function openConfirm({
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'warning',
  iconName = 'alert',
  mascot = null,
  onConfirm = null,
  onCancel = null,
}) {
  const dialog = $('#confirm-dialog');
  if (!dialog) return;
  const titleEl = $('#confirm-title');
  if (titleEl) titleEl.textContent = title;
  const messageEl = $('#confirm-message');
  if (messageEl) {
    const parts = Array.isArray(message) ? message : [message];
    messageEl.replaceChildren(
      ...parts.filter(Boolean).map((part) => (typeof part === 'string' ? h('p', { text: part }) : part))
    );
  }
  const okBtn = $('#confirm-ok');
  if (okBtn) {
    okBtn.textContent = confirmLabel;
    okBtn.className = `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`;
  }
  const cancelBtn = $('#confirm-cancel');
  if (cancelBtn) cancelBtn.textContent = cancelLabel;
  const card = dialog.querySelector('.confirm-card');
  if (card) card.dataset.tone = tone === 'danger' ? 'danger' : 'warning';
  const useEl = $('#confirm-icon use');
  if (useEl) setUseIcon(useEl, iconName);
  const iconBox = $('#confirm-icon');
  const mascotEl = $('#confirm-mascot');
  if (iconBox && mascotEl) {
    if (mascot) {
      mascotEl.src = `./resource/SQ/${mascot}.webp`;
      mascotEl.hidden = false;
      iconBox.hidden = true;
    } else {
      mascotEl.hidden = true;
      mascotEl.removeAttribute('src');
      iconBox.hidden = false;
    }
  }

  confirmAction = typeof onConfirm === 'function' ? onConfirm : null;
  confirmCancelAction = typeof onCancel === 'function' ? onCancel : null;

  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => $('#confirm-cancel')?.focus(), 0);
}

function exportBackup() {
  flushNoteSaveIfNeeded();
  let backup;
  try {
    backup = createBackup(state, new Date());
  } catch (err) {
    console.error('[Sanzencho] 创建备份失败', err);
    toast('导出失败，请稍后重试。', 'error');
    return;
  }
  try {
    const json = JSON.stringify(backup, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sanzencho-backup-${knownToday}.json`;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('备份文件已导出', 'success');
  } catch (err) {
    console.error('[Sanzencho] 触发下载失败', err);
    toast('导出失败：浏览器未能创建下载文件。', 'error');
  }
}

function triggerImport() {
  const input = $('#import-file');
  if (!input) return;
  input.value = '';
  input.click();
}

function reportImportProblem(message) {
  setImportStatus(message, 'error');
  setDataStatus(message, 'error');
  toast(`导入失败：${message}`, 'error', { duration: 5600 });
}

async function handleImportFile(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) {
    reportImportProblem('文件过大（超过 2 MB），请确认这是参禅町导出的备份 JSON。');
    return;
  }

  let text;
  try {
    text = await file.text();
  } catch (err) {
    reportImportProblem('无法读取该文件，请重试或更换文件。');
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    reportImportProblem('文件不是有效的 JSON，无法导入。');
    return;
  }

  const result = validateBackup(parsed, { now: new Date() });
  if (!result.ok) {
    reportImportProblem(result.error || '备份文件格式不受支持。');
    return;
  }

  const { stats, warnings } = result;
  const skippedText = warnings.total > 0 ? `，并忽略 ${warnings.total} 条无效记录` : '';
  setImportStatus(
    `文件校验通过：${stats.events} 条日程、${stats.tasks} 项待办、${stats.notes} 篇随记、${stats.focusDays} 天专注记录${skippedText}。请确认是否替换当前数据。`,
    'success'
  );

  const message = [
    h(
      'p',
      {},
      '将用备份内容',
      h('strong', { text: ' 替换当前全部数据 ' }),
      '，包括日程、待办、随记、专注记录与偏好设置。'
    ),
    h('p', {
      text: `备份包含：${stats.events} 条日程、${stats.tasks} 项待办、${stats.notes} 篇随记、${stats.focusDays} 天专注记录。`,
    }),
  ];
  if (account?.getCurrentUser?.()) {
    message.push(h('p', { text: '当前已登录，导入后的内容也会自动同步到云端账号。' }));
  }
  if (warnings.total > 0) {
    message.push(h('p', { text: `备份中有 ${warnings.total} 条无效记录，将在导入时被忽略。` }));
  }
  message.push(h('p', { text: '建议先导出当前数据的备份，再执行导入。' }));

  openConfirm({
    title: '导入并替换当前数据？',
    message,
    confirmLabel: '导入并替换',
    tone: 'warning',
    iconName: 'upload',
    onConfirm: () => applyImportResult(result),
    onCancel: () => setImportStatus('已取消导入，当前数据保持不变。', 'info'),
  });
}

function onImportFileChange(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  setImportStatus('正在读取并校验备份文件…', 'info');
  handleImportFile(file);
}

function applyImportResult(result) {
  cancelPendingNoteSave();
  state = result.data;
  const saved = persist();
  afterStateReplaced();
  closeDialog($('#settings-dialog'));
  const { stats, warnings } = result;
  const skippedText = warnings.total > 0 ? `（已忽略 ${warnings.total} 条无效记录）` : '';
  setImportStatus('', 'info');
  if (saved) {
    setDataStatus(`已导入 ${stats.events} 条日程、${stats.tasks} 项待办${skippedText}。`, 'success');
    toast(`已导入 ${stats.events} 条日程、${stats.tasks} 项待办${skippedText}`, 'success', {
      duration: 4600,
    });
  } else {
    setDataStatus('导入内容已载入当前页面，但写入本地存储失败，刷新后会丢失，请尽快导出备份。', 'error');
  }
}

function requestRestoreSample() {
  openConfirm({
    title: '恢复示例数据？',
    message: [
      h(
        'p',
        {},
        '将用一份',
        h('strong', { text: '全新的示例数据' }),
        '覆盖当前全部日程、待办、随记与专注记录，并重置偏好设置。'
      ),
      h('p', { text: '当前内容无法恢复。如果还想保留，请先取消并导出备份。' }),
      ...(account?.getCurrentUser?.()
        ? [h('p', { text: '当前已登录，恢复后的内容也会自动同步到云端账号。' })]
        : []),
    ],
    confirmLabel: '恢复示例数据',
    tone: 'warning',
    iconName: 'reset',
    onConfirm: () => {
      cancelPendingNoteSave();
      state = createSampleState(new Date());
      const saved = persist();
      afterStateReplaced();
      closeDialog($('#settings-dialog'));
      if (saved) {
        setDataStatus('已恢复为示例数据。', 'success');
        toast('已恢复示例数据', 'success');
      }
    },
  });
}

function requestClearAll() {
  openConfirm({
    title: '清空所有数据？',
    message: [
      h(
        'p',
        {},
        '将',
        h('strong', { text: '永久删除' }),
        '本机上的全部日程、待办、随记与专注记录，并把偏好设置恢复为默认。'
      ),
      h('p', { text: '此操作无法撤销。如果还想保留一份，请先取消并导出备份。' }),
      ...(account?.getCurrentUser?.()
        ? [h('p', { text: '当前已登录，云端同步数据也会被清空。' })]
        : []),
    ],
    confirmLabel: '清空所有数据',
    tone: 'danger',
    iconName: 'trash',
    mascot: 'SQ18',
    onConfirm: () => {
      cancelPendingNoteSave();
      state = createEmptyState();
      const saved = persist();
      afterStateReplaced();
      closeDialog($('#settings-dialog'));
      if (saved) {
        setDataStatus('所有数据已清空。', 'success');
        toast('所有数据已清空', 'info');
      }
    },
  });
}

function afterStateReplaced() {
  cancelPendingNoteSave();
  knownToday = todayStr(new Date());
  const ym = getYearMonth(knownToday);
  ui.todayDate = knownToday;
  ui.notesDate = knownToday;
  ui.calendar = { year: ym.year, month: ym.month, selectedDate: knownToday };
  ui.taskFilter = 'all';
  ui.notesHistoryQuery = '';
  if (!isViewAvailable(ui.view)) ui.view = getFallbackView();

  applyTheme();
  startBackgroundRotation();
  focusResetFromSettings();
  upcomingSignature = '';
  setImportStatus('', 'info');
  renderModuleNav();
  syncNav();
  renderCurrentView();
  updateWorkbench();
  renderModuleEditor();
  applyWorkbenchPreferences();
  lastMinuteKey = `${knownToday}|${new Date().getHours() * 60 + new Date().getMinutes()}`;
}

/* ------------------------------------------------------------------ */
/* 时钟与每日滚动                                                       */
/* ------------------------------------------------------------------ */

function clockTick() {
  const now = new Date();
  const today = todayStr(now);
  if (today !== knownToday) {
    const previous = knownToday;
    knownToday = today;
    if (ui.todayDate === previous) ui.todayDate = today;
    if (ui.notesDate === previous) {
      if (ui.view === 'notes') flushNoteSave();
      ui.notesDate = today;
    }
    if (ui.calendar.selectedDate === previous) {
      const ym = getYearMonth(today);
      ui.calendar.selectedDate = today;
      ui.calendar.year = ym.year;
      ui.calendar.month = ym.month;
    }
    renderCurrentView();
    updateWorkbench();
  }
  const minuteKey = `${today}|${now.getHours() * 60 + now.getMinutes()}`;
  if (minuteKey === lastMinuteKey) return;
  lastMinuteKey = minuteKey;
  refreshTodayLive(now);
  updateWorkbench();
}

/* ------------------------------------------------------------------ */
/* 对话框与全局事件                                                     */
/* ------------------------------------------------------------------ */

function setupDialogs() {
  // 账号相关弹窗带 data-no-backdrop-close：填写表单时点击外部不关闭，只能通过关闭按钮或 Esc 退出。
  $all('dialog.modal:not([data-no-backdrop-close])').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  });
  $all('[data-dialog-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialog(btn.closest('dialog')));
  });

  const confirmDialog = $('#confirm-dialog');
  if (confirmDialog) {
    confirmDialog.addEventListener('close', () => {
      const cancelCb = confirmCancelAction;
      confirmAction = null;
      confirmCancelAction = null;
      if (typeof cancelCb === 'function') cancelCb();
    });
  }
}

function handleGlobalKeydown(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    if (workbenchAddMenuOpen) {
      setWorkbenchAddMenuOpen(false, { returnFocus: true });
      event.preventDefault();
      return;
    }
    const openPopover = $('.date-jump-popover:not([hidden])');
    if (openPopover) {
      const toggle = openPopover.closest('.date-jump')?.querySelector('.date-jump-toggle');
      closeDateJumpPopovers();
      if (toggle && typeof toggle.focus === 'function') toggle.focus();
      event.preventDefault();
      return;
    }
  }
  const target = event.target;
  if (target instanceof Element) {
    if (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
  }
  if (document.querySelector('dialog[open]')) return;
  const key = String(event.key || '').toLowerCase();
  if (key === 'n') {
    event.preventDefault();
    openEventDialog({ date: getContextDate() });
  } else if (key === 't') {
    event.preventDefault();
    openTaskDialog({});
  }
}

function bindStaticEvents() {
  const workbench = $('#workbench');
  workbench?.addEventListener('click', handleWorkbenchClick);
  $('#workbench-add-menu')?.addEventListener('keydown', handleWorkbenchAddMenuKeydown);
  document.addEventListener('pointerdown', handleWorkbenchOutsidePointerDown);

  $('#module-nav')?.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('.nav-item[data-view]') : null;
    if (button) navigate(button.dataset.view);
  });
  $('#open-modules')?.addEventListener('click', openModuleManager);
  $('#modules-list')?.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const toggle = target.closest('[data-module-toggle]');
    if (toggle) {
      toggleModule(toggle.dataset.moduleToggle);
      return;
    }
    const request = target.closest('[data-module-request]');
    if (request && !request.disabled) requestModuleAccess(request.dataset.moduleRequest);
  });

  $all('[data-theme-toggle]').forEach((button) => {
    button.addEventListener('click', toggleTheme);
  });
  $all('[data-bg-picker-toggle]').forEach((button) => {
    button.addEventListener('click', openBackgroundDialog);
  });
  $('#bg-auto-toggle')?.addEventListener('click', toggleBackgroundAuto);
  $('#open-settings')?.addEventListener('click', openSettings);
  $('#quick-export')?.addEventListener('click', exportBackup);
  $('#quick-import')?.addEventListener('click', triggerImport);
  $('#quick-settings')?.addEventListener('click', openSettings);
  $('#import-file')?.addEventListener('change', onImportFileChange);

  $all('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.dataset.themeChoice));
  });
  $all('[data-focus-pref]').forEach((btn) => {
    btn.addEventListener('click', () => setFocusDuration(Number(btn.dataset.focusPref)));
  });
  $('#settings-export')?.addEventListener('click', exportBackup);
  $('#settings-import')?.addEventListener('click', triggerImport);
  $('#settings-restore')?.addEventListener('click', requestRestoreSample);
  $('#settings-clear')?.addEventListener('click', requestClearAll);

  $('#focus-durations')?.addEventListener('click', (event) => {
    const btn = event.target instanceof Element ? event.target.closest('[data-minutes]') : null;
    if (!btn) return;
    setFocusDuration(Number(btn.dataset.minutes));
  });
  $('#focus-toggle')?.addEventListener('click', toggleFocusTimer);
  $('#focus-reset')?.addEventListener('click', resetFocusTimer);

  $('#event-form')?.addEventListener('submit', handleEventSubmit);
  $('#event-form')?.addEventListener('input', handleEventFormInput);
  $('#event-form')?.addEventListener('change', handleEventFormInput);

  $('#task-form')?.addEventListener('submit', handleTaskSubmit);
  $('#task-form')?.addEventListener('input', handleTaskFormInput);
  $('#task-form')?.addEventListener('change', handleTaskFormInput);
  $('#task-due-clear')?.addEventListener('click', () => {
    const dueInput = $('#task-due');
    if (dueInput) {
      dueInput.value = '';
      hideFieldError('task-due-error', dueInput);
      dueInput.focus();
    }
  });

  $('#confirm-cancel')?.addEventListener('click', closeConfirmDialog);
  $('#confirm-ok')?.addEventListener('click', () => {
    const action = confirmAction;
    confirmAction = null;
    confirmCancelAction = null;
    closeConfirmDialog();
    if (typeof action === 'function') action();
  });

  setupDialogs();
  bindNotesArchiveEvents();
  document.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('click', handleDateJumpOutsideClick);
  window.addEventListener('pagehide', flushNoteSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNoteSave();
  });
}

/* ------------------------------------------------------------------ */
/* 初始化                                                               */
/* ------------------------------------------------------------------ */

function init() {
  bindStaticEvents();
  applyWorkbenchPreferences();
  window.requestAnimationFrame(() => {
    $('#app')?.classList.add('is-workbench-ready');
  });
  applyTheme();
  startBackgroundRotation();
  renderModuleNav();
  focusInit();
  syncNav();
  renderCurrentView();
  updateWorkbench();
  account = initAccount({
    getLocalState: () => state,
    replaceLocalState: applyAccountState,
    flushLocalChanges: flushNoteSaveIfNeeded,
    toast,
    onSessionChange: (user) => {
      refreshModuleAccessState(user);
      if (user && pendingPreferenceMigrationSync) {
        pendingPreferenceMigrationSync = false;
        account?.notifyLocalChange();
      }
    },
  });
  renderModuleEditor();

  const now = new Date();
  knownToday = todayStr(now);
  lastMinuteKey = `${knownToday}|${now.getHours() * 60 + now.getMinutes()}`;
  clockIntervalId = window.setInterval(clockTick, 1000);

  if (store.getLoadStatus() === 'recovered') {
    toast(
      '本地数据曾损坏或格式无效，已自动恢复为初始提示内容。如有备份，可在“设置与备份”中导入。',
      'error',
      { duration: 6500 }
    );
  } else if (!storageProbe.ok) {
    toast('当前浏览器无法使用本地存储，本次更改仅在当前页面有效，请及时导出备份。', 'error', {
      duration: 6500,
    });
  }
}

init();
