/**
 * 参禅町 Sanzencho · 右侧小工具栏注册表
 * 新增小工具时在这里登记元数据，并在 index.html 添加带 data-workbench-widget="<id>"
 * 的 .wb-card 卡片；小工具栏的关闭、添加、收起与账号同步会自动生效。
 */
export const WORKBENCH_WIDGET_CATALOG = Object.freeze([
  Object.freeze({
    id: 'focus',
    label: '专注计时',
    icon: 'timer',
    description: '专注计时器、时长选择与重置',
    defaultEnabled: true,
  }),
  Object.freeze({
    id: 'summary',
    label: '今日小结',
    icon: 'today',
    description: '今日日程、待办完成率与专注统计',
    defaultEnabled: true,
  }),
  Object.freeze({
    id: 'upcoming',
    label: '即将到来',
    icon: 'calendar',
    description: '未来三天的日程安排',
    defaultEnabled: true,
  }),
  Object.freeze({
    id: 'data',
    label: '数据安全',
    icon: 'shield',
    description: '导出、导入备份与设置入口',
    defaultEnabled: true,
  }),
]);

export const WORKBENCH_WIDGET_IDS = Object.freeze(
  WORKBENCH_WIDGET_CATALOG.map((widget) => widget.id)
);

export function getWorkbenchWidgetById(widgetId, catalog = WORKBENCH_WIDGET_CATALOG) {
  return catalog.find((widget) => widget.id === widgetId) || null;
}

/** 去重并过滤未知小工具 ID，保留调用方给定的顺序（显式空数组表示全部关闭）。 */
export function normalizeWorkbenchWidgetIds(ids, catalog = WORKBENCH_WIDGET_CATALOG) {
  const known = new Set(catalog.map((widget) => widget.id));
  const seen = new Set();
  const result = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function getDefaultWorkbenchWidgetIds(catalog = WORKBENCH_WIDGET_CATALOG) {
  return catalog.filter((widget) => widget.defaultEnabled !== false).map((widget) => widget.id);
}
