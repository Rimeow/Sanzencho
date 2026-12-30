/**
 * 参禅町 Sanzencho · 认证路由
 * 本文件只处理 HTTP 输入校验、Cookie 与响应；注册、令牌、密码和邮件时序由 authService 负责。
 */
import { Router } from 'express';
import { SESSION_COOKIE, SESSION_TTL_MS } from './config.mjs';
import { clientIp, hashToken, nowIso, publicUser } from './security.mjs';
import {
  emailOnlySchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './validation.mjs';
import {
  clearSessionCookie,
  createLimiter,
  sendApiError,
  setSessionCookie,
  validate,
  wrap,
} from './http.mjs';
import { API_ERROR_CODES } from '../src/api-errors.js';

/* ------------------------------------------------------------------ */
/* 会话中间件                                                           */
/* ------------------------------------------------------------------ */

export function createSessionMiddleware(ctx) {
  const { db, config } = ctx;
  const findByHash = db.prepare(`
    SELECT
      s.id AS session_id, s.device AS device, s.ip AS ip, s.user_agent AS user_agent,
      s.created_at AS session_created_at, s.last_seen_at AS last_seen_at,
      s.expires_at AS expires_at, s.revoked_at AS revoked_at,
      u.id AS id, u.email AS email, u.display_name AS display_name, u.avatar AS avatar,
      u.role AS role, u.email_verified_at AS email_verified_at, u.disabled_at AS disabled_at,
      u.created_at AS created_at, u.updated_at AS updated_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?');
  const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

  return function sessionMiddleware(req, res, next) {
    try {
      const raw = req.cookies ? req.cookies[SESSION_COOKIE] : undefined;
      if (typeof raw !== 'string' || raw.length === 0) return next();
      const row = findByHash.get(hashToken(raw));
      const nowMs = Date.now();
      const expiresMs = row ? Date.parse(row.expires_at) : NaN;
      const valid =
        Boolean(row) &&
        !row.revoked_at &&
        !row.disabled_at &&
        Number.isFinite(expiresMs) &&
        expiresMs > nowMs;
      if (!valid) {
        // 会话不存在 / 已撤销 / 已过期 / 用户被禁用：清除浏览器中的失效 Cookie
        clearSessionCookie(res, config);
        return next();
      }
      const lastSeenMs = Date.parse(row.last_seen_at);
      if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs > TOUCH_INTERVAL_MS) {
        const ts = nowIso();
        touch.run(ts, row.session_id);
        row.last_seen_at = ts;
      }
      req.auth = {
        userId: row.id,
        user: row,
        session: {
          id: row.session_id,
          device: row.device,
          ip: row.ip,
          createdAt: row.session_created_at,
          lastSeenAt: row.last_seen_at,
          expiresAt: row.expires_at,
        },
      };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** 邮件中链接使用的基础地址：优先 baseUrl（APP_BASE_URL），否则使用当前请求的 Origin。 */
function resolveBaseUrl(ctx, req) {
  if (ctx.config.baseUrl) return ctx.config.baseUrl;
  const host = req.get('host') || `${ctx.config.host}:${ctx.config.port}`;
  return `${req.protocol}://${host}`.replace(/\/+$/, '');
}

/** 对 resend / forgot 这类“不泄露账号是否存在”的接口：缺少 email 字段才返回 400，格式错误也按不存在处理。 */
function extractEmailForSilentFlow(body, schema) {
  const hasStringEmail =
    body &&
    typeof body === 'object' &&
    typeof body.email === 'string' &&
    body.email.trim().length > 0;
  if (!hasStringEmail) return { ok: false, missing: true };
  const parsed = validate(schema, body);
  if (!parsed.ok) return { ok: false, invalid: true };
  return { ok: true, email: parsed.data.email.trim().toLowerCase() };
}

/* ------------------------------------------------------------------ */
/* 认证路由                                                             */
/* ------------------------------------------------------------------ */

export function createAuthRouter(ctx) {
  const { config, authService } = ctx;
  const router = Router();
  const rateLimits = config.rateLimits;

  /* ------------------------------ 注册 ------------------------------ */
  router.post(
    '/register',
    createLimiter(rateLimits, 'register'),
    wrap(async (req, res) => {
      const v = validate(registerSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      const email = v.data.email.trim().toLowerCase();
      await authService.register({
        email,
        displayName: v.data.displayName,
        password: v.data.password,
        baseUrl: resolveBaseUrl(ctx, req),
      });

      // 新注册与“未验证邮箱重复注册”返回完全相同的响应；任何情况下都不返回原始令牌
      return res.status(201).json({ ok: true, requiresVerification: true, email });
    })
  );

  /* ---------------------------- 验证邮箱 ---------------------------- */
  router.post(
    '/verify-email',
    wrap((req, res) => {
      const v = validate(verifyEmailSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      authService.verifyEmail({ token: v.data.token });
      return res.json({ ok: true });
    })
  );

  /* ------------------------- 重新发送验证邮件 ------------------------- */
  router.post(
    '/verify-email/resend',
    createLimiter(rateLimits, 'resend'),
    wrap(async (req, res) => {
      const extracted = extractEmailForSilentFlow(req.body, emailOnlySchema);
      if (extracted.missing) {
        return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, '请输入邮箱');
      }
      // 格式不合法：按“账号不存在”处理，同样返回 202，不额外泄露信息
      if (!extracted.ok) return res.status(202).json({ ok: true });

      await authService.resendVerification({
        email: extracted.email,
        baseUrl: resolveBaseUrl(ctx, req),
      });

      // 永远不返回原始令牌（只通过邮件 / 本地控制台 / 显式开启的开发发件箱获取）
      return res.status(202).json({ ok: true });
    })
  );

  /* ------------------------------ 登录 ------------------------------ */
  router.post(
    '/login',
    createLimiter(rateLimits, 'login'),
    wrap(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password =
        typeof body.password === 'string' && body.password.length <= 1024 ? body.password : '';
      const result = await authService.login({
        email,
        password,
        ip: clientIp(req),
        userAgent: String(req.get('user-agent') || '').slice(0, 512),
      });

      setSessionCookie(res, config, result.token, SESSION_TTL_MS);
      return res.json({ ok: true, user: result.user });
    })
  );

  /* ------------------------------ 登出 ------------------------------ */
  router.post(
    '/logout',
    wrap((req, res) => {
      authService.logout({ rawToken: req.cookies ? req.cookies[SESSION_COOKIE] : undefined });
      clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  /* ------------------------------ 当前用户 ------------------------------ */
  router.get('/me', (req, res) => {
    if (!req.auth) return res.json({ ok: true, authenticated: false, user: null });
    return res.json({
      ok: true,
      authenticated: true,
      user: publicUser(
        req.auth.user,
        authService.getAvatarUpdatedAt(req.auth.userId)
      ),
    });
  });

  /* ---------------------------- 忘记密码 ---------------------------- */
  router.post(
    '/password/forgot',
    createLimiter(rateLimits, 'forgot'),
    wrap(async (req, res) => {
      const extracted = extractEmailForSilentFlow(req.body, emailOnlySchema);
      if (extracted.missing) {
        return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, '请输入邮箱');
      }
      if (!extracted.ok) return res.status(202).json({ ok: true });

      await authService.forgotPassword({
        email: extracted.email,
        baseUrl: resolveBaseUrl(ctx, req),
      });

      // 永远不返回原始令牌（只通过邮件 / 本地控制台 / 显式开启的开发发件箱获取）
      return res.status(202).json({ ok: true });
    })
  );

  /* ---------------------------- 重置密码 ---------------------------- */
  router.post(
    '/password/reset',
    createLimiter(rateLimits, 'reset'),
    wrap(async (req, res) => {
      const v = validate(resetPasswordSchema, req.body);
      if (!v.ok) return sendApiError(res, API_ERROR_CODES.VALIDATION_ERROR, v.message);

      await authService.resetPassword({ token: v.data.token, newPassword: v.data.newPassword });

      // 若请求携带会话 Cookie，其对应会话已被撤销，顺手清除
      if (req.cookies && req.cookies[SESSION_COOKIE]) clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  return router;
}
