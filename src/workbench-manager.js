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

const DRAG_THRESHOLD_PX = 5;
const REORDER_ANIMATION_MS = 220;
const INTERACTIVE_SELECTOR =
  'button, a[href], input, textarea, select, option, [contenteditable="true"], [contenteditable=""], [role="button"], [role="slider"], [role="link"]';
const reorderControllers = new WeakMap();

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function visibleWorkbenchCards(container) {
  return Array.from(container.querySelectorAll('[data-workbench-widget]')).filter((card) => !card.hidden);
}

function workbenchCardOrder(container) {
  return visibleWorkbenchCards(container).map((card) => card.dataset.workbenchWidget);
}

function sameIdOrder(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function cancelReorderAnimations(container) {
  for (const card of visibleWorkbenchCards(container)) {
    if (typeof card.getAnimations !== 'function') continue;
    for (const animation of card.getAnimations()) {
      if (animation.id === 'wb-reorder') animation.cancel();
    }
  }
}

/** 对 DOM 重排做 FLIP：先记录位置，变更后让其它卡片平滑让位。 */
function animateCardReorder(container, mutate, options = {}) {
  const cards = visibleWorkbenchCards(container);
  cancelReorderAnimations(container);
  const before = new Map(cards.map((card) => [card, card.getBoundingClientRect()]));
  const changed = mutate() !== false;
  if (!changed || prefersReducedMotion()) return changed;
  const skip = options.skip instanceof Set ? options.skip : null;
  for (const card of cards) {
    if (skip && skip.has(card)) continue;
    const previous = before.get(card);
    const next = card.getBoundingClientRect();
    const delta = previous.top - next.top;
    if (Math.abs(delta) < 0.5 || typeof card.animate !== 'function') continue;
    card.animate(
      [
        { transform: `translate3d(0, ${delta}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: REORDER_ANIMATION_MS,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        id: 'wb-reorder',
      }
    );
  }
  return changed;
}

function moveCardByPointer(container, source, clientY) {
  const others = visibleWorkbenchCards(container).filter((card) => card !== source);
  if (others.length === 0) return false;
  const target = others.find((card) => {
    const rect = card.getBoundingClientRect();
    return clientY < rect.top + rect.height / 2;
  });
  if (target) {
    if (source.nextElementSibling === target) return false;
    return animateCardReorder(container, () => container.insertBefore(source, target), {
      skip: new Set([source]),
    });
  }
  const last = others[others.length - 1];
  if (source.previousElementSibling === last) return false;
  return animateCardReorder(container, () => last.after(source), {
    skip: new Set([source]),
  });
}

function makeDraggedCardClone(card) {
  const clone = card.cloneNode(true);
  clone.classList.remove('is-widget-dragging');
  clone.removeAttribute('aria-hidden');
  clone.removeAttribute('inert');
  for (const node of [clone, ...clone.querySelectorAll('*')]) {
    if (node.id) node.removeAttribute('id');
    for (const attr of Array.from(node.attributes)) {
      if (attr.name.startsWith('data-workbench-')) node.removeAttribute(attr.name);
    }
  }
  for (const node of clone.querySelectorAll('button, a, input, select, textarea, [tabindex]')) {
    node.setAttribute('tabindex', '-1');
  }
  return clone;
}

function createDragGhost(card, rect) {
  const ghost = element('div', 'wb-drag-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  const inner = element('div', 'wb-drag-ghost-inner');
  inner.appendChild(makeDraggedCardClone(card));
  ghost.appendChild(inner);
  document.body.appendChild(ghost);
  return ghost;
}

function positionDragGhost(drag, clientX, clientY) {
  if (!drag.ghost) return;
  const x = clientX - drag.offsetX;
  const y = clientY - drag.offsetY;
  drag.ghostX = x;
  drag.ghostY = y;
  drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function autoScrollDuringDrag(controller, drag) {
  if (controller.drag !== drag || drag.phase !== 'active') return;
  const container = drag.container;
  const rect = container.getBoundingClientRect();
  const edge = 64;
  let delta = 0;
  if (drag.pointerY < rect.top + edge) {
    const intensity = Math.min(1, (rect.top + edge - drag.pointerY) / edge);
    delta = -Math.ceil(4 + intensity * 14);
  } else if (drag.pointerY > rect.bottom - edge) {
    const intensity = Math.min(1, (drag.pointerY - (rect.bottom - edge)) / edge);
    delta = Math.ceil(4 + intensity * 14);
  }
  const maxScroll = container.scrollHeight - container.clientHeight;
  if (delta !== 0 && maxScroll > 0) {
    const before = container.scrollTop;
    container.scrollTop = Math.max(0, Math.min(maxScroll, before + delta));
    if (container.scrollTop !== before) {
      moveCardByPointer(container, drag.card, drag.pointerY);
    }
  }
  drag.scrollRaf = window.requestAnimationFrame(() => autoScrollDuringDrag(controller, drag));
}

function removeDragListeners(drag) {
  if (!drag.listeners) return;
  const { move, up, cancel, blur, key } = drag.listeners;
  window.removeEventListener('pointermove', move);
  window.removeEventListener('pointerup', up);
  window.removeEventListener('pointercancel', cancel);
  window.removeEventListener('blur', blur);
  window.removeEventListener('keydown', key, true);
  drag.listeners = null;
}

function endPointerDrag(controller, drag, commit) {
  if (controller.drag !== drag) return;
  removeDragListeners(drag);
  if (drag.scrollRaf) window.cancelAnimationFrame(drag.scrollRaf);
  if (drag.liftRaf) window.cancelAnimationFrame(drag.liftRaf);
  controller.drag = null;
  if (drag.phase !== 'active') return;

  const { container, card } = drag;
  if (drag.ghost) drag.ghost.remove();
  card.classList.remove('is-widget-dragging');
  container.classList.remove('is-widget-sorting');
  document.documentElement.classList.remove('is-widget-sorting');

  if (!commit) {
    for (const node of drag.originalNodes) container.appendChild(node);
    return;
  }

  const nextOrder = workbenchCardOrder(container);
  if (sameIdOrder(nextOrder, drag.originalOrder)) return;
  if (!prefersReducedMotion() && typeof card.animate === 'function') {
    card.animate(
      [
        { opacity: 0.55, transform: 'scale(0.985)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', id: 'wb-drop' }
    );
  }
  if (typeof controller.onReorder === 'function') controller.onReorder(nextOrder);
}

function activatePointerDrag(controller, drag, event) {
  const { container, card } = drag;
  drag.phase = 'active';
  drag.pointerX = event.clientX;
  drag.pointerY = event.clientY;
  drag.rect = card.getBoundingClientRect();
  drag.offsetX = Math.min(Math.max(event.clientX - drag.rect.left, 0), drag.rect.width);
  drag.offsetY = Math.min(Math.max(event.clientY - drag.rect.top, 0), drag.rect.height);
  if (window.getSelection) window.getSelection()?.removeAllRanges();
  container.classList.add('is-widget-sorting');
  document.documentElement.classList.add('is-widget-sorting');
  card.classList.add('is-widget-dragging');
  drag.ghost = createDragGhost(card, drag.rect);
  positionDragGhost(drag, event.clientX, event.clientY);
  drag.liftRaf = window.requestAnimationFrame(() => {
    if (controller.drag === drag) drag.ghost?.classList.add('is-lifted');
  });
  drag.scrollRaf = window.requestAnimationFrame(() => autoScrollDuringDrag(controller, drag));
  moveCardByPointer(container, card, event.clientY);
}

function handleWorkbenchPointerDown(event, controller) {
  if (controller.drag) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const container = controller.container;
  const card = target.closest('[data-workbench-widget]');
  if (!card || card.hidden || !container.contains(card)) return;
  const handle = target.closest('[data-workbench-drag-handle]');
  if (handle && handle.disabled) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (event.pointerType === 'touch' && !handle) return;
  if (!handle && target.closest(INTERACTIVE_SELECTOR)) return;
  if (visibleWorkbenchCards(container).length < 2) return;
  if (container.closest('.workbench')?.classList.contains('is-collapsed')) return;
  event.preventDefault();
  if (handle) handle.focus({ preventScroll: true });

  const drag = {
    phase: 'pending',
    pointerId: event.pointerId,
    pointerType: event.pointerType || 'mouse',
    container,
    card,
    handle: handle || card.querySelector('[data-workbench-drag-handle]'),
    startX: event.clientX,
    startY: event.clientY,
    pointerX: event.clientX,
    pointerY: event.clientY,
    offsetX: 0,
    offsetY: 0,
    ghost: null,
    rect: null,
    scrollRaf: 0,
    liftRaf: 0,
    originalNodes: Array.from(container.querySelectorAll('[data-workbench-widget]')),
    originalOrder: workbenchCardOrder(container),
    listeners: null,
  };

  const onMove = (moveEvent) => {
    if (controller.drag !== drag || moveEvent.pointerId !== drag.pointerId) return;
    drag.pointerX = moveEvent.clientX;
    drag.pointerY = moveEvent.clientY;
    if (drag.phase === 'pending') {
      const distance = Math.hypot(moveEvent.clientX - drag.startX, moveEvent.clientY - drag.startY);
      if (distance < DRAG_THRESHOLD_PX) return;
      activatePointerDrag(controller, drag, moveEvent);
    }
    if (drag.phase === 'active') {
      if (moveEvent.cancelable) moveEvent.preventDefault();
      positionDragGhost(drag, moveEvent.clientX, moveEvent.clientY);
      moveCardByPointer(container, card, moveEvent.clientY);
    }
  };
  const onUp = (upEvent) => {
    if (controller.drag !== drag || upEvent.pointerId !== drag.pointerId) return;
    endPointerDrag(controller, drag, true);
  };
  const onCancel = (cancelEvent) => {
    if (controller.drag !== drag || cancelEvent.pointerId !== drag.pointerId) return;
    endPointerDrag(controller, drag, false);
  };
  const onBlur = () => {
    if (controller.drag === drag) endPointerDrag(controller, drag, false);
  };
  const onKey = (keyEvent) => {
    if (keyEvent.key !== 'Escape' || controller.drag !== drag) return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    endPointerDrag(controller, drag, false);
  };

  drag.listeners = { move: onMove, up: onUp, cancel: onCancel, blur: onBlur, key: onKey };
  controller.drag = drag;
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onKey, true);
}

function handleWorkbenchReorderKeydown(event, controller) {
  const target = event.target instanceof Element ? event.target.closest('[data-workbench-drag-handle]') : null;
  if (!target || target.disabled) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const card = target.closest('[data-workbench-widget]');
  if (!card || card.hidden) return;
  const container = controller.container;
  const cards = visibleWorkbenchCards(container);
  if (cards.length < 2) return;
  const index = cards.indexOf(card);
  if (index < 0) return;
  let targetIndex = index;
  if (event.key === 'ArrowUp') targetIndex = index - 1;
  else if (event.key === 'ArrowDown') targetIndex = index + 1;
  else if (event.key === 'Home') targetIndex = 0;
  else if (event.key === 'End') targetIndex = cards.length - 1;
  if (targetIndex < 0 || targetIndex >= cards.length || targetIndex === index) return;
  event.preventDefault();
  animateCardReorder(container, () => {
    if (targetIndex < index) container.insertBefore(card, cards[targetIndex]);
    else cards[targetIndex].after(card);
    return true;
  });
  const nextOrder = workbenchCardOrder(container);
  if (typeof controller.onReorder === 'function') controller.onReorder(nextOrder);
  target.focus({ preventScroll: true });
}

function ensureReorderController(container) {
  let controller = reorderControllers.get(container);
  if (controller) return controller;
  controller = { container, onReorder: null, drag: null };
  container.addEventListener('pointerdown', (event) => handleWorkbenchPointerDown(event, controller));
  container.addEventListener('keydown', (event) => handleWorkbenchReorderKeydown(event, controller));
  reorderControllers.set(container, controller);
  return controller;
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

function ensureDragHandle(card, widget) {
  const head = card.querySelector('.wb-head');
  if (!head) return null;
  let handle = head.querySelector('[data-workbench-drag-handle]');
  if (!handle) {
    handle = element('button', 'wb-widget-drag-handle');
    handle.type = 'button';
    handle.dataset.workbenchDragHandle = widget.id;
    handle.appendChild(icon('drag', 'icon wb-widget-drag-icon'));
    head.insertBefore(handle, head.firstChild);
    head.classList.add('has-widget-drag');
  }
  return handle;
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
    onReorder = null,
  } = model || {};
  const container = root.querySelector('#workbench-widgets');
  if (!container) return;
  const controller = ensureReorderController(container);
  if (controller.drag) endPointerDrag(controller, controller.drag, false);
  controller.onReorder = typeof onReorder === 'function' ? onReorder : null;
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
    ensureDragHandle(card, widget);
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

  const canReorder = enabledCards.length > 1 && !collapsed;
  for (const card of cards) {
    const widget = getWorkbenchWidgetById(card.dataset.workbenchWidget, catalog);
    const handle = card.querySelector('[data-workbench-drag-handle]');
    if (!handle) continue;
    const position = ids.indexOf(card.dataset.workbenchWidget);
    const sortable = canReorder && position >= 0;
    handle.disabled = !sortable;
    if (sortable && widget) {
      handle.setAttribute(
        'aria-label',
        `调整“${widget.label}”顺序，当前第 ${position + 1} 项，共 ${enabledCards.length} 项。可拖动卡片，或按上下方向键、Home、End 键移动`
      );
      handle.setAttribute('title', '拖动排序，也可用方向键调整');
    } else {
      handle.setAttribute('aria-label', widget ? `“${widget.label}”当前不可排序` : '不可排序');
      handle.setAttribute(
        'title',
        collapsed ? '展开小工具栏后可排序' : '至少显示两个小工具后可排序'
      );
    }
  }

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
