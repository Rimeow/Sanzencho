/**
 * 参禅町 Sanzencho · 模块栏编辑界面
 * 纯渲染组件：展示模块图标、说明、启用开关与需审批模块的申请状态；操作由 app.js 代理。
 */
import {
  MODULE_CATALOG,
  canDisableModule,
  getVisibleModules,
  isModulePermitted,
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

export function renderModuleManager(container, model) {
  if (!container) return;
  const {
    catalog = MODULE_CATALOG,
    enabledIds = [],
    permissions = [],
    accessModules = [],
    authenticated = false,
    busyModuleId = null,
  } = model || {};
  const enabled = new Set(enabledIds);
  const accessById = new Map(accessModules.map((item) => [item.id, item]));
  const visible = getVisibleModules(enabledIds, permissions, catalog);

  const rows = catalog.map((module) => {
    const access = accessById.get(module.id) || null;
    const permitted =
      isModulePermitted(module, permissions, catalog) || access?.granted === true;
    const isEnabled = enabled.has(module.id);
    const restricted = module.requiresApproval === true;
    const pending = access?.request?.status === 'pending';
    const rejected = access?.request?.status === 'rejected';
    const removable = canDisableModule(module.id, enabledIds, permissions, catalog);

    const row = element(
      'article',
      `module-row${permitted && isEnabled ? ' is-enabled' : ''}${permitted ? '' : ' is-locked'}`
    );
    row.dataset.moduleRow = module.id;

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

    row.append(iconBox, copy, action);
    return row;
  });

  container.replaceChildren(...rows);
  if (visible.length === 1) {
    const onlyVisible = container.querySelector(
      `[data-module-row="${visible[0].id}"] .module-switch`
    );
    if (onlyVisible) onlyVisible.setAttribute('title', '至少保留一个可用模块');
  }
}
