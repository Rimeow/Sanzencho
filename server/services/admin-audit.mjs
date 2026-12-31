/**
 * 参禅町 Sanzencho · 管理员操作审计
 * 只记录操作者、动作、目标用户与结构化摘要，不记录密码、令牌或会话内容。
 */
import crypto from 'node:crypto';
import { nowIso } from '../security.mjs';

export function createAdminAudit(db) {
  const insert = db.prepare(
    `INSERT INTO admin_audit_logs (id, actor_id, action, target_user_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  function log({ actorId = null, action, targetUserId = null, detail = null }) {
    let text = '';
    if (typeof detail === 'string') text = detail;
    else if (detail !== null && detail !== undefined) {
      try {
        text = JSON.stringify(detail);
      } catch {
        text = '';
      }
    }
    insert.run(
      crypto.randomUUID(),
      actorId,
      String(action || 'unknown').slice(0, 80),
      targetUserId,
      text.slice(0, 2000),
      nowIso()
    );
  }

  return { log };
}
