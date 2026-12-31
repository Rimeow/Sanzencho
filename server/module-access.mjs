/**
 * 参禅町 Sanzencho · 模块权限路由
 * 用户：查看自己的受限模块权限、提交权限申请。管理员：列出并审核申请。
 */
import { Router } from 'express';
import { API_ERROR_CODES } from '../src/api-errors.js';
import { createLimiter, sendApiError, wrap } from './http.mjs';

function requireAuth(req, res, next) {
  if (!req.auth) return sendApiError(res, API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
  return next();
}

export function createModuleAccessRouter(ctx) {
  const { config, moduleAccessService } = ctx;
  const router = Router();
  const sensitiveLimiter = createLimiter(config.rateLimits, 'sensitive');

  router.get(
    '/access',
    requireAuth,
    wrap((req, res) => {
      return res.json({ ok: true, ...moduleAccessService.getSnapshot(req.auth.userId) });
    })
  );

  router.post(
    '/:moduleId/access-request',
    sensitiveLimiter,
    requireAuth,
    wrap((req, res) => {
      const outcome = moduleAccessService.requestAccess(
        req.auth.userId,
        req.params.moduleId,
        req.body && req.body.message
      );
      return res.status(outcome.created ? 201 : 200).json({ ok: true, ...outcome });
    })
  );

  return router;
}

export function createAdminModuleAccessRouter(ctx) {
  const { moduleAccessService } = ctx;
  const router = Router();

  router.get(
    '/requests',
    requireAuth,
    wrap((req, res) => {
      const status = typeof req.query.status === 'string' ? req.query.status : 'pending';
      return res.json({
        ok: true,
        requests: moduleAccessService.listRequests(req.auth.userId, { status }),
      });
    })
  );

  router.post(
    '/requests/:id/approve',
    requireAuth,
    wrap((req, res) => {
      return res.json({
        ok: true,
        ...moduleAccessService.reviewRequest(
          req.auth.userId,
          req.params.id,
          'approve',
          req.body && req.body.note
        ),
      });
    })
  );

  router.post(
    '/requests/:id/reject',
    requireAuth,
    wrap((req, res) => {
      return res.json({
        ok: true,
        ...moduleAccessService.reviewRequest(
          req.auth.userId,
          req.params.id,
          'reject',
          req.body && req.body.note
        ),
      });
    })
  );

  return router;
}
