/**
 * 参禅町 Sanzencho · 账号中心服务层
 * 处理资料、头像、密码、会话、云数据同步、导出与注销的业务规则和事务，不依赖 Express。
 */
import { createEmptyState, validateBackup } from '../../src/core.js';
import { API_ERROR_CODES } from '../../src/api-errors.js';
import { hashPassword, nowIso, publicUser, verifyPassword } from '../security.mjs';
import { decodeAvatarDataUrl } from '../avatar.mjs';
import { ServiceError } from './errors.mjs';

export function createAccountService({ db }) {
  const getUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const getUserData = db.prepare(
    'SELECT data, version, updated_at FROM user_data WHERE user_id = ?'
  );
  const getAvatar = db.prepare(
    'SELECT mime, data, updated_at FROM user_avatars WHERE user_id = ?'
  );
  const updateProfileStatement = db.prepare(
    'UPDATE users SET display_name = COALESCE(?, display_name), avatar = COALESCE(?, avatar), updated_at = ? WHERE id = ?'
  );

  function publicUserFor(userId, avatarUpdatedAt = null) {
    const fresh = getUserById.get(userId);
    if (!fresh) throw new ServiceError(API_ERROR_CODES.UNAUTHENTICATED, '请先登录');
    const avatarRow = getAvatar.get(userId);
    const resolvedAvatarUpdatedAt = avatarUpdatedAt ?? (avatarRow ? avatarRow.updated_at : null);
    return publicUser(fresh, resolvedAvatarUpdatedAt);
  }

  function listSessions(userId, currentSessionId) {
    const now = nowIso();
    const rows = db
      .prepare(
        'SELECT id, device, ip, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC, created_at DESC'
      )
      .all(userId, now);
    return rows.map((row) => ({
      id: row.id,
      device: row.device,
      ip: row.ip,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      expiresAt: row.expires_at,
      current: row.id === currentSessionId,
    }));
  }

  function revokeSession(userId, sessionId, currentSessionId) {
    const id = String(sessionId || '');
    if (id.length < 1 || id.length > 128) {
      throw new ServiceError(API_ERROR_CODES.SESSION_NOT_FOUND, '会话不存在');
    }
    const now = nowIso();
    // 只允许撤销属于当前用户、且仍处于活动状态的会话
    const result = db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?'
      )
      .run(now, id, userId, now);
    if (result.changes === 0) {
      throw new ServiceError(API_ERROR_CODES.SESSION_NOT_FOUND, '会话不存在');
    }
    return { revokedCurrent: id === currentSessionId };
  }

  function revokeOtherSessions(userId, currentSessionId) {
    const now = nowIso();
    const result = db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL AND expires_at > ?'
      )
      .run(now, userId, currentSessionId, now);
    return result.changes;
  }

  function updateProfile(userId, { displayName, avatar }) {
    updateProfileStatement.run(displayName ?? null, avatar ?? null, nowIso(), userId);
    return { user: publicUserFor(userId) };
  }

  function getAvatarFor(userId) {
    const row = getAvatar.get(userId);
    if (!row || !row.data) {
      throw new ServiceError(API_ERROR_CODES.AVATAR_NOT_FOUND, '尚未设置自定义头像');
    }
    return row;
  }

  function setAvatar(userId, dataUrl) {
    const decoded = decodeAvatarDataUrl(dataUrl);
    if (!decoded.ok) {
      throw new ServiceError(API_ERROR_CODES.INVALID_AVATAR, decoded.message);
    }

    const now = nowIso();
    db.transaction(() => {
      db.prepare(
        `INSERT INTO user_avatars (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`
      ).run(userId, decoded.mime, decoded.buffer, now);
      db.prepare("UPDATE users SET avatar = 'custom', updated_at = ? WHERE id = ?").run(now, userId);
    })();

    return { user: publicUserFor(userId, now) };
  }

  async function changePassword(userId, currentSessionId, { currentPassword, newPassword }) {
    const userRow = getUserById.get(userId);
    const currentOk = userRow
      ? await verifyPassword(currentPassword, userRow.password_hash)
      : false;
    if (!currentOk) {
      throw new ServiceError(API_ERROR_CODES.INVALID_CURRENT_PASSWORD, '当前密码不正确');
    }

    const newHash = await hashPassword(newPassword);
    const now = nowIso();
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        newHash,
        now,
        userId
      );
      // 保留当前会话，撤销其余全部会话
      db.prepare(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL'
      ).run(now, userId, currentSessionId);
      // 修改密码后，旧的密码重置令牌不再可用
      db.prepare(
        "UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND type = 'password_reset' AND used_at IS NULL"
      ).run(now, userId);
    })();
  }

  async function deleteAccount(userId, password) {
    const userRow = getUserById.get(userId);
    const passwordOk = userRow ? await verifyPassword(password, userRow.password_hash) : false;
    if (!passwordOk) throw new ServiceError(API_ERROR_CODES.INVALID_PASSWORD, '密码不正确');
    if (userRow.role === 'super_admin') {
      const activeSuperAdmins = db
        .prepare(
          "SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND disabled_at IS NULL"
        )
        .get().c;
      if (activeSuperAdmins <= 1) {
        throw new ServiceError(API_ERROR_CODES.FORBIDDEN, '至少保留一个可用的超级管理员账号');
      }
    }

    const accountEmail = String(userRow.email || '').toLowerCase();
    db.transaction(() => {
      // 明确按顺序清理关联数据（外键 ON DELETE CASCADE 再兜底一层）
      db.prepare('DELETE FROM user_avatars WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM one_time_tokens WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM user_data WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM module_permissions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM module_access_requests WHERE user_id = ?').run(userId);
      // email_outbox 没有 user_id，只按小写收件邮箱关联（注册 / 忘记密码时已写入小写邮箱）。
      db.prepare('DELETE FROM email_outbox WHERE to_email = ?').run(accountEmail);
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    })();
  }

  function getData(userId) {
    const row = getUserData.get(userId);
    if (!row) return { data: null, version: 0, updatedAt: null };
    let data = null;
    try {
      data = JSON.parse(row.data);
    } catch {
      data = null;
    }
    return { data, version: row.version, updatedAt: row.updated_at };
  }

  function putData(userId, baseVersion, data) {
    const outcome = db.transaction(() => {
      const current = getUserData.get(userId);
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
      const cleaned = validateBackup(data);
      if (!cleaned.ok) return { kind: 'invalid', message: cleaned.error || '云端数据格式无效' };

      const now = nowIso();
      const nextVersion = currentVersion + 1;
      const json = JSON.stringify(cleaned.data);

      if (current) {
        // 乐观并发：WHERE version = baseVersion 作为第二道防线
        const info = db
          .prepare(
            'UPDATE user_data SET data = ?, version = ?, updated_at = ? WHERE user_id = ? AND version = ?'
          )
          .run(json, nextVersion, now, userId, currentVersion);
        if (info.changes === 0) {
          const latest = getUserData.get(userId);
          return {
            kind: 'conflict',
            currentVersion: latest ? latest.version : 0,
            updatedAt: latest ? latest.updated_at : null,
          };
        }
      } else {
        db.prepare(
          'INSERT INTO user_data (user_id, data, version, updated_at) VALUES (?, ?, ?, ?)'
        ).run(userId, json, nextVersion, now);
      }
      return { kind: 'ok', version: nextVersion, updatedAt: now };
    })();

    if (outcome.kind === 'invalid') {
      throw new ServiceError(API_ERROR_CODES.INVALID_DATA, outcome.message);
    }
    if (outcome.kind === 'conflict') {
      throw new ServiceError(API_ERROR_CODES.SYNC_CONFLICT, '云端数据已在其他设备更新', {
        extra: { currentVersion: outcome.currentVersion, updatedAt: outcome.updatedAt },
      });
    }
    return { version: outcome.version, updatedAt: outcome.updatedAt };
  }

  function exportAccount(userId) {
    const userRow = getUserById.get(userId);
    if (!userRow) throw new ServiceError(API_ERROR_CODES.UNAUTHENTICATED, '请先登录');

    const row = getUserData.get(userId);
    let snapshot = null;
    if (row) {
      try {
        snapshot = JSON.parse(row.data);
      } catch {
        snapshot = null;
      }
    }

    return {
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
  }

  return {
    listSessions,
    revokeSession,
    revokeOtherSessions,
    updateProfile,
    getAvatar: getAvatarFor,
    setAvatar,
    changePassword,
    deleteAccount,
    getData,
    putData,
    exportAccount,
  };
}
