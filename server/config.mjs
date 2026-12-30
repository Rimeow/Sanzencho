/**
 * 参禅町 Sanzencho · 服务端配置解析
 * 所有环境变量都提供本地开发可用的默认值；createApp 的 options 优先于环境变量。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 项目根目录（server/ 的上一级）。 */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SESSION_COOKIE = 'sanzencho_sid';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;

export const AVATARS = Object.freeze(['initial', 'leaf', 'sun', 'moon', 'shield']);

/** 生产默认限流：每个认证动作独立计数。 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
  login: { windowMs: 15 * 60 * 1000, limit: 10 },
  register: { windowMs: 60 * 60 * 1000, limit: 10 },
  forgot: { windowMs: 60 * 60 * 1000, limit: 5 },
  resend: { windowMs: 60 * 60 * 1000, limit: 5 },
  reset: { windowMs: 15 * 60 * 1000, limit: 10 },
  // 额外保护修改密码 / 删除账号等敏感操作
  sensitive: { windowMs: 15 * 60 * 1000, limit: 30 },
});

export function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return fallback;
}

function toPositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

/** 把 base URL 规范化为不带末尾斜杠、不带查询串的 http(s) 地址；非法返回 null。 */
export function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function normalizeOriginList(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  const origins = [];
  for (const item of list) {
    const base = normalizeBaseUrl(String(item || ''));
    if (base) origins.push(new URL(base).origin.toLowerCase());
  }
  return [...new Set(origins)];
}

function resolveRateLimits(option, env) {
  if (option === false) return false;
  if (parseBool(env.AUTH_RATE_LIMIT_DISABLED, false)) return false;

  const enabled = option === undefined || option === null || option === true || typeof option === 'object';
  if (!enabled) return false;

  const globalWindowMs = toPositiveInt(env.AUTH_RATE_LIMIT_WINDOW_MS, null);
  const globalLimit = toPositiveInt(env.AUTH_RATE_LIMIT_MAX, null);
  const overrides = option && typeof option === 'object' ? option : {};

  const resolved = {};
  for (const [key, defaults] of Object.entries(DEFAULT_RATE_LIMITS)) {
    const custom = overrides[key] && typeof overrides[key] === 'object' ? overrides[key] : {};
    const windowMs = toPositiveInt(
      custom.windowMs,
      toPositiveInt(env[`AUTH_RATE_LIMIT_${key.toUpperCase()}_WINDOW_MS`], toPositiveInt(defaults.windowMs, 60000))
    );
    const limit = toPositiveInt(
      custom.limit ?? custom.max,
      toPositiveInt(env[`AUTH_RATE_LIMIT_${key.toUpperCase()}_MAX`], toPositiveInt(defaults.limit, 10))
    );
    resolved[key] = { windowMs, limit };
  }

  if (globalWindowMs) {
    for (const rule of Object.values(resolved)) rule.windowMs = globalWindowMs;
  }
  if (globalLimit) {
    for (const rule of Object.values(resolved)) rule.limit = globalLimit;
  }
  return resolved;
}

function resolveTrustProxy(option, env) {
  if (option !== undefined) return option;
  const raw = env.TRUST_PROXY;
  if (raw === undefined || raw === '' || parseBool(raw, false) === false) return false;
  if (parseBool(raw, false) === true && !/^\d+$/.test(String(raw).trim())) return 1;
  const num = Number(raw);
  return Number.isInteger(num) && num >= 0 ? num : false;
}

export function resolveConfig(options = {}, env = process.env) {
  const nodeEnv = String(options.nodeEnv ?? env.NODE_ENV ?? 'development').trim().toLowerCase() || 'development';
  const isProduction = nodeEnv === 'production';

  const host = options.host ?? env.HOST ?? '127.0.0.1';
  const portRaw = options.port ?? env.PORT ?? 5173;
  const port = Number.isInteger(Number(portRaw)) ? Number(portRaw) : 5173;

  const dataDir = options.dataDir
    ? path.resolve(ROOT_DIR, options.dataDir)
    : path.resolve(ROOT_DIR, env.DATA_DIR || 'data');

  const explicitDbPath = options.dbPath !== undefined ? options.dbPath : env.DATABASE_PATH;
  let dbPath;
  if (explicitDbPath === ':memory:') dbPath = ':memory:';
  else if (explicitDbPath) dbPath = path.resolve(ROOT_DIR, explicitDbPath);
  else dbPath = path.join(dataDir, 'sanzencho.db');

  const baseUrl =
    normalizeBaseUrl(options.baseUrl) ||
    normalizeBaseUrl(env.APP_BASE_URL) ||
    normalizeOriginList(env.APP_ORIGIN)[0] ||
    null;

  const allowedOrigins = new Set([
    ...(baseUrl ? [new URL(baseUrl).origin.toLowerCase()] : []),
    ...normalizeOriginList(env.APP_ORIGIN),
    ...normalizeOriginList(options.allowedOrigins),
  ]);

  const smtpHost = String(options.smtp?.host ?? env.SMTP_HOST ?? '').trim();
  const smtpPort = toPositiveInt(options.smtp?.port ?? env.SMTP_PORT, 587);
  const rawSecure = options.smtp?.secure ?? env.SMTP_SECURE;
  const smtpSecure = rawSecure === undefined || rawSecure === '' ? smtpPort === 465 : parseBool(rawSecure, false);
  const smtpUser = String(options.smtp?.user ?? env.SMTP_USER ?? '').trim();
  const smtpPass = String(options.smtp?.pass ?? env.SMTP_PASS ?? '');
  const mailFrom = String(options.smtp?.from ?? env.MAIL_FROM ?? '').trim() || smtpUser || 'no-reply@sanzencho.local';
  const smtpEnabled = smtpHost.length > 0;

  // 开发发件箱 HTTP 接口（GET /api/dev/outbox）必须是显式 opt-in：
  //   - options.devMailbox 或 env DEV_MAILBOX=true 才开启（默认 false）
  //   - 仅非 production 生效；production 即使设为 true 也硬关闭
  //   - 未配置 SMTP 时才可能开启（配置了 SMTP 就走真实发信，不暴露开发发件箱）
  // 注意：任何认证响应都永远不返回原始验证 / 重置令牌（已移除旧的 exposeDevTokens 逻辑）。
  const requestedDevMailbox = options.devMailbox !== undefined
    ? parseBool(options.devMailbox, false)
    : parseBool(env.DEV_MAILBOX, false);
  const devMailbox = !isProduction && !smtpEnabled && requestedDevMailbox;

  const rateLimits = resolveRateLimits(options.rateLimits, env);

  return {
    nodeEnv,
    isProduction,
    host: String(host),
    port,
    dataDir,
    dbPath,
    baseUrl,
    allowedOrigins,
    // 非 production 且未配置 SMTP 时，emails 写入 email_outbox 并在控制台输出链接（供本地开发者）；
    // production 未配 SMTP 时不写 outbox、不打印令牌/链接。
    outboxEnabled: !isProduction && !smtpEnabled,
    // 只有显式开启的 DEV_MAILBOX 才允许通过 HTTP 读取开发发件箱（且路由内还要求请求来自回环地址）
    devMailbox,
    secureCookies: options.secureCookies !== undefined ? Boolean(options.secureCookies) : isProduction,
    trustProxy: resolveTrustProxy(options.trustProxy, env),
    rateLimits,
    mail: {
      smtpEnabled,
      smtp: { host: smtpHost, port: smtpPort, secure: smtpSecure, user: smtpUser, pass: smtpPass },
      from: mailFrom,
    },
  };
}
