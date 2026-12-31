/**
 * 参禅町 Sanzencho · 管理工具视图
 * 仅管理员模块可见；所有用户内容通过 textContent 渲染，不拼接 innerHTML。
 * 权限规则由服务端最终校验，本模块只根据返回的角色/能力决定界面控件是否可用。
 */
import { createApiClient } from './api-client.js';
import {
  ADMIN_CAPABILITY_LABELS,
  ADMIN_ROLE_LABELS,
  getAdminRole,
  isSuperAdminRole,
  roleHasCapability,
} from './admin-catalog.js';
import { formatDateTime, paintAvatar } from './account-view.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const adminClient = createApiClient({ timeoutMs: 15_000 });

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

function button(label, className = 'btn btn-ghost btn-sm', iconName = null) {
  const btn = element('button', className);
  btn.type = 'button';
  if (iconName) btn.appendChild(icon(iconName));
  btn.appendChild(element('span', '', label));
  return btn;
}

function formatFullDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return formatDateTime(value);
  }
}

function roleLabel(roleId) {
  return ADMIN_ROLE_LABELS[roleId] || getAdminRole(roleId)?.label || roleId || '未知角色';
}

function capabilityLabel(capabilityId) {
  return ADMIN_CAPABILITY_LABELS[capabilityId] || capabilityId;
}

function formatDataCountsLabel(counts) {
  const c = counts || {};
  return `${c.events || 0} 条日程 · ${c.tasks || 0} 项待办 · ${c.notes || 0} 篇随记 · ${c.focusDays || 0} 天专注`;
}

function roleBadge(roleId) {
  return element('span', `admin-role-badge role-${roleId}`, roleLabel(roleId));
}

function formatAuditDetail(log) {
  if (!log || !log.detail) return '';
  const detail = log.detail;
  if (typeof detail === 'string') return detail;
  switch (log.action) {
    case 'user.role.update':
      return `角色：${roleLabel(detail.from)} → ${roleLabel(detail.to)}`;
    case 'user.status.disable':
    case 'user.status.enable':
      return detail.disabled ? '账号已禁用并撤销活跃会话' : '账号已重新启用';
    case 'module_permission.grant':
    case 'module_permission.revoke':
      return `${detail.moduleLabel || detail.moduleId || '受限模块'} · ${
        detail.granted ? '已授予' : '已收回'
      }`;
    case 'module_request.approve':
    case 'module_request.reject':
      return `${detail.moduleId || '受限模块'}${detail.reviewNote ? ` · ${detail.reviewNote}` : ''}`;
    default:
      try {
        return JSON.stringify(detail);
      } catch {
        return '';
      }
  }
}

function normalizeOverview(response) {
  return {
    actor: response.actor || { id: '', email: '', displayName: '', role: 'user', capabilities: [] },
    users: Array.isArray(response.users) ? response.users : [],
    roles: Array.isArray(response.roles) ? response.roles : [],
    capabilities: Array.isArray(response.capabilities) ? response.capabilities : [],
    modulePermissions: Array.isArray(response.modulePermissions) ? response.modulePermissions : [],
    accessRequests: Array.isArray(response.accessRequests) ? response.accessRequests : [],
    auditLogs: Array.isArray(response.auditLogs) ? response.auditLogs : [],
  };
}

function filterUsers(users, search, roleFilter) {
  const query = String(search || '').trim().toLowerCase();
  return users.filter((user) => {
    if (roleFilter !== 'all' && user.role !== roleFilter) return false;
    if (!query) return true;
    return [user.displayName, user.email, user.id]
      .filter((value) => typeof value === 'string')
      .some((value) => value.toLowerCase().includes(query));
  });
}

/**
 * 渲染管理工具视图。数据异步加载；视图被替换后旧请求会被忽略。
 */
