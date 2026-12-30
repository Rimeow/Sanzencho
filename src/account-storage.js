/**
 * 参禅町 Sanzencho · 账号相关本地存储
 * 只负责同步元数据、账号归属和共同基线的读写与校验，不涉及 DOM 或网络。
 */
import { validateBackup } from './core.js';

export const ACCOUNT_STORAGE_KEYS = Object.freeze({
  meta: 'sanzencho.account.v1',
  owner: 'sanzencho.account.owner.v1',
  base: 'sanzencho.account.base.v1',
});

export function loadMeta() {
  try {
    const raw = window.localStorage.getItem(ACCOUNT_STORAGE_KEYS.meta);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.userId !== 'string' || !parsed.userId) return null;
    const version = Number(parsed.version);
    return {
      userId: parsed.userId,
      version: Number.isInteger(version) && version >= 0 ? version : 0,
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
      dirty: parsed.dirty === true,
    };
  } catch {
    return null;
  }
}

export function saveMeta(meta) {
  try {
    if (meta) window.localStorage.setItem(ACCOUNT_STORAGE_KEYS.meta, JSON.stringify(meta));
    else window.localStorage.removeItem(ACCOUNT_STORAGE_KEYS.meta);
  } catch {
    // 本地偏好写入失败时仍然可以继续使用当前会话。
  }
}

export function loadLocalOwner() {
  try {
    return window.localStorage.getItem(ACCOUNT_STORAGE_KEYS.owner) || '';
  } catch {
    return '';
  }
}

export function setLocalOwner(userId) {
  try {
    if (userId) window.localStorage.setItem(ACCOUNT_STORAGE_KEYS.owner, String(userId));
    else window.localStorage.removeItem(ACCOUNT_STORAGE_KEYS.owner);
  } catch {
    // 本地归属写入失败时，下次登录会按“未知归属”处理，仍不会静默上传。
  }
}

export function loadBase() {
  try {
    const raw = window.localStorage.getItem(ACCOUNT_STORAGE_KEYS.base);
    if (!raw) return null;
    const result = validateBackup(JSON.parse(raw), { now: new Date() });
    return result.ok ? result.data : null;
  } catch {
    return null;
  }
}

export function saveBase(state) {
  if (!state) return;
  const result = validateBackup(state, { now: new Date() });
  if (!result.ok) return;
  try {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEYS.base, JSON.stringify(result.data));
  } catch {
    // 配额不足时放弃保存共同基线；冲突界面会自动隐藏无法保证安全的“合并”选项。
  }
}

export function clearBase() {
  try {
    window.localStorage.removeItem(ACCOUNT_STORAGE_KEYS.base);
  } catch {
    // 忽略本地配额或禁用存储导致的异常。
  }
}
