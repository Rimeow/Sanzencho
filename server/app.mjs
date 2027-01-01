/**
 * 参禅町 Sanzencho · Express 应用装配
 * createApp(options) 返回配置好 API、安全头与静态资源的 Express app。
 * 测试可传入 { dbPath, baseUrl, nodeEnv, rateLimits, ... }。
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import path from 'node:path';
import { normalizeBaseUrl, resolveConfig, ROOT_DIR } from './config.mjs';
import { openDatabase } from './db.mjs';
import { assertMailConfig, createMailer } from './mailer.mjs';
import { createAuthRouter, createSessionMiddleware } from './auth.mjs';
import { createAccountRouter } from './account.mjs';
import { createAdminRouter } from './admin.mjs';
import {
  createAdminModuleAccessRouter,
  createModuleAccessRouter,
} from './module-access.mjs';
import { sendApiError } from './http.mjs';
import { API_ERROR_CODES } from '../src/api-errors.js';
import { ServiceError } from './services/errors.mjs';
import { createAuthService } from './services/auth-service.mjs';
import { createAccountService } from './services/account-service.mjs';
import { createModuleAccessService } from './services/module-access-service.mjs';
import { createAdminService } from './services/admin-service.mjs';

function originOf(req) {
  return `${req.protocol}://${req.get('host') || ''}`.toLowerCase();
}

const NOT_FOUND_TEXT = '404 Not Found：页面不存在。';

/* ------------------------------------------------------------------ */
/* 静态资源公开白名单                                                    */
/* ------------------------------------------------------------------ */

// 只允许下列根级文件、/src/** 与 /resource/** 下的文件被静态访问。
// server/、data/、tests/、node_modules/、package*.json、start.bat、隐藏文件等一律 404；
// 新增公开静态资源时必须显式加入这个白名单。
const ROOT_PUBLIC_FILES = new Set(['index.html', 'legal.html', 'styles.css', 'README.md']);
const PUBLIC_DIRECTORIES = new Set(['src', 'resource']);
const ROOT_PREVIEW_PATTERN = /^preview-[^/\\]+\.png$/i;

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** 仅回环地址可访问开发发件箱（以 TCP 连接的对端地址为准，不信任任何转发头）。 */
export function isLoopbackAddress(address) {
  return typeof address === 'string' && LOOPBACK_ADDRESSES.has(address.toLowerCase());
}

/**
 * 将原始请求 URL 解析为公开静态文件相对路径；不在白名单内返回 { ok:false, status }。
 *
 * 处理顺序：
 *  1. 用固定基址 http://localhost 解析原始 URL 取 pathname（字符串拼接，避免 "//server.mjs" 被当作协议相对地址）；
 *  2. decodeURIComponent 解码一次（失败 → 400）；
 *  3. 拒绝空字节、任何反斜杠、任何解码后等于 ".." 的路径段、任何以 "." 开头的隐藏段；
 *  4. path.posix.normalize 规范化；
 *  5. 只按规范化后的路径段做白名单判断（根级公开文件 / preview-*.png / src/** / resource/**）。
 */
export function resolvePublicPath(originalUrl) {
  const raw = typeof originalUrl === 'string' && originalUrl.length > 0 ? originalUrl : '/';
  let pathname;
  try {
    pathname = new URL(`http://localhost${raw.startsWith('/') ? '' : '/'}${raw}`).pathname;
  } catch {
    return { ok: false, status: 400 };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { ok: false, status: 400 };
  }

  if (decoded.includes('\0') || decoded.includes('\\')) return { ok: false, status: 404 };
  const rawSegments = decoded.split('/').filter((segment) => segment.length > 0);
  // 任何解码后为 ".." 的段直接拒绝，绝不依赖后续 normalize 的“折叠”结果
  if (rawSegments.some((segment) => segment === '..')) return { ok: false, status: 404 };
  // 隐藏文件 / "." 段一律拒绝
  if (rawSegments.some((segment) => segment.startsWith('.'))) return { ok: false, status: 404 };

  const normalized = path.posix.normalize(decoded);
  if (!normalized.startsWith('/')) return { ok: false, status: 404 };
  const segments = normalized.split('/').filter((segment) => segment.length > 0);

  // 根路径 → index.html（仅此一个目录索引）
  if (segments.length === 0) return { ok: true, relativePath: 'index.html' };

  const [first, ...rest] = segments;
  if (rest.length === 0) {
    if (ROOT_PUBLIC_FILES.has(first) || ROOT_PREVIEW_PATTERN.test(first)) {
      return { ok: true, relativePath: first };
    }
    return { ok: false, status: 404 };
  }
  // 仅允许 /src/** 与 /resource/**（/src/../server/app.mjs 经 URL 解析后已变成 /server/app.mjs，不在白名单内）
  if (PUBLIC_DIRECTORIES.has(first)) return { ok: true, relativePath: segments.join('/') };
  return { ok: false, status: 404 };
}

