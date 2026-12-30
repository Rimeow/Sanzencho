/**
 * 参禅町 Sanzencho · HTTP 辅助：统一错误响应、校验、限流器与 Cookie 选项。
 */
import { rateLimit } from 'express-rate-limit';
import { SESSION_COOKIE } from './config.mjs';
import { API_ERROR_CODES, getApiErrorStatus } from '../src/api-errors.js';

/**
 * 统一失败响应：{ error: { code, message } }，状态码默认取自共享错误目录。
 * options: { status?: number, extra?: object, headers?: Record<string,string> }
 */
export function sendApiError(res, code, message, options = {}) {
  const status = options.status ?? getApiErrorStatus(code);
  if (options.headers) {
    for (const [name, value] of Object.entries(options.headers)) {
      res.setHeader(name, value);
    }
  }
  const extra = options.extra && typeof options.extra === 'object' ? options.extra : {};
  return res.status(status).json({ error: { code, message }, ...extra });
}

function firstIssueMessage(error) {
  const issue = error && Array.isArray(error.issues) ? error.issues[0] : null;
  return issue && issue.message ? issue.message : '请求参数不正确';
}

/** 用 zod schema 校验并返回 { ok, data } 或 { ok:false, message }。 */
export function validate(schema, data) {
  const input = data === undefined || data === null ? {} : data;
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, message: firstIssueMessage(parsed.error) };
}

/** 包装 async 路由，保证异常进入统一错误处理。 */
export function wrap(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/** 按配置创建限流中间件；配置为 false 或缺少规则时透传。 */
export function createLimiter(rateLimits, key) {
  const passThrough = (req, res, next) => next();
  if (!rateLimits || typeof rateLimits !== 'object') return passThrough;
  const rule = rateLimits[key];
  if (!rule) return passThrough;
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: false,
    handler: (req, res) => {
      return sendApiError(res, API_ERROR_CODES.RATE_LIMITED, '请求过于频繁，请稍后再试');
    },
  });
}

/** 会话 Cookie 的公共属性：HttpOnly / SameSite=Lax / Path=/，生产环境 Secure。 */
export function cookieBaseOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(config.secureCookies),
    path: '/',
  };
}

export function setSessionCookie(res, config, token, maxAgeMs) {
  res.cookie(SESSION_COOKIE, token, { ...cookieBaseOptions(config), maxAge: maxAgeMs });
}

export function clearSessionCookie(res, config) {
  res.clearCookie(SESSION_COOKIE, cookieBaseOptions(config));
}
