/**
 * 参禅町 Sanzencho · 账号中心（均需登录）
 * 会话管理、资料、密码、删除账号、云数据同步与导出。
 */
import { Router } from 'express';
import { createEmptyState, validateBackup } from '../src/core.js';
import { SESSION_COOKIE } from './config.mjs';
import { hashPassword, nowIso, publicUser, verifyPassword } from './security.mjs';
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
  sendError,
  validate,
  wrap,
} from './http.mjs';

function requireAuth(req, res, next) {
  if (!req.auth) return sendError(res, 401, 'UNAUTHENTICATED', '请先登录');
  return next();
}

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/;

function hasValidImageSignature(mime, buffer) {
  if (mime === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }
  if (mime === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  return false;
}

/** 解析前端裁切后的头像 data URL，并校验大小、MIME 与文件头。 */
function decodeAvatarDataUrl(dataUrl) {
  const match = AVATAR_DATA_URL.exec(dataUrl);
  if (!match) return { ok: false, message: '头像只支持 PNG、JPEG 或 WebP 图片' };
  let buffer;
  try {
    buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  } catch {
    return { ok: false, message: '头像图片无法解析' };
  }
  if (!buffer.length || buffer.length > MAX_AVATAR_BYTES) {
    return { ok: false, message: '头像图片需小于 2 MB' };
  }
  if (!hasValidImageSignature(match[1], buffer)) {
    return { ok: false, message: '头像文件内容与图片格式不符' };
  }
  return { ok: true, mime: match[1], buffer };
}

export function createAccountRouter(ctx) {
  const { db, config } = ctx;
  const router = Router();
  router.use(requireAuth);

  const sensitiveLimiter = createLimiter(config.rateLimits, 'sensitive');

  const getUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const getUserData = db.prepare('SELECT data, version, updated_at FROM user_data WHERE user_id = ?');
  const getAvatar = db.prepare('SELECT mime, data, updated_at FROM user_avatars WHERE user_id = ?');

  /* ---------------------------- 会话管理 ---------------------------- */
  router.get('/sessions', (req, res) => {
    const now = nowIso();
    const rows = db
      .prepare(
        'SELECT id, device, ip, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC, created_at DESC'
      )
      .all(req.auth.userId, now);
    const currentId = req.auth.session.id;
    return res.json({
      ok: true,
      sessions: rows.map((row) => ({
        id: row.id,
        device: row.device,
        ip: row.ip,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        expiresAt: row.expires_at,
        current: row.id === currentId,
      })),
    });
  });

  router.delete('/sessions/:id', (req, res) => {
    const id = String(req.params.id || '');
    const notFound = () => sendError(res, 404, 'SESSION_NOT_FOUND', '会话不存在');
    if (id.length < 1 || id.length > 128) return notFound();

    const now = nowIso();
    // 只允许撤销属于当前用户、且仍处于活动状态的会话
    const result = db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?')
      .run(now, id, req.auth.userId, now);
    if (result.changes === 0) return notFound();

    if (id === req.auth.session.id) clearSessionCookie(res, config);
    return res.json({ ok: true });
  });

  router.post('/sessions/revoke-others', (req, res) => {
    const now = nowIso();
    const result = db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL AND expires_at > ?')
      .run(now, req.auth.userId, req.auth.session.id, now);
    return res.json({ ok: true, revoked: result.changes });
  });

  /* ------------------------------ 资料 ------------------------------ */
  router.patch('/profile', (req, res) => {
    const v = validate(profileSchema, req.body);
    if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

    // 静态 SQL + 参数绑定；未提供的字段保持不变
    db.prepare(
      'UPDATE users SET display_name = COALESCE(?, display_name), avatar = COALESCE(?, avatar), updated_at = ? WHERE id = ?'
    ).run(v.data.displayName ?? null, v.data.avatar ?? null, nowIso(), req.auth.userId);

    const fresh = getUserById.get(req.auth.userId);
    if (!fresh) return sendError(res, 401, 'UNAUTHENTICATED', '请先登录');
    const avatarRow = getAvatar.get(req.auth.userId);
    return res.json({ ok: true, user: publicUser(fresh, avatarRow ? avatarRow.updated_at : null) });
  });

  /* ---------------------------- 自定义头像 ---------------------------- */
  router.get('/avatar', (req, res) => {
    const row = getAvatar.get(req.auth.userId);
    if (!row || !row.data) return sendError(res, 404, 'AVATAR_NOT_FOUND', '尚未设置自定义头像');
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Length', row.data.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    return res.end(row.data);
  });

  router.post('/avatar', sensitiveLimiter, (req, res) => {
    const v = validate(avatarUploadSchema, req.body);
    if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);
    const decoded = decodeAvatarDataUrl(v.data.dataUrl);
    if (!decoded.ok) return sendError(res, 400, 'INVALID_AVATAR', decoded.message);

    const now = nowIso();
    db.transaction(() => {
      db.prepare(
        `INSERT INTO user_avatars (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`
      ).run(req.auth.userId, decoded.mime, decoded.buffer, now);
      db.prepare("UPDATE users SET avatar = 'custom', updated_at = ? WHERE id = ?").run(now, req.auth.userId);
    })();

    const fresh = getUserById.get(req.auth.userId);
    if (!fresh) return sendError(res, 401, 'UNAUTHENTICATED', '请先登录');
    return res.json({ ok: true, user: publicUser(fresh, now) });
  });

  /* ---------------------------- 修改密码 ---------------------------- */
  router.post(
    '/password',
    sensitiveLimiter,
    wrap(async (req, res) => {
      const v = validate(changePasswordSchema, req.body);
      if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

      const userRow = getUserById.get(req.auth.userId);
      const currentOk = userRow ? await verifyPassword(v.data.currentPassword, userRow.password_hash) : false;
      if (!currentOk) return sendError(res, 400, 'INVALID_CURRENT_PASSWORD', '当前密码不正确');

      const newHash = await hashPassword(v.data.newPassword);
      const now = nowIso();
      db.transaction(() => {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, req.auth.userId);
        // 保留当前会话，撤销其余全部会话
        db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(
          now,
          req.auth.userId,
          req.auth.session.id
        );
        // 修改密码后，旧的密码重置令牌不再可用
        db.prepare("UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND type = 'password_reset' AND used_at IS NULL").run(
          now,
          req.auth.userId
        );
      })();
      return res.json({ ok: true });
    })
  );

  /* ---------------------------- 删除账号 ---------------------------- */
  router.post(
    '/delete',
    sensitiveLimiter,
    wrap(async (req, res) => {
      const v = validate(deleteAccountSchema, req.body);
      if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

      const userRow = getUserById.get(req.auth.userId);
      const passwordOk = userRow ? await verifyPassword(v.data.password, userRow.password_hash) : false;
      if (!passwordOk) return sendError(res, 400, 'INVALID_PASSWORD', '密码不正确');

      const userId = req.auth.userId;
      const accountEmail = String(userRow.email || '').toLowerCase();
      db.transaction(() => {
        // 明确按顺序清理关联数据（外键 ON DELETE CASCADE 再兜底一层）
        db.prepare('DELETE FROM user_avatars WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM one_time_tokens WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM user_data WHERE user_id = ?').run(userId);
        // email_outbox 没有 user_id，只按小写收件邮箱关联（auth 注册/忘记密码时已把小写邮箱写入 to_email）；
        // 不清理会残留该邮箱与原始验证/重置令牌。开发环境写入、生产通常无记录，但清理逻辑始终执行。
        db.prepare('DELETE FROM email_outbox WHERE to_email = ?').run(accountEmail);
        db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      })();

      clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  /* ---------------------------- 云数据同步 ---------------------------- */
  router.get('/data', (req, res) => {
    const row = getUserData.get(req.auth.userId);
    if (!row) return res.json({ ok: true, data: null, version: 0, updatedAt: null });
    let data = null;
    try {
      data = JSON.parse(row.data);
    } catch {
      data = null;
    }
    return res.json({ ok: true, data, version: row.version, updatedAt: row.updated_at });
  });

  router.put('/data', (req, res) => {
    const v = validate(putDataSchema, req.body);
    if (!v.ok) return sendError(res, 400, 'VALIDATION_ERROR', v.message);

    const baseVersion = v.data.baseVersion;
    const outcome = db.transaction(() => {
      const current = getUserData.get(req.auth.userId);
      const currentVersion = current ? current.version : 0;

      // 先检查版本冲突（baseVersion 必须与当前数据库版本一致）
      if (currentVersion !== baseVersion) {
        return {
          kind: 'conflict',
          currentVersion,
          updatedAt: current ? current.updated_at : null,
        };
      }

      // 再用 core 的 validateBackup 做服务端校验与清洗
      const cleaned = validateBackup(v.data.data);
      if (!cleaned.ok) return { kind: 'invalid', message: cleaned.error || '云端数据格式无效' };

      const now = nowIso();
      const nextVersion = currentVersion + 1;
      const json = JSON.stringify(cleaned.data);

      if (current) {
        // 乐观并发：WHERE version = baseVersion 作为第二道防线
        const info = db
          .prepare('UPDATE user_data SET data = ?, version = ?, updated_at = ? WHERE user_id = ? AND version = ?')
          .run(json, nextVersion, now, req.auth.userId, currentVersion);
        if (info.changes === 0) {
          const latest = getUserData.get(req.auth.userId);
          return { kind: 'conflict', currentVersion: latest ? latest.version : 0, updatedAt: latest ? latest.updated_at : null };
        }
      } else {
        db.prepare('INSERT INTO user_data (user_id, data, version, updated_at) VALUES (?, ?, ?, ?)').run(
          req.auth.userId,
          json,
          nextVersion,
          now
        );
      }
      return { kind: 'ok', version: nextVersion, updatedAt: now };
    })();

    if (outcome.kind === 'invalid') return sendError(res, 400, 'INVALID_DATA', outcome.message);
    if (outcome.kind === 'conflict') {
      return sendError(res, 409, 'SYNC_CONFLICT', '云端数据已在其他设备更新', {
        currentVersion: outcome.currentVersion,
        updatedAt: outcome.updatedAt,
      });
    }
    return res.json({ ok: true, version: outcome.version, updatedAt: outcome.updatedAt });
  });

  /* ------------------------------ 导出 ------------------------------ */
  router.get('/export', (req, res) => {
    const userRow = getUserById.get(req.auth.userId);
    if (!userRow) return sendError(res, 401, 'UNAUTHENTICATED', '请先登录');

    const row = getUserData.get(req.auth.userId);
    let snapshot = null;
    if (row) {
      try {
        snapshot = JSON.parse(row.data);
      } catch {
        snapshot = null;
      }
    }

    const payload = {
      app: 'sanzencho',
      version: 1,
      exportedAt: new Date().toISOString(),
      account: {
        id: userRow.id,
        email: userRow.email,
        displayName: userRow.display_name,
        avatar: userRow.avatar,
      },
      data: snapshot || createEmptyState(),
      sync: {
        version: row ? row.version : 0,
        updatedAt: row ? row.updated_at : null,
      },
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sanzencho-account-export.json"');
    return res.status(200).send(JSON.stringify(payload, null, 2));
  });

  return router;
}
