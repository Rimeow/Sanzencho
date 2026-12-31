/**
 * 参禅町 Sanzencho · 模块注册表（前后端共享）
 * 新增模块时在这里登记元数据，前端在 app.js 的视图渲染表注册页面。
 * requiresApproval: true 的模块自动使用 "module:<id>" 权限，由管理员授权后使用。
 */
export const MODULE_CATALOG = Object.freeze([
  Object.freeze({
    id: 'home',
    label: '主页',
    icon: 'home',
    description: '搜索网页与常用入口',
    defaultEnabled: true,
    requiresApproval: false,
  }),
  Object.freeze({
    id: 'today',
    label: '今日',
    icon: 'today',
    description: '今日日程、待办与小结',
    defaultEnabled: true,
    requiresApproval: false,
  }),
  Object.freeze({
    id: 'calendar',
    label: '日历',
    icon: 'calendar',
    description: '月历与每日安排',
    defaultEnabled: true,
    requiresApproval: false,
  }),
  Object.freeze({
    id: 'tasks',
    label: '待办',
    icon: 'tasks',
    description: '待办清单、筛选与优先级',
    defaultEnabled: true,
    requiresApproval: false,
  }),
  Object.freeze({
    id: 'notes',
    label: '随记',
    icon: 'note',
    description: '每日随记与历史归档',
    defaultEnabled: true,
    requiresApproval: false,
  }),
  Object.freeze({
    id: 'admin',
    label: '管理工具',
    icon: 'shield',
    description: '用户、角色与权限管理',
    defaultEnabled: true,
    requiresApproval: false,
    adminOnly: true,
  }),
]);

export const MODULE_IDS = Object.freeze(MODULE_CATALOG.map((module) => module.id));

export function getModuleById(moduleId, catalog = MODULE_CATALOG) {
  return catalog.find((module) => module.id === moduleId) || null;
}

export function requiredModulePermission(moduleOrId, catalog = MODULE_CATALOG) {
  const module = typeof moduleOrId === 'string' ? getModuleById(moduleOrId, catalog) : moduleOrId;
  if (!module) return null;
  if (module.adminOnly === true) return 'admin.access';
  if (module.requiresApproval !== true) return null;
  return `module:${module.id}`;
}

function toPermissionSet(permissions) {
  if (permissions instanceof Set) return permissions;
  return new Set(Array.isArray(permissions) ? permissions : []);
}

export function isModulePermitted(moduleOrId, permissions = [], catalog = MODULE_CATALOG) {
  const module = typeof moduleOrId === 'string' ? getModuleById(moduleOrId, catalog) : moduleOrId;
  if (!module) return false;
  const permission = requiredModulePermission(module, catalog);
  return permission === null || toPermissionSet(permissions).has(permission);
}

/** 去重并过滤未知/未来已移除的模块 ID，保留调用方给定的顺序。 */
export function normalizeModuleIds(ids, catalog = MODULE_CATALOG) {
  const known = new Set(catalog.map((module) => module.id));
  const seen = new Set();
  const result = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function getDefaultModuleIds(catalog = MODULE_CATALOG) {
  const defaults = catalog
    .filter((module) => module.defaultEnabled !== false && module.requiresApproval !== true)
    .map((module) => module.id);
  if (defaults.length > 0) return defaults;
  return catalog.filter((module) => module.requiresApproval !== true).map((module) => module.id);
}

/**
 * 计算当前真正可见的模块（已启用且有权限）。
 * 若保存的偏好与权限组合后无任何可用模块，则回退到默认可用的核心模块，避免导航被清空。
 */
export function getVisibleModules(enabledIds, permissions = [], catalog = MODULE_CATALOG) {
  const byId = new Map(catalog.map((module) => [module.id, module]));
  const visible = normalizeModuleIds(enabledIds, catalog)
    .map((id) => byId.get(id))
    .filter((module) => isModulePermitted(module, permissions, catalog));
  const permitted = catalog.filter((module) => isModulePermitted(module, permissions, catalog));
  if (visible.length > 0) return visible;
  const fallback = permitted.filter((module) => module.defaultEnabled !== false);
  if (fallback.length > 0) return fallback;
  return permitted.slice(0, 1);
}

/** 判断一个已启用且有权限的模块能否从栏中移除：至少保留一个当前可用模块。 */
export function canDisableModule(moduleId, enabledIds, permissions = [], catalog = MODULE_CATALOG) {
  const visible = getVisibleModules(enabledIds, permissions, catalog);
  return !(visible.length <= 1 && visible[0].id === moduleId);
}
