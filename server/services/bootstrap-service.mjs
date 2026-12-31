/**
 * 参禅町 Sanzencho · 生产数据库首次初始化
 * 只允许在没有任何用户的数据库上创建首个超级管理员；密码规则与注册保持一致。
 */
import crypto from 'node:crypto';
import { displayNameSchema, emailSchema, newPasswordSchema } from '../validation.mjs';
import { hashPassword, nowIso } from '../security.mjs';
import { createAdminAudit } from './admin-audit.mjs';

export const BOOTSTRAP_ERROR_CODES = Object.freeze({
  INVALID_INPUT: 'BOOTSTRAP_INVALID_INPUT',
  DATABASE_NOT_EMPTY: 'BOOTSTRAP_DATABASE_NOT_EMPTY',
});

export class BootstrapError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BootstrapError';
    this.code = code;
  }
}

function validateInput(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BootstrapError(
      BOOTSTRAP_ERROR_CODES.INVALID_INPUT,
      result.error.issues[0]?.message || '输入无效'
    );
  }
  return result.data;
}

/** 在收集密码之前先确认目标是空数据库，避免在已有数据的库上误操作。 */
export function assertBootstrapTargetEmpty(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (count !== 0) {
    throw new BootstrapError(
      BOOTSTRAP_ERROR_CODES.DATABASE_NOT_EMPTY,
      `数据库已有 ${count} 个账号，拒绝执行首次初始化。该命令只用于空数据库；请改用管理工具调整账号。`
    );
  }
}

/**
 * 创建首个已通过邮箱验证的超级管理员，并在同一事务中写入审计记录。
 * @returns {Promise<{id: string, email: string, displayName: string, role: string, emailVerified: boolean, createdAt: string}>}
 */
export async function bootstrapFirstSuperAdmin({ db, email, displayName, password }) {
  const validEmail = validateInput(emailSchema, email).toLowerCase();
  const validDisplayName = validateInput(displayNameSchema, displayName);
  const validPassword = validateInput(newPasswordSchema, password);

  assertBootstrapTargetEmpty(db);
  const passwordHash = await hashPassword(validPassword);
  const userId = crypto.randomUUID();
  const now = nowIso();
  const audit = createAdminAudit(db);
  const insertUser = db.prepare(
    `INSERT INTO users
       (id, email, password_hash, display_name, avatar, role, email_verified_at, disabled_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'initial', 'super_admin', ?, NULL, ?, ?)`
  );

  db.transaction(() => {
    // scrypt 计算期间可能有其他进程写入，事务内再次确认数据库仍为空。
    assertBootstrapTargetEmpty(db);
    insertUser.run(userId, validEmail, passwordHash, validDisplayName, now, now, now);
    audit.log({
      action: 'bootstrap.super_admin',
      targetUserId: userId,
      detail: { source: 'admin:bootstrap' },
    });
  })();

  return {
    id: userId,
    email: validEmail,
    displayName: validDisplayName,
    role: 'super_admin',
    emailVerified: true,
    createdAt: now,
  };
}
