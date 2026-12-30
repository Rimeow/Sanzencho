/**
 * 参禅町 Sanzencho · 账号中心路由（均需登录）
 * 本文件只处理鉴权、输入校验和 HTTP 响应；业务规则与事务由 accountService 负责。
 */
import { Router } from 'express';
import {
  avatarUploadSchema,
  changePasswordSchema,
  deleteAccountSchema,
  profileSchema,
  putDataSchema,
} from './validation.mjs';
import {
  clearSessionCookie,
  createLimiter,
  sendApiError,
  validate,
  wrap,
} from './http.mjs';
import { API_ERROR_CODES } from '../src/api-errors.js';

function requireAuth(req, res, next) {
  if (!req.auth) return sendApiError(res, API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
  return next();
}

export function createAccountRouter(ctx) {
  const { config, accountService } = ctx;
  const router = Router();
  router.use(requireAuth);

  const sensitiveLimiter = createLimiter(config.rateLimits, 'sensitive');

  /* ---------------------------- 会话管理 ---------------------------- */
  router.get(
    '/sessions',
    wrap((req, res) => {
      return res.json({
        ok: true,
        sessions: accountService.listSessions(req.auth.userId, req.auth.session.id),
      });
    })
  );

  router.delete(
    '/sessions/:id',
    wrap((req, res) => {
      const { revokedCurrent } = accountService.revokeSession(
        req.auth.userId,
        req.params.id,
        req.auth.session.id
      );
      if (revokedCurrent) clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  router.post(
    '/sessions/revoke-others',
    wrap((req, res) => {
      const revoked = accountService.revokeOtherSessions(
        req.auth.userId,
        req.auth.session.id
      );
      return res.json({ ok: true, revoked });
    })
  );

  /* ------------------------------ 资料 ------------------------------ */
  router.patch(
    '/profile',
    wrap((req, res) => {
      const v = validate(profileSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      const { user } = accountService.updateProfile(req.auth.userId, v.data);
      return res.json({ ok: true, user });
    })
  );

  /* ---------------------------- 自定义头像 ---------------------------- */
  router.get(
    '/avatar',
    wrap((req, res) => {
      const row = accountService.getAvatar(req.auth.userId);
      res.setHeader('Content-Type', row.mime);
      res.setHeader('Content-Length', row.data.length);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Disposition', 'inline');
      return res.end(row.data);
    })
  );

  router.post(
    '/avatar',
    sensitiveLimiter,
    wrap((req, res) => {
      const v = validate(avatarUploadSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      const { user } = accountService.setAvatar(req.auth.userId, v.data.dataUrl);
      return res.json({ ok: true, user });
    })
  );

  /* ---------------------------- 修改密码 ---------------------------- */
  router.post(
    '/password',
    sensitiveLimiter,
    wrap(async (req, res) => {
      const v = validate(changePasswordSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      await accountService.changePassword(req.auth.userId, req.auth.session.id, v.data);
      return res.json({ ok: true });
    })
  );

  /* ---------------------------- 删除账号 ---------------------------- */
  router.post(
    '/delete',
    sensitiveLimiter,
    wrap(async (req, res) => {
      const v = validate(deleteAccountSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      await accountService.deleteAccount(req.auth.userId, v.data.password);
      clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  /* ---------------------------- 云数据同步 ---------------------------- */
  router.get(
    '/data',
    wrap((req, res) => {
      return res.json({ ok: true, ...accountService.getData(req.auth.userId) });
    })
  );

  router.put(
    '/data',
    wrap((req, res) => {
      const v = validate(putDataSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      const outcome = accountService.putData(req.auth.userId, v.data.baseVersion, v.data.data);
      return res.json({ ok: true, ...outcome });
    })
  );

  /* ------------------------------ 导出 ------------------------------ */
  router.get(
    '/export',
    wrap((req, res) => {
      const payload = accountService.exportAccount(req.auth.userId);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="sanzencho-account-export.json"'
      );
      return res.status(200).send(JSON.stringify(payload, null, 2));
    })
  );

  return router;
}
