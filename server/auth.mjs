/**
 * 参禅町 Sanzencho · 认证
 * - createSessionMiddleware：从 Cookie 恢复会话（只比对 SHA-256 哈希）
 * - createAuthRouter：注册 / 邮箱验证 / 重发验证 / 登录 / 登出 / 忘记密码 / 重置密码 / me
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import {
  RESET_TTL_MS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  VERIFY_TTL_MS,
} from './config.mjs';
import {
  clientIp,
  describeDevice,
  generateToken,
  getDummyPasswordHash,
  hashPassword,
  hashToken,
  nowIso,
  publicUser,
  timestampWithTtl,
  verifyPassword,
} from './security.mjs';
import {
  emailOnlySchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './validation.mjs';
import {
  clearSessionCookie,
  cookieBaseOptions,
  createLimiter,
  sendError,
  setSessionCookie,
  validate,
  wrap,
} from './http.mjs';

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
      const valid = Boolean(row) && !row.revoked_at && !row.disabled_at && Number.isFinite(expiresMs) && expiresMs > nowMs;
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
  const hasStringEmail = body && typeof body === 'object' && typeof body.email === 'string' && body.email.trim().length > 0;
  if (!hasStringEmail) return { ok: false, missing: true };
  const parsed = validate(schema, body);
  if (!parsed.ok) return { ok: false, invalid: true };
  return { ok: true, email: parsed.data.email.trim().toLowerCase() };
}

function sendMailDeliveryError(res, message) {
  res.setHeader('Retry-After', '30');
  return sendError(res, 503, 'EMAIL_DELIVERY_FAILED', message);
}

/* ------------------------------------------------------------------ */
/* 认证路由                                                             */
/* ------------------------------------------------------------------ */