const STATIC_IMAGE_EXTENSIONS = new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico']);

/**
 * 静态资源分级缓存：
 * - HTML / 文档：每次协商缓存，确保发布后立即拿到新入口；
 * - JS / CSS：可使用缓存副本但必须带 ETag 重新验证，未变化时返回 304；
 * - 图片：7 天内直接命中浏览器缓存，过期后允许先用旧图并后台刷新。
 */
export function resolveStaticCacheControl(relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').toLowerCase();
  if (normalized === 'index.html' || normalized === 'legal.html' || normalized === 'readme.md') {
    return 'no-cache';
  }
  if (STATIC_IMAGE_EXTENSIONS.has(path.extname(normalized))) {
    return 'public, max-age=604800, stale-while-revalidate=86400';
  }
  return 'public, max-age=0, must-revalidate';
}

export function createApp(options = {}) {
  const config = resolveConfig(options);
  // 在打开数据库和监听端口之前拒绝生产环境缺少 SMTP 的配置。
  assertMailConfig(config);
  const db = openDatabase(config.dbPath);
  let mailer;
  try {
    mailer = createMailer(config, db, {
      transport: options.mailTransport,
      retryDelaysMs: options.mailRetryDelaysMs,
    });
  } catch (err) {
    if (db.open) db.close();
    throw err;
  }

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);

  app.locals.config = config;
  app.locals.db = db;
  app.locals.mailer = mailer;
  const authService = createAuthService({ db, mailer });
  const accountService = createAccountService({ db });
  const moduleAccessService = createModuleAccessService({
    db,
    catalog: options.moduleCatalog,
  });
  const adminService = createAdminService({
    db,
    catalog: options.moduleCatalog,
    moduleAccessService,
  });
  app.locals.moduleAccessService = moduleAccessService;
  app.locals.adminService = adminService;

  // 供 server.mjs 在监听后写入实际端口对应的地址；测试可直接传入 baseUrl
  app.locals.setBaseUrl = (value) => {
    const normalized = normalizeBaseUrl(value);
    if (!normalized) return;
    config.baseUrl = normalized;
    config.allowedOrigins.add(new URL(normalized).origin.toLowerCase());
  };
  app.locals.close = () => {
    try {
      mailer.close();
    } catch {
      /* 忽略关闭时的异常 */
    }
    try {
      if (db.open) db.close();
    } catch {
      /* 忽略关闭时的异常 */
    }
  };

  /* ---------------------------- 安全响应头 ---------------------------- */
  // 关闭 CSP（现有 index.html 使用内联主题脚本与内联样式）以及会破坏本地资源的跨源策略，
  // 保留 nosniff、Referrer-Policy、X-Frame-Options 等其他 helmet 默认安全头。
  const helmetOptions = {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
  };
  if (!config.isProduction) helmetOptions.strictTransportSecurity = false;
  app.use(helmet(helmetOptions));

  /* ---------------------------- CSRF / Origin 校验 ---------------------------- */
  // 对非 GET/HEAD/OPTIONS 请求：若带 Origin 头，必须匹配当前站点或允许的来源列表，否则 403 BAD_ORIGIN。
  // 没有 Origin 头的请求（同源 fetch 之外的 curl、测试）放行。
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.get('origin');
    if (origin === undefined) return next();

    const allowed = new Set(config.allowedOrigins);
    allowed.add(originOf(req));
    if (config.baseUrl) {
      try {
        allowed.add(new URL(config.baseUrl).origin.toLowerCase());
      } catch {
        /* baseUrl 已规范化，忽略 */
      }
    }
    const normalized = String(origin).trim().toLowerCase();
    if (!normalized || normalized === 'null' || !allowed.has(normalized)) {
      return sendApiError(res, API_ERROR_CODES.BAD_ORIGIN, '请求来源不被允许');
    }
    return next();
  });

  app.use(cookieParser());

  /* ---------------------------- API ---------------------------- */
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '3mb' }));

  api.get('/health', (req, res) => res.json({ ok: true }));

  const ctx = {
    config,
    db,
    mailer,
    authService,
    accountService,
    moduleAccessService,
    adminService,
  };
  api.use(createSessionMiddleware(ctx));
  api.use('/auth', createAuthRouter(ctx));
  api.use('/account', createAccountRouter(ctx));
  api.use('/modules', createModuleAccessRouter(ctx));
  api.use('/admin/module-access', createAdminModuleAccessRouter(ctx));
  api.use('/admin', createAdminRouter(ctx));

  // 开发发件箱（显式 opt-in）：仅 config.devMailbox === true 且连接来自回环地址时可用。
  // 默认开发环境仍会写 email_outbox 并在控制台输出链接，但不再通过 HTTP 暴露任何原始令牌。
  // 支持可选 ?to= 与 ?kind= 过滤（email_outbox 中的 to_email 以小写存储）；返回结构仍为 { ok, emails }。
  api.get('/dev/outbox', (req, res) => {
    if (!config.devMailbox) return sendApiError(res, API_ERROR_CODES.NOT_FOUND, '接口不存在');
    if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
      return sendApiError(res, API_ERROR_CODES.NOT_FOUND, '接口不存在');
    }
    const to = typeof req.query.to === 'string' ? req.query.to.trim().toLowerCase().slice(0, 254) : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim().slice(0, 64) : '';
    const columns = 'id, to_email, kind, subject, token, created_at, expires_at';
    const order = 'ORDER BY created_at DESC, rowid DESC LIMIT 100';
    let rows;
    if (to && kind) {
      rows = db.prepare(`SELECT ${columns} FROM email_outbox WHERE to_email = ? AND kind = ? ${order}`).all(to, kind);
    } else if (to) {
      rows = db.prepare(`SELECT ${columns} FROM email_outbox WHERE to_email = ? ${order}`).all(to);
    } else if (kind) {
      rows = db.prepare(`SELECT ${columns} FROM email_outbox WHERE kind = ? ${order}`).all(kind);
    } else {
      rows = db.prepare(`SELECT ${columns} FROM email_outbox ${order}`).all();
    }
    return res.json({
      ok: true,
      emails: rows.map((row) => ({
        id: row.id,
        to: row.to_email,
        kind: row.kind,
        subject: row.subject,
        token: row.token,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      })),
    });
  });

  // 未匹配的 /api 路径返回 JSON 404，不落入静态资源或 SPA
  api.use((req, res) => sendApiError(res, API_ERROR_CODES.NOT_FOUND, '接口不存在'));

  app.use('/api', api);

  /* ---------------------------- 静态资源（严格公开白名单） ---------------------------- */
  // 只有白名单中的公开前端文件会被发送；服务端源码、测试、数据目录、依赖、包文件与隐藏文件一律 404。
  // API 路由已在上方处理完毕，因此这里的静态处理不会影响 /api。
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const resolved = resolvePublicPath(req.originalUrl);
    if (!resolved.ok) {
      if (resolved.status === 400) {
        return res.status(400).type('text/plain; charset=utf-8').send('400 Bad Request：请求路径无法解析。');
      }
      return res.status(404).type('text/plain; charset=utf-8').send(NOT_FOUND_TEXT);
    }

    res.setHeader('Cache-Control', resolveStaticCacheControl(resolved.relativePath));
    return res.sendFile(
      resolved.relativePath,
      {
        root: ROOT_DIR,
        dotfiles: 'deny',
        cacheControl: false,
        etag: true,
        lastModified: true,
        acceptRanges: false,
      },
      (err) => {
        if (!err) return;
        if (res.headersSent) return res.destroy();
        const status = Number(err.status || err.statusCode) || 0;
        // 文件不存在 / 目标是目录 / 被拒绝的文件：统一 404；其他错误交给统一错误处理
        if (status === 404 || status === 403 || ['ENOENT', 'EISDIR', 'ENOTDIR'].includes(err.code)) {
          return res.status(404).type('text/plain; charset=utf-8').send(NOT_FOUND_TEXT);
        }
        return next(err);
      }
    );
  });

  // 非 API 的未知路径：404 纯文本
  app.use((req, res) => {
    res.status(404).type('text/plain; charset=utf-8').send(NOT_FOUND_TEXT);
  });

  /* ---------------------------- 统一错误处理 ---------------------------- */
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ServiceError) {
      const headers = err.retryAfter
        ? { 'Retry-After': String(err.retryAfter) }
        : undefined;
      return sendApiError(res, err.code, err.message, { extra: err.extra, headers });
    }
    const status = Number(err && (err.status || err.statusCode)) || 500;
    const type = err && err.type;

    if (type === 'entity.too.large' || status === 413) {
      return sendApiError(res, API_ERROR_CODES.PAYLOAD_TOO_LARGE, '请求内容过大（上限 3 MB）');
    }
    if (type === 'entity.parse.failed' || (err instanceof SyntaxError && status === 400)) {
      return sendApiError(res, API_ERROR_CODES.INVALID_JSON, '请求体不是有效的 JSON');
    }
    if (type === 'charset.unsupported' || type === 'encoding.unsupported' || status === 415) {
      return sendApiError(res, API_ERROR_CODES.UNSUPPORTED_MEDIA_TYPE, '不支持的请求编码');
    }
    if (status >= 400 && status < 500) {
      return sendApiError(res, API_ERROR_CODES.BAD_REQUEST, '请求无法处理', { status });
    }
    // 只记录错误消息，不打印请求体（避免密码/令牌进入日志）
    console.error('[参禅町 Sanzencho] 请求处理失败：', err && err.message ? err.message : err);
    return sendApiError(res, API_ERROR_CODES.INTERNAL_ERROR, '服务器内部错误');
  });

  return app;
}

export default createApp;
