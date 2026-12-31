/**
 * 参禅町 Sanzencho · 模块栏编辑界面
 * 纯渲染组件：展示模块图标、说明、启用开关、排序手柄与需审批模块的申请状态；
 * 开关与权限申请由 app.js 代理，拖动/键盘排序通过 onReorder(nextOrder, movedModuleId) 交给 app.js 保存。
 */
import {
  MODULE_CATALOG,
  canDisableModule,
  getVisibleModules,
  isModulePermitted,
  normalizeModuleIds,
} from './module-catalog.js';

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

export function setModuleManagerStatus(elementRef, text = '', type = 'info') {
  if (!elementRef) return;
  if (!text) {
    elementRef.hidden = true;
    elementRef.textContent = '';
    delete elementRef.dataset.type;
    return;
  }
  elementRef.hidden = false;
  elementRef.textContent = text;
  elementRef.dataset.type = type || 'info';
}

function sortableRows(container) {
  return Array.from(container.querySelectorAll('.module-row[data-sortable="true"]'));
}

function sortableRowIds(container) {
  return sortableRows(container).map((row) => row.dataset.moduleRow);
}

function sameOrder(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** 拖动时按其他可排序行的中心线决定插到哪一行之前；拖到末尾则放到最后一个可排序行之后。 */
function moveRowByPointer(container, row, clientY) {
  const others = sortableRows(container).filter((item) => item !== row);
  if (others.length === 0) return;
  const target = others.find((item) => {
    const rect = item.getBoundingClientRect();
    return clientY < rect.top + rect.height / 2;
  });
  if (target) {
    if (row.nextElementSibling !== target) container.insertBefore(row, target);
  } else {
    const last = others[others.length - 1];
    if (row.previousElementSibling !== last) last.after(row);
  }
}

/**
 * 为排序手柄绑定 Pointer Events 拖动（鼠标/触摸/触控笔）和键盘排序（↑↓/Home/End）。
 * 列表每次重绘都会创建新手柄，监听器随旧节点一起释放。
 */
function bindReorderHandle(container, handle, onReorder) {
  const row = handle.closest('.module-row');
  if (!row) return;
  let drag = null;

  function releaseCapture(pointerId) {
    if (!handle.hasPointerCapture || !handle.hasPointerCapture(pointerId)) return;
    try {
      handle.releasePointerCapture(pointerId);
    } catch {
      // 指针可能已结束，忽略释放失败。
    }
  }

  function cleanup(pointerId) {
    releaseCapture(pointerId);
    row.classList.remove('is-dragging');
    container.classList.remove('is-sorting');
    handle.setAttribute('aria-pressed', 'false');
  }

  function onWindowPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.cancelable) event.preventDefault();
    moveRowByPointer(container, row, event.clientY);
  }

  function onWindowPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finish(true);
  }

  function onWindowPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finish(false);
  }

  function onWindowBlur() {
    if (drag) finish(false);
  }

  function finish(commit) {
    if (!drag) return;
    const current = drag;
    drag = null;
    // 拖动中移动行节点会让浏览器释放指针捕获，因此移动/抬起监听挂在 window 上，
    // 每次拖动开始时添加、结束时移除，避免重绘后遗留监听。
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    window.removeEventListener('blur', onWindowBlur);
    if (!commit) {
      for (const id of current.originalOrder) {
        const item = container.querySelector(`.module-row[data-module-row="${id}"]`);
        if (item) container.appendChild(item);
      }
    }
    cleanup(current.pointerId);
    if (!commit) {
      handle.focus({ preventScroll: true });
      return;
    }
    const nextOrder = sortableRowIds(container);
    if (sameOrder(nextOrder, current.originalSortableOrder)) return;
    if (typeof onReorder === 'function') {
      onReorder(nextOrder, row.dataset.moduleRow);
    } else {
      handle.focus({ preventScroll: true });
    }
  }

  handle.addEventListener('pointerdown', (event) => {
    if (drag) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (handle.disabled) return;
    event.preventDefault();
    drag = {
      pointerId: event.pointerId,
      originalOrder: Array.from(container.querySelectorAll('.module-row')).map(
        (item) => item.dataset.moduleRow
      ),
      originalSortableOrder: sortableRowIds(container),
    };
    handle.focus({ preventScroll: true });
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // 某些环境不支持指针捕获，仍可用键盘排序。
    }
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    row.classList.add('is-dragging');
    container.classList.add('is-sorting');
    handle.setAttribute('aria-pressed', 'true');
  });

  handle.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const rows = sortableRows(container);
    const index = rows.indexOf(row);
    if (index < 0) return;
    let targetIndex = index;
    if (event.key === 'ArrowUp') targetIndex = index - 1;
    else if (event.key === 'ArrowDown') targetIndex = index + 1;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = rows.length - 1;
    if (targetIndex < 0 || targetIndex >= rows.length || targetIndex === index) return;
    if (targetIndex < index) container.insertBefore(row, rows[targetIndex]);
    else rows[targetIndex].after(row);
    const nextOrder = sortableRowIds(container);
    if (typeof onReorder === 'function') {
      onReorder(nextOrder, row.dataset.moduleRow);
    } else {
      handle.focus({ preventScroll: true });
    }
  });
}