export function createAuthRouter(ctx) {
  const { db, config, mailer } = ctx;
  const router = Router();
  const rateLimits = config.rateLimits;

  const getUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const insertToken = db.prepare(
    'INSERT INTO one_time_tokens (id, user_id, type, token_hash, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, NULL)'
  );
  const invalidateTokens = db.prepare(
    'UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND type = ? AND used_at IS NULL'
  );
  const invalidateOtherTokens = db.prepare(
    'UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND type = ? AND used_at IS NULL AND id <> ?'
  );
  const insertSession = db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, device, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)'
  );

  /* ------------------------------ 注册 ------------------------------ */
  router.post(
    '/register',
    createLimiter(rateLimits, 'register'),
    wrap(async (req, res) => {
      const v = validate(registerSchema, req.body);
      if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

      const email = v.data.email.trim().toLowerCase();
      const displayName = v.data.displayName;
      const passwordHash = await hashPassword(v.data.password);
      const { now, expiresAt } = timestampWithTtl(VERIFY_TTL_MS);
      const verifyToken = generateToken();
      const verifyTokenHash = hashToken(verifyToken);
      const verifyTokenId = crypto.randomUUID();

      let outcome;
      try {
        outcome = db.transaction(() => {
          const existing = getUserByEmail.get(email);
          if (existing && existing.email_verified_at) return { kind: 'taken' };

          let userId;
          if (existing) {
            // 已有未验证账号：绝不更新 password_hash / display_name / avatar。
            // 否则任何人只要用受害者的未验证邮箱“重复注册”，就能覆盖原注册者的密码与资料，
            // 等原注册者点击新验证邮件后账号即被接管。这里只复用账号并给账号记录的邮箱
            // 重新发送验证邮件；新注册请求里的密码 / 昵称一律忽略。旧验证令牌在邮件
            // 真正发送成功后才作废，发送失败时仍可凭此前收到的链接完成验证。
            userId = existing.id;
          } else {
            userId = crypto.randomUUID();
            db.prepare(
              'INSERT INTO users (id, email, password_hash, display_name, avatar, role, email_verified_at, disabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)'
            ).run(userId, email, passwordHash, displayName, 'initial', 'user', now, now);
          }
          insertToken.run(verifyTokenId, userId, 'email_verify', verifyTokenHash, now, expiresAt);
          return { kind: existing ? 'reused' : 'created', userId };
        })();
      } catch (err) {
        // 并发注册同一邮箱时由 UNIQUE 约束兜底
        if (err && typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
          return sendError(res, 409, 'EMAIL_TAKEN', '该邮箱已被注册');
        }
        throw err;
      }

      if (outcome.kind === 'taken') return sendError(res, 409, 'EMAIL_TAKEN', '该邮箱已被注册');

      try {
        await mailer.sendVerificationEmail({
          to: email,
          token: verifyToken,
          expiresAt,
          baseUrl: resolveBaseUrl(ctx, req),
        });
      } catch (err) {
        if (err && err.code === 'EMAIL_DELIVERY_FAILED') {
          return sendMailDeliveryError(
            res,
            '账号已保存，但验证邮件暂时无法发送。请稍后点击“重新发送验证邮件”，或检查此前已收到的验证邮件。'
          );
        }
        throw err;
      }

      // 新邮件已成功交给发送通道，此时才作废该账号的其他旧验证令牌。
      invalidateOtherTokens.run(now, outcome.userId, 'email_verify', verifyTokenId);

      // 新注册与“未验证邮箱重复注册”返回完全相同的响应；任何情况下都不返回原始令牌
      return res.status(201).json({ ok: true, requiresVerification: true, email });
    })
  );

  /* ---------------------------- 验证邮箱 ---------------------------- */
  router.post(
    '/verify-email',
    wrap(async (req, res) => {
      const v = validate(verifyEmailSchema, req.body);
      if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

      const tokenHash = hashToken(v.data.token);
      const now = nowIso();
      const nowMs = Date.now();
      const ok = db.transaction(() => {
        const row = db
          .prepare(
            "SELECT t.id, t.user_id, t.expires_at, t.used_at FROM one_time_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.type = 'email_verify'"
          )
          .get(tokenHash);
        if (!row || row.used_at) return false;
        const expiresMs = Date.parse(row.expires_at);
        if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return false;

        db.prepare('UPDATE one_time_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
        db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?').run(
          now,
          now,
          row.user_id
        );
        // 其余未使用的验证令牌一并作废
        invalidateTokens.run(now, row.user_id, 'email_verify');
        return true;
      })();

      if (!ok) return sendError(res, 400, 'INVALID_TOKEN', '验证链接无效或已过期');
      return res.json({ ok: true });
    })
  );

  /* ------------------------- 重新发送验证邮件 ------------------------- */
  router.post(
    '/verify-email/resend',
    createLimiter(rateLimits, 'resend'),
    wrap(async (req, res) => {
      const extracted = extractEmailForSilentFlow(req.body, emailOnlySchema);
      if (extracted.missing) return sendError(res, 400, 'VALIDATION_ERROR', '请输入邮箱');
      // 格式不合法：按“账号不存在”处理，同样返回 202，不额外泄露信息
      if (!extracted.ok) return res.status(202).json({ ok: true });

      const email = extracted.email;
      const user = getUserByEmail.get(email);
      if (!user || user.email_verified_at) return res.status(202).json({ ok: true });

      const { now, expiresAt } = timestampWithTtl(VERIFY_TTL_MS);
      const token = generateToken();
      const tokenId = crypto.randomUUID();
      db.transaction(() => {
        insertToken.run(tokenId, user.id, 'email_verify', hashToken(token), now, expiresAt);
      })();

      try {
        await mailer.sendVerificationEmail({ to: email, token, expiresAt, baseUrl: resolveBaseUrl(ctx, req) });
      } catch (err) {
        if (err && err.code === 'EMAIL_DELIVERY_FAILED') {
          return sendMailDeliveryError(
            res,
            '验证邮件暂时无法发送，请稍后重试。此前已发送的验证邮件在有效期内仍然有效。'
          );
        }
        throw err;
      }

      invalidateOtherTokens.run(now, user.id, 'email_verify', tokenId);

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
      const password = typeof body.password === 'string' && body.password.length <= 1024 ? body.password : '';

      // 凭证错误统一 401 INVALID_CREDENTIALS（无论账号不存在、字段缺失还是密码错误）
      if (!email || !password || email.length > 254) {
        await verifyPassword(password || 'x', await getDummyPasswordHash());
        return sendError(res, 401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
      }

      const user = getUserByEmail.get(email);
      if (!user) {
        await verifyPassword(password, await getDummyPasswordHash());
        return sendError(res, 401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
      }

      const passwordOk = await verifyPassword(password, user.password_hash);
      if (!passwordOk) return sendError(res, 401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');

      // 密码正确后才揭示账号状态
      if (user.disabled_at) return sendError(res, 403, 'ACCOUNT_DISABLED', '账号已被禁用，请联系管理员');
      if (!user.email_verified_at) return sendError(res, 403, 'EMAIL_NOT_VERIFIED', '请先验证邮箱后再登录');

      // 登录总是签发全新会话令牌（避免会话固定）
      const token = generateToken();
      const { now, expiresAt } = timestampWithTtl(SESSION_TTL_MS);
      const userAgent = String(req.get('user-agent') || '').slice(0, 512);
      insertSession.run(
        crypto.randomUUID(),
        user.id,
        hashToken(token),
        describeDevice(userAgent),
        clientIp(req),
        userAgent,
        now,
        now,
        expiresAt
      );

      setSessionCookie(res, config, token, SESSION_TTL_MS);
      const avatarRow = db.prepare('SELECT updated_at FROM user_avatars WHERE user_id = ?').get(user.id);
      return res.json({ ok: true, user: publicUser(user, avatarRow ? avatarRow.updated_at : null) });
    })
  );

  /* ------------------------------ 登出 ------------------------------ */
  router.post(
    '/logout',
    wrap(async (req, res) => {
      const raw = req.cookies ? req.cookies[SESSION_COOKIE] : undefined;
      if (typeof raw === 'string' && raw.length > 0) {
        db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(nowIso(), hashToken(raw));
      }
      clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  /* ------------------------------ 当前用户 ------------------------------ */
  router.get('/me', (req, res) => {
    if (!req.auth) return res.json({ ok: true, authenticated: false, user: null });
    const avatarRow = db.prepare('SELECT updated_at FROM user_avatars WHERE user_id = ?').get(req.auth.userId);
    return res.json({ ok: true, authenticated: true, user: publicUser(req.auth.user, avatarRow ? avatarRow.updated_at : null) });
  });

  /* ---------------------------- 忘记密码 ---------------------------- */
  router.post(
    '/password/forgot',
    createLimiter(rateLimits, 'forgot'),
    wrap(async (req, res) => {
      const extracted = extractEmailForSilentFlow(req.body, emailOnlySchema);
      if (extracted.missing) return sendError(res, 400, 'VALIDATION_ERROR', '请输入邮箱');
      if (!extracted.ok) return res.status(202).json({ ok: true });

      const email = extracted.email;
      const user = getUserByEmail.get(email);
      if (!user) return res.status(202).json({ ok: true });

      const { now, expiresAt } = timestampWithTtl(RESET_TTL_MS);
      const token = generateToken();
      const tokenId = crypto.randomUUID();
      db.transaction(() => {
        insertToken.run(tokenId, user.id, 'password_reset', hashToken(token), now, expiresAt);
      })();

      try {
        await mailer.sendPasswordResetEmail({ to: email, token, expiresAt, baseUrl: resolveBaseUrl(ctx, req) });
      } catch (err) {
        if (err && err.code === 'EMAIL_DELIVERY_FAILED') {
          return sendMailDeliveryError(
            res,
            '重置邮件暂时无法发送，请稍后重试。此前已发送的重置链接在有效期内仍然有效。'
          );
        }
        throw err;
      }

      // 新重置邮件真正发送成功后才使旧重置链接失效。
      invalidateOtherTokens.run(now, user.id, 'password_reset', tokenId);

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
      if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

      const tokenHash = hashToken(v.data.token);
      const nowMs = Date.now();
      const existing = db
        .prepare("SELECT id, user_id, expires_at, used_at FROM one_time_tokens WHERE token_hash = ? AND type = 'password_reset'")
        .get(tokenHash);
      if (!existing || existing.used_at) return sendError(res, 400, 'INVALID_TOKEN', '重置链接无效或已过期');
      const existingExpires = Date.parse(existing.expires_at);
      if (!Number.isFinite(existingExpires) || existingExpires <= nowMs) {
        return sendError(res, 400, 'INVALID_TOKEN', '重置链接无效或已过期');
      }

      // 先做耗时的 scrypt，再开启同步事务并重新确认令牌仍然有效（防并发重复使用）
      const newHash = await hashPassword(v.data.newPassword);
      const now = nowIso();
      const nowMs2 = Date.now();
      const ok = db.transaction(() => {
        const fresh = db
          .prepare('SELECT id, user_id, expires_at, used_at FROM one_time_tokens WHERE id = ?')
          .get(existing.id);
        if (!fresh || fresh.used_at) return false;
        const expiresMs = Date.parse(fresh.expires_at);
        if (!Number.isFinite(expiresMs) || expiresMs <= nowMs2) return false;

        db.prepare('UPDATE one_time_tokens SET used_at = ? WHERE id = ?').run(now, fresh.id);
        invalidateTokens.run(now, fresh.user_id, 'password_reset');
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, fresh.user_id);
        // 重置密码后撤销该用户全部会话
        db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, fresh.user_id);
        return true;
      })();
      if (!ok) return sendError(res, 400, 'INVALID_TOKEN', '重置链接无效或已过期');

      // 若请求携带会话 Cookie，其对应会话已被撤销，顺手清除
      if (req.cookies && req.cookies[SESSION_COOKIE]) clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  return router;
}

export { cookieBaseOptions };
