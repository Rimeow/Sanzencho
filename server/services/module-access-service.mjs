/**
 * 参禅町 Sanzencho · 模块权限服务
 * 权限以服务端数据库为准：普通模块无需授权；受限模块需管理员批准 module:<id> 权限。
 */
import crypto from 'node:crypto';
import { API_ERROR_CODES } from '../../src/api-errors.js';
import { isAdminRole } from '../../src/admin-catalog.js';
import {
  MODULE_CATALOG,
  getModuleById,
  requiredModulePermission,
} from '../../src/module-catalog.js';
import { nowIso } from '../security.mjs';
import { ServiceError } from './errors.mjs';
import { createAdminAudit } from './admin-audit.mjs';

const REQUEST_STATUSES = new Set(['pending', 'approved', 'rejected']);

export function createModuleAccessService({ db, catalog = MODULE_CATALOG }) {
  const audit = createAdminAudit(db);
  const getUser = db.prepare('SELECT id, role, email, display_name, disabled_at FROM users WHERE id = ?');
  const getGrant = db.prepare(
    'SELECT permission FROM module_permissions WHERE user_id = ? AND permission = ?'
  );
  const listGrants = db.prepare(
    'SELECT permission FROM module_permissions WHERE user_id = ? ORDER BY permission'
  );
  const getLatestRequest = db.prepare(
    'SELECT * FROM module_access_requests WHERE user_id = ? AND module_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
  );
  const getPendingRequest = db.prepare(
    "SELECT * FROM module_access_requests WHERE user_id = ? AND module_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1"
  );
  const insertRequest = db.prepare(
    `INSERT INTO module_access_requests
      (id, user_id, module_id, permission, status, message, review_note, created_at, updated_at, reviewed_by, reviewed_at)
     VALUES (?, ?, ?, ?, 'pending', ?, '', ?, ?, NULL, NULL)`
  );
  const getRequestById = db.prepare('SELECT * FROM module_access_requests WHERE id = ?');
  const getRequestDetail = db.prepare(`
    SELECT r.*, u.email AS user_email, u.display_name AS user_display_name
    FROM module_access_requests r
    JOIN users u ON u.id = r.user_id
    WHERE r.id = ?
  `);
  const listPendingRequests = db.prepare(`
    SELECT r.*, u.email AS user_email, u.display_name AS user_display_name
    FROM module_access_requests r
    JOIN users u ON u.id = r.user_id
    WHERE r.status = ?
    ORDER BY r.created_at ASC, r.rowid ASC
    LIMIT 200
  `);
  const listAllRequests = db.prepare(`
    SELECT r.*, u.email AS user_email, u.display_name AS user_display_name
    FROM module_access_requests r
    JOIN users u ON u.id = r.user_id
    ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.rowid DESC
    LIMIT 200
  `);
  const upsertGrant = db.prepare(`
    INSERT INTO module_permissions (user_id, permission, granted_by, granted_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, permission) DO UPDATE SET
      granted_by = excluded.granted_by,
      granted_at = excluded.granted_at
  `);
  const updateRequest = db.prepare(`
    UPDATE module_access_requests
    SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
    WHERE id = ? AND status = 'pending'
  `);

  function requireUser(userId) {
    const user = getUser.get(userId);
    if (!user) throw new ServiceError(API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
    if (user.disabled_at) throw new ServiceError(API_ERROR_CODES.ACCOUNT_DISABLED, '账号已被禁用');
    return user;
  }

  function requireAdmin(actorId) {
    const user = requireUser(actorId);
    if (!isAdminRole(user.role)) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '需要管理员权限');
    }
    return user;
  }

  function restrictedModules() {
    return catalog.filter(
      (module) => !module.adminOnly && requiredModulePermission(module, catalog) !== null
    );
  }

  function effectivePermissions(user) {
    const permissions = new Set(listGrants.all(user.id).map((row) => row.permission));
    // 管理员天然拥有所有受限模块权限，无需给自己插入授权记录。
    if (isAdminRole(user.role)) {
      permissions.add('admin.access');
      for (const module of restrictedModules()) {
        permissions.add(requiredModulePermission(module, catalog));
      }
    }
    return [...permissions].sort();
  }

  function toRequest(row) {
    if (!row) return null;
    const request = {
      id: row.id,
      userId: row.user_id,
      moduleId: row.module_id,
      permission: row.permission,
      status: row.status,
      message: row.message || '',
      reviewNote: row.review_note || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      reviewedAt: row.reviewed_at || null,
    };
    if (row.user_email !== undefined) {
      request.email = row.user_email;
      request.displayName = row.user_display_name;
    }
    return request;
  }

  function getSnapshot(userId) {
    const user = requireUser(userId);
    const permissions = effectivePermissions(user);
    const granted = new Set(permissions);
    return {
      role: user.role,
      permissions,
      modules: restrictedModules().map((module) => {
        const permission = requiredModulePermission(module, catalog);
        return {
          id: module.id,
          label: module.label,
          requiredPermission: permission,
          granted: granted.has(permission),
          request: toRequest(getLatestRequest.get(user.id, module.id)),
        };
      }),
    };
  }

  /** 未来受限模块接口可使用：非管理员必须持有管理员授予的权限。 */
  function hasPermission(userId, moduleId) {
    const module = getModuleById(moduleId, catalog);
    if (!module) return false;
    const permission = requiredModulePermission(module, catalog);
    if (permission === null) return true;
    const user = getUser.get(userId);
    if (!user || user.disabled_at) return false;
    if (module.adminOnly) return isAdminRole(user.role);
    if (isAdminRole(user.role)) return true;
    return Boolean(getGrant.get(user.id, permission));
  }

  function requestAccess(userId, moduleId, message = '') {
    const user = requireUser(userId);
    const module = getModuleById(moduleId, catalog);
    if (!module) throw new ServiceError(API_ERROR_CODES.NOT_FOUND, '模块不存在');
    if (module.adminOnly) {
      throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '管理员模块仅管理员可用');
    }
    const permission = requiredModulePermission(module, catalog);
    if (permission === null) {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '该模块无需申请权限');
    }
    if (isAdminRole(user.role) || getGrant.get(user.id, permission)) {
      return { created: false, alreadyGranted: true, request: null };
    }
    const pending = getPendingRequest.get(user.id, module.id);
    if (pending) {
      return { created: false, alreadyPending: true, request: toRequest(pending) };
    }

    const now = nowIso();
    const id = crypto.randomUUID();
    const text =
      typeof message === 'string' ? message.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    insertRequest.run(id, user.id, module.id, permission, text, now, now);
    return {
      created: true,
      alreadyPending: false,
      request: toRequest(getRequestDetail.get(id)),
    };
  }

  function listRequests(actorId, { status = 'pending' } = {}) {
    requireAdmin(actorId);
    if (status !== 'all' && !REQUEST_STATUSES.has(status)) {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '申请状态筛选无效');
    }
    const rows = status === 'all' ? listAllRequests.all() : listPendingRequests.all(status);
    return rows.map(toRequest);
  }

  function reviewRequest(actorId, requestId, decision, note = '') {
    requireAdmin(actorId);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '审核决定无效');
    }
    const request = getRequestById.get(requestId);
    if (!request) throw new ServiceError(API_ERROR_CODES.NOT_FOUND, '权限申请不存在');
    if (request.status !== 'pending') {
      throw new ServiceError(API_ERROR_CODES.BAD_REQUEST, '该申请已处理，不能重复审核');
    }
    const now = nowIso();
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const reviewNote = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    db.transaction(() => {
      if (status === 'approved') {
        upsertGrant.run(request.user_id, request.permission, actorId, now);
      }
      updateRequest.run(status, reviewNote, actorId, now, now, request.id);
      audit.log({
        actorId,
        action: status === 'approved' ? 'module_request.approve' : 'module_request.reject',
        targetUserId: request.user_id,
        detail: {
          requestId: request.id,
          moduleId: request.module_id,
          permission: request.permission,
          reviewNote,
        },
      });
    })();
    return { request: toRequest(getRequestDetail.get(requestId)) };
  }

  return {
    getSnapshot,
    hasPermission,
    requestAccess,
    listRequests,
    reviewRequest,
  };
}
