/**
 * 参禅町 Sanzencho · 管理员工具路由
 * 只处理管理员鉴权入口与响应；用户、角色、状态、模块权限与审计规则在 adminService。
 */
import { Router } from 'express';
import { API_ERROR_CODES } from '../src/api-errors.js';
import { isAdminRole } from '../src/admin-catalog.js';
import { createLimiter, sendApiError, wrap } from './http.mjs';

function requireAdmin(req, res, next) {
  if (!req.auth) return sendApiError(res, API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
  if (!isAdminRole(req.auth.user && req.auth.user.role)) {
    return sendApiError(res, API_ERROR_CODES.FORBIDDEN, '需要管理员权限');
  }
  return next();
}

export function createAdminRouter(ctx) {
  const { config, adminService } = ctx;
  const router = Router();
  const sensitiveLimiter = createLimiter(config.rateLimits, 'sensitive');

  router.use(requireAdmin);

  router.get(
    '/overview',
    wrap((req, res) => {
      return res.json({ ok: true, ...adminService.getOverview(req.auth.userId) });
    })
  );

  router.get(
    '/users',
    wrap((req, res) => {
      return res.json({ ok: true, users: adminService.listUsers(req.auth.userId) });
    })
  );

  router.get(
    '/audit-logs',
    wrap((req, res) => {
      const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
      return res.json({
        ok: true,
        logs: adminService.listAuditLogs(req.auth.userId, { limit }),
      });
    })
  );

  router.patch(
    '/users/:id/role',
    sensitiveLimiter,
    wrap((req, res) => {
      return res.json({
        ok: true,
        ...adminService.updateRole(
          req.auth.userId,
          req.params.id,
          req.body && req.body.role
        ),
      });
    })
  );

  router.patch(
    '/users/:id/status',
    sensitiveLimiter,
    wrap((req, res) => {
      return res.json({
        ok: true,
        ...adminService.setUserDisabled(
          req.auth.userId,
          req.params.id,
          req.body && req.body.disabled
        ),
      });
    })
  );

  router.patch(
    '/users/:id/module-permissions/:moduleId',
    sensitiveLimiter,
    wrap((req, res) => {
      return res.json({
        ok: true,
        ...adminService.setModulePermission(
          req.auth.userId,
          req.params.id,
          req.params.moduleId,
          req.body && req.body.granted
        ),
      });
    })
  );

  return router;
}