export function renderModuleManager(container, model) {
  if (!container) return;
  const {
    catalog = MODULE_CATALOG,
    enabledIds = [],
    permissions = [],
    accessModules = [],
    authenticated = false,
    busyModuleId = null,
    onReorder = null,
  } = model || {};
  const enabled = new Set(enabledIds);
  const accessById = new Map(accessModules.map((item) => [item.id, item]));
  const visible = getVisibleModules(enabledIds, permissions, catalog);
  const moduleById = new Map(catalog.map((module) => [module.id, module]));
  const permittedFor = (module) =>
    isModulePermitted(module, permissions, catalog) || accessById.get(module.id)?.granted === true;

  // 可排序的是“已显示且有权限”的模块，按保存的顺序排列；其余模块（已隐藏或未授权）
  // 保持注册表顺序排在后面，避免隐藏模块突然出现在已显示模块之间。
  const sortableIds = normalizeModuleIds(enabledIds, catalog).filter((id) => {
    const module = moduleById.get(id);
    return module ? permittedFor(module) : false;
  });
  const sortableSet = new Set(sortableIds);
  const orderedModules = [
    ...sortableIds.map((id) => moduleById.get(id)),
    ...catalog.filter((module) => !sortableSet.has(module.id)),
  ];
  const canReorder = sortableIds.length > 1;
  const handleDisabled = canReorder && busyModuleId !== null;

  const rows = orderedModules.map((module) => {
    const access = accessById.get(module.id) || null;
    const permitted = permittedFor(module);
    const isEnabled = enabled.has(module.id);
    const restricted = module.requiresApproval === true;
    const pending = access?.request?.status === 'pending';
    const rejected = access?.request?.status === 'rejected';
    const removable = canDisableModule(module.id, enabledIds, permissions, catalog);
    const sortable = canReorder && sortableSet.has(module.id);

    const row = element(
      'article',
      `module-row${permitted && isEnabled ? ' is-enabled' : ''}${permitted ? '' : ' is-locked'}`
    );
    row.dataset.moduleRow = module.id;
    if (sortable) row.dataset.sortable = 'true';

    let dragControl = null;
    if (canReorder) {
      if (sortable) {
        dragControl = element('button', 'module-drag-handle');
        dragControl.type = 'button';
        dragControl.dataset.moduleDragHandle = module.id;
        const position = sortableIds.indexOf(module.id) + 1;
        dragControl.setAttribute(
          'aria-label',
          `调整“${module.label}”的顺序，当前第 ${position} 项，共 ${sortableIds.length} 项。可拖动，或按上下方向键、Home、End 键移动`
        );
        dragControl.setAttribute('title', handleDisabled ? '正在处理其他操作' : '拖动排序，也可用方向键调整');
        dragControl.disabled = handleDisabled;
        dragControl.appendChild(icon('drag', 'icon module-drag-icon'));
      } else {
        dragControl = element('span', 'module-drag-spacer');
        dragControl.setAttribute('aria-hidden', 'true');
      }
    }

    const iconBox = element('span', 'module-row-icon');
    iconBox.appendChild(icon(module.icon));

    const copy = element('div', 'module-row-copy');
    const heading = element('div', 'module-row-heading');
    const name = element('span', 'module-row-name', module.label);
    heading.appendChild(name);
    if (restricted) {
      heading.appendChild(
        element('span', `module-badge${permitted ? ' is-granted' : ''}`, permitted ? '已授权' : '需管理员授权')
      );
    }
    copy.appendChild(heading);
    copy.appendChild(element('p', 'module-row-desc', module.description || ''));

    let note = '';
    if (!permitted && restricted) {
      if (pending) note = '权限申请已提交，等待管理员审核。';
      else if (rejected) note = '上次申请未通过，可以重新申请。';
      else if (!authenticated) note = '登录后可以向管理员申请使用权限。';
    }
    if (note) copy.appendChild(element('p', 'module-row-note', note));

    const action = element('div', 'module-row-action');
    if (!permitted) {
      if (pending) {
        action.appendChild(element('span', 'module-request-pending', '等待审核'));
      } else {
        const button = element(
          'button',
          'btn btn-ghost btn-sm module-request-btn',
          busyModuleId === module.id ? '提交中…' : authenticated ? (rejected ? '重新申请' : '申请权限') : '登录后申请'
        );
        button.type = 'button';
        button.dataset.moduleRequest = module.id;
        button.disabled = !authenticated || busyModuleId !== null;
        if (!authenticated) button.setAttribute('title', '请先登录账号');
        action.appendChild(button);
      }
    } else {
      const toggle = element('label', 'module-toggle');
      toggle.appendChild(element('span', 'module-toggle-label', isEnabled ? '显示中' : '已隐藏'));
      const button = element('button', 'module-switch');
      button.type = 'button';
      button.setAttribute('role', 'switch');
      button.setAttribute('aria-checked', isEnabled ? 'true' : 'false');
      button.setAttribute('aria-label', `${isEnabled ? '从左侧栏移除' : '添加到左侧栏'}：${module.label}`);
      button.dataset.moduleToggle = module.id;
      button.disabled = (isEnabled && !removable) || busyModuleId !== null;
      if (isEnabled && !removable) button.setAttribute('title', '至少保留一个可用模块');
      button.appendChild(element('span', 'module-switch-thumb'));
      toggle.appendChild(button);
      action.appendChild(toggle);
    }

    row.append(...[dragControl, iconBox, copy, action].filter(Boolean));
    return row;
  });

  container.replaceChildren(...rows);
  if (canReorder) {
    container.querySelectorAll('[data-module-drag-handle]').forEach((handle) => {
      bindReorderHandle(container, handle, onReorder);
    });
  }
  if (visible.length === 1) {
    const onlyVisible = container.querySelector(
      `[data-module-row="${visible[0].id}"] .module-switch`
    );
    if (onlyVisible) onlyVisible.setAttribute('title', '至少保留一个可用模块');
  }
}
