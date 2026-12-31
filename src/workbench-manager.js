/**
 * 参禅町 Sanzencho · 右侧小工具栏编辑界面
 * 统一处理已有小工具卡片的关闭按钮、显隐顺序、空状态、添加菜单与收起状态。
 * 操作回调由 app.js 代理，卡片内容仍由各小工具自己的 DOM 更新函数维护。
 */
import {
  WORKBENCH_WIDGET_CATALOG,
  getWorkbenchWidgetById,
  normalizeWorkbenchWidgetIds,
} from './workbench-catalog.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function icon(iconId, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${iconId}`);
  svg.appendChild(use);
  return svg;
}

function ensureCloseButton(card, widget) {
  const head = card.querySelector('.wb-head');
  if (!head) return;
  if (head.querySelector('[data-workbench-remove]')) return;
  head.classList.add('has-widget-close');
  const button = element('button', 'wb-widget-close');
  button.type = 'button';
  button.dataset.workbenchRemove = widget.id;
  button.setAttribute('aria-label', `关闭小工具：${widget.label}`);
  button.setAttribute('title', '关闭小工具');
  button.appendChild(icon('x'));
  head.appendChild(button);
}

function renderAddMenu(menu, available) {
  menu.replaceChildren();
  if (available.length === 0) {
    menu.appendChild(element('p', 'workbench-add-empty', '所有小工具都已添加到工具栏。'));
    return;
  }
  for (const widget of available) {
    const option = element('button', 'workbench-add-option');
    option.type = 'button';
    option.dataset.workbenchAdd = widget.id;
    const iconBox = element('span', 'workbench-add-option-icon');
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.appendChild(icon(widget.icon));
    const copy = element('span', 'workbench-add-option-copy');
    copy.append(
      element('strong', '', widget.label),
      element('small', '', widget.description || '')
    );
    option.append(iconBox, copy, icon('plus', 'workbench-add-option-plus'));
    menu.appendChild(option);
  }
}

/**
 * 根据保存的显隐顺序与收起状态更新小工具栏 DOM。
 * widgetIds 决定顺序；不在其中的卡片被隐藏并保留给添加菜单重新加入。
 */
export function renderWorkbenchTools(root, model = {}) {
  if (!root) return;
  const {
    catalog = WORKBENCH_WIDGET_CATALOG,
    widgetIds = [],
    collapsed = false,
  } = model || {};
  const container = root.querySelector('#workbench-widgets');
  if (!container) return;
  const ids = normalizeWorkbenchWidgetIds(widgetIds, catalog);
  const cards = Array.from(container.querySelectorAll('[data-workbench-widget]'));
  const cardById = new Map(cards.map((card) => [card.dataset.workbenchWidget, card]));

  for (const card of cards) {
    const widget = getWorkbenchWidgetById(card.dataset.workbenchWidget, catalog);
    if (!widget) {
      card.hidden = true;
      continue;
    }
    ensureCloseButton(card, widget);
    card.hidden = !ids.includes(widget.id);
  }

  const enabledCards = ids.map((id) => cardById.get(id)).filter(Boolean);
  const enabledSet = new Set(enabledCards.map((card) => card.dataset.workbenchWidget));
  for (const card of enabledCards) container.appendChild(card);
  for (const card of cards) {
    if (!enabledSet.has(card.dataset.workbenchWidget)) container.appendChild(card);
  }
  container.hidden = enabledCards.length === 0;
  const empty = root.querySelector('#workbench-empty');
  if (empty) empty.hidden = enabledCards.length > 0;

  const available = catalog.filter(
    (widget) => cardById.has(widget.id) && !enabledSet.has(widget.id)
  );
  const menu = root.querySelector('#workbench-add-menu');
  if (menu) renderAddMenu(menu, available);

  root.classList.toggle('is-collapsed', Boolean(collapsed));
  root.dataset.collapsed = collapsed ? 'true' : 'false';
  const collapseButton = root.querySelector('#workbench-collapse');
  if (collapseButton) {
    collapseButton.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
  const expandButton = root.querySelector('#workbench-expand');
  if (expandButton) {
    expandButton.setAttribute('aria-expanded', collapsed ? 'true' : 'false');
  }
  if (collapsed) {
    if (menu) menu.hidden = true;
    const addButton = root.querySelector('#workbench-add');
    if (addButton) addButton.setAttribute('aria-expanded', 'false');
  }
}

/** 打开或关闭添加菜单；打开时默认聚焦第一个可添加的小工具。 */
export function setWorkbenchAddMenuOpen(root, open, options = {}) {
  const menu = root?.querySelector('#workbench-add-menu');
  const trigger = root?.querySelector('#workbench-add');
  if (!menu || !trigger) return false;
  const expanded = Boolean(open);
  menu.hidden = !expanded;
  trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  if (expanded && options.focus !== false) {
    menu.querySelector('[data-workbench-add]')?.focus({ preventScroll: true });
  }
  if (!expanded && options.returnFocus) {
    trigger.focus({ preventScroll: true });
  }
  return expanded;
}
