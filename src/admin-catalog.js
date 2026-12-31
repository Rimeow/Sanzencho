/**
 * 参禅町 Sanzencho · 管理员角色与能力目录（前后端共享）
 * 角色决定固定的管理能力；未来新增管理功能时在这里登记能力，再加入对应角色。
 */
export const ADMIN_CAPABILITIES = Object.freeze([
  Object.freeze({
    id: 'admin.access',
    label: '进入管理工具',
    description: '显示并打开管理员专属的「管理工具」模块',
  }),
  Object.freeze({
    id: 'admin.users.view',
    label: '查看用户信息',
    description: '查看所有用户的资料、状态、数据统计与权限',
  }),
  Object.freeze({
    id: 'admin.users.disable',
    label: '启停普通用户',
    description: '禁用或重新启用普通用户账号',
  }),
  Object.freeze({
    id: 'admin.module_permissions.manage',
    label: '管理普通用户模块权限',
    description: '授予或收回普通用户的受限模块权限',
  }),
  Object.freeze({
    id: 'admin.users.manage_admins',
    label: '管理管理员账号',
    description: '禁用或重新启用管理员与超级管理员账号',
  }),
  Object.freeze({
    id: 'admin.roles.manage',
    label: '管理账号角色',
    description: '调整普通用户、管理员与超级管理员角色',
  }),
  Object.freeze({
    id: 'admin.audit.view',
    label: '查看管理记录',
    description: '查看管理员操作审计日志',
  }),
]);

const ALL_CAPABILITY_IDS = Object.freeze(ADMIN_CAPABILITIES.map((item) => item.id));

export const ADMIN_ROLE_DEFINITIONS = Object.freeze([
  Object.freeze({
    id: 'user',
    label: '普通用户',
    description: '使用自己的日程、待办、随记，以及管理员授予的受限模块权限。',
    capabilities: Object.freeze([]),
  }),
  Object.freeze({
    id: 'admin',
    label: '管理员',
    description:
      '查看所有用户，启停普通用户，管理普通用户的受限模块权限，并查看管理记录。',
    capabilities: Object.freeze([
      'admin.access',
      'admin.users.view',
      'admin.users.disable',
      'admin.module_permissions.manage',
      'admin.audit.view',
    ]),
  }),
  Object.freeze({
    id: 'super_admin',
    label: '超级管理员',
    description:
      '拥有管理员全部能力，并可调整账号角色、启停管理员账号，用于系统治理。',
    capabilities: ALL_CAPABILITY_IDS,
  }),
]);

export const ADMIN_ROLE_IDS = Object.freeze(ADMIN_ROLE_DEFINITIONS.map((role) => role.id));
export const ADMIN_ROLE_LABELS = Object.freeze(
  Object.fromEntries(ADMIN_ROLE_DEFINITIONS.map((role) => [role.id, role.label]))
);
export const ADMIN_CAPABILITY_LABELS = Object.freeze(
  Object.fromEntries(ADMIN_CAPABILITIES.map((capability) => [capability.id, capability.label]))
);
export const ADMIN_AUDIT_ACTION_LABELS = Object.freeze({
  'bootstrap.super_admin': '初始化超级管理员',
  'user.role.update': '调整账号角色',
  'user.status.disable': '禁用账号',
  'user.status.enable': '启用账号',
  'module_permission.grant': '授予模块权限',
  'module_permission.revoke': '收回模块权限',
  'module_request.approve': '通过模块权限申请',
  'module_request.reject': '拒绝模块权限申请',
});

export function getAdminRole(roleId) {
  return ADMIN_ROLE_DEFINITIONS.find((role) => role.id === roleId) || null;
}

export function isAdminRole(roleId) {
  return roleId === 'admin' || roleId === 'super_admin';
}

export function isSuperAdminRole(roleId) {
  return roleId === 'super_admin';
}

export function getRoleCapabilities(roleId) {
  const role = getAdminRole(roleId);
  return role ? [...role.capabilities] : [];
}

export function roleHasCapability(roleId, capabilityId) {
  const role = getAdminRole(roleId);
  return Boolean(role && role.capabilities.includes(capabilityId));
}

export function getAuditActionLabel(action) {
  return ADMIN_AUDIT_ACTION_LABELS[action] || action || '未知操作';
}
