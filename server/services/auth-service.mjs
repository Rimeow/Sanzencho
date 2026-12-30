/**
 * 参禅町 Sanzencho · 认证服务层
 * 封装注册、邮箱验证、登录、令牌和密码重置的业务规则、事务与邮件时序；不依赖 Express。
 */
import crypto from 'node:crypto';
import { RESET_TTL_MS, SESSION_TTL_MS, VERIFY_TTL_MS } from '../config.mjs';
import {
  describeDevice,
  generateToken,
  getDummyPasswordHash,
  hashPassword,
  hashToken,
  nowIso,
  publicUser,
  timestampWithTtl,
  verifyPassword,
} from '../security.mjs';
import { API_ERROR_CODES } from '../../src/api-errors.js';
import { ServiceError } from './errors.mjs';

function mailDeliveryError(message) {
  return new ServiceError(API_ERROR_CODES.EMAIL_DELIVERY_FAILED, message, { retryAfter: 30 });
}

function isMailDeliveryFailure(err) {
  return Boolean(err && err.code === API_ERROR_CODES.EMAIL_DELIVERY_FAILED);
}

export function createAuthService({ db, mailer }) {
  const getUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const getAvatar = db.prepare('SELECT updated_at FROM user_avatars WHERE user_id = ?');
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

  async function register({ email, displayName, password, baseUrl }) {
    const passwordHash = await hashPassword(password);
    const { now, expiresAt } = timestampWithTtl(VERIFY_TTL_MS);
    const verifyToken = generateToken();
    const verifyTokenId = crypto.randomUUID();

    let outcome;
    try {
      outcome = db.transaction(() => {
        const existing = getUserByEmail.get(email);
        if (existing && existing.email_verified_at) return { kind: 'taken' };

        let userId;
        if (existing) {
          // 已有未验证账号：不覆盖密码 / 昵称 / 头像；旧验证令牌在邮件发送成功后才作废。
          userId = existing.id;
        } else {
          userId = crypto.randomUUID();
          db.prepare(
            'INSERT INTO users (id, email, password_hash, display_name, avatar, role, email_verified_at, disabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)'
          ).run(userId, email, passwordHash, displayName, 'initial', 'user', now, now);
        }
        insertToken.run(
          verifyTokenId,
          userId,
          'email_verify',
          hashToken(verifyToken),
          now,
          expiresAt
        );
        return { kind: existing ? 'reused' : 'created', userId };
      })();
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
        throw new ServiceError(API_ERROR_CODES.EMAIL_TAKEN, '该邮箱已被注册');
      }
      throw err;
    }

    if (outcome.kind === 'taken') {
      throw new ServiceError(API_ERROR_CODES.EMAIL_TAKEN, '该邮箱已被注册');
    }

    try {
      await mailer.sendVerificationEmail({ to: email, token: verifyToken, expiresAt, baseUrl });
    } catch (err) {
      if (isMailDeliveryFailure(err)) {
        throw mailDeliveryError(
          '账号已保存，但验证邮件暂时无法发送。请稍后点击“重新发送验证邮件”，或检查此前已收到的验证邮件。'
        );
      }
      throw err;
    }

    invalidateOtherTokens.run(now, outcome.userId, 'email_verify', verifyTokenId);
    return { email };
  }

  function verifyEmail({ token }) {
    const tokenHash = hashToken(token);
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
      db.prepare(
        'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?'
      ).run(now, now, row.user_id);
      invalidateTokens.run(now, row.user_id, 'email_verify');
      return true;
    })();

    if (!ok) throw new ServiceError(API_ERROR_CODES.INVALID_TOKEN, '验证链接无效或已过期');
  }

  async function resendVerification({ email, baseUrl }) {
    const user = getUserByEmail.get(email);
    if (!user || user.email_verified_at) return false;

    const { now, expiresAt } = timestampWithTtl(VERIFY_TTL_MS);
    const token = generateToken();
    const tokenId = crypto.randomUUID();
    insertToken.run(tokenId, user.id, 'email_verify', hashToken(token), now, expiresAt);

    try {
      await mailer.sendVerificationEmail({ to: email, token, expiresAt, baseUrl });
    } catch (err) {
      if (isMailDeliveryFailure(err)) {
        throw mailDeliveryError(
          '验证邮件暂时无法发送，请稍后重试。此前已发送的验证邮件在有效期内仍然有效。'
        );
      }
      throw err;
    }

    invalidateOtherTokens.run(now, user.id, 'email_verify', tokenId);
    return true;
  }

  async function login({ email, password, ip, userAgent }) {
    // 字段缺失、账号不存在与密码错误统一返回同一个错误，避免账号枚举。
    if (!email || !password || email.length > 254) {
      await verifyPassword(password || 'x', await getDummyPasswordHash());
      throw new ServiceError(API_ERROR_CODES.INVALID_CREDENTIALS, '邮箱或密码不正确');
    }

    const user = getUserByEmail.get(email);
    if (!user) {
      await verifyPassword(password, await getDummyPasswordHash());
      throw new ServiceError(API_ERROR_CODES.INVALID_CREDENTIALS, '邮箱或密码不正确');
    }

    const passwordOk = await verifyPassword(password, user.password_hash);
    if (!passwordOk) {
      throw new ServiceError(API_ERROR_CODES.INVALID_CREDENTIALS, '邮箱或密码不正确');
    }
    if (user.disabled_at) {
      throw new ServiceError(API_ERROR_CODES.ACCOUNT_DISABLED, '账号已被禁用，请联系管理员');
    }
    if (!user.email_verified_at) {
      throw new ServiceError(API_ERROR_CODES.EMAIL_NOT_VERIFIED, '请先验证邮箱后再登录');
    }

    const token = generateToken();
    const { now, expiresAt } = timestampWithTtl(SESSION_TTL_MS);
    insertSession.run(
      crypto.randomUUID(),
      user.id,
      hashToken(token),
      describeDevice(userAgent),
      ip,
      userAgent,
      now,
      now,
      expiresAt
    );

    const avatarRow = getAvatar.get(user.id);
    return {
      token,
      user: publicUser(user, avatarRow ? avatarRow.updated_at : null),
    };
  }

  function logout({ rawToken }) {
    if (typeof rawToken === 'string' && rawToken.length > 0) {
      db.prepare(
        'UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL'
      ).run(nowIso(), hashToken(rawToken));
    }
  }

  function getAvatarUpdatedAt(userId) {
    const row = getAvatar.get(userId);
    return row ? row.updated_at : null;
  }

  async function forgotPassword({ email, baseUrl }) {
    const user = getUserByEmail.get(email);
    if (!user) return false;

    const { now, expiresAt } = timestampWithTtl(RESET_TTL_MS);
    const token = generateToken();
    const tokenId = crypto.randomUUID();
    insertToken.run(tokenId, user.id, 'password_reset', hashToken(token), now, expiresAt);

    try {
      await mailer.sendPasswordResetEmail({ to: email, token, expiresAt, baseUrl });
    } catch (err) {
      if (isMailDeliveryFailure(err)) {
        throw mailDeliveryError(
          '重置邮件暂时无法发送，请稍后重试。此前已发送的重置链接在有效期内仍然有效。'
        );
      }
      throw err;
    }

    invalidateOtherTokens.run(now, user.id, 'password_reset', tokenId);
    return true;
  }

  async function resetPassword({ token, newPassword }) {
    const tokenHash = hashToken(token);
    const nowMs = Date.now();
    const existing = db
      .prepare(
        "SELECT id, user_id, expires_at, used_at FROM one_time_tokens WHERE token_hash = ? AND type = 'password_reset'"
      )
      .get(tokenHash);
    if (!existing || existing.used_at) {
      throw new ServiceError(API_ERROR_CODES.INVALID_TOKEN, '重置链接无效或已过期');
    }
    const existingExpires = Date.parse(existing.expires_at);
    if (!Number.isFinite(existingExpires) || existingExpires <= nowMs) {
      throw new ServiceError(API_ERROR_CODES.INVALID_TOKEN, '重置链接无效或已过期');
    }

    const newHash = await hashPassword(newPassword);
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
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        newHash,
        now,
        fresh.user_id
      );
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        now,
        fresh.user_id
      );
      return true;
    })();
    if (!ok) throw new ServiceError(API_ERROR_CODES.INVALID_TOKEN, '重置链接无效或已过期');
  }

  return {
    register,
    verifyEmail,
    resendVerification,
    login,
    logout,
    getAvatarUpdatedAt,
    forgotPassword,
    resetPassword,
  };
}
