/**
 * 参禅町 Sanzencho · 管理员工具服务
 * 提供用户总览、角色/状态管理、受限模块权限管理与审计记录。
 * 权限规则集中在服务层，HTTP 路由只负责鉴权入口与响应。
 */
import { API_ERROR_CODES } from '../../src/api-errors.js';
import {
  ADMIN_CAPABILITIES,
  ADMIN_ROLE_DEFINITIONS,
  getAdminRole,
  getAuditActionLabel,
  getRoleCapabilities,
  isAdminRole,
  isSuperAdminRole,
  roleHasCapability,
} from '../../src/admin-catalog.js';
import { MODULE_CATALOG, getModuleById, requiredModulePermission } from '../../src/module-catalog.js';
import { countStateData } from '../../src/account-core.js';
import { nowIso } from '../security.mjs';
import { ServiceError } from './errors.mjs';
import { createAdminAudit } from './admin-audit.mjs';

function emptyCounts() {
  return { events: 0, tasks: 0, notes: 0, focusDays: 0 };
}

function parseDataCounts(raw) {
  if (typeof raw !== 'string' || !raw) return emptyCounts();
  try {
    return countStateData(JSON.parse(raw));
  } catch {
    return emptyCounts();
  }
}

export function createAdminService({ db, catalog = MODULE_CATALOG, moduleAccessService = null }) {
  const audit = createAdminAudit(db);
  const getUserById = db.prepare(
    `SELECT id, email, display_name, avatar, role, email_verified_at, disabled_at, created_at, updated_at,
       (SELECT a.updated_at FROM user_avatars a WHERE a.user_id = users.id) AS avatar_updated_at
     FROM users WHERE id = ?`
  );
  const listUsersStatement = db.prepare(`
    SELECT
      u.id, u.email, u.display_name, u.avatar, u.role, u.email_verified_at, u.disabled_at,
      u.created_at, u.updated_at, a.updated_at AS avatar_updated_at,
      d.version AS data_version, d.updated_at AS data_updated_at, d.data AS data_json,
      (SELECT COUNT(*) FROM sessions s
        WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions,
      (SELECT MAX(s.last_seen_at) FROM sessions s
        WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS last_seen_at
    FROM users u
    LEFT JOIN user_avatars a ON a.user_id = u.id
    LEFT JOIN user_data d ON d.user_id = u.id
    ORDER BY u.created_at ASC, u.id ASC
  `);
  const listAllGrants = db.prepare(
    'SELECT user_id, permission FROM module_permissions ORDER BY user_id, permission'
  );
  const getGrant = db.prepare(
    'SELECT permission FROM module_permissions WHERE user_id = ? AND permission = ?'
  );
  const insertGrant = db.prepare(
    `INSERT INTO module_permissions (user_id, permission, granted_by, granted_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, permission) DO UPDATE SET
       granted_by = excluded.granted_by,
       granted_at = excluded.granted_at`
  );
  const deleteGrant = db.prepare(
    'DELETE FROM module_permissions WHERE user_id = ? AND permission = ?'
  );
  const approvePendingRequests = db.prepare(
    `UPDATE module_access_requests
     SET status = 'approved', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
     WHERE user_id = ? AND module_id = ? AND status = 'pending'`
  );
  const updateRoleStatement = db.prepare(
    'UPDATE users SET role = ?, updated_at = ? WHERE id = ?'
  );
  const updateDisabledStatement = db.prepare(
    'UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?'
  );
  const revokeUserSessions = db.prepare(
    'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
  );
  const listAuditStatement = db.prepare(`
    SELECT
      l.id, l.action, l.detail, l.created_at, l.actor_id, l.target_user_id,
      au.email AS actor_email, au.display_name AS actor_display_name,
      tu.email AS target_email, tu.display_name AS target_display_name
    FROM admin_audit_logs l
    LEFT JOIN users au ON au.id = l.actor_id
    LEFT JOIN users tu ON tu.id = l.target_user_id
    ORDER BY l.created_at DESC, l.rowid DESC
    LIMIT ?
  `);

  function requireActor(actorId) {
    const actor = getUserById.get(actorId);
    if (!actor) throw new ServiceError(API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
    if (actor.disabled_at) {
      throw new ServiceError(API_ERROR_CODES.ACCOUNT_DISABLED, '账号已被禁用');
    }
    if (!isAdminRole(actor.role)) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '需要管理员权限');
    }
    return actor;
  }

  function requireCapability(actor, capability) {
    if (!roleHasCapability(actor.role, capability)) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '没有权限执行该操作');
    }
  }

  function getTarget(targetId) {
    const target = getUserById.get(targetId);
    if (!target) throw new ServiceError(API_ERROR_CODES.NOT_FOUND, '用户不存在');
    return target;
  }

  function restrictedModules() {
    return catalog.filter(
      (module) => !module.adminOnly && requiredModulePermission(module, catalog) !== null
    );
  }

  function modulePermissionCatalog() {
    return restrictedModules().map((module) => ({
      moduleId: module.id,
      label: module.label,
      description: module.description || '',
      permission: requiredModulePermission(module, catalog),
    }));
  }

  function toAdminUser(row, grants) {
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      avatar: row.avatar,
      avatarUpdatedAt: row.avatar_updated_at || null,
      role: row.role,
      emailVerified: Boolean(row.email_verified_at),
      disabled: Boolean(row.disabled_at),
      disabledAt: row.disabled_at || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      activeSessions: Number(row.active_sessions || 0),
      lastSeenAt: row.last_seen_at || null,
      dataVersion: Number(row.data_version || 0),
      dataUpdatedAt: row.data_updated_at || null,
      dataCounts: parseDataCounts(row.data_json),
      modulePermissions: grants || [],
    };
  }

  function toAuditLog(row) {
    let detail = row.detail || '';
    if (typeof detail === 'string' && detail.trim()) {
      try {
        const parsed = JSON.parse(detail);
        if (parsed && typeof parsed === 'object') detail = parsed;
      } catch {
        /* 保留原始文本 */
      }
    }
    return {
      id: row.id,
      action: row.action,
      actionLabel: getAuditActionLabel(row.action),
      detail,
      createdAt: row.created_at,
      actor: row.actor_id
        ? {
            id: row.actor_id,
            email: row.actor_email || '',
            displayName: row.actor_display_name || '已删除用户',
          }
        : null,
      target: row.target_user_id
        ? {
            id: row.target_user_id,
            email: row.target_email || '',
            displayName: row.target_display_name || '已删除用户',
          }
        : null,
    };
  }

  function listUsers(actorId) {
    const actor = requireActor(actorId);
    requireCapability(actor, 'admin.users.view');
    const now = nowIso();
    const grantMap = new Map();
    for (const row of listAllGrants.all()) {
      if (!grantMap.has(row.user_id)) grantMap.set(row.user_id, []);
      grantMap.get(row.user_id).push(row.permission);
    }
    return listUsersStatement.all(now, now).map((row) => toAdminUser(row, grantMap.get(row.id) || []));
  }

  function listAuditLogs(actorId, { limit = 50 } = {}) {
    const actor = requireActor(actorId);
    requireCapability(actor, 'admin.audit.view');
    const safeLimit = Math.min(200, Math.max(1, Number.isInteger(limit) ? limit : Number(limit) || 50));
    return listAuditStatement.all(safeLimit).map(toAuditLog);
  }

  function getOverview(actorId) {
    const actor = requireActor(actorId);
    requireCapability(actor, 'admin.users.view');
    const users = listUsers(actorId);
    const logs = roleHasCapability(actor.role, 'admin.audit.view')
      ? listAuditLogs(actorId, { limit: 80 })
      : [];
    const accessRequests = moduleAccessService
      ? moduleAccessService.listRequests(actorId, { status: 'pending' })
      : [];
    return {
      actor: {
        id: actor.id,
        email: actor.email,
        displayName: actor.display_name,
        avatar: actor.avatar,
        avatarUpdatedAt: actor.avatar_updated_at || null,
        role: actor.role,
        capabilities: getRoleCapabilities(actor.role),
      },
      users,
      roles: ADMIN_ROLE_DEFINITIONS.map((role) => ({ ...role, capabilities: [...role.capabilities] })),
      capabilities: ADMIN_CAPABILITIES.map((item) => ({ ...item })),
      modulePermissions: modulePermissionCatalog(),
      accessRequests,
      auditLogs: logs,
      generatedAt: nowIso(),
    };
  }

  function updateRole(actorId, targetId, role) {
    const actor = requireActor(actorId);
    requireCapability(actor, 'admin.roles.manage');
    if (!getAdminRole(role)) {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '角色无效');
    }
    const target = getTarget(targetId);
    if (target.id === actor.id) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '不能修改自己的角色');
    }
    if (target.role === role) return { changed: false };
    const now = nowIso();
    db.transaction(() => {
      updateRoleStatement.run(role, now, target.id);
      audit.log({
        actorId: actor.id,
        action: 'user.role.update',
        targetUserId: target.id,
        detail: { from: target.role, to: role },
      });
    })();
    return { changed: true };
  }

  function setUserDisabled(actorId, targetId, disabled) {
    if (typeof disabled !== 'boolean') {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '账号状态参数无效');
    }
    const actor = requireActor(actorId);
    const target = getTarget(targetId);
    if (target.id === actor.id) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '不能修改自己的账号状态');
    }
    const canManage = isSuperAdminRole(actor.role)
      ? roleHasCapability(actor.role, 'admin.users.manage_admins')
      : roleHasCapability(actor.role, 'admin.users.disable') && target.role === 'user';
    if (!canManage) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '没有权限管理该账号');
    }
    if (target.role === 'super_admin' && disabled) {
      const activeSuperAdmins = db
        .prepare(
          "SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND disabled_at IS NULL"
        )
        .get().c;
      if (activeSuperAdmins <= 1) {
        throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '至少保留一个可用的超级管理员');
      }
    }
    const wasDisabled = Boolean(target.disabled_at);
    if (wasDisabled === disabled) return { changed: false };
    const now = nowIso();
    db.transaction(() => {
      updateDisabledStatement.run(disabled ? now : null, now, target.id);
      if (disabled) revokeUserSessions.run(now, target.id);
      audit.log({
        actorId: actor.id,
        action: disabled ? 'user.status.disable' : 'user.status.enable',
        targetUserId: target.id,
        detail: { disabled, revokeSessions: disabled },
      });
    })();
    return { changed: true };
  }

  function setModulePermission(actorId, targetId, moduleId, granted) {
    if (typeof granted !== 'boolean') {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '授权参数无效');
    }
    const actor = requireActor(actorId);
    requireCapability(actor, 'admin.module_permissions.manage');
    const target = getTarget(targetId);
    if (target.role !== 'user') {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '管理员账号自动拥有全部模块权限，不能单独调整');
    }
    const module = getModuleById(moduleId, catalog);
    if (!module) throw new ServiceError(API_ERROR_CODES.NOT_FOUND, '模块不存在');
    if (module.adminOnly || requiredModulePermission(module, catalog) === null) {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '该模块无需单独授权');
    }
    const permission = requiredModulePermission(module, catalog);
    const existing = Boolean(getGrant.get(target.id, permission));
    if (existing === granted) return { changed: false, granted };
    const now = nowIso();
    db.transaction(() => {
      if (granted) {
        insertGrant.run(target.id, permission, actor.id, now);
        approvePendingRequests.run(
          '管理员在权限管理中直接授予',
          actor.id,
          now,
          now,
          target.id,
          module.id
        );
      } else {
        deleteGrant.run(target.id, permission);
      }
      audit.log({
        actorId: actor.id,
        action: granted ? 'module_permission.grant' : 'module_permission.revoke',
        targetUserId: target.id,
        detail: {
          moduleId: module.id,
          moduleLabel: module.label,
          permission,
          granted,
        },
      });
    })();
    return { changed: true, granted };
  }

  return {
    getOverview,
    listUsers,
    listAuditLogs,
    modulePermissionCatalog,
    updateRole,
    setUserDisabled,
    setModulePermission,
  };
}