export function renderAdminView() {
  const view = element('section', 'view admin-view');
  view.dataset.adminView = '';

  const state = {
    data: null,
    loading: true,
    error: null,
    busy: false,
    message: null,
    search: '',
    roleFilter: 'all',
  };

  function setMessage(text, type = 'info') {
    state.message = text ? { text, type } : null;
  }

  async function load(options = {}) {
    if (!view.isConnected) return;
    if (!options.silent) {
      state.loading = true;
      state.error = null;
      state.busy = false;
      render();
    }
    try {
      const response = await adminClient.admin.getOverview();
      if (!view.isConnected) return;
      state.data = normalizeOverview(response);
      state.loading = false;
      state.error = null;
      state.busy = false;
      render();
    } catch (error) {
      if (!view.isConnected) return;
      state.loading = false;
      state.busy = false;
      if (state.data) {
        setMessage(error.message || '刷新管理数据失败，请稍后重试。', 'error');
        render();
      } else {
        state.error = error;
        render();
      }
    }
  }

  async function runAction(task, successText) {
    if (state.busy) return;
    state.busy = true;
    setMessage('正在保存修改…', 'info');
    render();
    try {
      await task();
      const response = await adminClient.admin.getOverview();
      if (!view.isConnected) return;
      state.data = normalizeOverview(response);
      state.error = null;
      state.loading = false;
      state.busy = false;
      state.message = { text: successText, type: 'success' };
      render();
    } catch (error) {
      if (!view.isConnected) return;
      state.busy = false;
      setMessage(error.message || '操作失败，请稍后重试。', 'error');
      render();
    }
  }

  function buildHeader() {
    const head = element('header', 'page-head admin-head');
    const copy = element('div', 'page-head-copy');
    copy.append(
      element('p', 'eyebrow', 'ADMINISTRATION'),
      element('h1', 'page-title admin-title', '管理工具'),
      element(
        'p',
        'admin-lead',
        '查看所有用户、调整账号角色与状态、管理普通用户的受限模块权限，并查看管理员操作记录。'
      )
    );
    let actor = null;
    if (state.data) {
      const { actor: info } = state.data;
      actor = element('div', 'admin-actor');
      const avatar = element('span', 'account-avatar account-avatar--sm admin-actor-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      paintAvatar(avatar, {
        id: info.id,
        avatar: info.avatar || 'initial',
        avatarUpdatedAt: info.avatarUpdatedAt || null,
        displayName: info.displayName,
      });
      const actorCopy = element('span', 'admin-actor-copy');
      actorCopy.append(
        element('span', 'admin-actor-name', info.displayName || '管理员'),
        element('span', 'admin-actor-role', roleLabel(info.role))
      );
      actor.append(avatar, actorCopy);
    }
    const actions = element('div', 'admin-head-actions');
    if (state.data) {
      const refresh = button('刷新', 'btn btn-ghost btn-sm admin-refresh', 'reset');
      refresh.disabled = state.busy;
      refresh.addEventListener('click', () => {
        setMessage('', 'info');
        void load({ silent: true });
      });
      actions.appendChild(refresh);
    }
    if (actor) copy.appendChild(actor);
    head.append(copy, actions);
    return head;
  }

  function buildMessage() {
    const message = element('p', 'admin-message');
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');
    if (!state.message) {
      message.hidden = true;
      return message;
    }
    message.hidden = false;
    message.dataset.type = state.message.type;
    message.textContent = state.message.text;
    return message;
  }

  function buildStats(data) {
    const users = data.users;
    const counts = {
      total: users.length,
      super_admin: users.filter((user) => user.role === 'super_admin').length,
      admin: users.filter((user) => user.role === 'admin').length,
      user: users.filter((user) => user.role === 'user').length,
      disabled: users.filter((user) => user.disabled).length,
    };
    const stats = element('div', 'admin-stats');
    const items = [
      ['全部用户', counts.total, 'total'],
      ['超级管理员', counts.super_admin, 'super_admin'],
      ['管理员', counts.admin, 'admin'],
      ['普通用户', counts.user, 'user'],
      ['已禁用', counts.disabled, 'disabled'],
    ];
    for (const [label, value, key] of items) {
      const card = element('div', `admin-stat admin-stat--${key}`);
      card.append(
        element('span', 'admin-stat-value serif', String(value)),
        element('span', 'admin-stat-label', label)
      );
      stats.appendChild(card);
    }
    return stats;
  }

  function buildUserCard(data, user) {
    const actor = data.actor;
    const isSelf = user.id === actor.id;
    const canManageRoles = roleHasCapability(actor.role, 'admin.roles.manage');
    const canManageStatus =
      !isSelf &&
      (isSuperAdminRole(actor.role)
        ? roleHasCapability(actor.role, 'admin.users.manage_admins')
        : roleHasCapability(actor.role, 'admin.users.disable') && user.role === 'user');
    const canManagePermissions =
      roleHasCapability(actor.role, 'admin.module_permissions.manage') &&
      user.role === 'user' &&
      !isSelf;
    const card = element(
      'article',
      `admin-user-card${user.disabled ? ' is-disabled' : ''}${isSelf ? ' is-self' : ''}`
    );
    card.dataset.adminUser = user.id;

    const head = element('header', 'admin-user-head');
    const avatar = element('span', 'account-avatar admin-user-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    paintAvatar(avatar, user);
    const identity = element('div', 'admin-user-identity');
    const nameRow = element('div', 'admin-user-name-row');
    nameRow.appendChild(element('strong', 'admin-user-name', user.displayName));
    nameRow.appendChild(roleBadge(user.role));
    if (isSelf) nameRow.appendChild(element('span', 'admin-self-badge', '当前账号'));
    if (user.disabled) nameRow.appendChild(element('span', 'admin-status-badge is-disabled', '已禁用'));
    if (!user.emailVerified) {
      nameRow.appendChild(element('span', 'admin-status-badge is-unverified', '邮箱未验证'));
    }
    identity.append(
      nameRow,
      element('p', 'admin-user-email', user.email),
      element('p', 'admin-user-id', `用户 ID：${user.id}`)
    );
    head.append(avatar, identity);

    const meta = element('dl', 'admin-user-meta');
    const addMeta = (label, value) => {
      const item = element('div', 'admin-meta-item');
      item.append(element('dt', '', label), element('dd', '', value));
      meta.appendChild(item);
    };
    addMeta('注册时间', formatFullDate(user.createdAt));
    addMeta('最近活跃', user.lastSeenAt ? formatFullDate(user.lastSeenAt) : '暂无活跃会话');
    addMeta('活跃会话', `${user.activeSessions} 个`);
    addMeta(
      '云端数据',
      user.dataVersion > 0 ? formatDataCountsLabel(user.dataCounts) : '尚无云端数据'
    );

    const controls = element('div', 'admin-user-controls');
    const roleField = element('label', 'admin-field');
    roleField.appendChild(element('span', 'admin-field-label', '角色'));
    const roleSelect = element('select', 'admin-select');
    const roleOptions = data.roles.length > 0 ? data.roles : [{ id: user.role, label: roleLabel(user.role) }];
    for (const role of roleOptions) {
      const option = element('option', '', role.label || roleLabel(role.id));
      option.value = role.id;
      roleSelect.appendChild(option);
    }
    roleSelect.value = user.role;
    roleSelect.dataset.adminRole = user.id;
    roleSelect.setAttribute('aria-label', `调整 ${user.displayName} 的角色`);
    roleSelect.disabled = state.busy || !canManageRoles || isSelf;
    if (!canManageRoles) roleSelect.title = '只有超级管理员可以调整账号角色';
    else if (isSelf) roleSelect.title = '不能修改自己的角色';
    roleSelect.addEventListener('change', () => {
      const nextRole = roleSelect.value;
      if (nextRole === user.role) return;
      const confirmed = window.confirm(
        `确定将“${user.displayName}”的角色从“${roleLabel(user.role)}”调整为“${roleLabel(nextRole)}”吗？`
      );
      if (!confirmed) {
        roleSelect.value = user.role;
        return;
      }
      void runAction(
        () => adminClient.admin.updateUserRole(user.id, nextRole),
        `已将“${user.displayName}”的角色调整为“${roleLabel(nextRole)}”。`
      );
    });
    roleField.appendChild(roleSelect);

    const statusButton = button(
      user.disabled ? '启用账号' : '禁用账号',
      `btn btn-sm admin-status-button ${user.disabled ? 'btn-soft' : 'btn-ghost'}`
    );
    statusButton.dataset.adminStatus = user.id;
    statusButton.disabled = state.busy || !canManageStatus;
    if (!canManageStatus) {
      statusButton.title = isSelf
        ? '不能修改自己的账号状态'
        : '只有超级管理员可以管理管理员账号';
    }
    statusButton.addEventListener('click', () => {
      const nextDisabled = !user.disabled;
      const confirmed = window.confirm(
        nextDisabled
          ? `确定禁用“${user.displayName}”吗？其活跃会话将立即失效。`
          : `确定重新启用“${user.displayName}”吗？`
      );
      if (!confirmed) return;
      void runAction(
        () => adminClient.admin.setUserDisabled(user.id, nextDisabled),
        nextDisabled
          ? `已禁用“${user.displayName}”并撤销其活跃会话。`
          : `已重新启用“${user.displayName}”。`
      );
    });

    controls.append(roleField, statusButton);

    const permissionBox = element('div', 'admin-user-permissions');
    const permissionTitle = element('span', 'admin-field-label', '受限模块权限');
    permissionBox.appendChild(permissionTitle);
    if (data.modulePermissions.length === 0) {
      permissionBox.appendChild(
        element('span', 'admin-permission-note', '当前没有需要单独授权的受限模块。')
      );
    } else if (user.role !== 'user') {
      permissionBox.appendChild(
        element('span', 'admin-permission-note', '管理员角色自动拥有全部受限模块权限。')
      );
    } else {
      const toggles = element('div', 'admin-permission-toggles');
      for (const item of data.modulePermissions) {
        const granted = user.modulePermissions.includes(item.permission);
        const toggle = button(
          `${item.label}：${granted ? '已授权' : '未授权'}`,
          `admin-permission-toggle${granted ? ' is-granted' : ''}`
        );
        toggle.dataset.adminPermission = user.id;
        toggle.dataset.moduleId = item.moduleId;
        toggle.setAttribute('aria-pressed', granted ? 'true' : 'false');
        toggle.disabled = state.busy || !canManagePermissions;
        if (item.description) toggle.title = item.description;
        toggle.addEventListener('click', () => {
          void runAction(
            () => adminClient.admin.setModulePermission(user.id, item.moduleId, !granted),
            granted
              ? `已收回“${user.displayName}”的“${item.label}”模块权限。`
              : `已授予“${user.displayName}”的“${item.label}”模块权限。`
          );
        });
        toggles.appendChild(toggle);
      }
      permissionBox.appendChild(toggles);
    }
    controls.appendChild(permissionBox);
    if (isSelf) {
      controls.appendChild(
        element('p', 'admin-self-note', '这是当前登录账号，不能在此修改自己的角色或账号状态。')
      );
    }

    card.append(head, meta, controls);
    return card;
  }

  function buildUsersSection(data) {
    const section = element('section', 'admin-panel admin-users-panel');
    section.setAttribute('aria-labelledby', 'admin-users-title');
    const header = element('header', 'admin-panel-head');
    const title = element('h2', 'admin-panel-title', '用户管理');
    title.id = 'admin-users-title';
    const count = element('span', 'admin-panel-count');
    header.append(title, count);

    const toolbar = element('div', 'admin-toolbar');
    const search = element('input', 'admin-search');
    search.type = 'search';
    search.placeholder = '搜索昵称、邮箱或用户 ID';
    search.value = state.search;
    search.setAttribute('aria-label', '搜索用户');
    const roleFilter = element('select', 'admin-filter');
    roleFilter.setAttribute('aria-label', '按角色筛选');
    const allOption = element('option', '', '全部角色');
    allOption.value = 'all';
    roleFilter.appendChild(allOption);
    for (const role of data.roles) {
      const option = element('option', '', role.label || roleLabel(role.id));
      option.value = role.id;
      roleFilter.appendChild(option);
    }
    roleFilter.value = state.roleFilter;
    toolbar.append(search, roleFilter);

    const listHost = element('div', 'admin-user-list');
    const updateList = () => {
      const filtered = filterUsers(data.users, state.search, state.roleFilter);
      count.textContent = `显示 ${filtered.length} / 共 ${data.users.length} 位用户`;
      if (filtered.length === 0) {
        listHost.replaceChildren(element('p', 'admin-empty', '没有符合条件的用户。'));
        return;
      }
      listHost.replaceChildren(...filtered.map((user) => buildUserCard(data, user)));
    };
    search.addEventListener('input', () => {
      state.search = search.value;
      updateList();
    });
    roleFilter.addEventListener('change', () => {
      state.roleFilter = roleFilter.value;
      updateList();
    });
    section.append(header, toolbar, listHost);
    updateList();
    return section;
  }

  function buildReferenceSection(data) {
    const wrapper = element('div', 'admin-reference-grid');
    const capLabels = new Map(data.capabilities.map((item) => [item.id, item.label]));

    const rolesPanel = element('section', 'admin-panel admin-role-panel');
    rolesPanel.setAttribute('aria-labelledby', 'admin-role-title');
    const rolesHead = element('header', 'admin-panel-head');
    const rolesTitle = element('h2', 'admin-panel-title', '角色与能力');
    rolesTitle.id = 'admin-role-title';
    rolesHead.appendChild(rolesTitle);
    rolesPanel.append(
      rolesHead,
      element(
        'p',
        'admin-panel-note',
        '角色决定固定的管理能力；普通用户还可以由管理员单独授予受限模块权限。'
      )
    );
    const roleList = element('div', 'admin-role-list');
    for (const role of data.roles) {
      const card = element('article', `admin-role-card role-${role.id}`);
      const cardHead = element('div', 'admin-role-card-head');
      cardHead.append(roleBadge(role.id), element('strong', '', role.label || roleLabel(role.id)));
      card.appendChild(cardHead);
      if (role.description) card.appendChild(element('p', 'admin-role-desc', role.description));
      const caps = element('div', 'admin-capability-chips');
      if (!Array.isArray(role.capabilities) || role.capabilities.length === 0) {
        caps.appendChild(element('span', 'admin-capability-chip is-muted', '无管理能力'));
      } else {
        for (const cap of role.capabilities) {
          caps.appendChild(
            element('span', 'admin-capability-chip', capLabels.get(cap) || capabilityLabel(cap))
          );
        }
      }
      card.appendChild(caps);
      roleList.appendChild(card);
    }
    rolesPanel.appendChild(roleList);

    const permissionsPanel = element('section', 'admin-panel admin-permission-panel');
    permissionsPanel.setAttribute('aria-labelledby', 'admin-permission-title');
    const permissionsHead = element('header', 'admin-panel-head');
    const permissionsTitle = element('h2', 'admin-panel-title', '受限模块权限');
    permissionsTitle.id = 'admin-permission-title';
    permissionsHead.appendChild(permissionsTitle);
    permissionsPanel.append(
      permissionsHead,
      element(
        'p',
        'admin-panel-note',
        '这里自动列出模块注册表中需要单独授权的模块；未来新增的受限模块会直接出现在用户卡片的授权开关中。'
      )
    );
    if (data.modulePermissions.length === 0) {
      permissionsPanel.appendChild(
        element(
          'p',
          'admin-empty',
          '当前没有需要单独授权的受限模块。管理员工具本身仅管理员角色可见，不走单独授权。'
        )
      );
    } else {
      const list = element('div', 'admin-module-permission-list');
      for (const item of data.modulePermissions) {
        const row = element('div', 'admin-module-permission-item');
        const copy = element('div', 'admin-module-permission-copy');
        copy.append(
          element('strong', '', item.label || item.moduleId),
          element('small', '', item.description || '')
        );
        row.append(copy, element('code', 'admin-code', item.permission));
        list.appendChild(row);
      }
      permissionsPanel.appendChild(list);
    }
    wrapper.append(rolesPanel, permissionsPanel);
    return wrapper;
  }

  function buildRequestsSection(data) {
    if (data.accessRequests.length === 0 && data.modulePermissions.length === 0) return null;
    const section = element('section', 'admin-panel admin-request-panel');
    section.setAttribute('aria-labelledby', 'admin-request-title');
    const header = element('header', 'admin-panel-head');
    const title = element('h2', 'admin-panel-title', '待审核权限申请');
    title.id = 'admin-request-title';
    header.append(
      title,
      element('span', 'admin-panel-count', `${data.accessRequests.length} 条待处理`)
    );
    section.append(
      header,
      element(
        'p',
        'admin-panel-note',
        '普通用户提交的受限模块权限申请会出现在这里；通过后立即生效，拒绝后用户可重新申请。'
      )
    );
    if (data.accessRequests.length === 0) {
      section.appendChild(element('p', 'admin-empty', '暂无待审核的权限申请。'));
      return section;
    }
    const moduleLabels = new Map(
      data.modulePermissions.map((item) => [item.moduleId, item.label || item.moduleId])
    );
    const list = element('div', 'admin-request-list');
    for (const request of data.accessRequests) {
      const item = element('article', 'admin-request-item');
      const copy = element('div', 'admin-request-copy');
      const heading = element('div', 'admin-request-heading');
      heading.append(
        element('strong', '', request.displayName || request.email || '未知用户'),
        element(
          'span',
          'admin-request-module',
          moduleLabels.get(request.moduleId) || request.moduleId || '受限模块'
        )
      );
      copy.append(
        heading,
        element('p', 'admin-request-email', request.email || ''),
        element(
          'p',
          'admin-request-message',
          request.message ? `申请说明：${request.message}` : '申请说明：（未填写）'
        ),
        element('p', 'admin-request-time', `提交时间：${formatFullDate(request.createdAt)}`)
      );
      const actions = element('div', 'admin-request-actions');
      const approve = button('通过', 'btn btn-primary btn-sm');
      approve.dataset.adminRequestApprove = request.id;
      approve.disabled = state.busy;
      approve.addEventListener('click', () => {
        void runAction(
          () => adminClient.modules.approveRequest(request.id),
          `已通过“${request.displayName || request.email}”的“${
            moduleLabels.get(request.moduleId) || request.moduleId
          }”权限申请。`
        );
      });
      const reject = button('拒绝', 'btn btn-ghost btn-sm');
      reject.dataset.adminRequestReject = request.id;
      reject.disabled = state.busy;
      reject.addEventListener('click', () => {
        const confirmed = window.confirm(
          `确定拒绝“${request.displayName || request.email}”的“${
            moduleLabels.get(request.moduleId) || request.moduleId
          }”权限申请吗？`
        );
        if (!confirmed) return;
        void runAction(
          () => adminClient.modules.rejectRequest(request.id),
          `已拒绝“${request.displayName || request.email}”的“${
            moduleLabels.get(request.moduleId) || request.moduleId
          }”权限申请。`
        );
      });
      actions.append(approve, reject);
      item.append(copy, actions);
      list.appendChild(item);
    }
    section.appendChild(list);
    return section;
  }

  function buildAuditSection(data) {
    if (!roleHasCapability(data.actor.role, 'admin.audit.view')) return null;
    const section = element('section', 'admin-panel admin-audit-panel');
    section.setAttribute('aria-labelledby', 'admin-audit-title');
    const header = element('header', 'admin-panel-head');
    const title = element('h2', 'admin-panel-title', '最近管理记录');
    title.id = 'admin-audit-title';
    header.append(title, element('span', 'admin-panel-count', `${data.auditLogs.length} 条`));
    section.append(
      header,
      element(
        'p',
        'admin-panel-note',
        '记录角色、账号状态、模块权限与管理审核操作；不记录密码、令牌或会话内容。'
      )
    );
    if (data.auditLogs.length === 0) {
      section.appendChild(element('p', 'admin-empty', '暂无管理操作记录。'));
      return section;
    }
    const list = element('ol', 'admin-audit-list');
    for (const log of data.auditLogs) {
      const item = element('li', 'admin-audit-item');
      item.appendChild(element('time', 'admin-audit-time', formatFullDate(log.createdAt)));
      const body = element('div', 'admin-audit-body');
      const actorName = log.actor
        ? `${log.actor.displayName}（${log.actor.email}）`
        : '系统或已删除管理员';
      const targetName = log.target
        ? ` → ${log.target.displayName}（${log.target.email}）`
        : '';
      body.append(
        element('strong', 'admin-audit-action', log.actionLabel || log.action),
        element('span', 'admin-audit-route', `${actorName}${targetName}`)
      );
      const detail = formatAuditDetail(log);
      if (detail) body.appendChild(element('span', 'admin-audit-detail', detail));
      item.appendChild(body);
      list.appendChild(item);
    }
    section.appendChild(list);
    return section;
  }

  function buildContent() {
    if (state.loading && !state.data) {
      const loading = element('div', 'admin-state');
      loading.setAttribute('role', 'status');
      loading.append(
        icon('shield', 'admin-state-icon'),
        element('p', '', '正在读取用户、角色与权限信息…')
      );
      return loading;
    }
    if (state.error && !state.data) {
      const errorBox = element('div', 'admin-state admin-state--error');
      errorBox.setAttribute('role', 'alert');
      errorBox.append(
        icon('alert', 'admin-state-icon'),
        element('h2', 'admin-state-title', '无法加载管理工具'),
        element('p', '', state.error.message || '请稍后重试，或确认当前账号仍具有管理员权限。')
      );
      const retry = button('重新加载', 'btn btn-primary btn-sm', 'reset');
      retry.addEventListener('click', () => void load());
      errorBox.appendChild(retry);
      return errorBox;
    }
    if (!state.data) {
      return element('p', 'admin-empty', '暂无可显示的数据。');
    }
    const fragment = document.createDocumentFragment();
    fragment.append(buildStats(state.data), buildUsersSection(state.data));
    const requests = buildRequestsSection(state.data);
    if (requests) fragment.appendChild(requests);
    fragment.appendChild(buildReferenceSection(state.data));
    const audit = buildAuditSection(state.data);
    if (audit) fragment.appendChild(audit);
    const content = element('div', 'admin-content');
    content.appendChild(fragment);
    return content;
  }

  function render() {
    view.classList.toggle('is-busy', state.busy);
    view.replaceChildren(buildHeader(), buildMessage(), buildContent());
  }

  render();
  // 先插入文档再由 view 自行拉取，避免视图被快速切换后旧请求覆盖新页面。
  window.setTimeout(() => {
    if (view.isConnected) void load({ silent: true });
  }, 0);
  return view;
}
