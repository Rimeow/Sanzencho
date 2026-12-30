/**
 * 参禅町 Sanzencho · 安全基础工具
 * 密码：Node 内置 crypto.scrypt（16 字节随机盐 + constant-time compare）
 * 令牌：crypto.randomBytes(32).toString('base64url')，数据库只保存 SHA-256 哈希
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** 生成密码哈希：scrypt$N$r$p$<salt base64url>$<hash base64url>。 */
export async function hashPassword(password) {
  if (typeof password !== 'string') throw new TypeError('password must be a string');
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${Buffer.from(derived).toString('base64url')}`;
}

/** 校验密码；格式非法或派生失败一律返回 false。 */
export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (N < 1024 || N > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  if (128 * N * r > SCRYPT_MAXMEM) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16) return false;
  try {
    const derived = await scryptAsync(password, salt, expected.length, { N, r, p, maxmem: SCRYPT_MAXMEM });
    const actual = Buffer.from(derived);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

let dummyHashPromise = null;

/** 用于“账号不存在”时做等价的 scrypt 计算，降低通过响应时间枚举账号的风险。 */
export function getDummyPasswordHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(crypto.randomBytes(24).toString('base64url'));
  }
  return dummyHashPromise;
}

/** 生成 32 字节随机令牌（base64url，URL 安全，可直接放入查询串）。 */
export function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/** 数据库中只保存令牌哈希。 */
export function hashToken(token) {
  return sha256Hex(token);
}

export function nowIso() {
  return new Date().toISOString();
}

export function addMs(ms, from = Date.now()) {
  return new Date(from + ms).toISOString();
}

/** 以同一时间基准生成 now 与 expiresAt，保证有效期精确等于 ttlMs（避免两次取时间造成 1ms 偏差）。 */
export function timestampWithTtl(ttlMs) {
  const nowMs = Date.now();
  return {
    now: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };
}

/** 数据库行 -> 公开用户对象（绝不包含密码哈希）。 */
export function publicUser(row, avatarUpdatedAt = null) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatar: row.avatar,
    avatarUpdatedAt: avatarUpdatedAt || null,
    role: row.role,
    emailVerified: Boolean(row.email_verified_at),
    createdAt: row.created_at,
  };
}

/** 从 User-Agent 粗略推导设备标签，例如 “Chrome · Windows”。 */
export function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return '未知设备';
  let browser = '浏览器';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua) || /FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) || /CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';
  else if (/\bnode\b/i.test(ua)) browser = 'Node';
  let os = '';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  const label = os ? `${browser} · ${os}` : browser;
  return label.slice(0, 64);
}

/** 客户端 IP：去掉 IPv4-mapped IPv6 前缀，限制长度。 */
export function clientIp(req) {
  const raw = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return raw.slice(0, 64);
}
